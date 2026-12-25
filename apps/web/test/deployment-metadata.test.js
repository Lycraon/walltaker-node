import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deploymentMetadata, gitMetadata, writeBuildMetadata } from '../src/deployment-metadata.js';

const old = { COMMIT_HASH: 'a'.repeat(40), RELEASE_CREATED_AT: '2000-01-01T00:00:00Z', COMMIT_LINK: 'https://example.com/stale' };
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'walltaker-metadata-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'checkout');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q');
  git('config', 'user.name', 'Metadata tests');
  git('config', 'user.email', 'metadata@example.test');
  const commit = (message) => {
    git('add', '.');
    git('commit', '-q', '--allow-empty', '-m', message);
    return { hash: git('rev-parse', 'HEAD'), date: new Date(git('show', '-s', '--format=%cI', 'HEAD')).toISOString() };
  };
  return { directory, root, git, commit };
}

test('checkout metadata tracks new and backend-only commits and beats stale values and prepared files', (t) => {
  const { root, commit } = fixture(t);
  const manifest = join(root, '.build-metadata.json');
  const first = commit('Initial source');
  writeFileSync(manifest, JSON.stringify(old));
  assert.equal(deploymentMetadata({ root, manifest, env: old }).COMMIT_HASH, first.hash);
  const second = commit('Next deployment');
  assert.notEqual(second.hash, first.hash);
  mkdirSync(join(root, 'apps', 'wallpaper-api'), { recursive: true });
  writeFileSync(join(root, 'apps', 'wallpaper-api', 'backend.js'), 'export const revision = 2;\n');
  const third = commit('Backend-only change');
  const value = writeBuildMetadata(manifest, { root, env: old });
  assert.equal(value.COMMIT_HASH, third.hash);
  assert.equal(value.RELEASE_CREATED_AT, third.date);
  assert.equal(value.COMMIT_LINK, 'https://github.com/Lycraon/walltaker-node/commit/' + third.hash);
  assert.notEqual(third.hash, second.hash);
  assert.deepEqual(JSON.parse(readFileSync(manifest, 'utf8')), value);
});

test('shallow clones, packed refs and Git data without configuration identify the same source', (t) => {
  const { directory, root, git, commit } = fixture(t);
  commit('Parent outside shallow history');
  const expected = commit('Source checkout');
  git('pack-refs', '--all');
  assert.equal(gitMetadata(root).COMMIT_HASH, expected.hash);
  const shallow = join(directory, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + root, shallow]);
  assert.equal(gitMetadata(shallow).COMMIT_HASH, expected.hash);
  const filtered = join(directory, 'filtered');
  mkdirSync(join(filtered, '.git'), { recursive: true });
  for (const name of ['HEAD', 'refs', 'objects', 'shallow']) {
    cpSync(join(shallow, '.git', name), join(filtered, '.git', name), { recursive: true });
  }
  assert.equal(gitMetadata(filtered).COMMIT_HASH, expected.hash);
});

test('worktrees can prepare metadata for pruned contexts that contain no Git directory', (t) => {
  const { directory, git, commit } = fixture(t);
  const expected = commit('Worktree source');
  const worktree = join(directory, 'worktree');
  git('worktree', 'add', '--quiet', '--detach', worktree, 'HEAD');
  assert.equal(gitMetadata(worktree).COMMIT_HASH, expected.hash);
  const pruned = join(directory, 'pruned');
  mkdirSync(pruned);
  writeBuildMetadata(join(pruned, '.build-metadata.json'), { root: worktree, env: {} });
  const output = join(pruned, 'build-metadata.json');
  assert.equal(writeBuildMetadata(output, { root: pruned, env: old }).COMMIT_HASH, expected.hash);
  assert.equal(deploymentMetadata({ root: pruned, manifest: output, env: old }).COMMIT_HASH, expected.hash);
});

test('baked metadata, including the unavailable fallback, cannot be overridden by stale runtime values', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'walltaker-image-metadata-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const manifest = join(directory, 'build-metadata.json');
  const hash = 'b'.repeat(40);
  writeFileSync(manifest, JSON.stringify({ COMMIT_HASH: hash, RELEASE_CREATED_AT: '2026-12-24T12:00:00Z' }));
  const value = deploymentMetadata({ root: directory, manifest, env: old });
  assert.equal(value.COMMIT_HASH, hash);
  assert.equal(value.COMMIT_LINK, 'https://github.com/Lycraon/walltaker-node/commit/' + hash);
  assert.equal(value.RELEASE_CREATED_AT, '2026-12-24T12:00:00.000Z');
  writeFileSync(manifest, '{}');
  assert.deepEqual(deploymentMetadata({ root: directory, manifest, env: old }), {});
  writeFileSync(manifest, 'invalid JSON');
  assert.deepEqual(deploymentMetadata({ root: directory, manifest, env: {} }), {});
  assert.deepEqual(deploymentMetadata({ root: directory, manifest: null, env: {} }), {});
  const legacy = deploymentMetadata({ root: directory, manifest: null, env: old });
  assert.equal(legacy.COMMIT_HASH, old.COMMIT_HASH);
  assert.equal(legacy.COMMIT_LINK, 'https://github.com/Lycraon/walltaker-node/commit/' + old.COMMIT_HASH);
  writeFileSync(manifest, JSON.stringify({ COMMIT_HASH: hash, RELEASE_CREATED_AT: 'not-a-date' }));
  assert.equal(deploymentMetadata({ root: directory, manifest, env: {} }).RELEASE_CREATED_AT, undefined);
});

test('preparing a metadata-free source clears any old generated identity', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'walltaker-no-git-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, '.build-metadata.json');
  writeFileSync(output, JSON.stringify(old));
  assert.deepEqual(writeBuildMetadata(output, { root: directory, env: {} }), {});
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {});
});
