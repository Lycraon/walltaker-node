import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { migrate } from '../migrate.js';
import { scanContent } from '../scan-user-content.mjs';
import { sourcePage, quarantineContent } from '../../wallpaper-api/src/moderation-content.js';
import { actor } from '../../wallpaper-api/src/moderation-common.js';
const root = fileURLToPath(new URL('../../../', import.meta.url));

test(
  'read-only audit, bounded source inspection and explicit quarantine preserve exact forensic evidence',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const bootstrap = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const suffix = randomBytes(4).toString('hex');
    const database = 'content_security_' + suffix,
      role = 'content_mod_' + suffix;
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.pathname = '/' + database;
    let admin, restricted;
    try {
      await bootstrap.query('CREATE DATABASE ' + database);
      admin = new pg.Pool({ connectionString: url.href });
      await migrate(admin, { directory: root + 'db', logger: { log() {} } });
      const ids = (
        await admin.query(
          "INSERT INTO users(username,admin,created_at,updated_at) VALUES('SourceAdmin',true,now(),now()),('SourceUser',false,now(),now()) RETURNING id",
        )
      ).rows;
      const raw =
        '<style>header,textarea{display:none!important}</style><iframe hidden></iframe>\u{e0061}' +
        '\u200b'.repeat(10);
      const profile = (
        await admin.query(
          'INSERT INTO profiles(user_id,name,content,css_source,created_at,updated_at) VALUES($1,$2,$3,$4,now(),now()) RETURNING id',
          [ids[1].id, 'Legacy source', raw, 'body{display:none}'],
        )
      ).rows[0];
      const before = (await admin.query('SELECT * FROM profiles WHERE id=$1', [profile.id])).rows;
      const findings = [];
      const summary = await scanContent(admin, {
        tables: ['profiles', 'blazer_audits'],
        finding: (finding) => findings.push(finding),
      });
      assert.ok(summary.flagged >= 1);
      assert.ok(
        findings.some(
          (item) => item.field === 'content' && item.reasons.some((reason) => /Unicode Tag/.test(reason)),
        ),
      );
      assert.deepEqual((await admin.query('SELECT * FROM profiles WHERE id=$1', [profile.id])).rows, before);
      assert.equal((await admin.query('SELECT count(*) FROM node_content_evidence')).rows[0].count, '0');
      const result = spawnSync('sh', [root + 'scripts/provision-moderation.sh'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PGHOST: url.hostname,
          PGPORT: url.port || '5432',
          PGPASSWORD: decodeURIComponent(url.password),
          POSTGRES_USER: decodeURIComponent(url.username),
          POSTGRES_DB: database,
          MODERATION_DB_USER: role,
          MODERATION_DB_PASSWORD: 'test',
        },
      });
      assert.equal(result.status, 0, result.stderr);
      const roleURL = new URL(url);
      roleURL.username = role;
      roleURL.password = 'test';
      restricted = new pg.Pool({ connectionString: roleURL.href });
      const manage = async (operation, input) => {
        const client = await restricted.connect();
        try {
          await client.query('BEGIN');
          const administrator = await actor(client, input, {
            admin: true,
            write: operation === 'content-quarantine',
          });
          const result =
            operation === 'content-source'
              ? await sourcePage(client, input)
              : await quarantineContent(client, input, administrator);
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      };
      const input = { actor_id: ids[0].id, kind: 'profiles', id: profile.id, field: 'content' };
      await assert.rejects(manage('content-source', { ...input, actor_id: ids[1].id }), { status: 403 });
      await assert.rejects(manage('content-source', { ...input, field: 'password_digest' }), { status: 422 });
      const page = await manage('content-source', input);
      assert.equal(page.source, raw);
      assert.equal(page.bytes, Buffer.byteLength(raw));
      assert.equal(page.characters, Array.from(raw).length);
      assert.equal(page.invisible_count, 11);
      const large = '😀'.repeat(33000);
      await admin.query('UPDATE profiles SET css_source=$2 WHERE id=$1', [profile.id, large]);
      const first = await manage('content-source', { ...input, field: 'css_source' });
      const second = await manage('content-source', {
        ...input,
        field: 'css_source',
        offset: first.next_offset,
        revision: first.revision,
      });
      assert.equal(first.source + second.source, large);
      const current = await manage('content-source', input);
      const quarantine = await manage('content-quarantine', {
        ...input,
        revision: current.revision,
        reason: 'Synthetic security regression',
        request_key: 'content-quarantine-test',
      });
      assert.equal(
        (await admin.query('SELECT content FROM profiles WHERE id=$1', [profile.id])).rows[0].content,
        '',
      );
      const evidence = (
        await admin.query('SELECT * FROM node_content_evidence WHERE id=$1', [quarantine.evidence_id])
      ).rows[0];
      assert.equal(evidence.original_source, raw);
      assert.equal(evidence.source_sha256, createHash('sha256').update(raw).digest('hex'));
      for (const statement of [
        "UPDATE node_content_evidence SET original_source='changed'",
        'DELETE FROM node_content_evidence',
      ])
        await assert.rejects(restricted.query(statement), { code: '42501' });
      await assert.rejects(
        manage('content-quarantine', {
          ...input,
          revision: current.revision,
          reason: 'Stale review',
          request_key: 'content-quarantine-stale',
        }),
        { status: 409 },
      );
      assert.equal((await admin.query('SELECT count(*) FROM node_content_evidence')).rows[0].count, '1');
      const thread = (
        await admin.query(
          'INSERT INTO message_threads(name,created_at,updated_at) VALUES($1,now(),now()) RETURNING id',
          [raw],
        )
      ).rows[0];
      const threadInput = { ...input, kind: 'message_threads', id: thread.id, field: 'name' };
      const threadSource = await manage('content-source', threadInput);
      const archivedThread = await manage('content-quarantine', {
        ...threadInput,
        revision: threadSource.revision,
        reason: 'Synthetic thread label review',
      });
      assert.equal(
        (await admin.query('SELECT name FROM message_threads WHERE id=$1', [thread.id])).rows[0].name,
        '',
      );
      assert.equal(
        (
          await admin.query('SELECT original_source FROM node_content_evidence WHERE id=$1', [
            archivedThread.evidence_id,
          ])
        ).rows[0].original_source,
        raw,
      );
      await assert.rejects(
        manage('content-quarantine', {
          ...input,
          kind: 'reports',
          field: 'snapshot',
          revision: current.revision,
          reason: 'Forbidden',
          request_key: 'content-quarantine-forensic',
        }),
        { status: 403 },
      );
    } finally {
      await restricted?.end();
      await admin?.end();
      await bootstrap.query('DROP DATABASE IF EXISTS ' + database);
      await bootstrap.query('DROP ROLE IF EXISTS ' + role);
      await bootstrap.end();
    }
  },
);
