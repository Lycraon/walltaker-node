import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function readRepositoryFile(directory, name) {
  if (process.env.TEST_REPOSITORY_ROOT) {
    return readFileSync(join(process.env.TEST_REPOSITORY_ROOT, directory, name), 'utf8');
  }
  return readFileSync(new URL(`../../../${directory}/${name}`, import.meta.url), 'utf8');
}
