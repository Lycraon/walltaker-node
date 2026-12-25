import { createHash } from 'node:crypto';
import { mkdir, access, writeFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { isNodeError } from '../../src/utils/node.utils';

/** Generates a truncated SHA-256 hash for fingerprinting (and checksum) */
export const digest = (bytes: Buffer) =>
  createHash('sha256')
    .update(bytes)
    .digest('hex')
    .slice(0, 20);


function fingerprintFilename(name: string,  bytes: Buffer) {
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return `${stem}.${digest(bytes)}${extension}`;
}

export async function publishAsset (
  assets: Record<string,string>,
  name: string,
  bytes: Buffer,
  outputRoot: string
) {
    const filename = fingerprintFilename(name, bytes);
    const destination = join(outputRoot, filename);

    await mkdir(dirname(destination), { recursive: true });

    try {
      await writeFile(destination, bytes, {flag: 'wx'});
    } catch(error){
      //do nothing if file already exists otherwise throw
      if(!isNodeError(error) || error.code !== 'EEXIST') throw error;
    }

    assets[name] = filename;
  }
