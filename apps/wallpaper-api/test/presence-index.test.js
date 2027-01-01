import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from 'redis';
import { createRedisStore } from '../src/redis.js';
import { createRealtimePresence } from '../src/realtime-presence.js';
import { ONLINE_LINKS, PRESENCE_TTL, presenceKey } from '../src/presence-leases.js';

test('online index preserves leases and avoids repeated keyspace scans', { skip: !process.env.TEST_REDIS_URL }, async (t) => {
  const url = new URL(process.env.TEST_REDIS_URL);
  url.pathname = '/15';
  const redis = createClient({ url: url.href });
  await redis.connect();
  let clock = Date.now(), scans = 0;
  const tracked = {
    eval: (...args) => redis.eval(...args),
    async *scanIterator(options) {
      scans++;
      yield* redis.scanIterator(options);
    },
  };
  const pool = { async query() { return { rows: [{ id: '1', username: 'Alice' }] }; } };
  const presence = createRealtimePresence({ pool, redis, queue: { enqueue: async () => {} }, now: () => clock });
  const store = createRedisStore(tracked, { now: () => clock });
  try {
    await redis.flushDb();
    await t.test('startup backfills existing leases once, including concurrent initialization', async () => {
      await redis.zAdd(presenceKey('1'), { score: clock / 1000, value: 'pre-upgrade' });
      await redis.zAdd(presenceKey('2'), { score: clock / 1000 - PRESENCE_TTL, value: 'expired' });
      await Promise.all([store.initializePresenceIndex(), store.initializePresenceIndex(), store.onlineIds()]);
      assert.deepEqual(await store.onlineIds(), ['1']);
      assert.equal(scans, 1);
      assert.equal(Number(await redis.zScore(ONLINE_LINKS, '1')), clock / 1000 + PRESENCE_TTL);
      assert.equal(await redis.zScore(ONLINE_LINKS, '2'), null);
      await redis.del(presenceKey('1'));
      assert.deepEqual(await store.onlineIds(), []);
      assert.equal(await redis.zScore(ONLINE_LINKS, '1'), null);
    });
    await t.test('a new join is discoverable without another scan and concurrent clients remain independent', async () => {
      await Promise.all([presence.join('1', 'first', 'App'), presence.join('1', 'second', 'App')]);
      assert.deepEqual(await store.onlineIds(), ['1']);
      await presence.leave('1', 'first');
      assert.deepEqual(await store.onlineIds(), ['1']);
      await presence.leave('1', 'second');
      assert.deepEqual(await store.onlineIds(), []);
      assert.equal(await redis.zScore(ONLINE_LINKS, '1'), null);
      assert.equal(scans, 1);
    });
    await t.test('disconnecting the newest client restores the older deadline and crashes expire exactly on time', async () => {
      const started = clock;
      await presence.join('1', 'old', 'App');
      clock += 100000;
      await presence.join('1', 'new', 'App');
      assert.equal(Number(await redis.zScore(ONLINE_LINKS, '1')), clock / 1000 + PRESENCE_TTL);
      await presence.leave('1', 'new');
      assert.equal(Number(await redis.zScore(ONLINE_LINKS, '1')), started / 1000 + PRESENCE_TTL);
      clock = started + PRESENCE_TTL * 1000 - 1;
      assert.deepEqual(await store.onlineIds(), ['1']);
      clock++;
      assert.deepEqual(await store.onlineIds(), []);
      assert.deepEqual(await store.connected(['1']), new Set());
    });
    await t.test('heartbeats renew the index without extending other clients leases', async () => {
      await presence.join('1', 'stale', 'App');
      await presence.join('1', 'live', 'App');
      clock += 240000;
      await presence.heartbeat([{ id: '1', token: 'live' }], null, 'socket');
      clock += 120000;
      assert.deepEqual(await store.onlineIds(), ['1']);
      assert.equal(await redis.zCard(presenceKey('1')), 1);
      assert.equal(await redis.zScore(presenceKey('1'), 'stale'), null);
      clock += 180000;
      assert.deepEqual(await store.onlineIds(), []);
      assert.equal(scans, 1);
    });
    await t.test('failed or inactive-owner joins and heartbeats remove their index entries', async () => {
      const inactive = createRealtimePresence({ pool: { query: async () => ({ rows: [] }) }, redis,
        queue: { enqueue: async () => {} }, now: () => clock });
      assert.equal(await inactive.join('3', 'invalid', 'App'), false);
      await inactive.heartbeat([{ id: '3', token: 'invalid' }], null, 'socket');
      const broken = createRealtimePresence({ pool: { query: async () => { throw Error('database unavailable'); } },
        redis, queue: { enqueue: async () => {} }, now: () => clock });
      await assert.rejects(broken.join('4', 'failed', 'App'));
      assert.deepEqual(await store.onlineIds(), []);
      assert.equal(await redis.zScore(ONLINE_LINKS, '3'), null);
      assert.equal(await redis.zScore(ONLINE_LINKS, '4'), null);
    });
    await t.test('failed startup backfills can be retried', async () => {
      let fail = true;
      const retrying = createRedisStore({ ...tracked, async *scanIterator(options) {
        if (fail) throw Error('redis unavailable');
        yield* tracked.scanIterator(options);
      } }, { now: () => clock });
      await assert.rejects(retrying.initializePresenceIndex());
      fail = false;
      await redis.zAdd(presenceKey('5'), { score: clock / 1000, value: 'pre-upgrade' });
      assert.deepEqual(await retrying.onlineIds(), ['5']);
    });
  } finally {
    await redis.flushDb();
    await redis.close();
  }
});
