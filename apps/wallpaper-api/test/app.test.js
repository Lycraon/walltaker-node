import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApiServer } from '../src/app.js';
import { createHmac } from 'node:crypto';
import { createInternalHandler } from '../src/internal.js';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/rails.json', import.meta.url)));

async function setup(t, options = {}) {
  const reports = [];
  const queries = [];
  const server = createApiServer({
    ...fixture,
    logger: { warn() {}, error() {} },
    repository: {
      find: async (id) => (id === String(fixture.row.id) ? fixture.row : null),
      list: async (query) => {
        queries.push(query);
        return [fixture.row];
      },
      health: async () => {},
    },
    store: {
      connected: async () => new Set(),
      onlineIds: async () => ['12'],
      limit: async () => 0,
      health: async () => {},
    },
    reportPresence: async (...args) => {
      reports.push(args);
    },
    ...options,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return { base: `http://127.0.0.1:${server.address().port}`, reports, queries };
}

test('returns the legacy detail response and records client presence', async (t) => {
  const { base, reports } = await setup(t);
  const response = await fetch(`${base}/api/links/${fixture.row.id}.json`, { headers: { joihow: 'CustomClient/1' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), fixture.detail);
  assert.equal(reports[0][0], fixture.row.id);
  assert.equal(reports[0][1].joihow, 'CustomClient/1');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('listing treats online parameter presence as true and does not record a heartbeat', async (t) => {
  const { base, reports, queries } = await setup(t);
  const response = await fetch(`${base}/api/links.json?online=false`);
  assert.deepEqual(await response.json(), [fixture.listEntry]);
  assert.equal(queries[0].onlyOnline, true);
  assert.deepEqual(queries[0].onlineIds, ['12']);
  assert.equal(reports.length, 0);
});

test('widget and HEAD polling preserve heartbeat behavior', async (t) => {
  const { base, reports } = await setup(t);
  assert.deepEqual(await (await fetch(`${base}/api/links/${fixture.row.id}/widget.json`)).json(), fixture.widget);
  const head = await fetch(`${base}/api/links/${fixture.row.id}.json`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(reports.length, 2);
});

test('missing links, writes, and preflight do not cause a heartbeat', async (t) => {
  const { base, reports } = await setup(t);
  const missing = await fetch(`${base}/api/links/1.json`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { message: 'This link does not exist.' });
  assert.equal((await fetch(`${base}/api/links/1.json`, { method: 'POST' })).status, 405);
  const preflight = await fetch(`${base}/api/links/1.json`, { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.equal(reports.length, 0);
});

test('presence failure does not turn a valid wallpaper into a 404', async (t) => {
  const { base } = await setup(t, {
    reportPresence: async () => {
      throw new Error('unavailable');
    },
  });
  assert.equal((await fetch(`${base}/api/links/${fixture.row.id}.json`)).status, 200);
});

test('rate limiting stops the read before presence is recorded', async (t) => {
  const { base, reports } = await setup(t, { store: { limit: async () => 7 } });
  const response = await fetch(`${base}/api/links/${fixture.row.id}.json`);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '7');
  assert.equal(reports.length, 0);
});

test('database failures return a generic 503 instead of a missing-link response', async (t) => {
  const { base } = await setup(t, {
    repository: {
      find: async () => {
        throw new Error('database credentials');
      },
    },
  });
  const response = await fetch(`${base}/api/links/1.json`);
  assert.equal(response.status, 503);
  assert.equal((await response.text()).includes('credentials'), false);
});

test('removed internal Blazer endpoints return 404 with former credentials and administrator actors', async (t) => {
  const { base } = await setup(t, {
    internalHandler: createInternalHandler({
      secretKeyBase: fixture.secretKeyBase,
      writeWallpaper() {
        assert.fail('removed endpoint reached wallpaper writer');
      },
    }),
  });
  for (const operation of [
    '',
    'home',
    'query',
    'query-save',
    'query-delete',
    'run',
    'cancel',
    'refresh',
    'schema',
    'checks',
    'check',
    'check-save',
    'check-delete',
    'check-run',
    'dashboard',
    'dashboard-save',
    'dashboard-delete',
  ]) {
    for (const namespace of ['walltaker:blazer:commands:v1', 'walltaker:wallpaper-api:commands:v1', null]) {
      const headers = { 'content-type': 'application/json' };
      if (namespace)
        headers.authorization =
          'Bearer ' + createHmac('sha256', fixture.secretKeyBase).update(namespace).digest('hex');
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
        const response = await fetch(base + '/_internal/blazer' + (operation ? '/' + operation : ''), {
          method,
          headers,
          ...(['GET', 'HEAD'].includes(method)
            ? {}
            : { body: JSON.stringify({ actor_id: 7, admin: true, statement: 'SELECT 1' }) }),
        });
        assert.equal(response.status, 404, method + ' ' + operation);
      }
    }
  }
  assert.equal((await fetch(base + '/up')).status, 200);
});

test('direct API callers cannot choose a rate-limit or ban address using forwarding headers', async (t) => {
  const limits = [], bans = [];
  const { base } = await setup(t, {
    store: { limit: async (ip) => { limits.push(ip); return 1; } },
    isBanned: async (cookie, ip) => { bans.push(ip); return false; },
  });
  for (const value of ['198.51.100.8', 'malformed', '198.51.100.8, 104.16.0.1']) {
    const response = await fetch(base + '/api/links.json', { headers: {
      'x-forwarded-for': value, 'cf-connecting-ip': '198.51.100.9', 'x-real-ip': '198.51.100.10',
    } });
    assert.equal(response.status, 429);
  }
  assert.deepEqual(limits, ['127.0.0.1', '127.0.0.1', '127.0.0.1']);
  assert.deepEqual(bans, limits);
});

test('trusted router addresses reach API bans, rate limits and error logs consistently', async (t) => {
  const limits = [], bans = [], logs = [];
  const { base } = await setup(t, {
    trustedProxyCidrs: ['127.0.0.1/32'],
    store: { limit: async (ip) => { limits.push(ip); throw Error('store unavailable'); } },
    isBanned: async (cookie, ip) => { bans.push(ip); return ip === '198.51.100.99'; },
    logger: { error: (line) => logs.push(JSON.parse(line)) },
  });
  for (const ip of ['198.51.100.8', '2001:0DB8:0:0::8', '::ffff:c633:6408']) {
    assert.equal((await fetch(base + '/api/links.json', { headers: { 'x-forwarded-for': ip } })).status, 503);
  }
  assert.deepEqual(limits, ['198.51.100.8', '2001:db8::8', '198.51.100.8']);
  assert.deepEqual(bans, limits);
  assert.deepEqual(logs.map((entry) => entry.ip), limits);
  assert.equal((await fetch(base + '/api/links.json', { headers: { 'x-forwarded-for': '198.51.100.99' } })).status, 403);
  for (const ip of ['bad', '198.51.100.8, 104.16.0.1', '[2001:db8::8]', '']) {
    assert.equal((await fetch(base + '/api/links.json', { headers: { 'x-forwarded-for': ip } })).status, 400);
  }
  assert.equal(limits.length, 3);
});
