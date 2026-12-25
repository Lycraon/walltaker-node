import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sourceRoot = fileURLToPath(new URL('../../../', import.meta.url));
const imageManifest = fileURLToPath(new URL('../build-metadata.json', import.meta.url));

function normalize(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const hash = String(value.COMMIT_HASH || '').trim();
  if (!hash) return {};
  if (!/^[a-f0-9]{40}$/i.test(hash)) return null;
  const date = value.RELEASE_CREATED_AT ? new Date(value.RELEASE_CREATED_AT) : null;
  return {
    COMMIT_HASH: hash,
    COMMIT_LINK: 'https://github.com/Lycraon/walltaker-node/commit/' + hash,
    ...(date && Number.isFinite(date.getTime()) ? { RELEASE_CREATED_AT: date.toISOString() } : {}),
  };
}

function readManifest(path) {
  if (!path) return null;
  try {
    return normalize(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

export function gitMetadata(root = sourceRoot) {
  // Do not accidentally identify a parent repository when building an archive.
  if (!existsSync(join(root, '.git'))) return null;
  try {
    const [hash, date] = execFileSync('git', [
      '-c', 'safe.directory=' + resolve(root), '-C', root,
      'show', '-s', '--format=%H%n%cI', 'HEAD',
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim().split('\n');
    return normalize({ COMMIT_HASH: hash, RELEASE_CREATED_AT: date });
  } catch {
    return null;
  }
}

export function deploymentMetadata({ root = sourceRoot, manifest = imageManifest, env = process.env } = {}) {
  // A checkout is authoritative in local development. Containers have only the
  // manifest baked into their image (or refreshed by the preview wrapper).
  // Even an empty manifest is authoritative: stale runtime values cannot turn
  // a metadata-free image into a falsely identified release.
  return gitMetadata(root) ?? readManifest(manifest) ?? normalize(env) ?? {};
}

export function writeBuildMetadata(destination, { root = sourceRoot, env = process.env } = {}) {
  const preparedPath = join(root, '.build-metadata.json');
  const prepared = resolve(destination) === resolve(preparedPath) ? null : readManifest(preparedPath);
  const metadata = gitMetadata(root) ?? (prepared?.COMMIT_HASH ? prepared : null) ?? normalize(env) ?? {};
  writeFileSync(destination, JSON.stringify(metadata) + '\n');
  return metadata;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] !== '--write' || !process.argv[3]) throw new Error('Usage: deployment-metadata.js --write OUTPUT [CHECKOUT]');
  writeBuildMetadata(process.argv[3], { root: process.argv[4] || sourceRoot });
}
