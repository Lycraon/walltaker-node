import assert from 'node:assert/strict';
import test from 'node:test';
import { ClientIpError, createClientIpResolver, normalizeIp } from '../../apps/shared/client-ip.mjs';

const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });

test('untrusted direct connections ignore all supplied IP headers, including malformed values', () => {
  const resolve = createClientIpResolver(['172.30.240.2/32']);
  for (const forwarded of ['198.51.100.1', '198.51.100.1, 104.16.0.1', 'garbage', '', ['198.51.100.1']]) {
    assert.equal(
      resolve(
        req('::ffff:192.0.2.1', {
          'x-forwarded-for': forwarded,
          'cf-connecting-ip': '198.51.100.2',
          'x-real-ip': '198.51.100.3',
          forwarded: 'for=198.51.100.4',
        }),
      ),
      '192.0.2.1',
    );
  }
  assert.equal(createClientIpResolver()(req('2001:db8::1', { 'x-forwarded-for': '198.51.100.1' })), '2001:db8::1');
});

test('only a configured router can supply its single sanitized address, for either IP family', () => {
  const resolve = createClientIpResolver('172.30.240.2/32,fd00:1234::2/128');
  for (const peer of ['172.30.240.2', '::ffff:172.30.240.2', 'fd00:1234::2']) {
    assert.equal(resolve(req(peer, { 'x-forwarded-for': '198.51.100.8' })), '198.51.100.8');
    assert.equal(resolve(req(peer, { 'x-forwarded-for': ' 2001:0DB8:0:0::1 ' })), '2001:db8::1');
    assert.equal(resolve(req(peer, { 'x-forwarded-for': '::ffff:c633:6408' })), '198.51.100.8');
  }
  assert.equal(resolve(req('172.30.240.3', { 'x-forwarded-for': '198.51.100.8' })), '172.30.240.3');
  assert.equal(resolve(req('172.30.240.2')), '172.30.240.2');
});

test('malformed or repeated normalized headers from a trusted router fail closed', () => {
  const resolve = createClientIpResolver(['172.30.240.2']);
  for (const value of [
    '',
    'bad',
    '198.51.100.1, 198.51.100.2',
    '198.51.100.1,',
    ',198.51.100.1',
    '[2001:db8::1]',
    '198.51.100.1:8080',
    'fe80::1%eth0',
    '127.1',
    ['198.51.100.1'],
  ]) {
    assert.throws(() => resolve(req('172.30.240.2', { 'x-forwarded-for': value })), ClientIpError);
  }
  assert.throws(() => resolve(req(undefined)), ClientIpError);
});

test('CIDRs are validated at startup and equivalent addresses normalize to one key', () => {
  for (const value of [
    2,
    ['not-an-ip'],
    ['192.0.2.1/33'],
    ['2001:db8::1/129'],
    ['0.0.0.0/0'],
    ['::/0'],
    ['192.0.2.1/-1'],
    ['192.0.2.1/'],
    ['192.0.2.1/32/1'],
    ['fe80::1%eth0/128'],
  ]) {
    assert.throws(() => createClientIpResolver(value), /Invalid trusted proxy CIDRs/);
  }
  assert.equal(normalizeIp('2001:0DB8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
  assert.equal(normalizeIp('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(normalizeIp('::FFFF:c000:0201'), '192.0.2.1');
});

test('Nginx, both Traefik entrypoints and the integration fixture use identical Cloudflare ranges', async () => {
  const { readFile } = await import('node:fs/promises');
  const ranges = (
    await readFile(new URL('../../infrastructure/network/nginx/cloudflare-ranges.txt', import.meta.url), 'utf8')
  )
    .trim()
    .split(/\s+/)
    .sort();
  assert.equal(ranges.length, 22);
  for (const file of ['../../infrastructure/network/traefik/cloudflare-entrypoints.yml', './docker/traefik.yml']) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    const configured = [...text.matchAll(/^\s+- ([0-9a-f:./]+)$/gm)].map((match) => match[1]);
    const copies = file.includes('entrypoints') ? 2 : 1;
    assert.equal(configured.length, ranges.length * copies);
    for (let index = 0; index < copies; index++) {
      assert.deepEqual(configured.slice(index * ranges.length, (index + 1) * ranges.length).sort(), ranges);
    }
  }
});
