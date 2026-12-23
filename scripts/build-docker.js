import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = process.argv.slice(2);
const dockerTargets = JSON.parse(readFileSync(path.join(root, 'docker-targets.json'), 'utf8'));
const turbo =
  process.platform === 'win32'
    ? path.join(root, 'node_modules', '@turbo', 'windows-64', 'bin', 'turbo.exe')
    : path.join(root, 'node_modules', 'turbo', 'bin', 'turbo');
const workspaceOutput = spawnSync(turbo, ['ls', '--output=json', '--no-update-notifier'], {
  cwd: root,
  encoding: 'utf8',
  shell: false,
});
if (workspaceOutput.status !== 0) {
  process.exit(workspaceOutput.status ?? 1);
}
const jsonStart = workspaceOutput.stdout.indexOf('{');
const workspaces = JSON.parse(workspaceOutput.stdout.slice(jsonStart)).packages.items;
const names = targets.length
  ? targets.map((name) => name.replaceAll('_', '-'))
  : workspaces.map((workspace) => workspace.path.split(/[\\/]/).pop());

for (const name of names) {
  const folder = name === 'node-web' ? 'web' : name;
  const workspace = workspaces.find((item) => item.path.split(/[\\/]/).pop() === folder);
  if (!workspace) {
    console.error(`Unknown workspace target: ${name}`);
    process.exit(1);
  }

  const definition = dockerTargets[folder] ?? { dockerfile: `apps/${folder}/Dockerfile` };
  const appDir = workspace.path.replaceAll('\\', '/');
  const result = spawnSync(
    'docker',
    [
      'build',
      '-f',
      definition.dockerfile,
      '--build-arg',
      `APP_DIR=${appDir}`,
      '--build-arg',
      `WORKSPACE=${workspace.name}`,
      '-t',
      `walltaker-${folder}`,
      root,
    ],
    { cwd: root, stdio: 'inherit', shell: false },
  );

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
