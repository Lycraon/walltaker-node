import { readdir } from 'node:fs/promises';
import { join, extname  } from 'node:path';

export async function filesIn(directory: string, extensions?: string[]): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });

  const results = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);

      if (entry.isDirectory()) {
        return filesIn(path, extensions);
      }

      if (!entry.isFile()) {
        return [];
      }

      if(extensions && !extensions.includes(extname(entry.name))){
        return [];
      }

      return [path];
    })
  );

  return results.flat().sort();
}
