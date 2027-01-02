# User content safety and forensic review

The shared policy in `apps/shared/user-content.mjs` is enforced inside accounts,
link settings, social writes, reactions, wallpaper writes, announced client labels
and moderation writes.
Direct backend/RPC calls receive the same checks as browser forms. The domain
scrubber validates replacement profile content as well. Profile copy, publication
and mode conversion validate stored source before writing or publishing it.
Passwords and opaque credentials retain their dedicated validators; they are
not display content. Server-generated notification summaries remain summaries;
user submissions are rejected rather than silently shortened.

## Text policy

Limits count Unicode code points and UTF-8 bytes independently:

| Field | Characters | UTF-8 bytes |
| --- | ---: | ---: |
| Flair | 100 | 400 |
| Link terms | 4,000 | 16,000 |
| Profile description | 10,000 | 40,000 |
| Comment | 2,000 | 8,000 |
| Private message | 4,000 | 16,000 |
| Labels/profile names | 255 | 1,020 |
| Username | 100 | 400 |
| Separately stored CSS | 10,000 | 40,000 |
| Tag lists/blacklists | 10,000 | 40,000 |
| URLs | 4,096 | 16,384 |

Existing stricter domain rules still apply, including ASCII account names,
reaction text's 255-character database limit and interest-name validation.
The internal Markdown marker does not consume the profile's user-text budget.
Oversized requests fail clearly; descriptions are never truncated to fit.

Unicode Tag characters U+E0000–U+E007F and bidi override controls are prohibited.
The policy rejects runs of eight suspicious invisible characters, more than 32
suspicious characters, high invisible density, and essentially invisible-only
content. Context permits ordinary emoji ZWJ/variation sequences, Arabic/Indic
joining, CJK variation selectors, Mongolian selectors and common Southeast Asian
word separators. Low-density ordinary bidi marks/isolates and soft hyphens are
preserved. Tag-based subdivision-flag emoji are rejected by the mandatory Tag
restriction. National flag emoji made from regional indicators remain usable.

An actual HTML parser checks decoded text nodes and attribute values as well as
literal input. Numeric/named references cannot hide disallowed characters. No
Base64/GZIP or general-purpose encoding feature is disabled. Encoded-looking
text alone is not rejected as malicious code. No user content is evaluated.

## Profile isolation and editors

The complete visual profile below the topbar renders in a full-width sandboxed
iframe: heading, interests, biography, cards, footer and page backgrounds share
one CSS document and the original page layout. The trusted page keeps navigation, authentication controls, CSRF tokens,
notifications, reports and editors outside that document. The owner-only orgasm
and API key cards remain in the visual profile's normal layout, so the owner's
CSS can style them. They are omitted for other viewers and community previews.
This deliberately allows owner-applied styles to affect the displayed API key;
the cards no longer use scroll-synchronized overlays. The editor keeps its separate preview. The authored-formatting
allowlist retains classes, IDs, inline styles, stylesheets, layout elements,
images and muted video. Authored scripts, event attributes, SVG/MathML, forms,
active controls and nested frames remain excluded. Application forms contain
no tokens in the visual frame and are handled only by trusted parent code.

The formatting iframe permits same-origin access for trusted layout and
interaction handling, but **never** permits scripts. An independent restrictive CSP also
sets `script-src 'none'`, `form-action 'none'`, `frame-src 'none'`,
`connect-src 'none'` and `worker-src 'none'`. It contains no trusted application
scripts or CSRF tokens. The owner's API key appears only in their own visual
surface. CSS cannot style another browsing document. The visual document keeps
a browser-sized viewport and supplies the single native profile scrollbar.
Trusted navigation follows that scroll offset, so the topbar scrolls out of
view with the rest of the page. A measured spacer preserves its original place
in the profile layout; the background continues behind the transparent hanging
controls. Viewport units, fixed backgrounds and absolute decorations retain
their original dimensions without recursively growing the iframe. The topbar itself is
not clipped, so notification popovers continue to open normally. Existing
stored source is left intact.

Resource permissions are derived from the external origins present in the
profile plus the site's existing font providers. Same-origin resources can
load only from `/node-assets/` and the signed media endpoint below, so a CSS URL or image cannot call account actions
such as `/logout`. URLs to blocked domains are filtered in both HTML and the
separately saved CSS. Unsupported or malformed resource URLs fail closed.
Arbitrary CSS never enters the surrounding trusted document. The bounded
appearance interpreter below transfers only validated decorative values.

### Existing styles and the trusted topbar

All existing HTML/style blocks, linked stylesheets and separate CSS enter the
same render-time compatibility path. No source is rewritten in the database.
A static, hidden header inside the script-disabled formatting frame mirrors the
legacy warning, title, mascot and navigation selectors. Its account label is a
placeholder; it contains no current account name, live forms, tokens or secrets.
The browser resolves the CSS cascade, variables, responsive rules and generated
text there. Trusted parent code reads the probe directly; there is no message
bridge accepting selectors, HTML, scripts or arbitrary DOM instructions.

