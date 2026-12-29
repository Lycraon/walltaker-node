import { createHash } from 'node:crypto';
import { CONTENT_SOURCES, SQL_INVISIBLE_PATTERN } from '../../shared/content-sources.mjs';
import { fail, validId, one } from './moderation-common.js';
import { userText, contentPolicy } from './user-content.js';
function selected(input) {
  const definition = Object.hasOwn(CONTENT_SOURCES, input.kind) && CONTENT_SOURCES[input.kind];
  if (!definition || !definition.fields.includes(input.field) || !validId(input.id))
    fail(422, 'Choose a supported content table, field and record ID.');
  return definition;
}
export async function sourcePage(client, input) {
  const definition = selected(input);
  const offset = input.offset == null ? 0 : Number(input.offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147480000) fail(422, 'Invalid source offset.');
  const field = `COALESCE("${input.field}"::text,'')`;
  const row = await one(
    client,
    `SELECT id,xmin::text AS revision,length(${field}) AS characters,octet_length(${field}) AS bytes,
    length(${field})-length(regexp_replace(${field},$4,'','g')) AS invisible_count,
    substring(${field} FROM $2::integer FOR $3::integer) AS source FROM public."${input.kind}" WHERE id=$1`,
    [input.id, offset + 1, 32768, SQL_INVISIBLE_PATTERN],
  );
  if (!row) fail(404, 'Content record not found.');
  if (input.revision && input.revision !== row.revision)
    fail(409, 'Content changed; reopen the source viewer.');
  const inspected = contentPolicy.inspect(row.source, 'generic', { maxCharacters: 32768, maxBytes: 131072 });
  return {
    ...row,
    suspicious_invisible_in_page: inspected.suspicious,
    findings: inspected.reasons,
    kind: input.kind,
    field: input.field,
    offset,
    next_offset: offset + Array.from(row.source).length,
    can_quarantine: definition.editable.includes(input.field),
  };
}
export async function quarantineContent(client, input, admin) {
  const definition = selected(input);
  if (!definition.editable.includes(input.field))
    fail(403, 'This field is forensic evidence or an identity field and cannot be quarantined.');
  const reason = userText(input.reason || 'Quarantined after source review.', 'generic');
  const row = await one(
    client,
    `SELECT id,xmin::text AS revision,length(COALESCE("${input.field}"::text,'')) AS characters FROM public."${input.kind}" WHERE id=$1 FOR UPDATE`,
    [input.id],
  );
  if (!row) fail(404, 'Content record not found.');
  if (!input.revision || input.revision !== row.revision)
    fail(409, 'Content changed; review its original source again.');
  const digest = createHash('sha256');
  for (let offset = 0; offset < row.characters; offset += 32768) {
    const page = await one(
      client,
      `SELECT substring(COALESCE("${input.field}"::text,'') FROM $2::integer FOR 32768) AS source FROM public."${input.kind}" WHERE id=$1`,
      [input.id, offset + 1],
    );
    digest.update(page.source, 'utf8');
  }
  const evidence = await one(
    client,
    `INSERT INTO node_content_evidence(source_kind,source_id,source_field,original_source,source_sha256,actor_id,reason)
    SELECT $2,id,$3,COALESCE("${input.field}"::text,''),$4,$5,$6 FROM public."${input.kind}" WHERE id=$1 RETURNING id`,
    [input.id, input.kind, input.field, digest.digest('hex'), admin.id, reason],
  );
  await client.query(
    `UPDATE public."${input.kind}" SET "${input.field}"='',updated_at=CURRENT_TIMESTAMP WHERE id=$1`,
    [input.id],
  );
  return { evidence_id: evidence.id, source_kind: input.kind, source_id: input.id };
}
