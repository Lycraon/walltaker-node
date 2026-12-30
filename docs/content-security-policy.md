# Content Security Policy

The Node web service enforces CSP on application responses, including errors.
Each response gets a new 256-bit nonce from Node's cryptographic random source.
Only literal script tags in trusted templates receive it. User HTML, backend
values, request headers and query parameters cannot choose or inherit a nonce.
Document responses use `Cache-Control: no-store`.

The script policy is `script-src 'nonce-<response nonce>' 'strict-dynamic'` with
`script-src-attr 'none'`. Script `unsafe-inline`, `unsafe-eval`, wildcard sources
and a blanket same-origin script allowance are absent. Inline event handlers,
JavaScript URLs, unnonced scripts, `eval` and the Function constructor are blocked.
`object-src 'none'`, `base-uri 'none'` and `form-action 'self'` apply throughout.

## Compatibility

- Turbo and Stimulus load through the nonced application module. Static script
  tags use `data-turbo-eval="false"`. A capture-phase response hook makes fetched
  scripts inert before Turbo processes HTML. Additional render hooks remove
  scripts from bodies, frames and streams, including WebSocket streams. This is
  necessary because a trusted Turbo loader can otherwise reactivate injected
  scripts under `strict-dynamic`. Page-specific behavior belongs in controllers,
  not scripts embedded in returned HTML. Turbo visits retain the existing
  browser document policy; a new fetched response nonce does not replace it.
- Code-guide highlighting uses a controller and fixed, integrity-checked CDN
  resources. It works on full loads and Turbo visits without inline JavaScript.
- `connect-src` allows same-origin requests, the exact public WebSocket origin
  for `/cable`, and the existing Ionicons and Iconify service origins.
  It is derived from the validated public origin, including its scheme and port.
  It does not permit arbitrary WebSocket hosts. `/e621-media` remains same-origin.
- Profile CSS, classes/IDs and formatting are confined to a dedicated sandboxed
  full-width iframe below the topbar containing the visual profile. Private
  API-key controls, CSRF tokens, navigation, reports and editors stay outside it. That document has
  no script permission and its own `script-src 'none'` CSP. Forms, executable
  content and nested frames remain removed. Same-origin resource requests are
  limited to immutable `/node-assets/` files and the signed media endpoint below. Other user HTML rendered in trusted
  documents retains the strict sanitizer. See [profile isolation](user-content-security.md).
  The profile's `img-src` and `media-src` explicitly allow `https://e621.net`
  and `https://*.e621.net`, including media referenced by linked stylesheets.
  This grants no additional script, frame or API connection permissions.
  Profile HTML and authored CSS rewrite valid e621 media URLs to the existing
  signed `/e621-media` proxy, which supplies the e621 referrer. Only `img-src`
  and `media-src` permit that local endpoint; account action URLs stay blocked.
  Profile videos use anonymous CORS; the trusted parent starts muted videos
  marked `autoplay`, since the script-disabled sandbox suppresses native
  autoplay. A CSP allowance alone does not address media request mode or playback.
- Ordinary documents keep `worker-src 'none'`. The advanced editor alone permits
  `worker-src 'self'` for its locally bundled Monaco module worker. The worker
  asset has a limited worker policy; editor scripts retain the nonce policy
  without script `unsafe-inline` or `unsafe-eval`. No remote editor runtime or
  blob workers are allowed.

## Framing

