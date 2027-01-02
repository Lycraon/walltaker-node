# Global blacklists

Settings has a global blacklist using the same space-separated tags, wildcards,
rating and file-type rules as link blacklists. Each list is limited to 10,000
characters. The combined selection policy permits 20,000 characters.

The global list is stored on the account and merged with each link's own list
when selecting a wallpaper. Existing link settings are never rewritten. This
covers browser searches and direct selections, bots and fork propagation. Native
API link responses also expose the combined blacklist. Clearing the global list
removes only its contribution; link-specific rules remain intact.
Saving changes queues updated owned-link cards and native client policies.

Wallpaper writes check the combined policy again. Account settings lock the
owner row, while wallpaper writes hold a compatible key-share lock to fence
settings changes without blocking ordinary setter-credit updates. Automated
selection fingerprints include the global list too.

## Viewing media

The signed-in viewer's list controls presentation independently of the link
owner's selection policy:

- Home page recent previews become clickable **Blacklisted** labels, retaining
  the same destination as their images.
- Matching link cards omit the image backdrop.
- Link details show **This media contains one or more of your global blacklist
  tags** and a **Reveal media** control. Revealing restores the full figure and
  its normal controls for that post on the current page. A different wallpaper
  is checked again. Navigation and Turbo snapshots clear reveals.

Matching uses the e621 tags and rating already stored in wallpaper history and
the media file extension. Ordinary aliases resolve in one local catalog query
when loading browser context, with no per-post upstream calls. Exact-match sets
are reused while rendering a page.
Pages without a global list retain their existing media markup and add no
per-image controllers; shared broadcasts carry the metadata needed by filtered viewers.

Hidden originals remain inside inert templates, so they do not fetch media.
Shared live broadcasts include matching metadata and are filtered before Turbo
inserts their content, including broadcasts copied into profile surfaces. Each
document uses its own viewer policy and reveal state. Completed pages acquire
changed preferences on their next navigation or reload.

Legacy media without stored tags, or media whose alias rules cannot currently
be checked, stays hidden with an explanatory notice and the same reveal option.
The preference is omitted from public user data. The rules applied to a link
remain visible as part of that link's blacklist.

## Browse filtering is deferred

`users.filter_browse_by_global_blacklist` is reserved with a default of `false`.
There is no control for it and the settings command does not accept it. Browse
continues returning people regardless of their interests; only matching media
is hidden. A later feature can add an independently authorized toggle and apply
interest exclusion before browse ranking and pagination.

## Deployment and verification

Apply `20270102000000_add_global_blacklist.sql`, rerun the accounts, browser,
wallpaper reader/writer and automation provisioning scripts, and deploy the
accounts, wallpaper API and rebuilt web assets together.

Tests cover settings ownership and validation, default migration values and
legacy data preservation, aliases, combined policies and stale selections,
server-rendered placeholders, zero requests for initially hidden media, live
replacements, independent viewers and per-post reveal behavior. Browser tests
use `WALLTAKER_TEST_BROWSER`; backend integration tests require disposable
PostgreSQL and Redis services and fresh test databases.

The complete optional browser suite currently has four failures reproduced on
the unchanged parent commit: two profile media-loading checks and two e621
pagination checks. The blacklist-specific browser checks pass, including live
replacements in isolated profile documents.
