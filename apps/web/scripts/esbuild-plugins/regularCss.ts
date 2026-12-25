import { type Plugin } from 'esbuild';
import CssProcessor from '../processors/css.ts';
import { readFile } from 'fs/promises';

export default function RegularCssPlugin(root: string): Plugin {
  const processor = new CssProcessor(root, {
    env: process.env.NODE_ENV ?? 'development'
  });
  return  {
    name: 'regular-postcss',
    setup(builder) {
      builder.onLoad({ filter: /\.css$/i }, async (args) => {
        if (args.path.endsWith('.lit.css')) return;

        const css = await readFile(args.path, 'utf8');
        return {
          contents: await processor.process(args.path, css),
          loader: 'css',
        };
      });
    },
  };
}
