# Native Node profiles and interests

Base URL: **https://devenv.playctrl.me**. Use your username and valid profile/kink
IDs. These browser routes now render native JavaScript templates and use the
existing signed Node browser, accounts, social, tracker and moderation services.
Profile Markdown preparation and domain filtering also run in Node.

Interest names remain freely addable. Their e621 status is now assigned from a
persistent local catalog; the test button is needed only for names missing from
that catalog. See [e621 tag catalog](e621-tag-catalog.md) for startup updates,
live-check behavior and operational details.

Check wording, spacing and controls against the original pages at desktop and
phone widths. No headless browser was run for this migration; verification used
lightweight template/HTTP tests and disposable live accounts.

| Page / flow                  | URL                                    | Verify                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public profile shell         | `/users/USERNAME`                      | Own/other/signed-out profiles; the profile document fills the page and Report remains outside custom CSS.                                                                               |
| Profile document             | `/users/USERNAME/profile-document`     | Loads inside the profile iframe. Direct top-level visits redirect to the profile shell. Check safe biography formatting, links, history thumbnails, chart, interests and own-user controls. User CSS is disabled. |
| Profile editor               | `/users/USERNAME/edit`                 | Own account only. Original toolbar, Markdown formatting, theme colours, character count, Save and Cancel.                                                                               |
| HTML editor                  | Use **HTML Mode** on the editor        | Original HTML loads through the authenticated source endpoint into a textarea; Save refreshes the sanitized preview. CSS loads separately into the local code editor and renders only in the script-disabled preview sandbox.                                               |
| Simple editor                | Use **Simple Mode**                    | Switching modes preserves content. Entered Markdown renders correctly after saving.                                                                                                     |
| Details preview frame        | `/users/USER_ID/details`               | Normally loaded by the HTML editor; HTML/CSS render inside the script-disabled formatting sandbox; preview styling cannot affect the editor or navigation.                                                                                                            |
| Style manager                | Inside `/users/USERNAME/edit`          | Select, New, Rename and Delete styles; delete dialog; existing style remains recoverable when installing another.                                                                       |
| Share style                  | Public checkbox in the style manager   | Toggle in place; refreshed checkbox and public gallery reflect the current state.                                                                                                       |
| Public style gallery         | `/profiles`                            | Names, authors, update times, usage counts, preview iframes, pagination and empty state. Requires login, as before.                                                                     |
| User's public styles         | `/users/USER_ID/profiles`              | User-scoped results and own/other-user empty messages.                                                                                                                                  |
| Style details/install        | `/profiles/PROFILE_ID`                 | Original installation notice, preview and Install it. Use a shared style; another user's private style must remain inaccessible.                                                        |
| Style preview                | `/profiles/PROFILE_ID/preview`         | Custom design is visible, uses mock profile data and exposes no private account key.                                                                                                    |
| User interests               | `/users/USERNAME/kinks`                | Embedded chip list. Own list has add/star/remove controls; another user's list is read-only.                                                                                            |
| Add interest form            | `/kinks/new`                           | Add, normalization, validation errors and repeat submissions.                                                                                                                           |
| Interest details             | `/kinks/KINK_ID`                       | Original title, user segments, e621 status/test and Find Links.                                                                                                                         |
| Browse by interest           | `/link_lists`                          | Original headings, two sample cards per interest, counts, pagination and See more links.                                                                                                |
| Search/filter interests      | `/link_lists?q=TAG` and `?filter=mine` | Enter a query, switch Just my kinks/All kinks, and preserve the query. Signed-out mine filter returns to all interests.                                                                 |
| Interest's links             | `/link_lists/KINK_ID`                  | Matching public links only; no private/expired link exposure; pagination.                                                                                                               |
| Existing wallpaper shortcuts | Search tab on `/links/LINK_ID`         | Kink shortcuts still populate e621 search and update results without leaving the page.                                                                                                  |

Use a test account for API-key regeneration, style deletion and other destructive
checks. Own profile API keys must never appear in another viewer's document,
public previews or the outer profile shell.

Signup, password reset and account settings are now native too; see the
[account-flow checklist](account-flows-verification.md). Social/community pages
are native as described in the [social checklist](social-community-verification.md).
Tracker screens are also native; see the
[tracker/activity checklist](tracker-activity-verification.md). Profile logging
forms and pledge panels share those templates. Report submission and
administration are now native too; see the
[moderation checklist](moderation-remaining-verification.md).

