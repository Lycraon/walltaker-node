# Node web service

`node_web` is the browser HTTP service on port 3004. Browser flows use native
JavaScript templates and the native esbuild asset pipeline. Discovery, link
management, individual links, the homepage, profile viewing and interests use
Angular; the shared layout
and other page groups retain Hotwire.
There is no fallback HTTP proxy, ERB evaluator or Rails asset/view manifest.
The web service has no database credentials; `src/backend.js` provides an explicit
allowlist of authenticated private operations on Node accounts/business services.

Routes are grouped in `src/*-routes.js`. They retain the existing URLs, form fields,
Turbo frames and visible wording. `ctx.authorize()` delegates role/surrender
checks to the session authority; mutations derive the actor from that verified
session and check CSRF before a context/session transition. URL-encoded, multipart
and JSON forms have size/complexity limits and reject prototype keys. Redirects
stay on the configured public origin. Flash cookies preserve previous sessions;
authentication uses revocable opaque Node browser cookies.

Templates use the escaping `html` tag. Only code-created fragments can contain
trusted markup. Profiles/message formatting have dedicated sanitizers. The
application bundle includes Turbo, Stimulus, Action Cable protocol support,
Chartkick/Chart.js, editor components and the reused frontend controllers under
`app/javascript`; that directory contains JavaScript, not a Rails application.
Styles/images/media under `app/assets` are ordinary build inputs.

Angular owns `/search`, `/search/query`, `/browse`, `/link_lists` and
`/link_lists/:id`, including the existing search aliases. These routes return a
projected browser model for `Accept: application/json`; private service graphs
and session secrets remain server-side. Initial HTML includes escaped data and
the existing template content. A separate, content-addressed `discovery.js`
bundle replaces that content with Angular components. Angular's compiler checks
templates ahead of time, and esbuild links/bundles the result without a runtime
template compiler. Your Links, New Link and Edit Link load a separate
`link-management.js` bundle, reusing the shared link cards. Each migrated page
loads its own feature bundle. All Angular components and their external HTML
templates live in `frontend/angular/src/app`, grouped into `core`, `shared`
and `features`.

Individual `/links/:id` pages load `wallpaper.js`, including Angular wallpaper
preview, search, selection, comments and reactions. The existing API, embeds and
message-attachment search retain their response formats. See the
[wallpaper migration](../../docs/angular-wallpaper.md) for boundaries and checks.
`WALLTAKER_ANGULAR_WALLPAPER=false` restores the original individual-link page.

The homepage (`/`) loads `dashboard.js` for the signed-in dashboard and signed-out
introduction/client lists. Activity charts, recent wallpapers, browsing users,
newsroom controls, totals, leaderboard and seasonal pledge controls retain the
existing styles and permissions. `WALLTAKER_ANGULAR_DASHBOARD=false` restores the
original homepage. See the [dashboard migration](../../docs/angular-dashboard.md)
for transport, source layout and checks.

Profile viewing, user interests, interest details and wallpaper histories load
`profiles.js`. The profile shell keeps custom CSS inside its iframe, and owner
controls use the existing authorization/CSRF checks. Profile editing and style
management retain their current implementation. See
[Angular profiles](../../docs/angular-profiles.md) for routes and verification.
`WALLTAKER_ANGULAR_PROFILES=false` restores this page group.

The dashboard and wallpaper histories use an Angular shared layout and direct
Action Cable subscriptions, loading `angular-app.js` without Turbo/Stimulus or
the legacy application bundle. Other pages retain their current bundles.
`WALLTAKER_ANGULAR_SHELL=false` restores the prior shared layout on these pilots.
See [Angular shared layout](../../docs/angular-shell.md) for boundaries and checks.

Set `WALLTAKER_ANGULAR_DISCOVERY=false` and restart/recreate the web service to
restore the Hotwire discovery pages. See [migration boundaries, build details
and verification](../../docs/angular-discovery.md).
Set `WALLTAKER_ANGULAR_LINKS=false` to restore the original link-management
pages independently; see [link management and source organization](../../docs/angular-link-management.md).

`/node-assets/*` serves content-addressed files with ETags and immutable caching.
Audio/video support byte ranges. Old hashes remain readable during preview
rebuilds. Root public files such as `/robots.txt`, `/favicon.ico` and the existing
public CSS/help-image URLs use manifest-backed aliases with shorter caching.
Fonts and Ionicons retain their external providers.

`src/broadcasts.js` renders an explicit allowlist of fragments using the same
wallpaper, comment, message, notification, surrender and newsroom templates as
initial browser pages. Only the API delivery worker can call the HMAC-protected
`POST /_internal/broadcasts/render` endpoint. It accepts authorized record graphs,
never template syntax or user-provided trusted HTML. Nginx blocks private RPC
URLs, and direct callers must still authenticate. The API owns receipt locking,
retries, recipient selection and publication to the Node websocket gateway.

`X-Walltaker-Web: node` and `X-Walltaker-Renderer: node-native` identify native page
responses; `X-Walltaker-Assets: node` identifies native static delivery. Unknown
URLs fail locally before parsing forms or looking up a session. Health is `/up`;
backend outages return safe errors without logging credentials/form contents.

The image builds only with Node. `npm test --prefix apps/web` builds assets
and runs localhost HTTP/template/asset tests. Optional browser scripts under
`test/*.mjs` require an explicitly supplied browser and disposable fixture; they
are not run by the default VPS checks. See the
[page checklist](../../docs/page-verification-checklist.md) for manual review.

The preview uses `scripts/dev.js`: template/server source reloads and frontend
assets rebuild automatically. `scripts/devenv-watch.py` performs bounded image
builds for dependency/Dockerfile changes, runs Node schema migrations, and
validates Nginx before reload. `NODE_WEB_TRUST_PROXY_HOPS=2` matches this VPS's TLS
proxy plus Nginx. Change it when deployment proxy topology changes.

The footer reads `COMMIT_HASH`, `COMMIT_LINK`, and `RELEASE_CREATED_AT` from the
web service environment. `scripts/compose` (also used by `scripts/devenv`)
defaults the hash and date to Git HEAD. The link defaults to that exact commit
in Lycraon/walltaker-node. Explicit deployment variables override these defaults.
The preview watcher refreshes the web container when HEAD changes; uncommitted
edits still reload normally and keep the last committed hash. Deployments
started without the wrapper must provide their own metadata; an absent hash
displays “Commit unavailable”.
