import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBrowserHandler, browserToken } from '../src/browser-handler.js';
import { createBrowserData } from '../src/browser-data.js';
test('browser RPC requires distinct private authorization, bounds input, preserves cookie proof and refuses malformed input', async () => {
  const calls = [],
    secret = 'test',
    handler = createBrowserHandler({
      secretKeyBase: secret,
      sessions: {
        request: async (...args) => {
          calls.push(args);
          return { user: null };
        },
      },
      data: async () => ({ graph: {} }),
    });
  const server = http.createServer((req, res) => handler(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/_internal/browser/login`;
  const headers = {
    authorization: 'Bearer ' + browserToken(secret),
    'content-type': 'application/json',
    cookie: 'walltaker_session=proof',
  };
  try {
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await fetch(url, { headers })).status, 405);
    assert.equal((await fetch(url, { method: 'POST', headers, body: '{' })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', headers, body: '[]' })).status, 400);
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: '{}' })).status,
      415,
    );
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: JSON.stringify({ large: 'x'.repeat(1048576) }) })).status,
      413,
    );
    const result = await fetch(url, { method: 'POST', headers, body: '{"identifier":"Alice"}' });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('x-walltaker-backend'), 'node-browser');
    assert.deepEqual(calls, [['login', { identifier: 'Alice' }, 'walltaker_session=proof']]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('context reuses its resolved identity while transitions resolve the new cookie and later requests stay fresh', async (t) => {
  let current = { user: { id: '42', username: 'Alice' }, surrender: null }, resolutions = 0, connections = 0;
  const sql = [];
  const sessions = {
    async request(op) {
      if (op === 'login') return { user: { id: '43', username: 'Bob' }, cookies: [{ name: 'walltaker_session', value: 'new-proof' }] };
      return current;
    },
    async resolve(cookie) {
      resolutions++;
      assert.equal(cookie, 'walltaker_session=new-proof');
      return { user: { id: '43', username: 'Bob' }, surrender: null };
    },
  };
  const pool = { async connect() {
    connections++;
    return { async query(query) { sql.push(query); return { rows: [] }; }, release() {} };
  } };
  const handler = createBrowserHandler({ secretKeyBase: 'test', sessions, data: createBrowserData({ pool, sessions }) });
  const server = http.createServer((req, res) => handler(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = async (operation, input = {}) => (await fetch(`http://127.0.0.1:${server.address().port}/_internal/browser/${operation}`, {
    method: 'POST', headers: { authorization: 'Bearer ' + browserToken('test'), 'content-type': 'application/json', cookie: 'old-proof' },
    body: JSON.stringify(input),
  })).json();
  const first = await request('context', { context: { user: { id: '999' } } });
  assert.equal(first.graph.users[0].id, '42');
  assert.equal(resolutions, 0);
  assert.equal(sql.length, 4, 'BEGIN, surrender status, memberships and COMMIT only');
  assert.ok(sql.every((query) => !/past_links|profiles|wallpaper_clients|leashes/.test(query)));
  const transition = await request('login');
  assert.equal(transition.graph.users[0].id, '43');
  assert.equal(resolutions, 1);
  current = { user: null, clear_session: true };
  const revoked = await request('context');
  assert.deepEqual(revoked.graph.users, []);
  assert.equal(revoked.clear_session, true);
  assert.equal(connections, 2, 'Anonymous context does not acquire a database connection');
  assert.equal(resolutions, 1);
});
