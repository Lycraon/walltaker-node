# Angular discovery migration

The `angular` branch starts the frontend migration with discovery. Node still
owns HTTP routing, sessions, authorization and calls to private business services.
The shared header, notifications, age gate, mascot controls and footer now use
the [Angular shared layout](angular-shell.md), without loading Turbo or Stimulus.

## Migrated routes

| Pages | Routes | Angular behavior |
| --- | --- | --- |
| Site search | `/search`, `/search/index`, `/search/query`, `/search/results` | Query and online filter, results, pagination, empty/loading/error states |
| Browse | `/browse` | New-user and algorithm sections, shared live link cards |
| Browse by interests | `/link_lists`, `/link_lists/:id` | Query and mine/all filters, grouped previews, link lists and pagination |

Angular owns the content under `walltaker-discovery`. Navigation within these
routes fetches JSON and updates browser history. Reloads and shared links retain
the query, filters and page; Back/Forward reload the matching state. New searches
and filter changes reset pagination. Superseded requests are aborted and ignored.
Errors retain the existing content and expose a retry action.

Entering a discovery page through Turbo triggers a document reload using
`turbo-visit-control=reload`. Leaving uses ordinary navigation, including links
in the shared header. Angular and Turbo never render the same content subtree.
Legacy Turbo frame requests continue receiving the original fragments.

## Data and live updates

The existing page routes also accept `Accept: application/json`. The web service
projects private service results into the contract in
`apps/web/frontend/angular/src/app/features/discovery/types/discovery.type.ts`; it returns card fields, groups, filter
state and pagination. These responses use `no-store` and vary on `Accept` and
`Turbo-Frame`. Account records, API keys and internal RPC credentials are omitted.

`termsHtml` is produced only by the existing server-side `linkTerms` sanitizer.
The Angular terms pipe preserves that sanitized formatting, including allowed
styles. Other card text uses Angular's escaped interpolation. Initial state is
serialized in an HTML-escaped attribute, not executable inline JavaScript.

Cards subscribe directly through the shared realtime service using the existing
signed cable tokens. Duplicate cards share a subscription. Incoming messages
debounce a fresh authorized JSON request; their HTML is never inserted. The shared
layout owns header notifications and presence. With `WALLTAKER_ANGULAR_SHELL=false`,
the previous Angular island and legacy transport remain available.
Timers, pending requests and listeners are cleaned up when the component is
destroyed. The websocket gateway and publication protocol are unchanged.

## Build and rollout

`npm run build --workspace=@walltaker/web` compiles Angular templates with `ngc`,
then uses the Angular linker and esbuild to publish the standalone `angular-app.js`
and compatibility `discovery.js` in the existing asset manifest. Angular loads only
on migrated full pages. The
frontend watcher also watches the Angular source directory, including external
component HTML templates. Temporary compiler
output is removed after each build.

The web workspace pins Angular 21 and a compatible TypeScript compiler; other
workspaces retain their compiler versions. Angular compilation runs in a child
process with a bounded heap. Docker's build stage and the preview's memory
limits allow for the compiler/linker; the production server keeps its existing
runtime heap and memory limits.

The migration is enabled by default. Set `WALLTAKER_ANGULAR_DISCOVERY=false` in
the deployment environment and recreate the web service to restore the existing
Hotwire discovery pages. For an embedded server/test, pass
`angularDiscovery: false` to `createApp`. Existing templates remain available
when the migration is disabled, for Turbo fragments, and as initial HTML while
Angular starts.

## Verification

The visual reference is `walltaker.com`. Discovery retains its existing GET form
buttons, filter input, card formatting context, pagination separators and
disabled-link styling. Angular intercepts the form submissions without changing
their native appearance. Template whitespace is preserved where the shared
styles depend on inline spacing. Loading uses the existing fixed progress-bar
style so fetching results does not move the controls or cards.

Run `npm test --workspace=@walltaker/web` for HTTP, template, asset and projection
coverage. Run `npm run check-types --workspace=@walltaker/web` to check both the
existing TypeScript and Angular templates.

For browser coverage, provide a local Chromium executable:

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test test/discovery.test.js
```

The browser fixture uses its own local HTTP server and fake backend; it does not
write to a real account or database. It checks search/filter pagination,
Back/reload, live stream invalidation, failed requests and retry, mobile overflow,
and transitions to/from a Hotwire page. Other HTTP tests cover aliases, signed-out
access, server-side sanitization, data escaping and the rollout switch.

The same browser command also compares Angular with the original templates
using identical content at 1440px and 390px in light and dark themes. It checks
button colors/sizes, headings, fields, cards, interest chips, responses,
pagination and footer positions, including empty states and mine/all filters.
Layout differences over one pixel fail the check. Screenshots and measured
differences are written to `/tmp/walltaker-angular-parity` for review.
