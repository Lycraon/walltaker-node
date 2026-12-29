# Angular wallpaper pages

The individual `/links/:id` page now mounts Angular, including current-wallpaper
preview and expansion, search/Post ID tabs, e621 filters/results/selection,
overwrite confirmation, comments, reactions, and owner tools. Client setup,
widget links, owner-only controls, viewers and fork notices are also retained.
The page and header now use the [Angular shared layout](angular-shell.md), without
loading Turbo or Stimulus.

## Boundaries and permissions

Node continues to own sessions, authorization, link visibility, CSRF, bans,
selection policy, wallpaper updates, comments, reactions and deletion. Angular
uses those same endpoints with `Accept: application/json` and
`X-Walltaker-View: wallpaper`. An explicit projection supplies display fields,
permitted controls, CSRF and media/stream tokens; account records, API keys and
private RPC credentials are omitted. Responses use `no-store` and vary on the
representation headers. Refreshing display data does not record another link
view activity event.

Existing `/links/:id` JSON clients, Turbo frame responses, embeds, the setup
wizard and message-attachment search retain their original contracts. Only full
individual-link pages bootstrap `angular-app.js` (or the compatibility
`wallpaper.js` bundle when `WALLTAKER_ANGULAR_SHELL=false`). Set
`WALLTAKER_ANGULAR_WALLPAPER=false` and recreate/reload the web service to restore
the original page, independently of discovery and link-management flags.
Embedded servers can set `angularWallpaper: false` in `createApp`.

## Angular source

The feature lives in `frontend/angular/src/app/features/wallpaper`:

```text
wallpaper/
├── wallpaper.component.ts
├── wallpaper.component.html
├── components/
│   ├── e621-search/   # component.ts and external component.html
│   ├── comments/
│   └── preview/
├── services/wallpaper.service.ts
└── types/wallpaper.type.ts
```

It reuses the shared card, user-reference component, sanitized-text pipe and
page client. Angular owns all page DOM and event handlers: no Stimulus controller
or Turbo frame is needed. The shared realtime service subscribes directly using
the existing signed tokens. Incoming card/details/viewer streams invalidate the
authorized view model; comment streams refresh the comment list, queueing updates
during a send. Incoming HTML is never inserted. Presence uses the existing
WebPresenceChannel and rejoins the link after reconnect. Listeners, subscriptions, requests
and timers are cleaned up with their components.

The e621 component imports the same `e621_search_state.js` utility as Hotwire.
It retains the `walltaker:e621-search:v1` storage format, old per-link fallback,
draft and submitted query/page, random seed, and Advanced Filters state. Tag
highlights are derived from the draft and exact case-insensitive matches toggle
in either direction. Editing a draft does not perform a search. Superseded
requests are aborted; failures retain existing results and offer retry. Selection
only sends after Set Wallpaper and, for a recently changed wallpaper, confirmation.
Sending preserves results, marks prior sends for the current recipient, and
refreshes the current wallpaper. Page changes retain enough height for shorter
result sets, and Clear removes results and remembered query while preserving the
filter accordion preference.

Native dialogs use the existing modal styles, with scoped handling for the
native `open` attribute and mobile bottom-sheet placement. No global modal or
legacy selector behavior is changed.

## Verification

Run the standard build, type checks and web suite. Browser checks use a local
server and fake services and do not change real accounts:

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test test/angular-wallpaper.test.js
```

The tests cover projected-data privacy and escaping, unchanged API/frame
contracts and rollback, CSRF, bans and owner-only rules, filters/pages, saved
drafts, tag toggles, selection/confirmation, sending, comments, reactions and
live refreshes. Layout comparisons check owner, visitor, signed-out and
owner-restricted pages at desktop/mobile widths in both themes, including the
setup header and its expanded instructions and client controls. Measurements
and screenshots are saved under `/tmp/walltaker-angular-wallpaper-parity`.