Ordinary pages use `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
`frame-src 'self'` permits the application's profile shell and gallery previews.
The trusted profile-document and profile-preview routes use
`frame-ancestors 'self'` with `X-Frame-Options: SAMEORIGIN`; profile rendering
does not allow user-controlled frames. Trusted shell/gallery frames and the
script-disabled formatting iframe remain. Its sandbox permits only same-origin
access for trusted sizing/appearance inspection; it permits no scripts, forms,
popups or top navigation. Authored text links stay in place and trusted parent code forwards visible text clicks.
Image/media links and empty anchors are inert. The trusted parent forwards ordinary application interactions
through fixed markers; the profile never gains script or form permissions. Decorative mascot/background frames have an empty
sandbox and no script or navigation capability.

Only `/links/:id/embed` permits arbitrary external parents with
`frame-ancestors *` and omits X-Frame-Options. It retains the complete nonce CSP,
including all script restrictions. Query parameters and stored HTML cannot
select framing exceptions. Profile shells remain protected against external
framing. A profile document's `<base target="_top">` preserves link targets;
CSP still prohibits changing the document's base URL.

## Verification and deployment

### Administrator reporting

Open **Mod Tools → CSP violations** (`/mod_tools/csp_reports`). This read-only
page requires an administrator account, including at the backend RPC boundary;
ordinary accounts, named lizard staff and delegated sessions cannot access it.
Security directives are shown first. Filters separate media/style failures and
browser-extension noise. Each group shows the affected page, directive, blocked
resource, source location, first/last receipt, occurrence count and server release
at receipt. The release is not necessarily the release of a cached browser page.

Enforced HTTP policies send reports to `/csp-reports` using `report-uri` and,
on HTTPS, `report-to csp` with `Reporting-Endpoints`. Both mechanisms are supplied
for browser coverage; delivery can be delayed or unavailable. No script allowance
is relaxed. The profile's `srcdoc` meta policy cannot configure native reporting,
so trusted parent code observes CSP events and, where supported, buffered
`ReportingObserver` entries from the script-disabled profile document. Early
profile violations can be missed in browsers without buffered reporting. The
profile never receives script or connection permissions for reporting.

Reports are attacker-controlled telemetry: a report does not establish an attack,
its author, or whether code ran. A victim's browser may report a malicious
profile, extensions can trigger failures, and a sender can fabricate reports.
Sanitization, sandbox restrictions and Turbo's script removal can block content
without generating CSP telemetry. Do not use these counts to automatically ban
users or infer that an unreported page is safe. Inspect original content through
the existing safe source viewer when investigating.

Collection accepts only the two browser report media types, at most 32 KiB and
10 reports per request, with a three-second body deadline. It bypasses sessions
and CSRF processing and does not associate reports with an account. Web request
limits are 60 per client per minute and 600 globally; Redis also bounds stored
reports across workers to 60 per client and 600 globally per minute. The client
key is a minute-specific HMAC of the verified address and is never persisted.
When Redis or storage is unavailable, reports are discarded and a generic
storage failure is logged at most once per minute per worker.

Only bounded, escaped metadata is retained. Policies, nonces, code samples,
referrers, reporting-client IPs, user agents, URL credentials, queries and
fragments are excluded. External resource URLs retain only their origin; local
resources retain only approved asset paths. Sensitive/unknown page paths are
redacted. Resource values are shown as text, never external clickable links.

The additive migration creates `node_csp_reports` and `node_csp_report_state`.
Repeated violations update aggregate counts and timestamps; storage admits at
most 20,000 distinct groups. At capacity, existing groups continue counting and
new groups are dropped, with a visible warning and cumulative capacity counter.
Backend rate-limit drops have a daily counter; rejections at the web boundary
are not included in that counter. Reports are best effort and counts are not
unique attacks. There is no automatic deletion, web SQL interface, or email
notification. Capacity maintenance is exclusively through Dokploy. Existing
historical logs, content evidence and all retired `blazer_*` tables are untouched.

Protocol references: [MDN report-to](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/report-to),
[MDN report-uri](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/report-uri),
[MDN Reporting-Endpoints](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Reporting-Endpoints),
[MDN ReportingObserver](https://developer.mozilla.org/en-US/docs/Web/API/ReportingObserver/ReportingObserver).

### Checks

Run `npm test --workspace=@walltaker/web`. Set `WALLTAKER_TEST_BROWSER` to a
Chromium executable to enable browser checks, including script injection, inline
handlers, JavaScript URLs, eval/Function, Turbo head/body/frame updates, live
WebSocket streams, proxied images and external wallpaper embedding. The existing
profile and wallpaper browser regressions also run with this setting.
Reporting checks exercise real browser delivery, the profile bridge, rate and
body limits, escaping, and administrator-only access. The backend reporting
integration test uses `TEST_CSP_DATABASE_URL` pointing to a fresh disposable
database; it verifies aggregation, concurrent admission, capacity and grants.
Never point integration test database variables at a site database. The existing
database suite also validates baseline compatibility and preservation of forensic
records with the reporting migration present.
`WALLTAKER_TEST_CDN_BROWSER` additionally exercises guide highlighting against
its existing integrity-checked CDN dependencies. The editor itself requires no CDN.

Run `NODE_ENV=production npm run build --workspace=@walltaker/web` before
rebuilding and recreating the web container. The policy is enforced directly;
there is no report-only mode or script-evaluation escape hatch. Keep the app's
public origin and reverse-proxy forwarded scheme/host configuration accurate.
The router forwards the application CSP header; do not add a second, broader
or conflicting policy at the proxy. Check browser console/CSP violations and
normal profile, editor, moderation, media and embed flows after rollout.

CSP supplements escaping and sanitization. Continue to render untrusted text as
text and sanitize user markup; it does not make unsafe rendering acceptable.

References: [OWASP CSP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html),
[MDN script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src),
[Turbo lifecycle events](https://turbo.hotwired.dev/reference/events).
