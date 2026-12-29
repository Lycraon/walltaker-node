import assert from 'node:assert/strict';
import http from 'node:http';
import test, { before } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

function request({ host = '192.0.2.4', port = 8080, localAddress = '192.0.2.6', path = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, localAddress, path, headers, timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, ...JSON.parse(body) });
        } catch (error) {
          reject(new Error('Invalid response ' + res.statusCode + ': ' + body, { cause: error }));
        }
      });
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode, headers: res.headers });
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
  });
}
const forged = {
  'x-forwarded-for': '198.51.100.99',
  'cf-connecting-ip': '198.51.100.99',
  'cf-connecting-ipv6': '2001:db8::99',
  'true-client-ip': '198.51.100.99',
  'x-real-ip': '198.51.100.99',
  forwarded: 'for=198.51.100.99',
  'x-forwarded-host': 'attacker.invalid',
  'x-forwarded-proto': 'https',
};
function verified(result, ip, scheme = 'http') {
  assert.equal(result.status, 200);
  assert.equal(result.ip, ip);
  assert.equal(result.headers['x-forwarded-for'], ip);
  assert.equal(result.headers['x-real-ip'], ip);
  for (const name of ['cf-connecting-ip', 'cf-connecting-ipv6', 'true-client-ip', 'forwarded', 'x-forwarded-host']) {
    assert.equal(result.headers[name], undefined, name + ' must be stripped');
  }
  assert.equal(result.headers['x-forwarded-proto'], scheme);
}
before(async () => {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await request({ host: '192.0.2.3', port: 8081 });
      if (response.status === 200) return;
    } catch {}
    await delay(100);
  }
  throw new Error('Isolated proxies did not become ready');
});

test('direct untrusted requests cannot spoof any IP header on any internal route', async () => {
  for (const path of ['/', '/api/links.json', '/api/users/alice.json', '/cable', '/e621-media']) {
    verified(await request({ path, headers: forged }), '192.0.2.6');
  }
  verified(await request({ host: 'fd00:192:2::4', localAddress: 'fd00:192:2::6', headers: forged }), 'fd00:192:2::6');
});

test('Traefik strips spoofed forwarding headers from non-Cloudflare peers', async () => {
  verified(await request({ host: '192.0.2.3', port: 8081, headers: forged }), '192.0.2.6');
});

test('Cloudflare IPv4 peers preserve the visitor address directly and through Traefik', async () => {
  for (const [host, port] of [
    ['173.245.48.4', 8080],
    ['173.245.48.3', 8081],
  ]) {
    for (const path of ['/', '/api/links.json', '/api/users/alice.json', '/cable']) {
      verified(
        await request({
          host,
          port,
          localAddress: '173.245.48.7',
          path,
          headers: {
            ...forged,
            'x-forwarded-for': '198.51.100.99, 198.51.100.77',
          },
        }),
        '198.51.100.77',
        'https',
      );
    }
  }
});

test('Cloudflare IPv6 peers and IPv6 visitors work through both ingress paths', async () => {
  for (const [host, port] of [
    ['2606:4700:ffff::4', 8080],
    ['2606:4700:ffff::3', 8081],
  ]) {
    verified(
      await request({
        host,
        port,
        localAddress: '2606:4700:ffff::7',
        headers: {
          ...forged,
          'x-forwarded-for': '198.51.100.99, 2001:db8::77',
        },
      }),
      '2001:db8::77',
      'https',
    );
  }
});

test('missing or malformed Cloudflare chains fall back to a verified peer and cannot select the spoof', async () => {
  for (const value of [undefined, 'invalid', '198.51.100.99, invalid']) {
    const headers = { 'cf-connecting-ip': '198.51.100.99' };
    if (value !== undefined) headers['x-forwarded-for'] = value;
    verified(await request({ host: '173.245.48.4', localAddress: '173.245.48.7', headers }), '173.245.48.7');
    verified(
      await request({ host: '173.245.48.3', port: 8081, localAddress: '173.245.48.7', headers }),
      '173.245.48.7',
    );
  }
});

test('Nginx preserves the sanitized client IP during a WebSocket upgrade', async () => {
  const result = await request({
    host: '173.245.48.3',
    port: 8081,
    localAddress: '173.245.48.7',
    path: '/cable',
    headers: {
      ...forged,
      'x-forwarded-for': '198.51.100.99, 2001:db8::77',
      connection: 'Upgrade',
      upgrade: 'websocket',
    },
  });
  assert.equal(result.status, 101);
  assert.equal(result.headers['x-test-ip'], '2001:db8::77');
});
