import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';
import { litCssPlugin } from 'esbuild-plugin-lit-css';
import CssProcessor from './processors/css.ts';
import SharedFrontendSourcePlugin from './esbuild-plugins/shared-frontend-source.ts';
import RegularCssPlugin from './esbuild-plugins/regularCss.ts';

export default function getEsBuildConfig(webRoot:string, sourceRoot: string, outputRoot = join(webRoot, 'dist')) : BuildOptions
{
  const env = process.env.NODE_ENV ?? 'development';
  const isDev = env == 'development';
  const cssProcessor = new CssProcessor(webRoot, {
    env: env
  });
  return {
    entryPoints: {
      application: join(webRoot, 'frontend/application.js')
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],

    outdir: outputRoot,
    absWorkingDir: webRoot,

    entryNames: '[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',

    splitting: true,
    minify: !isDev,
    sourcemap: isDev,
    metafile: true,
    write: true,
    legalComments: 'linked',
    nodePaths: [join(webRoot, 'node_modules')],
    plugins: [
      SharedFrontendSourcePlugin(sourceRoot),
      litCssPlugin({
        filter: /\.css$/i,
        transform: async (css, { filePath }) => {
          return cssProcessor.process(filePath, css, undefined, {
            map: {
              inline: true,
              annotation: false,
              sourcesContent: true,
            }
          });
        },
      }),
      RegularCssPlugin(webRoot)
    ],
    loader: {
      '.svg': 'file',
      '.png': 'file',
      '.jpg': 'file',
      '.woff2': 'file',
      '.gif': 'file',
      '.webp': 'file'
    }
  };
}


