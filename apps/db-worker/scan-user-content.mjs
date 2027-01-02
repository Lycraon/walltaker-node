import pg from 'pg';
import { parseDocument } from 'htmlparser2';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createContentPolicy } from '../shared/user-content.mjs';
import {
  AUDIT_SOURCES as CONTENT_SOURCES,
  sourceKind,
  SQL_INVISIBLE_PATTERN,
} from '../shared/content-sources.mjs';
const policy = createContentPolicy(parseDocument);
export function inspectStoredSource(value, table, field, characters, bytes, invisibleCount) {
  const result = policy.inspect(value, sourceKind(table, field));
  const reasons = [...result.reasons];
  if (characters > Array.from(value).length)
    reasons.push('source exceeds the bounded inspection window; inspect the complete original');
  if (invisibleCount > 32)
    reasons.push('high count of invisible/format characters (review legitimate joiners)');
  if (/[A-Za-z0-9+/_-]{512,}={0,2}/u.test(value))
    reasons.push('long encoded-looking data (heuristic; not proof of malicious content)');
  if (table === 'profiles' && field === 'css_source' && value.trim())
    reasons.push('stored custom CSS is disabled');
  const tree = parseDocument(value, { decodeEntities: true });
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    if (
      [
        'script',
        'style',
        'link',
        'iframe',
        'object',
        'embed',
        'svg',
        'math',
        'base',
        'form',
        'template',
      ].includes(node.name)
    )
      reasons.push('active or unsupported HTML/CSS/embedded content');
    for (const [key, content] of Object.entries(node.attribs || {})) {
      if (
        /^on/i.test(key) ||
        ['style', 'srcdoc', 'hidden'].includes(key) ||
        /^(?:javascript|vbscript):/i.test(content.trim())
      )
        reasons.push('dangerous or concealing HTML attributes');
    }
    for (const child of node.children || []) pending.push(child);
  }
  return { characters, bytes, invisible_count: invisibleCount, reasons: [...new Set(reasons)] };
}
export async function scanContent(
  pool,
  {
    finding = (record) => process.stdout.write(JSON.stringify(record) + '\n'),
    tables = Object.keys(CONTENT_SOURCES),
  } = {},
) {
  if (tables.some((table) => !Object.hasOwn(CONTENT_SOURCES, table))) throw Error('Unsupported audit table.');
  const client = await pool.connect();
  let scanned = 0,
    flagged = 0;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='30s'");
    const columns = (
      await client.query(
        "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'",
      )
    ).rows;
    for (const table of tables) {
      const fields = CONTENT_SOURCES[table].fields.filter((field) =>
        columns.some((column) => column.table_name === table && column.column_name === field),
      );
      if (!fields.length) continue;
      const projection = fields.flatMap((field, index) => [
        `substring(COALESCE("${field}"::text,'') FROM 1 FOR 65536) AS "s${index}"`,
        `length(COALESCE("${field}"::text,'')) AS "c${index}"`,
        `octet_length(COALESCE("${field}"::text,'')) AS "b${index}"`,
        `length(COALESCE("${field}"::text,''))-length(regexp_replace(COALESCE("${field}"::text,''),$2,'','g')) AS "i${index}"`,
      ]);
      let after = '0';
      while (true) {
        const rows = (
          await client.query(
            `SELECT id,${projection.join(',')} FROM public."${table}" WHERE id>$1 ORDER BY id LIMIT 10`,
            [after, SQL_INVISIBLE_PATTERN],
          )
        ).rows;
        if (!rows.length) break;
        for (const row of rows) {
          scanned++;
          for (const [index, field] of fields.entries()) {
            const result = inspectStoredSource(
              row['s' + index],
              table,
              field,
              row['c' + index],
              row['b' + index],
              row['i' + index],
            );
            if (result.reasons.length) {
              flagged++;
              await finding({ table, id: row.id, field, ...result });
            }
          }
          after = row.id;
        }
      }
    }
    // An audit never commits database state or invokes a quarantine operation.
    await client.query('ROLLBACK');
    return { scanned, flagged };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.AUDIT_DATABASE_URL)
    throw Error(
      'AUDIT_DATABASE_URL must identify the database to audit; run through Dokploy with a read-only login.',
    );
  const pool = new pg.Pool({
    connectionString: process.env.AUDIT_DATABASE_URL,
    max: 1,
    options: '-c default_transaction_read_only=on',
    connectionTimeoutMillis: 5000,
  });
  try {
    const tableArg = process.argv.find((arg) => arg.startsWith('--tables='));
    const summary = await scanContent(pool, tableArg ? { tables: tableArg.slice(9).split(',') } : {});
    process.stdout.write(JSON.stringify({ summary }) + '\n');
  } finally {
    await pool.end();
  }
}