## Verification performed

- Native HTTP/template suite, including profile/content tests and existing flows.
- Real disposable account checks for shell/documents/editors, privacy and CSRF.
- Markdown and HTML saves, blocked-domain removal and domain recording.
- Style rename/share/preview/install/create/select/delete and ownership rejection.
- Kink add/star/unstar/remove, By Kinks browsing/filtering and API-key rotation.
- Temporary users, profiles, links, interests, domain rules and sessions removed.


## Legacy appearance compatibility

Verify a style using `:root:not(.force-light)` palette variables,
`.mascot { content: url(...) }`, and `#title .show-desktop::after` branding.
The topbar should show the interpreted palette, mascot and custom name, while
Home/Browse/account links retain their destinations and remain visible. Repeat
at mobile width. Old source and editor values must remain identical.

Attempt `position:fixed;inset:0;opacity:0` on an authored image link: it must have
no href inside the styling frame and must not navigate. Text links must remain
in their original positions and open when their visible text is clicked. There
must be no destination captions, link lists or extra labels. Clicking a CSS
background or empty part of a text link must not navigate. Backgrounds are decorative and
noninteractive. Escaped CSS text resembling HTML must appear as text in the
brand slot and must never create DOM elements or execute handlers. Styles that
hide headers or editors must have no effect on the trusted controls.

`WALLTAKER_PROFILE_CORPUS` can point to a private JSON array of stored
`{id,content,css_source}` values to exercise the browser compatibility regression.
It requires `WALLTAKER_TEST_BROWSER`. Obtain it with a read-only query and never
commit profile snapshots or change originals merely to run these checks.


For a visual regression against `Lycraon/walltaker-node` main, build that branch
in a separate worktree and set `WALLTAKER_PROFILE_BASELINE` to its absolute path
alongside `WALLTAKER_TEST_BROWSER`. The profile test starts both implementations
with identical fake backend data; it does not connect to application databases.
It compares owner, visitor, signed-out and editor views, plain and custom palettes,
at 1440px/390px in light/dark modes, including empty/unread notification colors.
Measurements and screenshots are written to `WALLTAKER_TEST_ARTIFACT_DIR` (default
`/tmp/walltaker-profile-main-comparison`). The ordinary browser suite also checks
that Edit stays in the profile, wallpaper cards retain pointer cursors, editor
previews transfer only bounded appearance, and notification colors follow state.


The advanced editor must use one full-width, script-disabled profile surface,
including headings/interests and fixed backgrounds, rather than a biography-only
frame. Verify desktop/mobile CSS changes after Save, unchanged source bytes,
and recovery after saving a stylesheet that hid the preview. Source inputs,
private style names, code editors and CSRF tokens must stay outside that surface.
Simple mode must show no successful-source-load status paragraph.

On desktop and mobile, the owner-only orgasm and API key cards must remain
inside the visual profile and accept its custom CSS. They must not appear in
visitor, signed-out or community preview views. Check key text selection,
key generation and orgasm submission. CSRF tokens stay in the trusted parent
and are supplied only when submitting application-generated forms.

Scroll over the profile and its cards: the topbar must scroll out of view, with
one document scroll offset and no separately positioned owner-card overlays.
Late-loading content must increase the scrollable content height, and removing
content must reduce it, while the profile viewport stays the browser's height.
Check styles with `top:580vh` decorations and `min-height:50vh` link cards:
dimensions must remain stable through repeated scrolling and resizing. The
profile background must continue behind the transparent hanging-control row.
Wheeling over the topbar must use the same scroller as wheeling over the profile.
Profile layout/visibility rules must still be unable to hide navigation, and
profile CSS must not hide the source editor.

Header appearance: compare GGtheKitty's `header__age-warning::after` text and
RGB/RGBA theme colours with its original style. The warning permits plain text
and emoji, font/size, text colour and a solid/transparent background colour.
It must never gain authored elements, links, buttons or images. Branding and
navigation may change their visual text, font and colours, while their original
font sizes, control widths, order and destinations remain fixed. Check long
labels, mobile resizing, signed-out navigation and a trusted `#title` update.
Source strings resembling HTML must display literally and CSS images/URLs must
not become header resources. Navigation relabeling and low-contrast/translucent
colours are intentional cosmetic permissions; actions always come from the site.
