# Angular shared layout and standalone pilots

The dashboard/homepage (`/`), received/sent wallpaper histories
(`/users/:username/history`, `/users/:username/sets`), discovery (`/browse`,
`/search` and its aliases, `/link_lists`, `/link_lists/:id`), link management
(`/links`, `/links/new`, `/links/:id/edit`) and individual wallpapers
(`/links/:id`) now run without Turbo or Stimulus. These pages load
`angular-app.js` and the small shared web components;
they do not load the legacy `application.js` or the separate island entry points.
Other page groups keep their current bundles while migration continues.

The Angular shared layout owns the header/navigation, age dialog, notifications,
mascot/perversion controls, Discord dialog, flashes, newsroom chyron, surrender
status/return controls and footer. The existing URLs, form fields and server
authorization remain in place. Ordinary links/forms navigate between the pilot
pages and legacy routes without a client-side router.

## Realtime

`core/services/realtime.service.ts` connects directly through `@rails/actioncable`
to the existing `/cable` gateway. The service reuses the authenticated presence
channel, signed stream identifiers and existing stream channel protocol. It does
not import Turbo or register stream elements. Subscriptions are shared by token,
released when unused and disconnected with their application. Browser cache
restoration reconnects, and reconnected feeds refresh authorized JSON to catch
missed changes.

Discovery and management share one subscription per visible link, including cards
repeated across groups. Forms release list subscriptions and keep unsaved values.
Wallpaper card/details/viewer feeds refresh the page model without replacing search
or comment drafts. Comment feeds refresh the comment list, queueing changes during
an in-flight send. The presence channel joins the current link after subscription
confirmation, rejoins after reconnect and leaves when the component is destroyed.

The existing server wire format remains compatible with legacy pages. Stream
messages are parsed in an inert template: dashboard/notification/surrender
messages invalidate JSON models, while transient chyron/flash messages project
only text and fixed presentation fields. Incoming HTML, scripts and URLs are not
inserted into the page. The gateway, API service and publishing workers need no
deployment changes.

## Data and permissions

The initial document includes explicit shell/page projections. Subsequent site
control refreshes use `GET /frontend/shell` with `Accept: application/json` and
`X-Walltaker-View: shell`. The response is `no-store`, varies on the representation
headers and does not create additional visit/activity events. It contains the
current user's public identity, CSRF, permitted controls, notifications and signed
stream tokens, never account records, API keys, passwords or private RPC data.

Mascot/perversion changes and notification deletion use their existing endpoints
with the shell header. CSRF, verified session actor and surrender authorization
remain enforced before mutation. Writes are submitted once; failures keep the
existing controls/data and offer refresh. Session changes reload the page.
Age consent retains the existing `age` storage preference and works for the
current page if storage is unavailable.

## Source and rollout

The entry point is `frontend/angular/src/standalone.main.ts`. The shared layout
has external HTML under `app/core/components/app-shell`, with shell types/services
under `core`. The bootstrap selects the feature component using the server's
explicit feature identifier; the shared layout has no feature imports. Existing
feature components are mounted by the same Angular application. The build checks
that this entry point does not include any
`@hotwired` package.

`WALLTAKER_ANGULAR_SHELL=false` restores the prior shared layout and bundle on the
pilot pages after recreating/reloading the web service. Their existing Angular
feature flags remain independent. Embedded servers can use `angularShell: false`.

Verify a pilot in the console:

```js
!!document.querySelector('[data-angular-shell="ready"]')
typeof window.Turbo === 'undefined'
document.querySelectorAll('turbo-frame, turbo-cable-stream-source, [data-controller]').length === 0
```

## Verification

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test --test-concurrency=1 test/angular-shell.test.js
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test --test-concurrency=1 test/angular-discovery-shell.test.js
```

Fixtures cover clean pilot assets/HTML, private projection boundaries, legacy
routes and rollback, CSRF/session/surrender policies, age consent, notifications,
mascot controls, failure recovery, actual Cable subscribe/receive/reconnect
frames, presence and safe handling of transient messages. They use mocked
websockets, images and external icon geometry without real account writes.
Layout comparisons cover signed-in/out, notification and Discord popovers,
delegation and active/pending/revoked surrender banners, dashboard/history pages
at 1440px and 390px in both themes. Artifacts:
`/tmp/walltaker-angular-shell-parity`.

The workflow suite covers standalone discovery/search/history navigation,
deduplicated card subscriptions, settings validation and Update and Test, wallpaper
selection/confirmation, concurrent comments, reconnect/presence and navigation from
legacy pages. It compares discovery, management and owner/visitor/anonymous/restricted
wallpaper layouts with the previous Angular islands at both widths and in both
themes. Measurements and any failure screenshots are saved under
`/tmp/walltaker-discovery-shell-parity`.
