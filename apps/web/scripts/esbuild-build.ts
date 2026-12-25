import esbuild, { type BuildContext } from 'esbuild';
import getEsBuildConfig from './esbuild.ts';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';


const webRoot = fileURLToPath(new URL('..', import.meta.url));
export const sourceRoot = process.env.WALLTAKER_SOURCE_ROOT || fileURLToPath(new URL('../../..', import.meta.url));
export const outputRoot = process.env.NODE_WEB_ASSET_DIR || join(webRoot, 'dist');


export let ctx: BuildContext | undefined;

export async function initializeBuild() {
  if (!ctx) {
    ctx = await esbuild.context(
      getEsBuildConfig(webRoot, sourceRoot, outputRoot),
    );
  }
  return ctx;
}

export async function watch() {
  const context = await initializeBuild();
  await context.watch({ delay: 100 });
}

export async function serve(port = 8000) {
  const context = await initializeBuild();
  await context.watch({ delay: 100 });
  return context.serve({
    servedir: outputRoot,
    port: port
  });
}

export async function build() {
  const context = await initializeBuild();
  return await context.rebuild();
}

export async function closeBuild() {
  if (ctx) {
    await ctx.dispose();
    ctx = undefined;
  }
}

function getPort(args: string[], defaultPort = 8000) {
  const index = args.findIndex(
    (arg) => arg === '-p' || arg === '--port',
  );

  if (index === -1) return defaultPort;

  const port = Number(args[index + 1]);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid port number');
  }

  return port;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    resolve(process.argv[1])
) {
  const mode = process.argv[2] ?? 'build';

  try {
    switch (mode) {
      case 'build':
        await build();
        console.log('Build successful');
        await closeBuild();
        break;

      case 'watch':
        await watch();
        console.log('Watching for changes...');
        break;

      case 'serve': {
        const port = getPort(process.argv.slice(3));
        const server = await serve(port);
        console.log(
          `Serving at http://${server.hosts[0]}:${server.port}`,
        );
        break;
      }

      default:
        throw new Error(`Unknown build mode: ${mode}`);
    }
  } catch (error) {
    console.error(error);
    await closeBuild();
    process.exitCode = 1;
  }
}
