# Angular link management

The `angular` branch renders Your Links (`/links`), New Link (`/links/new`) and
Edit Link (`/links/:id/edit`) with Angular. These pages and individual link details
now use the [Angular shared layout](angular-shell.md) without Turbo or Stimulus.
The setup wizard remains on its existing implementation.
This batch also carries over the e621 mobile layout, remembered Advanced Filters,
and search-tag highlighting/toggling changes from `dev-ggthekitty` so the test
deployment retains those improvements.

The migrated pages retain the existing markup, global styles, labels and server
permissions. Settings save through the existing create/update operations with
CSRF tokens and the same attribute allowlist. Validation errors retain submitted
fields. Update and Test still saves before checking e621 availability. Ability
toggles and adding, starring or removing profile interests refresh their controls
without overwriting unsaved settings. List cards reuse the same Angular component
as discovery and refresh authorized JSON when their cable stream updates.

The existing `/links` and `/links.json` JSON APIs remain unchanged. Angular asks
for its view model using both `Accept: application/json` and
`X-Walltaker-View: links`. The projection contains only display fields, form
values, the CSRF token and permitted controls; account graphs and API keys are
omitted. Responses are private to the current request (`Cache-Control: no-store`)
and vary on the representation headers. Ordinary form submissions and Turbo frame
requests retain their existing responses. Successful saves navigate to the link
page and display its existing flash notice.

Set `WALLTAKER_ANGULAR_LINKS=false` and recreate the web service to restore the
existing link templates, independently of `WALLTAKER_ANGULAR_DISCOVERY`.
Embedded servers can set `angularLinks: false` in `createApp`.

## Source layout

All Angular source lives under `apps/web/frontend/angular`. Components use
external `.component.html` templates. Existing site styles stay in the shared
stylesheet; there are no empty component stylesheets or placeholder guards.
Authentication, authorization and HTTP routes continue to be enforced by Node.

```text
frontend/angular/
├── tsconfig.json
└── src/
    ├── discovery.main.ts
    ├── links.main.ts
    ├── wallpaper.main.ts
    ├── dashboard.main.ts
    ├── profiles.main.ts
    ├── standalone.main.ts             # shared layout and selected feature
    └── app/
        ├── core/
        │   ├── components/app-shell/   # shared layout and external template
        │   └── services/              # page client, shell and direct realtime
        ├── shared/
        │   ├── components/link-card/       # component.ts + component.html
        │   ├── components/pagination/      # component.ts + component.html
        │   ├── pipes/terms.pipe.ts
        │   └── types/link-card.type.ts
        └── features/
            ├── discovery/
            │   ├── discovery.component.ts
            │   ├── discovery.component.html
            │   └── types/discovery.type.ts
            ├── links/
            │   ├── link-management.component.ts
            │   ├── link-management.component.html
            │   └── types/link-management.type.ts
            ├── wallpaper/                  # individual link, search, preview and comments
            ├── dashboard/                  # homepage, pledge and client lists
            └── profiles/                   # viewing, interests, wallpaper histories
```

The standalone entry mounts the selected page within the shared layout. Separate
feature entry points remain for shell rollback and legacy profile pages. Shared transport
handles same-origin credentials, JSON errors and server login/rollout redirects.
The Angular compiler checks all features and their external templates in one
pass. `scripts/build-angular.js` links and bundles the resulting entry points;
the normal asset watcher also rebuilds when templates change.

## Verification

Run the standard web build, type checks and test suite. With a local Chromium:

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test --test-concurrency=1 test/link-management.test.js test/discovery.test.js
```

The browser fixture uses fake services and makes no changes to real accounts.
It covers navigation/Back, form controls, validation, Update and Test outages,
abilities, interests, preserved drafts and live card updates. Layout comparisons
cover populated/empty lists and new/edit/enabled-ability forms at 1440px and
390px in both themes. Differences over one pixel fail; measurements and
screenshots are saved to `/tmp/walltaker-angular-management-parity`.

The New Link page was also compared directly with `walltaker.com` at both widths
and in both themes: control geometry, colors, fonts and spacing matched. Live
checks used the shared account without saving settings; Edit Link mutations were
verified with the isolated browser fixture.
