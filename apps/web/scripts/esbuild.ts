import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';
import SharedFrontendSourcePlugin from './esbuild-plugins/shared-frontend-source.ts';
import RegularCssPlugin from './esbuild-plugins/regularCss.ts';
import IoniconsAssetsPlugin from './esbuild-plugins/ionicons.ts';

export default function getEsBuildConfig(webRoot:string, sourceRoot: string, outputRoot = join(webRoot, 'dist')) : BuildOptions
{
  const env = process.env.NODE_ENV ?? 'development';
  const isDev = env == 'development';
  return {
    entryPoints: {
      application: join(webRoot, 'frontend/application.js'),
      'monaco-worker': join(webRoot, 'frontend/monaco-worker.js'),
    },
    // Bundling
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],

    // Directoryies
    outdir: outputRoot,
    absWorkingDir: webRoot,

    // Naming
    entryNames: '[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',

    //Optimization
    splitting: true,
    minify: !isDev,

    // Output
    sourcemap: isDev,
    metafile: true,
    write: true,
    legalComments: 'linked',
    charset: 'utf8',

    nodePaths: [join(webRoot, 'node_modules')],
    plugins: [
      SharedFrontendSourcePlugin(sourceRoot),
      IoniconsAssetsPlugin(),
      RegularCssPlugin(webRoot)
    ],
    loader: {
      '.css': 'css',
      '.svg': 'file',
      '.png': 'file',
      '.jpg': 'file',
      '.woff2': 'file',
      '.ttf': 'file',
      '.gif': 'file',
      '.webp': 'file'
    }
  };
}


