# Automatic Rails database upgrades

The existing Compose `migrate` service automatically upgrades supported Rails
databases before validating and registering the Node baseline. Deploy normally
with `scripts/compose up -d --build` (or the existing deployment workflow).
Administrators do not need to run SQL, install Ruby, change the PostgreSQL
container, or alter migration history. PostgreSQL 14 is supported and used by the
integration tests. Take a normal database backup before deploying and stop Rails
writers/workers during the cutover: the upgrade takes exclusive locks on existing
baseline tables while checking data and installing objects.

## Supported Rails versions

The latest entry in `public.schema_migrations` must be one of:

| Latest Rails migration                    | Support                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `20261018000000` (`CreateProfileDomains`) | Supported, including an empty `node_schema_migrations` left by a failed attempt. |
| `20261018163000` (`RestorePopoutViewer`)  | Supported; it has the same schema and only changed client records.               |

Older, newer and empty Rails histories require explicit compatibility review and
are rejected with the detected version and supported versions. The version is
an eligibility check; object definitions and existing data are also checked.
The upgrader never inserts, deletes or modifies Rails migration history and never
pretends later Rails data migrations ran.

The schema comparison uses the upstream
[Rails schema](https://github.com/Lycraon/walltaker/blob/main/db/schema.rb)
(Git blob `4c062388110334423d37436020a2521b3322b40d`) and the immutable Node
[`db/schema.sql`](../db/schema.sql). Rails already supplies the application
tables, `ability` enum and their columns. Node additionally requires fourteen
tables for events, automation jobs/schedules, browser sessions, activity receipts
and newsroom state, their sequences/defaults/keys/indexes, and the
`walltaker_api_authenticate(text)` function. Numbered Node migrations subsequently
install trigram support and bot controls. Existing accounts, password hashes,
API keys, profiles, wallpapers, comments, relationships, messages, settings,
clients and historical Rails tables are retained.

## Upgrade behavior

1. Acquire the existing session advisory lock. Verify recorded baseline and SQL
   migration checksums and reject unknown migration versions before upgrading.
2. If the Node baseline is absent and `users` exists, detect supported Rails
   history. In one transaction, load the Node baseline into an isolated reference
   schema, read PostgreSQL's canonical definitions, then roll back that reference
   schema to a savepoint. No application tables are dropped or recreated.
3. Lock existing baseline tables and add missing tables, enum types, columns,
   sequences, defaults, indexes, primary/foreign keys, CHECK constraints and
   functions. Verify definitions of existing objects, including column lengths,
   timestamp precision, index predicates and foreign-key delete actions. Validate
   existing unvalidated constraints. Extra Rails tables/columns are retained.
4. Install missing sequence ownership and ID defaults. Advance sequences past
   existing IDs when necessary using transactional `ALTER SEQUENCE RESTART`.
   Existing higher sequence values are preserved. A required missing column can
   be added to a populated table only if the baseline provides a default;
   required values such as identifiers, event timestamps or request keys are never invented.
   Existing NULLs are never silently rewritten to satisfy NOT NULL.
5. Initialize only the Node newsroom singleton, preserving an existing one. Do
   not run fresh-install account/client seeds on existing databases. Run the
   original baseline validation and record its actual checksum only after it
   succeeds, in the same transaction as the upgrade.
6. Apply pending numbered Node SQL migrations with their existing transactional
   checksum tracking, then provision service roles/grants through the existing
   migration entry point. Compose starts dependent services after success.

A failed upgrade or baseline validation rolls back every upgrade change and the
baseline registration, including sequence restarts. An empty Node tracking table
may remain, as before. Numbered SQL migrations retain their separate transactions;
if a later SQL migration fails, rerunning resumes from the last committed
migration. Repeated/concurrent runs are safe under the existing advisory lock.
Completed Node installations follow their existing numbered-migration path;
fresh installations still load the baseline and seed normally. `--check` remains
read-only and reports a pending/missing baseline without upgrading it.

## Failures requiring review

The migrate service reports the affected object and reason. Examples include an
unsupported Rails version, an incompatible column type/default, a required
missing column with no safe default on a populated table, an index/constraint
with a conflicting definition, duplicate values blocking a unique index, and
orphaned references blocking a foreign key. Review the named definition or
records against your backup and the expected schema, resolve the conflict, then
rerun the same service. Do not delete data or edit migration tracking rows to
force adoption. Application services remain blocked if migration fails.

## Integration coverage and fixture provenance

[`apps/db-worker/test/fixtures/rails-schema.rb`](../apps/db-worker/test/fixtures/rails-schema.rb)
is the upstream Rails schema at the blob above. Its SQL fixture was generated by
loading that file with Active Record **7.2.3** and `pg` **1.7.1** into an empty
PostgreSQL **14.24** database, then running
`pg_dump --schema-only --no-owner --no-privileges --no-comments`. Dump comments,
blank lines and psql-only `\restrict`/`\unrestrict` commands were removed so the
fixture can be loaded through `pg`. To regenerate, install those gems, connect
Active Record to a disposable empty database, and `load` the saved `.rb` file.
Ruby is needed only to regenerate the fixture, never in production or normal CI.

`rails-records.sql` contains actual upstream migration version names through
`20261018000000` plus synthetic application records. Tests load these fixtures
directly, without creating the database from the Node baseline. They verify all
application rows and original table identities, both supported versions,
concurrent migration, partial upgrades, sequence generation, required constraints,
read-only checks, retries, and rollback after incompatible definitions, duplicate
data, orphaned references and failed baseline validation. Existing fresh/Node
checksum and SQL rollback tests remain enabled.

Run `./scripts/test` for the existing Docker-based suite, or set
`TEST_DATABASE_URL` to a disposable PostgreSQL 14 admin database and run
`node --test apps/db-worker/test/migrations.test.js`. The test role needs
permission to create/drop disposable test databases. Tests never use production
application records or change the database named in that URL.
