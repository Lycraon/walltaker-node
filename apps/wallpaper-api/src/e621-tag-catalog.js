import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { createGunzip } from 'node:zlib';
import { parse } from 'csv-parse';
import { CommandError } from './updates.js';
import { INVALID_TAG_CATEGORY, MAX_ALIAS_DEPTH, TAG_VALIDATION_VERSION } from './e621-tag-policy.js';

const IMPORT_LOCK = "hashtextextended('walltaker:e621-tag-catalog:v1',0)";
const SOCIAL_LOCK = "hashtextextended('walltaker:social:v1',0)";
const INDEX_URL = 'https://e621.net/db_exports.json';
const MAX_COMPRESSED = 128 * 1024 * 1024;
const MAX_EXPANDED = 1024 * 1024 * 1024;
const CATALOG_PREFIX = `v${TAG_VALIDATION_VERSION}:`;
const unavailable = (message) => new CommandError(503, message);

export function parseTagExports(body) {
  if (!Array.isArray(body)) throw unavailable('Invalid e621 export index.');
  return ['tags', 'tag_aliases'].map((name) => {
    const entries = body.filter((entry) => entry?.name === name);
    const file = entries[0];
    if (entries.length !== 1 || !/^[a-f0-9]{64}$/i.test(file.checksum || '') ||
        !Number.isSafeInteger(file.file_size) || file.file_size <= 0 || file.file_size > MAX_COMPRESSED ||
        !Number.isFinite(Date.parse(file.updated_at))) throw unavailable('Invalid e621 export metadata.');
    let url;
    try { url = new URL(file.url); } catch { throw unavailable('Invalid e621 export URL.'); }
    if (url.protocol !== 'https:' || !/^static\d*\.e621\.net$/.test(url.hostname) ||
        url.pathname !== '/data/db_export/' + name + '.csv.gz' || url.port || url.username ||
        url.password || url.search || url.hash) throw unavailable('Invalid e621 export URL.');
    return { ...file, url: url.href, checksum: file.checksum.toLowerCase() };
  });
}