Only bounded plain text/emoji, font families, computed RGB/RGBA colours and
validated decorative media URLs transfer to the real header. The warning can
replace its complete text and change its colour, background, font and size
(10–28px, at most five rem of bar height). It receives a text node, never authored
HTML, links, buttons or media. Generated CSS strings are limited to 100 Unicode
code points and reject hidden control characters and functional `url()`/`attr()`
content. A URL written as ordinary text remains ordinary text.

Branding text (including “Walltaker”), banner colours, and navigation text,
colours and fonts can change. Brand/navigation sizes and placement remain the
site's: a non-interactive text overlay paints inside a box measured in the
original site font. Long labels are clipped with an ellipsis. Navigation order,
destinations, native actions, forms, icons, positioning, opacity and visibility
stay application-owned. Labels and translucent colours can deliberately change
how an action looks; the user accepted that cosmetic tradeoff. No authored
selectors, layout declarations or event handlers are applied to the parent.
Translucent palette values are scoped to the header; the surrounding trusted
page and source editor retain the existing opaque palette compatibility rules.
Trusted title replacements reapply branding after mascot/toolbar updates.

Existing decorative mascot replacements remain confined to fixed sandboxed
frames. Notification popovers remain outside that decorative clipping boundary.
The advanced editor uses this same complete visual surface, including profile-wide
CSS, headings, interests and fixed backgrounds. Its source fields, save controls,
private style manager and CSRF tokens stay in the trusted parent at matching
layout positions. Saving refreshes the complete sanitized preview. A stylesheet
that hides those layout positions falls back to accessible source controls; it
cannot hide the actual editor. Authored CSS never enters the editor document.

Custom mascots and a decorative page-background fallback use separate
script-disabled frames with no sandbox permissions or interactive content.
Normal profile backgrounds and videos stay inside the full visual surface. They cannot receive
pointer/focus input. Their resource policy restricts same-host requests to
immutable assets and signed media, and excludes application actions. Background
images start below the trusted topbar and are never links.

Authored text links retain their position, text and profile styling. No destination
captions or extra link lists are added. Links containing images or media, and
empty anchors, lose their navigation attributes at rendering time; stored source
is unchanged. Trusted parent code forwards clicks only on visible text within a
validated text link. CSS backgrounds, oversized empty click areas and invisible
anchors cannot trigger that bridge. The styling frame receives no script or
popup permissions. The editor preview uses the same link behavior.

This preserves supported visual effects, including external stylesheet cascade,
without promising arbitrary old layout tricks against trusted application UI.
Gradients/multiple background layers, arbitrary topbar positioning, and custom
font files available only inside the formatting frame are not copied outward.
Phishing artwork remains possible inside a user's profile; real navigation,
account identity, reporting, source inspection and editors remain outside it.

The trusted parent binds navigation and forms only to application-generated
markers added before authored HTML is inserted. The sanitizer removes authored
data attributes, so user markup cannot forge bridge controls. Same-origin form
submissions receive CSRF tokens only in the parent; interest updates refresh the
visual surface without navigating the outer page. Hidden/full-viewport hit
areas are rejected. Lazy interests are fetched only from fixed application
routes; secrets and scripts are stripped before insertion. Only the audited
user-reference/chart/API-key-selection controllers are registered from the parent bundle. No
profile-authored JavaScript runs or receives permission to run. Signed live
stream subscriptions stay in the parent. Card updates are routed only to
application-marked targets, with scripts, CSRF fields and subscription elements
removed before insertion. Authored duplicate IDs cannot capture updates.
Trusted icon components render in the parent and supply sanitized static SVG
shapes to the visual frame; no component scripts or constructed style sheets
are adopted into the child document.

Canonical `static1.e621.net/data/` media URLs in profile image/video attributes,
posters, inline styles, style blocks and the separate CSS field are rewritten
to signed `/e621-media` URLs during rendering. Original editor/db-worker source
is unchanged. The proxy also accepts canonical `sample/` and `preview/` paths;
other hosts, paths, queries and redirects remain forbidden. Domain moderation
runs before rewriting. Media CSP permits only the exact local `/e621-media`
endpoint in addition to immutable assets; other authenticated actions stay blocked.
External linked stylesheets are not fetched or rewritten on the server.

The existing media service supplies its configured user agent and e621 referrer,
strips browser credentials, streams bytes with backpressure and forwards byte
ranges. It does not decode or transcode media. Deterministic signed URLs and
immutable browser cache headers allow repeat visits to reuse cached media.
This keeps CPU and memory use low, but uncached media still uses VPS bandwidth.
The trusted parent starts only muted videos explicitly marked `autoplay`;
the profile iframe retains its script-disabled sandbox.

