import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, rename, access, copyFile } from 'node:fs/promises';
import { watch, createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join, dirname, relative, extname } from 'node:path';
import { filesIn } from './build-helper/files.ts';
import { publishAsset } from './build-helper/assets.ts';
import CssProcessor from './processors/css.ts';
import * as esbuild from './esbuild-build.ts';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
export const sourceRoot = process.env.WALLTAKER_SOURCE_ROOT || fileURLToPath(new URL('../../..', import.meta.url));
export const outputRoot = process.env.NODE_WEB_ASSET_DIR || join(webRoot, 'dist');

const cssProcessor = new CssProcessor(webRoot, {
  env: process.env.NODE_ENV ?? 'development'
});

  const imageExtensions = [
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.svg',
    '.ico'
  ];

  const assetExtensions = [
    ...imageExtensions,
    '.css',
    '.txt'
  ];

export async function buildAssets() {
  const assets = {};
  await mkdir(outputRoot, { recursive: true });
  async function publish(name, bytes) {
    return publishAsset(assets, name, bytes, outputRoot);
  }

  async function publishStyle(filename, stylesheets,){
    let css = (await Promise.all(
      stylesheets.map( (stylesheet) => readFile(stylesheet, 'utf8'))

    )).join('\n');
    await publish(filename, await cssProcessor.process(filename, css));
  }

  const esbuildResult = await esbuild.build();
  //application.js and everything in its import tree will be automatically bundled by esbuild
  for (const [output, info] of Object.entries(esbuildResult.metafile.outputs)) {
    const filename = relative(outputRoot, resolve(webRoot, output))
    .split('\\')
    .join('/');

    // Register every generated esbuild output.
    if (info.entryPoint) {
      const entry = info.entryPoint.replaceAll('\\', '/');
      const logicalName = entry.split('/').pop();

      assets[logicalName] = filename;
    } else {
      // Chunks and other generated files are registered by their output path.
      assets[filename] = filename;
    }
  }


  //stylesheets
  const rootPublicStyles = [
    'simple.min.css',
    'base.css',
    'link.css',
    'dashboard.css',
    'user-profile.css',
    'member-editor.css',
    'messages.css',
    'news-room.css',
  ].map( (name) =>
     join(sourceRoot, 'public', name),
  );

  const assetStyleSheets = await filesIn(join(sourceRoot, 'app/assets/stylesheets'),['.css']);

  const publicStyleSheets = [
    ...rootPublicStyles,
    ...assetStyleSheets,
    join(webRoot, 'frontend/application.css')
  ];
  await publishStyle('application.css', publicStyleSheets);

  const blazerRoot = join(webRoot, 'frontend/vendor/blazer');
  const blazorStyles = [
    'bootstrap.css',
    'github.css',
    'application.css'
  ].map( (name) =>
    join(blazerRoot, name),
  );
  await publishStyle('blazer.css', blazorStyles);

  const blazerscripts = [
    'ace.js',
    'mode-sql.js',
    'theme-twilight.js'
  ];
  for (const name of blazerscripts) {
    await publish('blazer/' + name, await readFile(join(blazerRoot, name)));
  }

  const helpRoot = join(sourceRoot, 'public/help');
  for (const path of await filesIn(helpRoot,imageExtensions)) {
    const filename = 'images/help/' + relative(helpRoot, path);
    await publish(filename, await readFile(path));
  }
  for (const entry of await readdir(join(sourceRoot, 'public'), { withFileTypes: true })) {
    if(!entry.isFile())
      continue;
    //TODO: check with imageExtensions instead
    const extension = extname(entry.name).toLowerCase();
    if (!assetExtensions.includes(extension))
      continue;

    const  filename =   'public/' + entry.name;
    const sourcePath = join(sourceRoot, 'public', entry.name);
    await publish(filename, await readFile(sourcePath));
  }

  //TODO: is this replace a patch fix? -> should be  removed
  await publish(
    'wizard.css',
    (await readFile(join(sourceRoot, 'public/wizard.css'), 'utf8')).replace(
      'main > blockquote > p, span',
      'main > blockquote > p, main > blockquote > span',
    ),
  );
  await publish('images/e621postid.gif', await readFile(join(sourceRoot, 'public/e621postid.gif')));
  const imagesRoot = join(sourceRoot, 'app/assets/images');
  for (const path of await filesIn(imagesRoot, imageExtensions)) {
      await publish('images/' + relative(imagesRoot, path).split('\\').join('/'), await readFile(path));
  }
  // Hash/copy the large newsroom media without loading it into the build heap.
  for (const name of ['audio/news.mp3', 'video/globe.mp4']) {
    const path = join(sourceRoot, 'app/assets', name),
      hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    const extension = extname(name).toLowerCase(),
      filename = name.slice(0, -extension.length) + '.' + hash.digest('hex').slice(0, 20) + extension;
    await mkdir(dirname(join(outputRoot, filename)), { recursive: true });
    try {
      await access(join(outputRoot, filename));
    } catch {
      await copyFile(path, join(outputRoot, filename));
    }
    assets[name] = filename;
  }
  const manifest = JSON.stringify({ version: 1, assets });
  const temporary = join(outputRoot, 'manifest.json.tmp');
  await writeFile(temporary, manifest);
  await rename(temporary, join(outputRoot, 'manifest.json'));
  console.log(`Node frontend built (${Object.keys(assets).length} assets).`);
  return assets;
}
export function watchAssets() {
  let timer,
    running = false,
    queued = false;
  async function rebuild() {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await buildAssets();
    } catch (error) {
      console.error('Node frontend build failed:', error.message);
    } finally {
      running = false;
      if (queued) {
        queued = false;
        void rebuild();
      }
    }
  }

  const watchers = [
    'app/javascript',
    'app/assets/images',
    'app/assets/stylesheets',
    'app/assets/audio',
    'app/assets/video',
    'public',
  ].map((folder) => [join(sourceRoot, folder), folder]);
  watchers.push([join(webRoot, 'frontend'), 'frontend']);
  const handles = watchers.map(([path, folder]) =>
    watch(path, { recursive: true }, (_event, filename) => {
      const extension = extname(filename).toLowerCase();
      if (
        folder === 'public' &&
        filename &&
        !assetExtensions.includes(extension)
      )
        return;
      clearTimeout(timer);
      timer = setTimeout(() => void rebuild(), 200);
    }),
  );
  return () => {
    clearTimeout(timer);
    for (const handle of handles) handle.close();
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let watching = false;
  try {
    await buildAssets();
    if (process.argv.includes('--watch')) {
      watchAssets();
      watching = true;
    }
  } finally {
    if (!watching) await esbuild.closeBuild();
  }
}
