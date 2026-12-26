import type { Plugin } from 'esbuild';
import { join } from 'node:path';

export default function SharedFrontendSourcePlugin(sourceRoot: string): Plugin {
  return  {
    name: 'shared-frontend-source',
    setup(builder) {
      builder.onResolve({ filter: /^(?:controllers|channels|modules)\// }, (args) => ({
        path: join(sourceRoot, 'app/javascript', args.path + '.js'),
      }));
    },
  };
}
