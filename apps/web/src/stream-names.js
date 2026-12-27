import { createHmac, pbkdf2Sync } from 'node:crypto';

export const globalStream = (type, id) => Buffer.from(`gid://walltaker/${type}/${id}`).toString('base64url');

export function createStreamSigner(secretKeyBase) {
  const key = pbkdf2Sync(secretKeyBase, 'turbo/signed_stream_verifier_key', 1000, 64, 'sha256');
  return (name) => {
    const payload = Buffer.from(JSON.stringify(name)).toString('base64');
    return payload + '--' + createHmac('sha256', key).update(payload).digest('hex');
  };
}
