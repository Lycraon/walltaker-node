import { randomBytes } from 'node:crypto';

const supportedVersions = new Set(['20261018000000', '20261018163000']);
const ident = (value) => '"' + value.replaceAll('"', '""') + '"';
const tableName = (value) => 'public.' + ident(value);
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";
const unsafe = (object, reason) => {
  throw Error(`Cannot safely upgrade ${object}: ${reason}`);
};

// Read PostgreSQL's own canonical definitions, including typmods, defaults,
// predicates, FK actions and CHECK expressions. Column-only baseline validation
// cannot detect an index or constraint with the right name but wrong meaning.
async function catalog(client, schema) {
  const query = async (sql) => (await client.query(sql, [schema])).rows;
  return {
    tables: await query(`SELECT c.relname AS name, c.relkind FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname`),
    columns: await query(`SELECT c.relname AS "table", a.attname AS name,
      format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS required,
      pg_get_expr(d.adbin,d.adrelid) AS "default", a.attidentity AS identity, a.attgenerated AS generated
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`),
    sequences: await query(`SELECT c.relname AS name, format_type(s.seqtypid,NULL) AS type,
      s.seqstart::text AS start, s.seqincrement::text AS increment, s.seqmax::text AS max,
      s.seqmin::text AS min, s.seqcache::text AS cache, s.seqcycle AS cycle,
      t.relname AS "table", a.attname AS column, tn.nspname || '.' AS namespace
      FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('a','i')
      LEFT JOIN pg_class t ON t.oid=d.refobjid LEFT JOIN pg_namespace tn ON tn.oid=t.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
      WHERE n.nspname=$1 ORDER BY c.relname`),
    constraints: await query(`SELECT c.relname AS "table", k.conname AS name, k.contype AS kind,
      pg_get_constraintdef(k.oid,true) AS definition, k.convalidated AS valid
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 ORDER BY CASE k.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'c' THEN 2 ELSE 3 END,c.relname,k.conname`),
    indexes: await query(`SELECT c.relname AS "table", i.relname AS name, pg_get_indexdef(i.oid) AS definition,
      x.indisvalid AND x.indisready AS valid
      FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class c ON c.oid=x.indrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_constraint k ON k.conindid=i.oid
      WHERE n.nspname=$1 AND k.oid IS NULL ORDER BY i.relname`),
    enums: await query(`SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid
      WHERE n.nspname=$1 GROUP BY t.typname`),
    functions: await query(`SELECT p.proname AS name, pg_get_function_identity_arguments(p.oid) AS arguments,
      pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname=$1 AND p.prokind='f' AND NOT EXISTS
      (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')`),
  };
}

async function referenceCatalog(client, baseline) {
  // This schema is created after a savepoint and always rolled back. It never
  // contains application data, and no production object is dropped or renamed.
  const schema = 'node_upgrade_reference_' + randomBytes(8).toString('hex');
  await client.query('SAVEPOINT legacy_reference');
  try {
    await client.query('CREATE SCHEMA ' + ident(schema));
    await client.query(baseline.replaceAll('public.', schema + '.'));
    await client.query('SET LOCAL search_path=pg_catalog');
    const expected = await catalog(client, schema);
    return JSON.parse(JSON.stringify(expected).replaceAll(schema + '.', 'public.'));
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT legacy_reference');
    await client.query('RELEASE SAVEPOINT legacy_reference');
  }
}

