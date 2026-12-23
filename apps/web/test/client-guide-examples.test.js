import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { parseDocument, DomUtils } from 'htmlparser2';
import { client_guide } from '../src/templates/help.js';

// Test the code actually copied from the rendered guide, including HTML escaping.
const render = () => String(client_guide({ baseUrl: 'https://example.test', asset: (name) => '/assets/' + name }));
const example = (language) =>
  DomUtils.textContent(
    DomUtils.findOne(
      (node) => node.name === 'code' && node.attribs.class === 'language-' + language,
      parseDocument(render()).children,
    ),
  );
const tick = () => new Promise((resolve) => setImmediate(resolve));
function javascriptClient(apply) {
  const timers = [],
    actions = [];
  let callbacks;
  const subscription = { perform: (name, data) => actions.push({ name, data }) };
  const context = createContext({
    createConsumer: (url) => {
      assert.equal(url, 'wss://example.test/cable');
      return {
        subscriptions: {
          create: (params, handlers) => {
            assert.equal(params.channel, 'LinkChannel');
            callbacks = handlers;
            return subscription;
          },
        },
      };
    },
    apply,
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (callback) => timers.push(callback),
  });
  runInContext(example('javascript').replace(/^import .*;\n/m, '') + '\nsetWallpaper = apply;', context);
  return {
    receive: (link) => callbacks.received(link),
    state: () => runInContext('currentPostUrl', context),
    timers,
    actions,
    watch: () => runInContext('watchUser("apple", "owner-key")', context),
    reconnect: () => callbacks.connected.call(subscription),
  };
}

test('JavaScript guide retries the backup, deduplicates by primary URL and restores user watches', async () => {
  const calls = [],
    client = javascriptClient(async (url) => {
      calls.push(url);
      if (url === 'original') throw Error('CDN rejected download');
    });
  client.receive({ success: true, post_url: 'original', post_url_backup: 'backup' });
  await tick();
  assert.deepEqual(calls, ['original', 'backup']);
  assert.equal(client.state(), 'original');
  client.receive({ success: true, post_url: 'original', post_url_backup: 'backup', online: true });
  client.receive({ type: 'user', success: true, user: { username: 'apple' } });
  await tick();
  assert.deepEqual(calls, ['original', 'backup']);
  client.watch();
  client.reconnect();
  assert.deepEqual(
    client.actions.map((action) => action.name),
    ['watch_user', 'watch_user'],
  );
  assert.equal(client.actions[1].data.username, 'apple');
});

test('JavaScript guide retries without a new update and records success only after application', async () => {
  const calls = [];
  let failing = true;
  const client = javascriptClient(async (url) => {
    calls.push(url);
    if (failing) throw Error('Application failed');
  });
  client.receive({ success: true, post_url: 'original', post_url_backup: 'backup' });
  await tick();
  assert.equal(client.state(), null);
  assert.deepEqual(calls, ['original', 'backup']);
  assert.equal(client.timers.length, 1);
  failing = false;
  client.timers.shift()();
  await tick();
  assert.equal(client.state(), 'original');
  assert.deepEqual(calls, ['original', 'backup', 'original']);
});

test('JavaScript guide serializes slow applications and uses the newest queued wallpaper', async () => {
  const calls = [];
  let finish;
  const client = javascriptClient((url) => {
    calls.push(url);
    return url === 'first'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve();
  });
  client.receive({ success: true, post_url: 'first' });
  client.receive({ success: true, post_url: 'second' });
  client.receive({ success: true, post_url: 'third' });
  assert.equal(client.state(), null);
  assert.deepEqual(calls, ['first']);
  finish();
  await tick();
  assert.equal(client.state(), 'third');
  assert.deepEqual(calls, ['first', 'third']);
  client.receive({ success: true, post_url: null });
  client.receive({ success: true, post_url: 'third' });
  await tick();
  assert.deepEqual(calls, ['first', 'third', 'third']);
});

test(
  'Python guide handles pings, retry/fallback, live updates and reconnects',
  { skip: !process.env.WALLTAKER_GUIDE_PYTHON },
  async (t) => {
    const { checkNativeGuide } = await import('./client-guide-native-helper.js');
    await checkNativeGuide(t, 'python', example('python'));
  },
);

test(
  'C++ guide compiles and handles pings, retry/fallback, live updates and reconnects',
  { skip: !process.env.WALLTAKER_GUIDE_CPP_INCLUDE },
  async (t) => {
    const { checkNativeGuide } = await import('./client-guide-native-helper.js');
    await checkNativeGuide(t, 'cpp', example('cpp'));
  },
);
