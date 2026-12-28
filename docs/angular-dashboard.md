# Angular homepage and dashboard

The homepage (`/`) mounts `walltaker-dashboard` inside the standalone Angular
shared layout and loads `angular-app.js` without Turbo/Stimulus. Disabling
`WALLTAKER_ANGULAR_SHELL` restores the prior `dashboard.js` island and legacy
shared layout. Signed-in users see recent wallpapers, online/browsing users, daily
changes and the activity chart, newsroom controls, totals, newest user,
leaderboard and seasonal pledge controls. The introduction and client tables
also render through Angular for signed-out visitors. The shared header, footer
and notifications now use the [Angular shared layout](angular-shell.md).

## Boundaries

Angular requests the display model from `/` with `Accept: application/json` and
`X-Walltaker-View: dashboard`. Node projects display fields, CSRF and signed
stream/media tokens without exposing account records or service credentials.
Responses use `Cache-Control: no-store` and vary on representation headers.
Refreshes do not count as additional visits or activity events.

Recent-wallpaper and browsing-user cable updates invalidate the authorized JSON
model. Angular cancels their Turbo HTML changes before they can replace widget
elements. A visible dashboard also refreshes once per minute and when returning
to the tab. Superseded reads are aborted; failed reads retain the previous
widgets and offer Refresh dashboard. Chartkick/Chart.js uses the original
chart settings, updates the existing chart and destroys it on teardown.

Pledge failure retains confirmation and sends the existing PUT operation with
CSRF. Stop the presses uses the existing scoop DELETE operation. Node and the
business services retain authentication, surrender restrictions, ownership,
seasonal gates and aired-scoop restrictions. Mutations are submitted once and
are not retried automatically. Signing/history, My Scoops, Edit, Tune in and
profile/link navigation continue to their existing routes.

Set `WALLTAKER_ANGULAR_DASHBOARD=false` and recreate the web service to restore
the original homepage independently of the other Angular flags. Embedded apps
can set `angularDashboard: false`. Existing templates remain as initial HTML
while Angular loads and for legacy Turbo frame requests.

## Source

```text
frontend/angular/src/
├── dashboard.main.ts
└── app/features/dashboard/
    ├── dashboard.component.ts
    ├── dashboard.component.html
    ├── components/
    │   ├── home-intro/        # component.ts and external component.html
    │   └── pledge/
    ├── services/dashboard.service.ts
    └── types/dashboard.type.ts
```

The feature reuses the core page client and shared user-reference and
activity-chart components (`app/shared/components/activity-chart`).
Styles remain in the existing application/dashboard stylesheets.

## Verification

Run the web build, type checks and normal suite. Browser checks use isolated
fake services and do not mutate real accounts:

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test --test-concurrency=1 test/angular-dashboard.test.js
```

The tests cover projection privacy/escaping, signed-out and seasonal variants,
rollback and frames, refresh activity accounting, CSRF/authorization/ownership,
chart rendering, stream invalidation, error recovery, confirmation and scoop
removal. Layout comparisons measure the native and Angular pages at 1440px and
390px in both themes, including active/failed pledges and empty dashboards.
Measurements and screenshots are saved under
`/tmp/walltaker-angular-dashboard-parity`.
