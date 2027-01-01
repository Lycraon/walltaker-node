import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import pg from 'pg';
import { createE621TagCatalog, parseTagExports } from '../src/e621-tag-catalog.js';
import { createBlacklistAliases } from '../src/e621-blacklist.js';
import { readRepositoryFile } from './repository-files.js';

const userAgent = 'Walltaker-Tag-Catalog-Test (https://github.com/Lycraon/walltaker-node)';
function exportsFor(tags, aliases = 'id,antecedent_name,consequent_name,status,reason\n1,old_fox,fox,active,"a comma, and a\nsecond line"\n2,pending_name,fox,pending,no\n') {
  return [['tags', tags], ['tag_aliases', aliases]].map(([name, csv]) => {
    const data = gzipSync(csv);
    return { name, data, file_name: name + '.csv.gz', file_size: data.length,
      checksum: createHash('sha256').update(data).digest('hex'), updated_at: new Date(Date.now() - 60000).toISOString(),
      url: 'https://static1.e621.net/data/db_export/' + name + '.csv.gz' };
  });
}
const source = () => exportsFor('id,name,category,post_count\n1,fox,0,500\n2,zero_post_tag,0,0\n3,"comma,tag",0,0\n4,"quote""tag",0,0\n');
function transport(files) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    assert.equal(options.headers['user-agent'], userAgent);
    assert.equal(options.redirect, 'error');
    if (url === 'https://e621.net/db_exports.json') return Response.json(files.map(({ data, ...file }) => file));
    const file = files.find(file => file.url === url);
    assert.ok(file, url);
    // Deliberately split CSV/gzip data across tiny network chunks.
    let position = 0;
    return new Response(new ReadableStream({ pull(controller) {
      if (position === file.data.length) return controller.close();
      controller.enqueue(file.data.subarray(position, position += Math.min(7, file.data.length - position)));
    } }));
  };
  return { calls, fetchImpl };
}
const store = { takeSlot: async () => 0, pause: async () => {} };

test('export metadata selects only official bounded gzip files with valid checksums and dates', () => {
  const files = source().map(({ data, ...file }) => file);
  assert.equal(parseTagExports(files).length, 2);
  for (const replacement of [
    { url: 'http://static1.e621.net/data/db_export/tags.csv.gz' },
    { url: 'https://example.com/data/db_export/tags.csv.gz' },
    { url: 'https://static1.e621.net/data/db_export/posts.csv.gz' },
    { url: 'https://static1.e621.net/data/db_export/tags.csv.gz?other=1' },
    { file_size: 200 * 1024 * 1024 }, { file_size: '123' }, { checksum: 'wrong' }, { updated_at: 'invalid' },
  ]) assert.throws(() => parseTagExports([{ ...files[0], ...replacement }, files[1]]), { status: 503 });
  assert.throws(() => parseTagExports([files[0]]), { status: 503 });
  assert.throws(() => parseTagExports([...files, files[0]]), { status: 503 });
});

