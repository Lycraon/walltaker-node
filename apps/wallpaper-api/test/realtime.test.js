import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac, pbkdf2Sync } from 'node:crypto';
import { createRealtimeRpc, createStreamVerifier, createRealtimeHandler, rpcToken } from '../src/realtime-rpc.js';
import { createApiServer } from '../src/app.js';
import { clientIdentity, headerIdentity } from '../src/realtime-presence.js';

const secret = 'test-secret';
const baseUrl = 'https://example.test';
const signed = (stream) => {
  const data = Buffer.from(JSON.stringify(stream)).toString('base64');
  const key = pbkdf2Sync(secret, 'turbo/signed_stream_verifier_key', 1000, 64, 'sha256');
  return `${data}--${createHmac('sha256', key).update(data).digest('hex')}`;
};
function fixture({ keyRequired = false } = {}) {
  const calls = [];
  const row = { id: '1', user_id: '7' };
  const repository = {
    connectionPolicy: async () => ({ required: keyRequired, version: '1' }),
    findIdentifier: async (id) => (['1', 'slug'].includes(id) ? row : null),
    find: async () => row,
  };
  const presence = Object.fromEntries(
    ['join', 'leave', 'view', 'announce', 'heartbeat'].map((name) => [
      name,
      async (...args) => {
        calls.push([name, ...args]);
        return true;
      },
    ]),
  );
  const rawRpc = createRealtimeRpc({
    repository,
    presence,
    publisher: { linkPayload: async () => ({ success: true, id: 1, online: true }) },
    readUser: async ({ username, viewerId }) =>
      username === 'missing' ? null : { username, authenticated: !!viewerId, self: viewerId === 7, friend: false },
    sessionViewer: async (headers) => (headers.cookie ? 7 : null),
    authenticateKey: async (key) => {
      calls.push(['authenticate', key]);
      return key === 'valid' ? 7 : key === 'other-user' ? 8 : null;
    },
    secretKeyBase: secret,
    baseUrl,
  });
  // Emulate the gateway's authenticated RPC envelope, including its verified IP.
  const rpc = (method, payload) => rawRpc(method, method === 'connect' ? {
    ...payload, env: { ...payload.env, headers: { 'x-forwarded-for': '198.51.100.24', ...payload.env?.headers } },
  } : payload);
  return { calls, rpc };
}
test('Turbo subscriptions verify Rails-compatible signatures and reject tampering and non-string payloads', () => {
  const verify = createStreamVerifier(secret);
  const token = signed('private-stream:42');
  assert.equal(verify(token), 'private-stream:42');
  assert.equal(verify(token.replace('42', '43') + 'x'), null);
  assert.equal(verify(signed({ arbitrary: 'object' })), null);
  assert.equal(verify('private-stream:42'), null);
});
test('RPC authenticates cookies once, validates origins, and only accepts signed Turbo streams', async () => {
  const { rpc } = fixture();
  const connection = await rpc('connect', { env: { headers: { Cookie: 'signed', Origin: baseUrl } } });
  assert.equal(connection.status, 1);
  assert.equal(connection.env.cstate.node_user, '7');
  assert.equal(
    (await rpc('connect', { env: { headers: { cookie: 'signed', origin: 'https://other.test' } } })).status,
    2,
  );
  assert.equal((await rpc('connect', { env: { headers: { origin: 'chrome-extension://client' } } })).status, 1);
  const identifier = JSON.stringify({
    channel: 'Turbo::StreamsChannel',
    signed_stream_name: signed('notifications:7'),
  });
  const result = await rpc('command', { command: 'subscribe', identifier, env: connection.env });
  assert.deepEqual(result.streams, ['notifications:7']);
  assert.equal(JSON.parse(result.transmissions[0]).type, 'confirm_subscription');
  const bad = await rpc('command', {
    command: 'subscribe',
    identifier: JSON.stringify({ channel: 'Turbo::StreamsChannel', signed_stream_name: 'unsigned' }),
    env: connection.env,
  });
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.transmissions[0]).type, 'reject_subscription');
});
test('LinkChannel aliases, errors, explicit checks, announcement and disconnect preserve client behavior', async () => {
  const { rpc, calls } = fixture();
  const env = (await rpc('connect', { env: { headers: { 'User-Agent': 'Desktop' } } })).env;
  const identifier = JSON.stringify({ channel: 'LinkChannel', link_id: 'slug', client: 'Native client' });
  const subscribed = await rpc('command', { command: 'subscribe', identifier, env });
  assert.deepEqual(subscribed.streams, ['Link::1']);
  assert.equal(JSON.parse(subscribed.transmissions[1]).message.online, true);
  const token = calls.find(([kind]) => kind === 'join')[2];
  assert.equal(calls[0][3], 'Native client');
  await rpc('command', {
    command: 'message',
    identifier,
    data: JSON.stringify({ action: 'check' }),
    env: subscribed.env,
  });
  assert.equal(calls.filter(([kind]) => kind === 'join')[1][2], token);
  await rpc('command', {
    command: 'message',
    identifier,
    data: JSON.stringify({ action: 'announce_client', walltakerClient: 'Updated client' }),
    env: subscribed.env,
  });
  assert.ok(calls.some((call) => call[0] === 'announce' && call[2] === 'Updated client'));
  await rpc('disconnect', { env: subscribed.env });
  assert.ok(calls.some((call) => call[0] === 'leave' && call[2] === token));
  const missing = await rpc('command', {
    command: 'subscribe',
    identifier: JSON.stringify({ channel: 'LinkChannel' }),
    env,
  });
  assert.equal(missing.status, 2);
  const unknown = await rpc('command', {
    command: 'subscribe',
    identifier: JSON.stringify({ channel: 'LinkChannel', id: 999 }),
    env,
  });
  assert.equal(JSON.parse(unknown.transmissions[1]).message.why, 'Link 999 does not exist.');
});
test('watch_user switches audience streams and unwatch stops the previous subscription', async () => {
  const { rpc } = fixture();
  const env = (await rpc('connect', { env: { headers: { cookie: 'signed' } } })).env;
  const identifier = JSON.stringify({ channel: 'LinkChannel', id: 1 });
  const first = await rpc('command', {
    command: 'message',
    identifier,
    env,
    data: JSON.stringify({ action: 'watch_user', username: 'Alice', api_key: 'invalid' }),
  });
  assert.deepEqual(first.streams, ['User::Alice::self']);
  assert.equal(JSON.parse(first.transmissions[0]).message.user.authenticated, true);
  const second = await rpc('command', {
    command: 'message',
    identifier,
    env: first.env,
    data: JSON.stringify({ action: 'watch_user', username: 'Bob' }),
  });
  assert.deepEqual(second.stopped_streams, ['User::Alice::self']);
  const stop = await rpc('command', {
    command: 'message',
    identifier,
    env: second.env,
    data: JSON.stringify({ action: 'unwatch_user' }),
  });
  assert.deepEqual(stop.stopped_streams, ['User::Bob::self']);
  assert.equal(JSON.parse(stop.transmissions[0]).message.watching, false);
});
test('protected links require connection authentication before presence or wallpaper delivery', async () => {
  for (const link of [{ id: 1 }, { link_id: 'slug' }])
    for (const cookie of [undefined, 'signed']) {
      const { rpc, calls } = fixture({ keyRequired: true });
      for (const key of [undefined, '', 'invalid', 'other-user']) {
        const env = (await rpc('connect', { env: { headers: { cookie }, connection_params: { api_key: key } } })).env;
        // A subscription key cannot replace handshake authentication.
        const identifier = JSON.stringify({ channel: 'LinkChannel', ...link, api_key: 'valid' });
        const result = await rpc('command', { command: 'subscribe', identifier, env });
        assert.equal(result.status, 2);
        assert.deepEqual(result.streams, []);
        assert.deepEqual(result.transmissions.map(JSON.parse), [{ identifier, type: 'reject_subscription' }]);
        assert.equal(result.env.cstate.node_links, '{}');
        assert.equal(calls.filter(([kind]) => kind === 'join').length, 0);
      }
      const env = (await rpc('connect', { env: { headers: { cookie }, connection_params: { api_key: 'valid' } } })).env;
      assert.equal(env.cstate.node_api_user, '7');
      assert.doesNotMatch(JSON.stringify(env), /valid/);
      const identifier = JSON.stringify({ channel: 'LinkChannel', ...link });
      const result = await rpc('command', { command: 'subscribe', identifier, env });
      assert.equal(result.status, 1);
      assert.deepEqual(result.streams, ['Link::1']);
      assert.equal(JSON.parse(result.transmissions[0]).type, 'confirm_subscription');
      assert.equal(JSON.parse(result.transmissions[1]).message.id, 1);
      assert.equal(calls.filter(([kind]) => kind === 'join').length, 1);
      await rpc('command', { command: 'unsubscribe', identifier, env: result.env });
      assert.equal(calls.filter(([kind]) => kind === 'leave').length, 1);
    }
});
test('handshake authenticates keys once using URL parameters or native headers and leaves invalid keys anonymous', async () => {
  for (const credentials of [
    { connection_params: { api_key: 'valid' } },
    { headers: { authorization: 'Bearer valid' } },
    { headers: { 'X-API-Key': 'valid' } },
  ]) {
    const { rpc, calls } = fixture({ keyRequired: true });
    const connected = await rpc('connect', { env: credentials });
    assert.equal(connected.status, 1);
    for (const id of [1, 'slug'])
      await rpc('command', {
        command: 'subscribe',
        identifier: JSON.stringify({ channel: 'LinkChannel', id }),
        env: connected.env,
      });
    assert.deepEqual(
      calls.filter(([kind]) => kind === 'authenticate'),
      [['authenticate', 'valid']],
    );
    const watch = await rpc('command', {
      command: 'message',
      identifier: JSON.stringify({ channel: 'LinkChannel', id: 1 }),
      env: connected.env,
      data: JSON.stringify({ action: 'watch_user', username: 'Alice' }),
    });
    assert.equal(JSON.parse(watch.transmissions[0]).message.user.self, true);
  }
  for (const api_key of ['', 'invalid', {}, ['valid']]) {
    const { rpc } = fixture();
    const result = await rpc('connect', { env: { headers: { cookie: 'signed' }, connection_params: { api_key } } });
    assert.equal(result.status, 1);
    assert.equal(result.env.cstate.node_api_user, 'null');
    assert.deepEqual(result.transmissions.map(JSON.parse), [{ type: 'welcome' }]);
  }
});
test('public link subscriptions keep accepting anonymous and other authenticated users', async () => {
  const { rpc } = fixture();
  for (const api_key of [undefined, '', 'invalid', 'valid', 'other-user']) {
    const env = (await rpc('connect', { env: { connection_params: { api_key } } })).env;
    const result = await rpc('command', {
      command: 'subscribe',
      identifier: JSON.stringify({ channel: 'LinkChannel', id: 1 }),
      env,
    });
    assert.equal(result.status, 1);
    assert.deepEqual(result.streams, ['Link::1']);
    if (!api_key || api_key === 'invalid') {
      const watch = await rpc('command', {
        command: 'message',
        identifier: JSON.stringify({ channel: 'LinkChannel', id: 1 }),
        env: result.env,
        data: JSON.stringify({ action: 'watch_user', username: 'Alice' }),
      });
      assert.equal(JSON.parse(watch.transmissions[0]).message.user.authenticated, false);
      assert.deepEqual(watch.streams, ['User::Alice::anonymous']);
    }
  }
});
test('subscription RPC retries reuse presence membership even when the first response was lost', async () => {
  const { rpc, calls } = fixture();
  const env = (await rpc('connect', { env: {} })).env;
  const identifier = JSON.stringify({ channel: 'LinkChannel', id: 1 });
  await rpc('command', { command: 'subscribe', identifier, env });
  await rpc('command', { command: 'subscribe', identifier, env });
  const joins = calls.filter(([kind]) => kind === 'join');
  assert.equal(joins[0][2], joins[1][2]);
});
test('WebPresence permits only the authenticated connection identity and known actions', async () => {
  const { rpc, calls } = fixture();
  const env = (await rpc('connect', { env: { headers: { cookie: 'signed' } } })).env;
  const identifier = JSON.stringify({ channel: 'WebPresenceChannel' });
  await rpc('command', {
    command: 'message',
    identifier,
    env,
    data: JSON.stringify({ action: 'view_link', link_id: 1, user_id: 999 }),
  });
  assert.equal(calls[0][1], 7);
  assert.equal(calls[0][3], '1');
  await rpc('command', {
    command: 'message',
    identifier,
    env,
    data: JSON.stringify({ action: 'destroy', link_id: 1 }),
  });
  assert.equal(calls.length, 1);
  await rpc('command', { command: 'unsubscribe', identifier, env });
  assert.equal(calls[1][3], null);
});
test('RPC endpoint requires private authentication and bounded, valid request bodies', async () => {
  const server = createApiServer({
    repository: {},
    store: {},
    secretKeyBase: secret,
    baseUrl,
    realtimeHandler: createRealtimeHandler({
      secretKeyBase: secret,
      rpc: async () => ({ status: 1 }),
      poll: async () => {},
    }),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/_internal/realtime-rpc/connect`;
  try {
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 403);
    const headers = { authorization: `Bearer ${rpcToken(secret)}` };
    assert.equal((await fetch(url, { method: 'POST', headers, body: '{' })).status, 400);
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: '{}' })).headers.get('x-walltaker-backend'),
      'node-realtime',
    );
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: JSON.stringify({ text: 'x'.repeat(1024 * 1024) }) })).status,
      413,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test('client identity headers retain compatibility and cap database string lengths', () => {
  assert.equal(
    headerIdentity({ 'user-agent': 'Agent', joihow: 'Joi', user_agent: 'Extra', 'wallpaper-engine-client': '1' }),
    'Agent Joi Extra Wallpaper-Engine-Client/1',
  );
  assert.equal(clientIdentity({ userAgent: 'App' }), 'App');
  assert.throws(() => clientIdentity({ client: 'x'.repeat(1000) }), { status: 422 });
  assert.throws(() => clientIdentity({ client: 'hidden\u{e0061}' }), { status: 422 });
  assert.equal(headerIdentity({ 'user-agent': 'x'.repeat(1000) }).length, 255);
});

test('heartbeat renews only socket-owned memberships and viewer identity from authenticated RPC state', async () => {
  const { rpc, calls } = fixture();
  const env = (await rpc('connect', { env: { headers: { cookie: 'signed' } } })).env;
  const identifier = JSON.stringify({ channel: 'LinkChannel', id: 1 });
  const subscribed = await rpc('command', { command: 'subscribe', identifier, env });
  const members = Object.values(JSON.parse(subscribed.env.cstate.node_links));
  await rpc('command', {
    command: 'message',
    identifier,
    env: subscribed.env,
    data: JSON.stringify({ action: 'heartbeat', user_id: 999, links: [{ id: '999', token: 'forged' }] }),
  });
  assert.deepEqual(
    calls.find((call) => call[0] === 'heartbeat'),
    ['heartbeat', members, 7, env.cstate.node_connection],
  );
  const web = JSON.stringify({ channel: 'WebPresenceChannel' });
  await rpc('command', {
    command: 'message',
    identifier: web,
    env: subscribed.env,
    data: JSON.stringify({ action: 'heartbeat' }),
  });
  assert.equal(calls.filter((call) => call[0] === 'heartbeat').length, 2);
});

test('gateway IP is canonicalized before WebSocket authentication, bans and connection limits', async () => {
  const seen = [];
  const rpc = createRealtimeRpc({
    secretKeyBase: secret, baseUrl,
    isBanned: async (cookie, ip) => { seen.push(['ban', ip]); return ip === '198.51.100.99'; },
    limitConnection: async (kind, ip) => { seen.push(['limit', ip]); },
    sessionViewer: async (headers) => { seen.push(['auth', headers['x-forwarded-for']]); return null; },
  });
  const result = await rpc('connect', { env: { headers: { 'x-forwarded-for': '2001:0DB8:0:0::77' } } });
  assert.equal(result.status, 1);
  assert.equal(result.env.cstate.node_client_ip, '2001:db8::77');
  assert.deepEqual(seen, [['ban', '2001:db8::77'], ['limit', '2001:db8::77'], ['auth', '2001:db8::77']]);
  seen.length = 0;
  assert.equal((await rpc('connect', { env: { headers: { 'x-forwarded-for': '198.51.100.99' } } })).status, 2);
  assert.deepEqual(seen, [['ban', '198.51.100.99']]);
  seen.length = 0;
  for (const value of [undefined, '', 'bad', '198.51.100.1, 104.16.0.1']) {
    assert.equal((await rpc('connect', { env: { headers: { 'x-forwarded-for': value } } })).status, 2);
  }
  assert.equal(seen.length, 0);
});
