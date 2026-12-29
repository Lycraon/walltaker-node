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
| Separately stored CSS, disabled | 10,000 | 40,000 |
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

Arbitrary CSS is disabled. Profile rendering uses a small HTML allowlist and
removes style tags, stylesheets, style attributes, user classes/IDs, frames,
SVG, MathML, executable tags, forms and UI controls. Image/link schemes are
restricted. Allowed formatting is contained inside a trusted `.user-content`
box. It cannot style navigation, authentication, notifications, dialogs, other
users' labels, editors or the source viewer. The Markdown editor no longer
applies user theme variables to the surrounding interface.

The HTML and Markdown editors are trusted textareas. They fetch original stored values
from the authenticated owner-only `/users/:username/profile-source` endpoint
and assign `.value`; neither reconstructs source from rendered DOM. The
separate CSS textarea is readonly and CSS is never applied. Safe preview uses
the same sanitizer as public profiles. Invalid or very large existing source
can be inspected/exported by moderators instead of rendered by the editor.

`profiles.css_source` stores CSS independently. No code interprets EDITORSPLIT
comments. The additive migration deliberately leaves old combined source
verbatim: automatically splitting attacker-controlled comments would corrupt
forensic evidence. An HTML-only save preserves separately stored CSS. Raw
HTML/CSS can be retained as inert source; only sanitized formatting is shown.
Do not enable arbitrary styles again without a separate, appropriately
sandboxed document, preferably on a cookieless origin.

The enforced [CSP](content-security-policy.md) keeps nonce-based script trust,
`script-src-attr 'none'`, no script `unsafe-inline`/`unsafe-eval`, and the Turbo
script guards. User frames are removed; only trusted same-origin profile
shell/gallery frames and the explicit public wallpaper embed remain. Workers
are disabled because text editors no longer need a remote runtime.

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