The HTML editor retains its original toolbar, preview, two dark HTML/CSS code
panels, hints and save shortcut. Monaco is pinned and bundled locally, loaded
only for the editor, without a CDN loader or evaluated source. Its module worker
is a local hashed asset; only the advanced edit document permits same-origin
workers. The worker response has its own limited worker policy. Other documents
retain `worker-src 'none'` and the application's nonce-based script policy.

Both editors fetch exact original values from the authenticated owner-only
`/users/:username/profile-source` endpoint and assign text/model values. They
never reconstruct source from rendered DOM. CSS is editable and saves to
`profiles.css_source` independently, retaining ownership, stale-revision,
CSRF, content-size and concealed-character checks. A textarea fallback remains
usable if code highlighting cannot load. The Markdown editor does not apply
user themes to its trusted editing interface.

Legacy style blocks inside HTML render only in the formatting iframe. No code
interprets EDITORSPLIT comments or silently splits/rewrites historical source.
An HTML-only save preserves separately stored CSS. Invalid or excessively large
source can still be inspected/exported through the moderator source viewer.

The enforced [CSP](content-security-policy.md), Turbo script guards and strict
sanitization on ordinary application documents remain in place. The iframe
boundary permits profile styling without allowing it to hide trusted controls
or turn profile content into an authenticated application.

## Moderator source viewer

Open **Mod Tools → Inspect original content source**, choose a supported table
and numeric ID, then select the field. Inspection includes private messages
and comments, profiles, link descriptions, flairs, labels and report snapshots.
Account credentials are not selectable. Ordinary/delegated users are denied
by both the web route and the backend actor policy.

The source is escaped plain text and defaults to visible Unicode code-point
markers. Counts show total stored characters/bytes, literal format characters,
and suspicious characters in the displayed page including decoded references.
Format counts include legitimate joiners, so they are review signals, not proof
of an attack. The viewer never renders HTML, CSS, SVG, scripts or media.

Source pages are bounded to 32,768 characters. Copy copies that exact original
page, including invisible characters. Export downloads the complete original
as an attachment with `application/octet-stream`, `nosniff` and a sandbox CSP.
Export reads source pages with a record revision check; concurrent edits abort
rather than silently produce a mixed file. Source contents never supply file
names, HTML, URLs or DOM instructions.

**Archive original and quarantine this field** is an explicit CSRF-protected
administrator action. It locks/checks the reviewed record version, preserves
the complete original in `node_content_evidence` with its UTF-8 SHA-256, actor
and reason, then clears only the selected supported field in one transaction.
The moderation role can only SELECT/INSERT evidence, never UPDATE/DELETE it.
The archive has no cascading user/profile foreign keys. Reports, identity
fields and existing forensic logs cannot be cleared through this action.
No scanner automatically quarantines or destroys records.

## Read-only audit through Dokploy

Run the utility from the database image/container through Dokploy, using a
read-only login with SELECT on the tables you intend to inspect:

```sh
AUDIT_DATABASE_URL='<read-only PostgreSQL URL>' node scan-user-content.mjs > findings.jsonl
```

An optional `--tables=profiles,links,comments,messages` narrows the scan. The
default covers known user-content fields, report snapshots, visit/event text,
append-only evidence and retained Blazer forensic query/audit text when those
tables/columns exist. It never exposes those SQL records as executable queries
or adds a database administration interface. Database administration remains
in Dokploy.

The scanner uses a read-only repeatable-read transaction and rolls it back. It
uses keyset batches, bounded text samples, exact full-size/format counts, HTML
parsing and advisory encoded-data detection. Sources larger than the inspection
window are explicitly flagged for full review, never declared clean. JSONL
contains IDs, field names, counts and reasons; original payloads are not echoed
to terminals. Review findings in the safe source viewer or export originals
through Dokploy for forensic analysis. Encoding flags are heuristic, not proof
of maliciousness. Historical logs and originals are not modified by scanning.

## Deployment and verification

Apply `20261229000000_secure_user_content.sql` and rerun normal role provisioning
before deploying the accounts, API and web services. This migration adds the
CSS column and evidence table; it does not rewrite old content, alter the
baseline, drop objects or use DROP OWNED. Preserve all existing `blazer_*`
tables and historical audit logs. Shared modules are copied into full/pruned
images and mounted into preview services; shared-policy changes restart the
affected services through the preview watcher.

Run workspace tests and database tests against disposable PostgreSQL/Redis.
`WALLTAKER_TEST_BROWSER` enables real-browser checks for malicious CSS, trusted
editor source, source-viewer resilience, ordinary Unicode/formatting, Turbo,
wallpaper embeds and existing CSP defenses. Run a production asset build and
image smoke checks. Perform the production read-only audit through Dokploy and
review findings before choosing any explicit quarantine actions.
