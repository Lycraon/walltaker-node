import { createRequire } from 'node:module';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Plugin } from 'esbuild';

const require = createRequire(import.meta.url);

// Let the existing file loader fingerprint and publish every official SVG.
// The browser fetches only icons it uses, all from our immutable local assets.
export default function IoniconsAssetsPlugin(): Plugin {
  return {
    name: 'local-ionicons',
    setup(build) {
      build.onResolve({ filter: /^local:ionicons$/ }, () => ({ path: 'icons', namespace: 'local-ionicons' }));
      build.onLoad({ filter: /.*/, namespace: 'local-ionicons' }, async () => {
        const root = join(dirname(require.resolve('ionicons/package.json')), 'dist/ionicons/svg');
        const names = (await readdir(root)).filter(name => name.endsWith('.svg')).sort();
        const imports = names.map((name, index) => `import icon${index} from ${JSON.stringify(join(root, name))};`);
        const entries = names.map((name, index) => `${JSON.stringify(name.slice(0, -4))}:icon${index}`);
        return { contents: imports.join('\n') + '\nexport default {' + entries.join(',') + '};', loader: 'js', resolveDir: root };
      });
    },
  };
}
