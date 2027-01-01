import assert from 'node:assert/strict';
import test from 'node:test';
import { userStatus } from '../../../app/javascript/modules/user_status.js';

function fixture(t) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url) => new Promise((resolve, reject) => calls.push({ url, resolve, reject })));
  const document = new EventTarget();
  const ok = (value) => ({ ok: true, json: async () => value });
  return { calls, document, ok };
}

test('concurrent mentions share only a pending request; subsequent lookups remain fresh', async (t) => {
  const { calls, document, ok } = fixture(t);
  const first = userStatus('Bob', document);
  const second = userStatus('Bob', document);
  assert.equal(first, second);
  assert.equal(calls.length, 1);
  calls[0].resolve(ok({ online: true }));
  assert.deepEqual(await second, { online: true });
  const later = userStatus('Bob', document);
  assert.equal(calls.length, 2);
  calls[1].resolve(ok({ online: false }));
  assert.deepEqual(await later, { online: false });
});

test('different documents and usernames retain independent lookups with encoded URLs', async (t) => {
  const { calls, document, ok } = fixture(t);
  const results = [
    userStatus('Bob', document),
    userStatus('Alice/?', document),
    userStatus('Bob', new EventTarget()),
  ];
  assert.equal(calls.length, 3);
  assert.equal(calls[1].url, '/api/users/Alice%2F%3F.json');
  calls.forEach((call) => call.resolve(ok({})));
  await Promise.all(results);
});

test('HTTP and network failures release shared requests so later mentions can retry', async (t) => {
  const { calls, document, ok } = fixture(t);
  const failed = userStatus('Bob', document);
  const shared = userStatus('Bob', document);
  calls[0].resolve({ ok: false });
  await assert.rejects(failed, /unavailable/);
  await assert.rejects(shared, /unavailable/);
  const retry = userStatus('Bob', document);
  calls[1].reject(new Error('Network failure'));
  await assert.rejects(retry, /Network failure/);
  const recovered = userStatus('Bob', document);
  calls[2].resolve(ok({ online: true }));
  assert.deepEqual(await recovered, { online: true });
});

test('Turbo navigation clears pending lookups and old completions cannot remove new requests', async (t) => {
  const { calls, document, ok } = fixture(t);
  const old = userStatus('Bob', document);
  document.dispatchEvent(new Event('turbo:before-render'));
  const fresh = userStatus('Bob', document);
  assert.notEqual(fresh, old);
  calls[0].resolve(ok({ flair: 'Old identity' }));
  await old;
  assert.equal(userStatus('Bob', document), fresh);
  assert.equal(calls.length, 2);
  calls[1].resolve(ok({ flair: 'Current identity' }));
  assert.deepEqual(await fresh, { flair: 'Current identity' });
});
