import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';

export default function getEsBuildConfig(webRoot:string, sourceRoot: string, outputRoot = 'dist') : BuildOptions
{
  return {
    entryPoints: [
      join(webRoot, 'frontend/application.js')
    ],
    outdir: outputRoot,
    absWorkingDir: webRoot,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    write: false,
    legalComments: 'inline',
    nodePaths: [join(webRoot, 'node_modules')],
    plugins: [
      {
        name: 'shared-frontend-source',
        setup(builder) {
          builder.onResolve({ filter: /^(?:controllers|channels|modules)\// }, (args) => ({
            path: join(sourceRoot, 'app/javascript', args.path + '.js'),
          }));
        },
      },
    ]
  };
}


