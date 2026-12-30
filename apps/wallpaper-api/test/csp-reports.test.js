import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createClient } from 'redis';
import { readFileSync } from 'node:fs';
import { createCspStorage } from '../src/csp-reports.js';
import { createModeration } from '../src/moderation.js';
import { normalizeCspReports } from '../../shared/csp-report.mjs';

const base = 'https://walltaker.test';
const record = () =>
  normalizeCspReports(
    {
      'csp-report': {
        'document-uri': base + '/users/Alice?token=SECRET',
        'effective-directive': 'script-src-attr',
        'blocked-uri': 'inline',
      },
    },
    base,
    'abcdef1234567',
  )[0];
const input = () => ({ reports: [record()], client_key: 'a'.repeat(64) });
const redis = { eval: async () => 1, get: async () => null, incrBy: async () => 1, expire: async () => true };

test('shared collection limits stop writes before acquiring a database connection', async () => {
  let dropped = 0;
  const storage = createCspStorage({
    baseUrl: base,
    pool: {
      connect() {
        assert.fail('rate-limited request reached database');
      },
    },
    redis: {
      ...redis,
      eval: async () => 0,
      incrBy: async (key, n) => {
        dropped += n;
      },
    },
  });
  assert.equal((await storage.collect(input())).limited, true);
  assert.equal(dropped, 1);
  await assert.rejects(storage.collect({ ...input(), client_key: 'bad' }), { status: 400 });
});

test('CSP report reads use the existing administrator and delegation checks', async () => {
  for (const delegated of [false, true]) {
    const queries = [];
    const client = {
      query: async (sql) => {
        queries.push(sql);
        if (sql.startsWith('SELECT id,username'))
          return { rows: [{ id: 7, username: 'Ordinary', admin: false }] };
        return { rows: [] };
      },
      release() {},
    };
    const manage = createModeration({
      pool: { connect: async () => client },
      redis,
      baseUrl: base,
      secretKeyBase: 'test',
    });
    await assert.rejects(manage('csp-reports', { actor_id: 7, ...(delegated ? { surrender_id: 1 } : {}) }), {
      status: 403,
    });
    assert.ok(!queries.some((sql) => sql.includes('node_csp_reports')));
  }
});

test(
  'PostgreSQL persists aggregates, serializes capacity admission, and does not grant deletion',
  { skip: !process.env.TEST_CSP_DATABASE_URL },
  async (t) => {
    const admin = new pg.Pool({ connectionString: process.env.TEST_CSP_DATABASE_URL });
    t.after(() => admin.end());
    await admin.query(
      readFileSync(
        new URL('../../../db/migrations/20261230000000_add_csp_reporting.sql', import.meta.url),
        'utf8',
      ),
    );
    await admin.query(
      "CREATE ROLE csp_report_test LOGIN PASSWORD 'test-only'; GRANT USAGE ON SCHEMA public TO csp_report_test; GRANT SELECT,INSERT,UPDATE ON node_csp_reports TO csp_report_test; GRANT SELECT,UPDATE ON node_csp_report_state TO csp_report_test",
    );
    const url = new URL(process.env.TEST_CSP_DATABASE_URL);
    url.username = 'csp_report_test';
    url.password = 'test-only';
    const pool = new pg.Pool({ connectionString: url.href, max: 4 });
    t.after(() => pool.end());
    const storage = createCspStorage({ pool, redis, baseUrl: base });
    await Promise.all([storage.collect(input()), storage.collect(input()), storage.collect(input())]);
    let rows = (await admin.query('SELECT * FROM node_csp_reports')).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].occurrences, '3');
    assert.equal(rows[0].page_path, '/users/Alice');
    assert.ok(!JSON.stringify(rows).includes('SECRET'));
    assert.equal((await admin.query('SELECT groups FROM node_csp_report_state')).rows[0].groups, 1);
    await assert.rejects(pool.query('DELETE FROM node_csp_reports'), { code: '42501' });
    await admin.query('UPDATE node_csp_report_state SET groups=20000');
    const distinct = { ...record(), directive: 'object-src' };
    await storage.collect({ ...input(), reports: [distinct] });
    assert.equal((await admin.query('SELECT count(*) FROM node_csp_reports')).rows[0].count, '1');
    assert.equal(
      (await admin.query('SELECT capacity_dropped FROM node_csp_report_state')).rows[0].capacity_dropped,
      '1',
    );
    await storage.collect(input());
    assert.equal((await admin.query('SELECT occurrences FROM node_csp_reports')).rows[0].occurrences, '4');
    const c = await pool.connect();
    try {
      const list = await storage.list(c, { filter: 'security', page: 999 });
      assert.equal(list.records.length, 1);
      assert.equal(list.page, 1);
      assert.equal(list.capacity, 20000);
    } finally {
      c.release();
    }
    if (process.env.TEST_REDIS_URL) {
      const client = createClient({ url: process.env.TEST_REDIS_URL });
      await client.connect();
      try {
        const distributed = createCspStorage({ pool, redis: client, baseUrl: base });
        for (let i = 0; i < 60; i++) assert.equal((await distributed.collect(input())).accepted, 1);
        assert.equal((await distributed.collect(input())).limited, true);
        const c = await pool.connect();
        try {
          assert.equal((await distributed.list(c, {})).rate_dropped_today, 1);
        } finally {
          c.release();
        }
      } finally {
        await client.quit();
      }
    }
  },
);
