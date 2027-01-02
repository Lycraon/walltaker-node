# Automatic e621 tag validation

Users can still add any interest using the existing name normalization and
length rules. Validation only controls the existing e621 status/link. The
upstream catalog is stored in separate PostgreSQL tables, never as millions of
user interests in `kinks`.

Ordinary tags count as valid even with zero posts. Tags in e621's **Invalid**
category (`6`) are not verified. Active aliases are resolved to their final
destination, which must exist and have a non-invalid category. An alias takes
precedence over the source tag's own record. Missing destinations, cycles and
chains exceeding 32 names are not verified. For example, `chastity` resolves to
the invalid `chastity_(disambiguation)`, so neither is verified; the ordinary
`chastity_device` tag remains valid.

Existing interests are compared with the saved catalog on every API startup,
and updated again when a new export is
imported. Newly added interests get their status through an indexed local
lookup. Adding an interest never calls e621 or rejects a name because it is
missing from e621.

The existing templates already show an e621 link for known valid interests and
the **Test on e621** button for others. Known tags therefore need no button
click. Known invalid names are rejected locally, so the button cannot reverify
them. For a name missing locally, the button resolves active aliases through the
live API and checks the final tag's category, explicitly including zero-post
tags (`search[hide_empty]=false`). A positive result is saved in PostgreSQL so
future checks are local. These exceptional live checks can take multiple
rate-limited metadata requests along an alias chain. Negative API results
are cached in the existing Redis for 60 seconds; an API failure leaves the
previous status unchanged. Recently verified positive results survive export
replacement for the export timestamp's preceding day, covering snapshot lag.

## Startup and persistence

On each wallpaper API process startup:

1. If a successful catalog is already stored, compare every existing interest
   against its active generation and repair mismatched `works_on_e621` flags.
   This local backfill handles interests that predate the feature or were
   restored after the catalog import, even if e621 is offline. Only changed
   flags are written; names and users' interest memberships are unchanged.
2. Fetch e621's small [export index](https://e621.net/db_exports.json), using the
   existing `E621_USER_AGENT` and shared Redis request/cooldown gate.
3. Compare the tags and tag-aliases SHA-256 checksums with PostgreSQL's stored
   fingerprint. If unchanged, stop without downloading either CSV.
4. If changed, stream both official gzip exports into the inactive catalog
   generation in batches of 1,000 names, retaining validity and alias destinations.
   Resolve aliases within PostgreSQL and retain invalid names as explicit
   negative entries. Validate the CSV, compressed byte counts and checksums.
   Quoted fields, embedded newlines and zero-post rows are handled
   by `csv-parse`; compressed/expanded size limits bound downloads.
5. In one transaction, publish the replacement and update existing interest
   flags. Readers keep using the last successful catalog throughout the import.

This runs in the background so readiness does not wait for e621. A PostgreSQL
advisory lock allows only one replica to import at a time. Interrupted or failed
updates retain the last good catalog; the next startup retries. Before the first
successful import, existing flags remain usable and the live button still works.
Graceful shutdown cancels the importer.

Deploying this version and restarting the API automatically backfills existing
profiles, even when the current export has already been imported. No manual
SQL or per-interest button clicks are needed. Profiles display the repaired
statuses when reloaded. Before any successful catalog import, the startup
backfill leaves legacy flags alone.

The catalog survives container replacement in the existing PostgreSQL database.
There are two catalog generations so replacement does not erase the working
copy. No additional service, volume, timer, GitHub request or configuration
variable is required. The standard Compose `migrate` service creates the tables
and grants the existing social database role access. Custom deployments that run
migrations/provisioning separately must run the updated social provisioning
script after applying the migration, as with other schema changes.

The validity update adds `is_valid`, `alias_target` and a small partial index to
the existing catalog table through the normal Compose migration service. Its
validation version is included in both the export fingerprint and the live
cache key. On first startup after upgrading, unchanged exports are downloaded
once to replace the old existence-only catalog and repair previously verified
invalid interests. Old live positives are not carried into that rebuild. Later
updates preserve recent live positives, but an explicit invalid export entry
always wins. Subsequent startups skip the files when their checksums match.

e621 publishes these snapshots daily. The application checks **at startup**, not
periodically: a process left running continues using its last import, plus any
successful live checks, until its next restart. Restarting against an unchanged
export only downloads the index. There is no automatic per-interest HTTP scan.

## Resource use

Normal validation uses PostgreSQL's `(generation, name)` primary-key index; the
entire catalog is not loaded into application memory. Full imports use CPU,
network and database writes only when export checksums or the validation
version change.

An earlier disposable test of the importer, before alias validity tracking,
imported 1,662,303 tags and 73,306 active aliases in about 61 seconds,
downloading roughly 37 MiB of compressed
data. With Node's existing 128 MiB heap limit, sampled heap usage peaked at
40 MiB, process RSS at 158 MiB, and Node used about 49 CPU seconds. One populated
catalog generation, including its index, occupied about 152 MiB in PostgreSQL.
These are observations from that test, not fixed limits or production latency
guarantees. Allow storage for two generations, normal database overhead and WAL.
Alias validity tracking additionally stores alias destinations and their index.
The unchanged-index path was also verified against e621 and made one HTTP request.
Startup also performs one local comparison across the existing interests; it
does not reinsert the catalog or rewrite interest rows whose flags are correct.

## Verification

Automated tests cover zero-post tags, aliases and quoted CSV; automatic status
for existing/new interests; invalid categories and aliases resolving to invalid
or missing destinations; alias chains and cycles; validation-version rebuilds
and old cache isolation; arbitrary unknown interests remaining addable;
positive live results being remembered; unchanged exports; startup backfill
without live tag checks (including while offline); idempotent flag updates;
preservation of legacy flags when no catalog exists; replica coordination;
atomic replacement; download/format/checksum failures; shutdown cancellation;
database permissions; schema upgrades; and the existing web status route.

Use disposable PostgreSQL and Redis instances, with the test URLs set, to run:

```sh
node --test --test-concurrency=1 apps/wallpaper-api/test/*.test.js
node --test apps/db-worker/test/migrations.test.js
npm test --prefix apps/web
```

The integration tests create isolated databases/roles and should not be pointed
at a production database. Live-export import verification is separate from the
automated suite; normal tests use small deterministic export fixtures.

## Upstream references

- [e621 export documentation](https://e621.wiki/db-exports/): daily gzip CSVs,
  index fields, columns and checksums.
- [Export index implementation](https://github.com/e621ng/e621ng/blob/master/app/controllers/db_exports_controller.rb)
  and [serialized metadata](https://github.com/e621ng/e621ng/blob/master/app/blueprints/db_export_blueprint.rb).
- [Tag search implementation](https://github.com/e621ng/e621ng/blob/master/app/models/tag.rb):
  exact `search[name]` matching and the `hide_empty` default.
- [Tag categories](https://e621.wiki/tag-categories/): category `6` means Invalid.
- [Alias implementation](https://github.com/e621ng/e621ng/blob/master/app/models/tag_alias.rb):
  active aliases substitute their destination when searching.