export async function upgradeLegacy(client, baseline) {
  if (!(await client.query("SELECT to_regclass('public.schema_migrations') AS name")).rows[0].name) return false;
  const {
    rows: [{ version }],
  } = await client.query('SELECT max(version) AS version FROM public.schema_migrations');
  if (!supportedVersions.has(version))
    unsafe(
      'Rails schema_migrations',
      `unsupported latest version ${version ?? '(empty)'}; supported versions are ${[...supportedVersions].join(', ')}`,
    );

  const expected = await referenceCatalog(client, baseline);
  await client.query('SET LOCAL search_path=pg_catalog');
  let actual = await catalog(client, 'public');
  const tables = new Map(actual.tables.map((t) => [t.name, t]));
  for (const table of expected.tables) {
    const found = tables.get(table.name);
    if (found && found.relkind !== 'r') unsafe(table.name, 'expected an ordinary table');
    if (found) await client.query('LOCK TABLE ' + tableName(table.name) + ' IN ACCESS EXCLUSIVE MODE');
  }
  // Refresh after acquiring locks so concurrent application writes cannot race
  // with data checks, constraint installation or sequence repair.
  actual = await catalog(client, 'public');
  for (const type of expected.enums) {
    const found = actual.enums.find((t) => t.name === type.name);
    if (!found)
      await client.query(`CREATE TYPE ${tableName(type.name)} AS ENUM (${type.labels.map(literal).join(',')})`);
    // Later Node migrations may append enum values before a database is re-adopted.
    else if (JSON.stringify(found.labels.slice(0, type.labels.length)) !== JSON.stringify(type.labels))
      unsafe(type.name, 'enum labels differ from the Node baseline');
  }
  for (const table of expected.tables) {
    if (!tables.has(table.name)) await client.query('CREATE TABLE ' + tableName(table.name) + ' ()');
  }
  // Sequences must exist before defaults referencing them can be installed.
  for (const sequence of expected.sequences) {
    const found = actual.sequences.find((s) => s.name === sequence.name);
    if (!found) {
      await client.query(
        `CREATE SEQUENCE ${tableName(sequence.name)} AS ${sequence.type} INCREMENT BY ${sequence.increment} MINVALUE ${sequence.min} MAXVALUE ${sequence.max} START WITH ${sequence.start} CACHE ${sequence.cache} ${sequence.cycle ? '' : 'NO '}CYCLE`,
      );
    } else {
      for (const key of ['type', 'start', 'increment', 'max', 'min', 'cache', 'cycle']) {
        if (found[key] !== sequence[key]) unsafe(sequence.name, `sequence ${key} differs from the baseline`);
      }
      if (
        found.table &&
        (found.namespace !== sequence.namespace || found.table !== sequence.table || found.column !== sequence.column)
      )
        unsafe(sequence.name, 'sequence belongs to a different column');
    }
  }
  for (const column of expected.columns) {
    const object = column.table + '.' + column.name;
    const target = tableName(column.table),
      name = ident(column.name);
    const found = actual.columns.find((c) => c.table === column.table && c.name === column.name);
    if (!found) {
      // A required value with no default cannot be invented for existing rows.
      if (column.required && (await client.query(`SELECT 1 FROM ${target} LIMIT 1`)).rowCount) {
        if (!column.default) unsafe(object, 'required column is missing on a populated table and has no safe default');
        if (expected.sequences.some((s) => s.table === column.table && s.column === column.name))
          unsafe(object, 'missing identifiers on a populated table cannot be reconstructed safely');
      }
      await client.query(
        `ALTER TABLE ${target} ADD COLUMN ${name} ${column.type}${column.default ? ' DEFAULT ' + column.default : ''}${column.required ? ' NOT NULL' : ''}`,
      );
      continue;
    }
    if (found.type !== column.type || found.identity || found.generated)
      unsafe(
        object,
        `expected ${column.type}, found ${found.type}${found.identity || found.generated ? ' with identity/generated semantics' : ''}`,
      );
    if (found.default !== column.default) {
      if (found.default !== null)
        unsafe(object, `existing default ${found.default} differs from ${column.default ?? 'no default'}`);
      await client.query(`ALTER TABLE ${target} ALTER COLUMN ${name} SET DEFAULT ${column.default}`);
    }
    if (found.required !== column.required) {
      if (found.required) unsafe(object, 'unexpected NOT NULL constraint');
      if ((await client.query(`SELECT 1 FROM ${target} WHERE ${name} IS NULL LIMIT 1`)).rowCount)
        unsafe(object, 'NULL values prevent installing NOT NULL; existing values require review');
      await client.query(`ALTER TABLE ${target} ALTER COLUMN ${name} SET NOT NULL`);
    }
  }
  for (const sequence of expected.sequences) {
    await client.query(
      `ALTER SEQUENCE ${tableName(sequence.name)} OWNED BY ${tableName(sequence.table)}.${ident(sequence.column)}`,
    );
    const {
      rows: [{ maximum }],
    } = await client.query(`SELECT max(${ident(sequence.column)})::text AS maximum FROM ${tableName(sequence.table)}`);
    const {
      rows: [{ last_value, is_called }],
    } = await client.query(`SELECT last_value::text,is_called FROM ${tableName(sequence.name)}`);
    if (maximum !== null && BigInt(last_value) + (is_called ? BigInt(sequence.increment) : 0n) <= BigInt(maximum)) {
      // ALTER SEQUENCE RESTART is transactional; setval() would survive rollback.
      await client.query(
        `ALTER SEQUENCE ${tableName(sequence.name)} RESTART WITH ${BigInt(maximum) + BigInt(sequence.increment)}`,
      );
    }
  }
  for (const constraint of expected.constraints) {
    const definition = (value) => value.replace(/ NOT VALID$/, '');
    const found = actual.constraints.find((c) => c.table === constraint.table && c.name === constraint.name);
    if (found && definition(found.definition) !== constraint.definition)
      unsafe(constraint.table + '.' + constraint.name, 'constraint definition differs from the baseline');
    const equivalent =
      found ??
      actual.constraints.find(
        (c) => c.table === constraint.table && definition(c.definition) === constraint.definition,
      );
    if (!equivalent)
      await client.query(
        `ALTER TABLE ${tableName(constraint.table)} ADD CONSTRAINT ${ident(constraint.name)} ${constraint.definition}`,
      );
    else if (!equivalent.valid)
      await client.query(`ALTER TABLE ${tableName(constraint.table)} VALIDATE CONSTRAINT ${ident(equivalent.name)}`);
  }
  for (const index of expected.indexes) {
    const found = actual.indexes.find((i) => i.name === index.name);
    if (!found) await client.query(index.definition);
    else if (!found.valid || found.definition !== index.definition)
      unsafe(index.name, 'index is invalid or its definition differs from the baseline');
  }
  for (const fn of expected.functions) {
    const found = actual.functions.find((f) => f.name === fn.name && f.arguments === fn.arguments);
    if (!found) await client.query(fn.definition);
    else if (found.definition !== fn.definition) unsafe(fn.name, 'function definition differs from the baseline');
  }
  await client.query('SET LOCAL search_path=public');
  // Only Node-owned singleton state is initialized on legacy installations.
  await client.query(
    'INSERT INTO public.node_newsroom_states(id,created_at,updated_at) VALUES(1,now(),now()) ON CONFLICT DO NOTHING',
  );
  return true;
}