export function createE621TagCatalog({ pool, store, userAgent, checkTag, fetchImpl = fetch, sleep = setTimeout,
  now = Date.now, batchSize = 1000 }) {
  if (userAgent && /[\r\n]/.test(userAgent)) throw new Error('Invalid E621_USER_AGENT');
  let pending, controller;

  async function request(url, signal, timeout = 15000) {
    if (!userAgent) throw unavailable('e621 tag downloads are not configured.');
    const start = now();
    for (;;) {
      signal.throwIfAborted();
      const wait = await store.takeSlot();
      if (wait <= 0) break;
      if (now() - start + wait > 8000) throw unavailable('e621 is busy. Please retry later.');
      await sleep(wait, undefined, { signal });
    }
    const response = await fetchImpl(url, {
      headers: { 'user-agent': userAgent, 'accept-encoding': 'identity',
        accept: url === INDEX_URL ? 'application/json' : 'application/gzip' },
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if ([429, 503].includes(response.status)) {
        const retry = response.headers.get('retry-after');
        const delay = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Date.parse(retry) - now();
        await store.pause(Math.min(300000, Math.max(1000, Number.isFinite(delay) ? delay : 30000)));
      }
      throw unavailable('e621 tag export temporarily unavailable.');
    }
    return response;
  }

  async function entry(c, name) {
    const result = await c.query(`SELECT t.name IS NOT NULL AS listed,
      CASE WHEN t.name IS NOT NULL THEN t.is_valid
      WHEN s.fingerprint IS NOT NULL THEN false ELSE NULL END AS works
      FROM node_e621_tag_catalog s LEFT JOIN node_e621_tags t ON t.generation=s.generation AND t.name=$1
      WHERE s.id=true`, [name]);
    return result.rows[0] || { listed: false, works: null };
  }

  async function lookup(c, name) {
    return (await entry(c, name)).works;
  }

  async function reconcileKinks(c, generation) {
    await c.query(`UPDATE kinks k SET works_on_e621=EXISTS
      (SELECT 1 FROM node_e621_tags t WHERE t.generation=$1 AND t.name=k.name AND t.is_valid)
      WHERE k.works_on_e621 IS DISTINCT FROM EXISTS
      (SELECT 1 FROM node_e621_tags t WHERE t.generation=$1 AND t.name=k.name AND t.is_valid)`, [generation]);
  }

  async function resolveAliases(c, generation, signal) {
    // Resolve inside PostgreSQL: the full catalog never needs to enter JS RAM.
    // Missing destinations, cycles and overlong chains have no valid endpoint.
    let after = null;
    for (;;) {
      signal.throwIfAborted();
      const batch = (await c.query(`SELECT name FROM node_e621_tags WHERE generation=$1
        AND alias_target IS NOT NULL AND ($2::text IS NULL OR name>$2)
        ORDER BY name LIMIT $3`, [generation, after, batchSize])).rows.map(row => row.name);
      if (!batch.length) return;
      await c.query(`WITH RECURSIVE chain AS (
      SELECT name AS original,name,alias_target,is_valid,ARRAY[name] AS path
      FROM node_e621_tags WHERE generation=$1 AND name=ANY($2::text[])
      UNION ALL
      SELECT p.original,t.name,t.alias_target,t.is_valid,p.path||t.name
      FROM chain p JOIN LATERAL (
        SELECT name,alias_target,is_valid FROM node_e621_tags
        WHERE generation=$1 AND name=p.alias_target OFFSET 0
      ) t ON true
      WHERE cardinality(p.path)<$3 AND NOT t.name=ANY(p.path)
    ), resolved AS (
      SELECT original,bool_or(alias_target IS NULL AND is_valid) AS is_valid
      FROM chain GROUP BY original
    ) UPDATE node_e621_tags t SET is_valid=r.is_valid FROM resolved r
      WHERE t.generation=$1 AND t.name=ANY($2::text[]) AND t.name=r.original`, [generation, batch, MAX_ALIAS_DEPTH]);
      // OFFSET 0 keeps destination lookups on the primary-key index rather
      // than repeatedly hashing millions of tags for each recursive step.
      after = batch.at(-1);
    }
  }

  async function importFile(c, file, generation, signal) {
    const response = await request(file.url, signal, 10 * 60 * 1000);
    const hash = createHash('sha256');
    let compressed = 0, expanded = 0, count = 0, names = [], values = [];
    const compressedLimit = new Transform({ transform(chunk, encoding, callback) {
      compressed += chunk.length;
      if (compressed > file.file_size || compressed > MAX_COMPRESSED) return callback(unavailable('Oversized e621 export.'));
      hash.update(chunk); callback(null, chunk);
    } });
    const expandedLimit = new Transform({ transform(chunk, encoding, callback) {
      expanded += chunk.length;
      callback(expanded > MAX_EXPANDED ? unavailable('Oversized expanded e621 export.') : null, chunk);
    } });
    const required = file.name === 'tags' ? ['name', 'category'] : ['antecedent_name', 'consequent_name', 'status'];
    let headerSeen = false;
    const csv = parse({ bom: true, max_record_size: 1024 * 1024, skip_empty_lines: true,
      columns(headers) {
        if (required.some((column) => !headers.includes(column)) || new Set(headers).size !== headers.length)
          throw unavailable('Invalid e621 export columns.');
        headerSeen = true;
        return headers.map((column) => required.includes(column) ? column : false);
      } });
    async function flush() {
      if (!names.length) return;
      signal.throwIfAborted();
      if (file.name === 'tags') {
        await c.query(`INSERT INTO node_e621_tags(generation,name,is_valid)
          SELECT $1,unnest($2::text[]),unnest($3::boolean[]) ON CONFLICT DO NOTHING`, [generation, names, values]);
      } else {
        await c.query(`INSERT INTO node_e621_tags(generation,name,alias_target,is_valid)
          SELECT $1,unnest($2::text[]),unnest($3::text[]),false
          ON CONFLICT(generation,name) DO UPDATE SET alias_target=EXCLUDED.alias_target`, [generation, names, values]);
      }
      names = []; values = [];
    }
    await pipeline(response.body, compressedLimit, createGunzip(), expandedLimit, csv, async (records) => {
      for await (const record of records) {
        if (file.name === 'tag_aliases' && record.status !== 'active') continue;
        const name = file.name === 'tags' ? record.name : record.antecedent_name;
        if (typeof name !== 'string' || !name || name.length > 4096 || name.includes('\0'))
          throw unavailable('Invalid e621 tag name.');
        names.push(name.toLowerCase());
        if (file.name === 'tags') {
          if (!/^[0-8]$/.test(record.category)) throw unavailable('Invalid e621 tag category.');
          values.push(Number(record.category) !== INVALID_TAG_CATEGORY);
        } else {
          const target = record.consequent_name;
          if (typeof target !== 'string' || !target || target.length > 4096 || target.includes('\0'))
            throw unavailable('Invalid e621 alias destination.');
          values.push(target.toLowerCase());
        }
        count++;
        if (names.length >= batchSize) await flush();
      }
      await flush();
    }, { signal });
    if (!headerSeen || (file.name === 'tags' && !count) || compressed !== file.file_size ||
        hash.digest('hex') !== file.checksum) throw unavailable('Incomplete or mismatched e621 export.');
    return count;
  }

  async function refresh(signal) {
    const c = await pool.connect();
    let locked = false, transaction = false, discard = false;
    try {
      locked = (await c.query(`SELECT pg_try_advisory_lock(${IMPORT_LOCK}) AS locked`)).rows[0].locked;
      if (!locked) return { updated: false, reason: 'refresh-in-progress' };
      // Repair legacy/restored interests even if the export is unchanged or
      // e621 is offline. Never reset flags before a catalog has been imported.
      await c.query('BEGIN'); transaction = true;
      await c.query("SET LOCAL lock_timeout='3s'");
      await c.query(`SELECT pg_advisory_xact_lock(${SOCIAL_LOCK})`);
      const previous = (await c.query('SELECT * FROM node_e621_tag_catalog WHERE id=true')).rows[0];
      if (previous.fingerprint !== null) await reconcileKinks(c, previous.generation);
      await c.query('COMMIT'); transaction = false;
      const response = await request(INDEX_URL, signal);
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 1024 * 1024) throw unavailable('Oversized e621 export index.');
        chunks.push(chunk);
      }
      const files = parseTagExports(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const fingerprint = CATALOG_PREFIX + files.map((file) => file.checksum).join(':');
      if (previous.fingerprint === fingerprint) return { updated: false, reason: 'current' };
      const generation = 1 - previous.generation;
      // Clear only the inactive generation in bounded statements. The old
      // catalog stays usable throughout download, decompression and insertion.
      for (;;) {
        signal.throwIfAborted();
        const cleared = await c.query(`WITH stale AS (SELECT name FROM node_e621_tags WHERE generation=$1 LIMIT 10000)
          DELETE FROM node_e621_tags t USING stale s WHERE t.generation=$1 AND t.name=s.name`, [generation]);
        if (!cleared.rowCount) break;
      }
      const tags = await importFile(c, files[0], generation, signal);
      const aliases = await importFile(c, files[1], generation, signal);
      await resolveAliases(c, generation, signal);
      signal.throwIfAborted();
      await c.query('BEGIN'); transaction = true;
      await c.query("SET LOCAL lock_timeout='3s'");
      await c.query(`SELECT pg_advisory_xact_lock(${SOCIAL_LOCK})`);
      const sourceDate = new Date(Math.max(...files.map((file) => Date.parse(file.updated_at))));
      // Exports are not instantaneous. Keep recently verified live tags while
      // the next daily snapshot catches up with their creation.
      // Positives from the old existence-only policy must not survive its rebuild.
      if (previous.fingerprint?.startsWith(CATALOG_PREFIX)) await c.query(`INSERT INTO node_e621_tags(generation,name,verified_at)
        SELECT $1,name,verified_at FROM node_e621_tags WHERE generation=$2
        AND verified_at >= $3::timestamptz-INTERVAL '1 day' ON CONFLICT DO NOTHING`,
        [generation, previous.generation, sourceDate]);
      await c.query(`UPDATE node_e621_tag_catalog SET generation=$1,fingerprint=$2,source_updated_at=$3,
        imported_at=CURRENT_TIMESTAMP,tag_count=$4,alias_count=$5 WHERE id=true`,
        [generation, fingerprint, sourceDate, tags, aliases]);
      await reconcileKinks(c, generation);
      await c.query('COMMIT'); transaction = false;
      return { updated: true, tags, aliases };
    } catch (error) {
      if (transaction) await c.query('ROLLBACK');
      throw error;
    } finally {
      if (locked) {
        try { await c.query(`SELECT pg_advisory_unlock(${IMPORT_LOCK})`); } catch { discard = true; }
      }
      c.release(discard);
    }
  }

  return {
    lookup,
    refresh() {
      if (!pending) {
        controller = new AbortController();
        pending = refresh(controller.signal).finally(() => { pending = null; });
      }
      return pending;
    },
    async stop() {
      controller?.abort();
      await pending?.catch(() => {});
    },
    async checkKink(id) {
      if (!/^\d{1,18}$/.test(String(id)) || BigInt(id) <= 0n) throw new CommandError(422, 'Invalid interest ID.');
      const kink = (await pool.query('SELECT * FROM kinks WHERE id=$1', [id])).rows[0];
      if (!kink) throw new CommandError(404, 'Interest not found.');
      const known = await entry(pool, kink.name);
      let live = false;
      if (!known.listed) {
        if (!checkTag) throw unavailable('Live e621 tag checks are not configured.');
        live = (await checkTag({ name: kink.name })).exists;
      }
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query("SET LOCAL lock_timeout='3s'");
        await c.query(`SELECT pg_advisory_xact_lock(${SOCIAL_LOCK})`);
        const current = await entry(c, kink.name);
        const works = current.listed ? current.works : live;
        if (live && !current.listed) await c.query(`INSERT INTO node_e621_tags(generation,name,verified_at)
          SELECT generation,$1,CURRENT_TIMESTAMP FROM node_e621_tag_catalog WHERE id=true
          ON CONFLICT DO NOTHING`, [kink.name]);
        const row = (await c.query('UPDATE kinks SET works_on_e621=$2 WHERE id=$1 RETURNING *', [id, works])).rows[0];
        if (!row) throw new CommandError(404, 'Interest not found.');
        await c.query('COMMIT');
        return { kink: row, kink_id: row.id, works: row.works_on_e621 };
      } catch (error) {
        await c.query('ROLLBACK'); throw error;
      } finally { c.release(); }
    },
  };
}