test('persistent streamed tag catalog, automatic status and live fallback', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const bootstrap = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  let admin, pool;
  try {
    await bootstrap.query('CREATE DATABASE node_tag_catalog_test');
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.pathname = '/node_tag_catalog_test';
    admin = new pg.Pool({ connectionString: url.href, max: 2 });
    await admin.query(`CREATE TABLE kinks(id bigserial PRIMARY KEY,name varchar(30),works_on_e621 boolean DEFAULT false);
      CREATE TABLE users(id bigint,email text,api_key text);
      INSERT INTO kinks(name,works_on_e621) VALUES('fox',false),('zero_post_tag',false),('old_fox',false),
        ('pending_name',false),('unlisted',true),('brand_new',false);
      CREATE ROLE node_tag_catalog LOGIN PASSWORD 'test';`);
    await admin.query(readRepositoryFile('db/migrations', '20261225000000_add_e621_tag_catalog.sql'));
    await admin.query(readRepositoryFile('db/migrations', '20261226000000_add_e621_tag_validity.sql'));
    await admin.query(`GRANT USAGE ON SCHEMA public TO node_tag_catalog;
      GRANT SELECT,INSERT,UPDATE,DELETE ON node_e621_tags,node_e621_tag_catalog TO node_tag_catalog;
      GRANT SELECT,UPDATE(works_on_e621) ON kinks TO node_tag_catalog;`);
    url.username = 'node_tag_catalog'; url.password = 'test';
    pool = new pg.Pool({ connectionString: url.href, max: 3, statement_timeout: 10000 });
    let files = source();
    const remote = transport(files);
    let liveCalls = 0;
    const catalog = createE621TagCatalog({ pool, store, userAgent, fetchImpl: remote.fetchImpl, batchSize: 2,
      checkTag: async ({ name }) => { liveCalls++; return { exists: name === 'brand_new' }; } });
    const statuses = async () => Object.fromEntries((await admin.query('SELECT name,works_on_e621 FROM kinks')).rows.map(k => [k.name, k.works_on_e621]));

    await t.test('startup without a saved catalog preserves legacy flags when e621 is unavailable', async () => {
      const before = await statuses();
      const offline = createE621TagCatalog({ pool, store, userAgent, fetchImpl: async () => { throw Error('offline'); } });
      await assert.rejects(createBlacklistAliases(pool)(['old_fox']), { status: 503 });
      await assert.rejects(offline.refresh());
      assert.deepEqual(await statuses(), before);
    });
    await t.test('first refresh imports zero-post tags and active aliases and automatically updates existing flags', async () => {
      assert.equal(await catalog.lookup(pool, 'fox'), null);
      const result = await catalog.refresh();
      assert.deepEqual(result, { updated: true, tags: 4, aliases: 1 });
      assert.equal(remote.calls.length, 3);
      assert.deepEqual(await statuses(), { fox: true, zero_post_tag: true, old_fox: true, pending_name: false, unlisted: false, brand_new: false });
      for (const name of ['comma,tag', 'quote"tag']) assert.equal(await catalog.lookup(pool, name), true);
      assert.equal(liveCalls, 0);
      assert.equal((await admin.query('SELECT count(*) FROM kinks')).rows[0].count, '6');
      await assert.rejects(pool.query('SELECT api_key FROM users'), { code: '42501' });
      await assert.rejects(pool.query("UPDATE kinks SET name='changed'"), { code: '42501' });
    });
    await t.test('blacklists resolve aliases locally using the active generation', async () => {
      const aliases = createBlacklistAliases(pool);
      assert.deepEqual(new Set(await aliases(['old_fox', 'missing'])), new Set(['old_fox', 'fox']));
      assert.deepEqual(await aliases(['missing']), []);
      await admin.query(`INSERT INTO node_e621_tags(generation,name,alias_target)
        SELECT generation,'older_fox','old_fox' FROM node_e621_tag_catalog`);
      assert.deepEqual(new Set(await aliases(['older_fox'])), new Set(['older_fox', 'old_fox', 'fox']));
    });
    await t.test('restarts check only the export index when checksums have not changed', async () => {
      const next = transport(files);
      const restarted = createE621TagCatalog({ pool, store, userAgent, fetchImpl: next.fetchImpl });
      assert.deepEqual(await restarted.refresh(), { updated: false, reason: 'current' });
      assert.deepEqual(next.calls, ['https://e621.net/db_exports.json']);
      assert.equal(await restarted.lookup(pool, 'zero_post_tag'), true);
    });
    await t.test('unchanged exports still backfill pre-existing interests without live checks or rewriting correct flags', async () => {
      const before = (await admin.query('SELECT * FROM node_e621_tag_catalog')).rows[0];
      await admin.query(`UPDATE kinks SET works_on_e621=false WHERE name IN ('fox','zero_post_tag','old_fox');
        UPDATE kinks SET works_on_e621=true WHERE name='pending_name';
        INSERT INTO kinks(name) VALUES('comma,tag');`);
      const unchanged = (await admin.query("SELECT ctid::text FROM kinks WHERE name='unlisted'")).rows[0].ctid;
      const next = transport(files);
      const restarted = createE621TagCatalog({ pool, store, userAgent, fetchImpl: next.fetchImpl,
        checkTag: async () => { throw Error('Backfill must be entirely local'); } });
      assert.deepEqual(await restarted.refresh(), { updated: false, reason: 'current' });
      assert.deepEqual(next.calls, ['https://e621.net/db_exports.json']);
      assert.deepEqual(await statuses(), { fox: true, zero_post_tag: true, old_fox: true,
        pending_name: false, unlisted: false, brand_new: false, 'comma,tag': true });
      assert.deepEqual((await admin.query('SELECT * FROM node_e621_tag_catalog')).rows[0], before);
      assert.equal((await admin.query("SELECT ctid::text FROM kinks WHERE name='unlisted'")).rows[0].ctid, unchanged);
      const repaired = (await admin.query("SELECT ctid::text FROM kinks WHERE name='fox'")).rows[0].ctid;
      await restarted.refresh();
      assert.equal((await admin.query("SELECT ctid::text FROM kinks WHERE name='fox'")).rows[0].ctid, repaired);
      assert.equal(liveCalls, 0);
    });
    await t.test('the saved catalog backfills interests even when the export update check is offline', async () => {
      await admin.query("UPDATE kinks SET works_on_e621=false WHERE name='fox'");
      const offline = createE621TagCatalog({ pool, store, userAgent, fetchImpl: async () => { throw Error('offline'); } });
      await assert.rejects(offline.refresh());
      assert.equal((await statuses()).fox, true);
      assert.equal(liveCalls, 0);
    });
    await t.test('known tags never call the live API; missing tags use a live check and remember a positive result', async () => {
      assert.equal((await catalog.checkKink(2)).works, true);
      assert.equal(liveCalls, 0);
      assert.equal((await catalog.checkKink(6)).works, true);
      assert.equal(liveCalls, 1);
      assert.equal(await catalog.lookup(pool, 'brand_new'), true);
      assert.equal((await catalog.checkKink(6)).works, true);
      assert.equal(liveCalls, 1);
      assert.equal((await catalog.checkKink(5)).works, false);
      assert.equal(liveCalls, 2);
      await assert.rejects(catalog.checkKink('bad'), { status: 422 });
      await assert.rejects(catalog.checkKink(999), { status: 404 });
    });
    await t.test('checksum, size, CSV and network failures leave the last good generation and flags intact', async () => {
      const before = (await admin.query('SELECT * FROM node_e621_tag_catalog')).rows[0];
      const flags = await statuses();
      const broken = [
        [{ ...files[0], checksum: '0'.repeat(64) }, files[1]],
        [{ ...files[0], file_size: files[0].file_size + 1, checksum: '1'.repeat(64) }, files[1]],
        exportsFor('wrong,columns\nnot,a_tag\n'),
        exportsFor('id,name,category,post_count\n1,"unterminated\n'),
        exportsFor('id,name,category,post_count\n'),
      ];
      for (const version of broken) {
        const bad = transport(version);
        await assert.rejects(createE621TagCatalog({ pool, store, userAgent, fetchImpl: bad.fetchImpl, batchSize: 1 }).refresh());
        assert.deepEqual((await admin.query('SELECT * FROM node_e621_tag_catalog')).rows[0], before);
        assert.deepEqual(await statuses(), flags);
        assert.equal(await catalog.lookup(pool, 'fox'), true);
      }
      const offline = createE621TagCatalog({ pool, store, userAgent, fetchImpl: async () => { throw Error('offline'); } });
      await assert.rejects(offline.refresh());
      assert.deepEqual(await statuses(), flags);
    });
    await t.test('a new catalog swaps atomically, keeps recent live tags and replaces stale flags', async () => {
      files = exportsFor('id,name,category,post_count\n1,fox,0,0\n2,new_export_tag,0,0\n');
      const next = transport(files);
      let release;
      const waiting = new Promise(resolve => { release = resolve; });
      let entered;
      const downloading = new Promise(resolve => { entered = resolve; });
      const fetchImpl = async (url, options) => {
        if (url.endsWith('/tags.csv.gz')) { entered(); await waiting; }
        return next.fetchImpl(url, options);
      };
      const changing = createE621TagCatalog({ pool, store, userAgent, fetchImpl });
      const work = changing.refresh();
      await downloading;
      assert.equal(await changing.lookup(pool, 'zero_post_tag'), true);
      assert.equal(await changing.lookup(pool, 'new_export_tag'), false);
      const otherCalls = [];
      const other = createE621TagCatalog({ pool, store, userAgent, fetchImpl: async url => { otherCalls.push(url); throw Error('should not fetch'); } });
      assert.deepEqual(await other.refresh(), { updated: false, reason: 'refresh-in-progress' });
      assert.deepEqual(otherCalls, []);
      release(); await work;
      assert.equal(await changing.lookup(pool, 'zero_post_tag'), false);
      assert.equal(await changing.lookup(pool, 'new_export_tag'), true);
      assert.equal(await changing.lookup(pool, 'brand_new'), true);
      assert.equal((await statuses()).zero_post_tag, false);
      assert.equal((await statuses()).brand_new, true);
    });
    await t.test('live API failures do not turn unknown tags into invalid results', async () => {
      await admin.query("UPDATE kinks SET works_on_e621=true WHERE name='unlisted'");
      const offline = createE621TagCatalog({ pool, checkTag: async () => { throw new Error('offline'); } });
      await assert.rejects(offline.checkKink(5));
      assert.equal((await statuses()).unlisted, true);
    });
    await t.test('shutdown aborts the download and releases the shared import lock', async () => {
      let entered;
      const downloading = new Promise(resolve => { entered = resolve; });
      const slow = createE621TagCatalog({ pool, store, userAgent, fetchImpl: async (url, options) => {
        entered();
        await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
      } });
      const work = slow.refresh();
      const failure = assert.rejects(work);
      await downloading;
      await slow.stop(); await failure;
      const next = transport(files);
      assert.equal((await createE621TagCatalog({ pool, store, userAgent, fetchImpl: next.fetchImpl }).refresh()).reason, 'current');
    });
    const validityFiles = exportsFor(
      'name,category,post_count\nfox,0,5\nzero_post_tag,0,0\nchastity,0,0\nchastity_(disambiguation),6,0\ninvalid_direct,6,50\nalias_override,0,5\nsource_invalid,6,0\nformer_alias,0,1\n',
      'antecedent_name,consequent_name,status\nold_fox,fox,active\nchastity,chastity_(disambiguation),active\nchained,chastity,active\nalias_override,invalid_direct,active\nsource_invalid,zero_post_tag,active\nvalid_chain,old_fox,active\ndangling,missing,active\nself,self,active\ncycle_a,cycle_b,active\ncycle_b,cycle_a,active\nformer_alias,invalid_direct,deleted\n');
    await t.test('invalid categories and aliases resolving to invalid, missing or cyclic destinations are not verified', async () => {
      await admin.query(`INSERT INTO kinks(name,works_on_e621) VALUES('chastity',true),('invalid_direct',true),
        ('alias_override',true),('chained',true),('dangling',true),('cycle_a',true);
        INSERT INTO node_e621_tags(generation,name,verified_at)
        SELECT generation,'chastity',now() FROM node_e621_tag_catalog;`);
      const next = transport(validityFiles);
      const fixed = createE621TagCatalog({ pool, store, userAgent, fetchImpl: next.fetchImpl,
        checkTag: async () => { throw Error('Known invalid names must not be reverified live'); } });
      assert.equal((await fixed.refresh()).updated, true);
      for (const name of ['chastity','chastity_(disambiguation)','invalid_direct','alias_override','chained',
        'dangling','self','cycle_a','cycle_b']) assert.equal(await fixed.lookup(pool, name), false, name);
      for (const name of ['fox','zero_post_tag','old_fox','valid_chain','source_invalid','former_alias'])
        assert.equal(await fixed.lookup(pool, name), true, name);
      const invalid = (await admin.query("SELECT id,name,works_on_e621 FROM kinks WHERE name IN ('chastity','invalid_direct','alias_override','chained','dangling','cycle_a')")).rows;
      for (const kink of invalid) {
        assert.equal(kink.works_on_e621, false, kink.name);
        assert.equal((await fixed.checkKink(kink.id)).works, false, kink.name);
      }
      assert.equal((await fixed.checkKink(2)).works, true);
      assert.equal((await admin.query("SELECT verified_at FROM node_e621_tags WHERE generation=(SELECT generation FROM node_e621_tag_catalog) AND name='chastity'")).rows[0].verified_at, null);
    });
    await t.test('an old existence-only catalog rebuilds once even with unchanged exports and drops old live positives', async () => {
      await admin.query(`UPDATE node_e621_tags SET is_valid=true,alias_target=NULL
        WHERE generation=(SELECT generation FROM node_e621_tag_catalog);
        INSERT INTO node_e621_tags(generation,name,verified_at)
        SELECT generation,'legacy_live_invalid',now() FROM node_e621_tag_catalog;`);
      await admin.query('UPDATE node_e621_tag_catalog SET fingerprint=$1', [validityFiles.map(f => f.checksum).join(':')]);
      const next = transport(validityFiles);
      const fixed = createE621TagCatalog({ pool, store, userAgent, fetchImpl: next.fetchImpl });
      assert.equal((await fixed.refresh()).updated, true);
      assert.equal(next.calls.length, 3);
      assert.equal(await fixed.lookup(pool, 'chastity'), false);
      assert.equal(await fixed.lookup(pool, 'legacy_live_invalid'), false);
      assert.equal((await statuses()).chastity, false);
      assert.deepEqual(await fixed.refresh(), { updated: false, reason: 'current' });
      assert.equal(next.calls.length, 4);
    });
  } finally {
    await pool?.end(); await admin?.end(); await bootstrap.end();
  }
});
