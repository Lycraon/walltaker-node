import { BlockList, isIP } from 'node:net';

export class ClientIpError extends Error {
  constructor() {
    super('Invalid client address.');
    this.status = 400;
  }
}

// One representation for rate-limit keys, bans, analytics and security logs.
// Ports, brackets, zone identifiers, lists and non-IP strings are never accepted.
export function normalizeIp(value) {
  if (typeof value !== 'string' || value.includes('%') || !isIP(value)) throw new ClientIpError();
  if (isIP(value) === 4) return value;
  const address = new URL('http://[' + value + ']').hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (!mapped) return address;
  const high = parseInt(mapped[1], 16),
    low = parseInt(mapped[2], 16);
  return [high >>> 8, high & 255, low >>> 8, low & 255].join('.');
}

export function createClientIpResolver(trustedProxyCidrs = []) {
  const cidrs = typeof trustedProxyCidrs === 'string' ? trustedProxyCidrs.split(',') : trustedProxyCidrs;
  if (!Array.isArray(cidrs)) throw new Error('Invalid trusted proxy CIDRs');
  const proxies = new BlockList();
  for (const entry of cidrs) {
    if (typeof entry !== 'string') throw new Error('Invalid trusted proxy CIDRs');
    if (!entry.trim()) continue;
    const parts = entry.trim().split('/');
    const family = isIP(parts[0]);
    const prefix = parts[1] == null ? (family === 4 ? 32 : 128) : Number(parts[1]);
    if (
      parts.length > 2 ||
      !family ||
      parts[0].includes('%') ||
      (parts[1] != null && !/^\d+$/.test(parts[1])) ||
      !Number.isInteger(prefix) ||
      prefix <= 0 ||
      prefix > (family === 4 ? 32 : 128)
    )
      throw new Error('Invalid trusted proxy CIDRs');
    proxies.addSubnet(parts[0], prefix, family === 4 ? 'ipv4' : 'ipv6');
  }
  const isTrustedPeer = (request) => {
    const peer = normalizeIp(request.socket.remoteAddress);
    return proxies.check(peer, isIP(peer) === 4 ? 'ipv4' : 'ipv6');
  };
  const resolve = (request) => {
    const peer = normalizeIp(request.socket.remoteAddress);
    // Never even parse forwarding headers on a connection from an untrusted peer.
    if (!isTrustedPeer(request)) return peer;
    const forwarded = request.headers['x-forwarded-for'];
    if (forwarded == null) return peer;
    if (typeof forwarded !== 'string') throw new ClientIpError();
    // Nginx sends exactly one verified IP. A chain here is a boundary violation.
    return normalizeIp(forwarded.trim());
  };
  resolve.isTrustedPeer = isTrustedPeer;
  return resolve;
}
