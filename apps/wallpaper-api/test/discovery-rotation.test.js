import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from 'redis';
import { createDiscoveryRotation } from '../src/discovery-rotation.js';

test('recommendation cycles share history, serialize simultaneous choices, and restart after exhaustion',
  { skip: !process.env.TEST_REDIS_URL }, async () => {
    const redis = createClient({ url: process.env.TEST_REDIS_URL });
    await redis.connect();
    const identity = 'test:rotation';
    const key = 'node:discovery:similar:v1:' + identity;
    try {
      await redis.del(key);
      const first = createDiscoveryRotation(redis), second = createDiscoveryRotation(redis);
      const choices = await Promise.all([
        first.choose(identity, '1', ['2', '3', '4']),
        second.choose(identity, '1', ['2', '3', '4']),
        first.choose(identity, '1', ['2', '3', '4']),
      ]);
      assert.deepEqual(new Set(choices), new Set(['2', '3', '4']));
      assert.equal(await second.choose(identity, '4', ['1', '2', '3']), '1');
      assert.equal(await first.choose(identity, '1', ['2', '3', '4']), '2');
      assert.equal(await redis.sCard(key), 3);
      assert.ok((await redis.ttl(key)) > 0 && (await redis.ttl(key)) <= 86400);
      assert.equal(await second.choose(identity, '9', ['9']), '9');
    } finally {
      await redis.del(key);
      await redis.close();
    }
  });
