# Footer commit metadata

The footer identifies the Git checkout used to build the web image: the first
nine characters of its full SHA, a link to that exact commit in
`Lycraon/walltaker-node`, and the relative age of its Git committer timestamp
(`%cI`). It never looks up GitHub's current branch head at runtime.

## Why the previous implementation became stale

Commit `87134ded8197285ea9aea3b6902dfffbeb7e5bce` moved metadata from Compose runtime
environment values into Docker build arguments. `scripts/compose` could populate
the arguments from Git, but Dokploy invokes Compose directly and never runs that
wrapper. Empty values or manually pinned deployment variables therefore became
part of the image. Declaring those arguments before the frontend build also
invalidated dependency and asset caches whenever their values changed.

The preview watcher recreates the web container after a Git HEAD change. With
metadata baked only into an old image, recreation alone did not refresh it.

## How automatic metadata works

The web Dockerfile has an independent `metadata` build stage. It reads the source
checkout through a read-only BuildKit bind mount and runs Git once to retrieve
the full hash and committer timestamp of `HEAD`. This works with Dokploy's
normal shallow GitHub clone, including detached HEAD and packed refs.

The web-specific Docker ignore file allows only Git HEAD, refs, packed refs,
shallow boundaries and objects into this build mount. Git configuration (which can contain credentials),
hooks and reflogs remain excluded. Explicit frontend copy paths keep this Git
data out of both the frontend stage and the final image. Only the resulting
`/app/web/build-metadata.json` is copied from the metadata stage. Git is installed
only in that build stage; it is absent from the final image.

HEAD/ref/object contents participate in the metadata step's cache checksum. A
new commit, including an empty or backend-only commit, changes the manifest and
therefore the web image. It does not invalidate frontend dependency installation
or compilation. The manifest is copied after the application's other layers.

At web startup, metadata is selected in this order:

1. The actual local checkout, when available (native local development).
2. The image's manifest, or the refreshed manifest mounted in a live preview.
3. Legacy `COMMIT_HASH` and `RELEASE_CREATED_AT` values, only when neither a
   checkout nor a manifest exists.

An empty image manifest is authoritative and preserves `Commit unavailable`.
Old runtime environment values cannot override it or a valid image manifest.
Commit links are derived from the selected full hash, so `COMMIT_LINK` cannot
point an automatically identified release at an unrelated or outdated commit.
Invalid timestamps are omitted without breaking the footer.

## Dokploy

No custom command, webhook, pre-deploy hook, per-commit environment update, or
additional service is required for a standard GitHub-based Compose deployment.
Use the repository's `docker-compose.yml` with its repository-root build context
and the normal build-enabled deployment command. Builds require BuildKit, as
provided by current Docker/Dokploy installations.

After reviewing and publishing this change yourself:

1. Open the existing Compose service in Dokploy.
2. Under **Settings → Source**, retain GitHub, the intended branch, and
   `docker-compose.yml`. Keep the normal repository-root context.
3. Retain the normal build-enabled deployment command. If you previously
   configured a command using `--no-build` or only restarting containers, restore
   Dokploy's default deployment command so source changes build a new image.
4. In **Environment**, remove manually pinned `COMMIT_HASH`, `COMMIT_LINK`,
   `RELEASE_CREATED_AT`, `WALLTAKER_GIT_COMMIT_HASH` and
   `WALLTAKER_GIT_COMMIT_TIME` values if present, then save. Automatic checkout
   metadata already takes precedence, so this is cleanup, not a requirement for
   correct metadata in a normal Git checkout.
5. When ready, deploy normally and compare the footer link with the commit
   recorded for that deployment. Repeat after a subsequent backend-only commit.
   Do not disable build caching; the metadata step handles invalidation.

No Dokploy configuration has been changed by this fix. If the service already
uses the standard settings above, only a normal future deployment is needed.

### Verified Dokploy behavior

The implementation does not assume variables such as `GIT_COMMIT_SHA` or
`SOURCE_COMMIT`. The inspected Compose environment generator adds `APP_NAME`,
`COMPOSE_PROJECT_NAME`, Docker configuration, and configured environment values;
it does not automatically add a commit hash or commit timestamp. Dokploy's GitHub
provider leaves a shallow Git checkout in the build directory, and the standard
Compose command includes `up -d --build --remove-orphans`.

