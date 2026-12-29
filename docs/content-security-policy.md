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

Run `npm test --workspace=@walltaker/web`. Set `WALLTAKER_TEST_BROWSER` to a
Chromium executable to enable browser checks, including script injection, inline
handlers, JavaScript URLs, eval/Function, Turbo head/body/frame updates, live
WebSocket streams, proxied images and external wallpaper embedding. The existing
profile and wallpaper browser regressions also run with this setting.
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
