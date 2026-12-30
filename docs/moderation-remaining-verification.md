# Moderation and help verification

Test site: **https://devenv.playctrl.me**, branch `node`.

These pages use native Node routing, forms, templates and assets. Reports and
administration call the existing Node moderation policies.
No saved queries or dashboards need to be copied to new tables.

## Pages to review

Use desktop/mobile widths and the existing light/dark themes for ordinary site
pages.

| Page                  | URL                                                                | Access and checks                                                                         |
| --------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Help                  | `/help`                                                            | Public; original text, client list, native images and guide links                         |
| FAQ                   | `/help/faq`                                                        | Public; original text and navigation                                                      |
| Client guide          | `/help/client_guide`                                               | Public; highlighted code/examples and horizontal overflow                                 |
| Older client guide    | `/help/deprecated_client_guide`                                    | Public; original examples and highlighting                                                |
| Report user           | `/users/<user_id>/reports/new`                                     | Signed in; open from a profile, submit a disposable report                                |
| Report link           | `/links/<link_id>/reports/new`                                     | Signed in; open from a visible link, submit a disposable report                           |
| Admin dashboard       | `/mod_tools`                                                       | Admin; navigation, counts and existing feature-toggle controls                            |
| CSP violations        | `/mod_tools/csp_reports`                                           | Admin only; grouped reports, severity filters, safe text, capacity/rate counters; [reporting details](content-security-policy.md#administrator-reporting) |
| PornBot & PornLizards | `/mod_tools/bots`                                                  | Admin; per-mode tags, timing, batch limits, worker status, Save, Start/Stop and Check now |
| Invites               | `/mod_tools/invites`                                               | Admin; generate/delete, redeemed state, pagination and invite-only toggle                 |
| Link emoji            | `/mod_tools/emoji_links`                                           | Admin; create/edit/delete on a disposable link                                            |
| User icons            | `/mod_tools/user_icons`                                            | Admin; create/edit/delete for a disposable account                                        |
| Wallpaper clients     | `/mod_tools/clients`                                               | Admin; create/edit/delete, section/device choices and ordering                            |
| Domain review         | `/mod_tools/profile_domains`                                       | Admin; pending/approved/blocked tabs, independent pagination and review actions           |
| Account lookup        | `/mod_tools/users?query=<username>`                                | Admin; account fields, profile source, flags and validation                               |
| Deleted accounts      | `/mod_tools/users/deleted`                                         | Admin; restore and permanent purge on disposable accounts                                 |
| Password tool         | `/mod_tools/passwords`                                             | Admin; instructions and both email-match modes; issued token appears only after POST      |
| Quarantine            | `/mod_tools/quarantine`                                            | Admin; recent visits, quarantine/revive, original IP-ban controls                         |
| Recent events         | `/mod_tools/events`                                                | Admin; event properties, previews and original IP-ban controls                            |
| Reports               | `/mod_tools/reports`                                               | Admin; also `?closed=1`, user/link targets and snapshots                                  |
| Report detail         | `/mod_tools/reports/<report_id>`                                   | Admin; snapshot escaping, account/link actions and Close ticket; `/edit` is an alias      |
| System analytics      | `/mod_tools/analytics/system`                                      | Admin; machine, database, Redis and queue sections                                        |
| Activity analytics    | `/mod_tools/analytics/activity`                                    | Admin; totals and chart                                                                   |
| Lizard tools          | `/lizard_tools`                                                    | Admin or existing lizard role; mascot navigation                                          |
| Mascot lists          | `/lizard_tools/ki`, `/lizard_tools/warren`, `/lizard_tools/taylor` | Same role; native wallpaper cards and pagination                                          |

## Bot controls

Open **Mod Tools → PornBot & PornLizards**. Each bot has separate tags for the
link owner's normal/perverted preference. Checks run every 60–86,400 seconds;
the wallpaper cooldown can be 0–604,800 seconds, and each check selects at most
1–60 links. Cooldown measures time since any wallpaper change on that link.
Existing link opt-ins, mascot selection, themes, blacklists and media rules
still apply. Original defaults are preserved until saved.

Save settings before using Start/Stop or Check now. Start and Check now enable
the bot and schedule an immediate check; the worker normally notices within
five seconds. Stop disables its checks and invalidates queued/in-flight
selections before wallpaper persistence. Changes remain saved across restarts;
older forms are rejected if another administrator changed that bot.

Worker health comes from scheduler checks, not just the enabled flag. Refresh
status to see the latest heartbeat, next check and job counts for the current
settings. These controls manage the four bot schedules inside the existing
Node worker; a worker outage still requires restoring the API service. A
missing/inactive system account is identified and cannot be started.

Deploy the SQL migration and rerun provisioning with `scripts/devenv run --rm
--no-deps migrate` (use `scripts/compose` outside this preview). Bot state is in
`node_bot_settings`. Moderation can change settings/schedules; automation and
the wallpaper writer can only read the settings. Administrative mutations use
the existing audited, actor-checked moderation commands and CSRF-protected forms.

## Database administration and evidence preservation

Blazer was removed following a stored XSS incident. Its public `/blazer` routes,
internal `/_internal/blazer/` endpoints, SQL execution service, scheduled checks,
notifications and frontend assets are unavailable, including to administrators.
Database administration is performed exclusively through Dokploy.

The existing `blazer_*` tables, especially `blazer_audits`, remain forensic
evidence. Do not delete, truncate or modify historical records. The schema,
baseline validation and legacy schema fixtures retain those tables. This removal
adds no database migration and performs no role or data deletion.

Remove `BLAZER_DB_USER`, `BLAZER_DB_PASSWORD` and `BLAZER_DATABASE_URL` from
Dokploy deployment settings when rolling out this revision. Application and Compose
configuration no longer consume them; provisioning no longer creates or grants the reader role. Existing roles
and historical logs are preserved. Review any existing reader role access through
Dokploy as part of incident response, without deleting evidence.

Rebuild and recreate the application services with fresh frontend assets; retire
any previously generated Blazer assets rather than mounting an old asset directory.

Activity analytics uses its own `activity-chart` controller. Shared Chartkick and
Chart.js dependencies remain available to moderation and dashboard charts.

## Verification

- Run the web tests for moderation, chart markup, footer navigation, removed URLs
  (including administrator sessions), and rejected backend RPC operations.
- Run the API tests to verify removed endpoints with former service credentials
  and administrator actor IDs, plus ordinary wallpaper API and health behavior.
- Run database migration tests and provisioning against a disposable database;
  existing schema/baseline validation and forensic records must remain intact.
- Build production assets and run the existing integration suite. No replacement
  web SQL tool is provided.

See [the cutover notes](node-only-cutover.md) for the Node architecture.
