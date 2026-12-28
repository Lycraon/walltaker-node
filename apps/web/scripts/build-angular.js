import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { transformAsync } from '@babel/core';
import linker from '@angular/compiler-cli/linker/babel';

const require = createRequire(import.meta.url);
const webRoot = fileURLToPath(new URL('..', import.meta.url));

export async function buildAngular(outputRoot, sourceRoot) {
  // Compile in a child so template checking does not grow the preview server's
  // heap. Use Angular's compatible TS compiler independently of other workspaces.
  const temporary = await mkdtemp(join(outputRoot, '.angular-'));
  try {
    const compiler = join(
      dirname(require.resolve('@angular/compiler-cli/package.json')),
      'bundles/src/bin/ngc.js',
    );
    await promisify(execFile)(
      process.execPath,
      [
        '--max-old-space-size=256',
        compiler,
        '-p',
        join(webRoot, 'frontend/angular/tsconfig.json'),
        '--outDir',
        temporary,
      ],
      { maxBuffer: 1024 * 1024 },
    );
    const result = await build({
      entryPoints: {
        discovery: join(temporary, 'discovery.main.js'),
        'link-management': join(temporary, 'links.main.js'),
        wallpaper: join(temporary, 'wallpaper.main.js'),
        dashboard: join(temporary, 'dashboard.main.js'),
        profiles: join(temporary, 'profiles.main.js'),
        'angular-app': join(temporary, 'standalone.main.js'),
      },
      outdir: temporary,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2022'],
      minify: true,
      write: false,
      metafile: true,
      legalComments: 'inline',
      nodePaths: [join(webRoot, 'node_modules')],
      define: { ngDevMode: 'false', ngJitMode: 'false' },
      plugins: [
        {
          name: 'shared-search-state',
          setup(builder) {
            builder.onResolve({ filter: /^modules\/e621_search_state$/ }, () => ({
              path: join(sourceRoot, 'app/javascript/modules/e621_search_state.js'),
            }));
          },
        },
        {
          name: 'angular-linker',
          setup(builder) {
            builder.onLoad({ filter: /[/\\]@angular[/\\].*\.mjs$/ }, async ({ path }) => {
              const contents = await readFile(path, 'utf8');
              if (!contents.includes('ɵɵngDeclare')) return;
              const result = await transformAsync(contents, {
                filename: path,
                configFile: false,
                babelrc: false,
                plugins: [[linker, { jitMode: false }]],
              });
              return { contents: result.code, loader: 'js' };
            });
          },
        },
      ],
    });
    const standalone = Object.values(result.metafile.outputs).find((output) => output.entryPoint?.endsWith('standalone.main.js'));
    if (standalone && Object.keys(standalone.inputs).some((path) => /[/\\]@hotwired[/\\]/.test(path)))
      throw new Error('The standalone Angular bundle must not include Hotwire.');
    return Object.fromEntries(result.outputFiles.map((file) => [file.path.split('/').pop(), file.contents]));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