Sources checked for this change:

- [Dokploy Compose environment documentation](https://docs.dokploy.com/docs/core/docker-compose#environment)
- [Dokploy GitHub clone implementation](https://github.com/Dokploy/dokploy/blob/main/packages/server/src/utils/providers/github.ts)
- [Dokploy Compose command/environment implementation](https://github.com/Dokploy/dokploy/blob/main/packages/server/src/utils/builders/compose.ts)
- [Dokploy's bundled Buildx and Compose plugins](https://github.com/Dokploy/dokploy/blob/main/Dockerfile)
- [Docker bind-mount cache invalidation](https://docs.docker.com/build/cache/invalidation/)
- [Dockerfile-specific ignore files](https://docs.docker.com/build/concepts/context/#dockerignore-files)

## Local, preview and pruned builds

`scripts/compose` still exports checkout identity and now writes an ignored,
public-only `.build-metadata.json` before invoking Compose. `scripts/devenv`
delegates to this wrapper as before. The preview overlay mounts that file at the
image manifest path, so the existing HEAD watcher can refresh the footer by
recreating `node_web` without rebuilding the frontend.

`scripts/prepare-docker.js` writes the same public metadata into the pruned web
context. The metadata stage uses it when Git is unavailable there. Linked Git
worktrees have Git pointers outside Docker's context, so use `scripts/compose`
or the prune preparation script for Docker builds from those worktrees. Native
local development reads worktree Git metadata directly.

For a source archive with neither Git nor prepared metadata, legacy build args
`COMMIT_HASH` and `RELEASE_CREATED_AT` are supported. They must identify that
archive's source. An archive with no metadata builds and starts normally with
the existing unavailable footer. A wrapper run without Git clears an old
generated metadata file instead of silently reusing it.

## Verification

Changed files:

| Files | Purpose |
| --- | --- |
| `apps/web/Dockerfile`, `apps/web/Dockerfile.dockerignore`, `.dockerignore` | Isolated, cache-aware Git metadata extraction and safe application copy paths; permit flattened pruned contexts. |
| `apps/web/src/deployment-metadata.js`, `apps/web/src/server.js`, `apps/web/src/templates/layout.js` | Load the actual source/image identity, derive its exact commit link, and retain footer formatting and invalid/missing-date fallbacks. |
| `docker-compose.yml`, `.env.example` | Make checkout identity authoritative and document legacy archive-only fallbacks. |
| `scripts/compose`, `docker-compose-devenv.yml`, `scripts/devenv-watch.py`, `scripts/prepare-docker.js` | Refresh public metadata for wrappers, preview recreation and pruned builds. `scripts/devenv` already delegates to the wrapper and needs no change. |
| `.gitignore`, `README.md`, `docs/deployment-metadata.md` | Ignore generated identity files and document deployment behavior and checks. |
| `apps/web/test/deployment-metadata.test.js`, `apps/web/test/web.test.js`, `test/scripts/compose_metadata_test.py` | Git/worktree/archive, footer, wrapper, Docker caching and preview regression coverage. |

Run the regular web and script suites:

```sh
npm test --prefix apps/web
python3 -m unittest discover -s test/scripts -p '*_test.py'
```

Run the opt-in Docker regression test with a working BuildKit/Buildx installation:

```sh
WALLTAKER_TEST_DOCKER_METADATA=1 python3 -m unittest discover -s test/scripts -p 'compose_metadata_test.py' -v
```

The Docker test creates disposable Git repositories and uniquely named local
images. It checks a fresh build, a subsequent commit, a backend-only commit, and
a metadata-free build; verifies exact links, nine-character hashes, commit age,
and stale runtime overrides; checks frontend cache reuse and unchanged preceding
image layers; and confirms Git and its checkout are absent from the final image.
It also verifies preview metadata refresh through the file mount without an
image rebuild.
It removes its test image tags and never starts or changes production services.
