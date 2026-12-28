# Angular profiles, interests and wallpaper histories

Full-page requests now mount Angular on these routes:

Wallpaper histories additionally use the [Angular shared layout](angular-shell.md)
and load no Turbo/Stimulus. Profile viewing and interest pages keep the existing
shared layout until their next rollout.

| Page | Routes |
| --- | --- |
| Profile shell and isolated document | `/users/:username`, `/users/:username/profile-document` |
| User interests | `/users/:username/kinks` |
| Interest details | `/kinks/:id` |
| Received and sent wallpapers | `/users/:username/history`, `/users/:username/sets` |

The profile shell retains its iframe. Custom HTML/CSS remains in the profile
document, while Report and its dialog stay outside that document. The shell
observes the inner header to position reporting controls. Profile markup passes
through the existing server sanitization and domain filtering before insertion;
the content directive preserves direct-child selectors in custom biographies.
The profile editor, style manager/gallery/previews and standalone tracker/social
pages retain their existing implementations.

## Data and actions

Angular uses `Accept: application/json` and `X-Walltaker-View: profiles` on the
existing routes. Explicit projections supply public display fields and permitted
controls, never raw service graphs, passwords or email addresses. The existing
API-key panel receives the current key only in the owner's profile document.
Outer shells, interest details, other viewers and public previews never receive
that key through the Angular model. Responses use `no-store` and vary on the
representation headers. JSON refreshes do not create profile-visit events.

Interest add/star/remove, e621 status checking, API-key generation, tracker logging,
pledge failure, kennel release and reports use the existing authorized operations.
CSRF and actor/surrender/ownership rules remain enforced by Node and business
services. Validation errors retain form values, controls disable during writes,
and writes are not automatically retried. Pledge failure keeps confirmation.
Interest responses use the authoritative current list after a mutation so deleted
memberships cannot reappear from an earlier request's graph.

Signed card cable updates invalidate the authorized profile model and cancel
Turbo HTML changes inside the Angular feature. Interest lists refresh along with
the profile without discarding their drafts. Requests/listeners/observers/charts
are cleaned up with their components. Shared navigation and legacy login/rollout
redirects leave the profile iframe at the top level.

## Source and rollout

Source lives under `frontend/angular/src/app/features/profiles`, with external
component HTML, services, types and the sanitized-content directive. The feature
reuses shared cards, user references and the activity chart (now under
`app/shared/components/activity-chart`). `profiles.main.ts` chooses the outer
shell or page root, and the asset build publishes `profiles.js`.

Set `WALLTAKER_ANGULAR_PROFILES=false` and recreate the web service to restore
the original pages independently of the other Angular flags. Embedded apps can
set `angularProfiles: false`. Legacy Turbo frame requests retain their fragments,
and direct top-level profile-document navigation still redirects to the shell.

## Verification

```sh
cd apps/web
WALLTAKER_TEST_BROWSER=/path/to/chromium node --import tsx --test --test-concurrency=1 test/angular-profiles.test.js
```

Isolated fixtures cover owner/other/signed-out privacy, sanitized CSS/HTML,
legacy frames/editors/rollback, refresh accounting, CSRF/authorization/ownership,
interest mutations, validation/draft preservation, API-key rotation, tracker
logging, pledge confirmation, kennel release, reporting isolation, live cards,
tag checks and history grouping. Layout comparisons cover profile viewing,
interest lists/details, sent/received/empty histories at 1440px and 390px in both
themes. Measurements and screenshots are saved in
`/tmp/walltaker-angular-profiles-parity`.
