import { html, escape, safeUrl } from './html.js';
import { title, ageWarning } from './layout.js';
import { renderedProfile } from '../profile-content.js';
import { contentPolicy } from '../user-content.js';
import { profileMedia } from '../profile-media.js';
import { parseDocument, DomUtils } from 'htmlparser2';

// Preserve text links in place. Media and empty/CSS-only anchors are inert.
// These markers are added only AFTER authored data-* attributes are sanitized.
export function profileLinks(source, baseUrl) {
  const document = parseDocument(source);
  for (const node of DomUtils.findAll((node) => node.name === 'a', document.children)) {
    const original = node.attribs.href;
    delete node.attribs.href;
    delete node.attribs.target;
    delete node.attribs.rel;
    delete node.attribs['data-profile-text-link'];
    if (!original || !DomUtils.textContent(node).trim()) continue;
    if (
      DomUtils.findAll(
        (child) => ['img', 'video', 'audio', 'picture', 'source'].includes(child.name),
        node.children,
      ).length
    )
      continue;
    const allowed = safeUrl(original, '');
    if (!allowed && !/^mailto:[^\s<>]+$/i.test(original)) continue;
    try {
      const url = new URL(allowed || original, baseUrl);
      if (!['http:', 'https:', 'mailto:'].includes(url.protocol) || url.username || url.password) continue;
      node.attribs.href = url.href;
      node.attribs.target = '_blank';
      node.attribs.rel = 'noopener noreferrer';
      node.attribs['data-profile-text-link'] = '';
    } catch {}
  }
  return { source: DomUtils.getInnerHTML(document) };
}

// No sessions, CSRF tokens, live navigation or trusted scripts enter this document.
// The full surface includes owner-only cards so profile CSS can style them.
// The hidden header is a disposable legacy-selector probe only.
export function profileFormatting(v, { appearance = true, surface = null } = {}) {
  let source = renderedProfile(v.details, v.targetUser?.advanced, { isolated: true });
  const navigation = profileLinks(source, v.baseUrl);
  source = surface ?? navigation.source;
  let css = contentPolicy.inspect(String(v.profileCss || ''), 'css', {
    maxCharacters: 100000,
    maxBytes: 400000,
  }).valid
    ? String(v.profileCss || '')
    : '';
  ({ source, css } = profileMedia(source, css, v.profileMedia));
  const stylesheet = css.replaceAll('<', '\\3c ');
  const origin = new URL(v.baseUrl).origin,
    applicationHost = new URL(v.baseUrl).hostname;
  const resources = new Set([origin + '/node-assets/']);
  for (const match of (source + '\n' + css).matchAll(/https?:\/\/[^\s"'<>;)]+/gi)) {
    try {
      const url = new URL(match[0]);
      if (url.hostname !== applicationHost && !url.username && !url.password) resources.add(url.origin);
    } catch {}
  }
  const sources = [...resources].join(' ');
  const mediaSources = `${sources} ${origin}/e621-media https://e621.net https://*.e621.net`;
  const theme =
    { 1: 'force-light', 2: 'force-dark', light: 'force-light', dark: 'force-dark' }[
      v.user?.colour_preference
    ] || '';
  const mascot = ['ki', 'warren', 'taylor'].includes(v.user?.mascot) ? v.user.mascot : 'ki';
  // Only static labels and public action paths are mirrored. Never serialize a
  // live header, current account name, authentication form or notification data.
  const account = v.user ? '<a class="username" href="/users/profile-probe">Account</a>' : '';
  const links = v.user
    ? '<a href="/links">Links</a><a href="/friendships">Friends</a><a href="/logout">Logout</a><div class="user-tools__nested"><a href="/messages"><ion-icon name="chatbubbles" class="dont-hide chat"></ion-icon></a></div>'
    : '<a href="/signup">Sign Up</a><a href="/login">Login</a>';
  const mirror = `<header data-profile-theme-probe style="display:none!important">${ageWarning()}<div class="header__inner"><h1><a href="/">${title({ user: v.user, asset: v.asset, surrender: null })}</a></h1><div class="user-tools">${account}<span class="user-tools__browse"><a href="/browse"><ion-icon name="sparkles"></ion-icon> Browse</a>${v.surrender ? '<button class="return-from-surrender">Return</button>' : ''}</span>${links}</div></div></header>`;
  const surfaceReset =
    surface == null
      ? ''
      : 'ion-icon,iconify-icon{display:inline-block;width:1em;height:1em}ion-icon svg,iconify-icon svg{display:block;width:100%;height:100%}html,body{height:auto;min-height:0;width:100%}body{display:grid;grid-template-columns:1fr min(45rem,90%) 1fr;background-color:var(--bg)}[data-profile-chrome-space]{grid-column:1/-1;pointer-events:none}body>.user-content{contain:none;isolation:auto;overflow:visible;position:static}main .user-content{display:contents;contain:none;isolation:auto;overflow:visible;position:static;max-width:none}';
  const visualBody = surface == null ? '<div class="user-content">' + source + '</div>' : '<div data-profile-chrome-space aria-hidden="true"></div>' + source;
  const document = `<!doctype html><html class="${theme} current-mascot-${mascot} ${v.user?.pervert ? 'currently-perverted' : ''}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; script-src-attr 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'; worker-src 'none'; style-src 'unsafe-inline' ${sources} https://fonts.googleapis.com; img-src ${mediaSources} data:; font-src ${sources} https://fonts.gstatic.com data:; media-src ${mediaSources};">
    <meta name="referrer" content="no-referrer">
    <link rel="stylesheet" href="${escape(new URL(v.asset('application.css'), v.baseUrl).href)}">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans:ital,wght@0,100..700;1,100..700&amp;family=Lacquer&amp;family=Mrs+Saint+Delafield&amp;family=Vibur&amp;display=swap">
    <style>html,body{margin:0;padding:0;min-height:0;max-width:100%;background:transparent}body{display:block;width:auto;overflow-wrap:anywhere}body>.user-content{contain:layout paint style;isolation:isolate;position:relative;overflow:hidden;max-width:100%}.user-content img{max-width:100%;height:auto}.user-content pre{white-space:pre-wrap}${surfaceReset}</style>
    </head><body>${mirror}${visualBody}<style>${stylesheet}</style></body></html>`;
  return html`<iframe
    class="profile-content__frame"
    title="${(v.targetUser?.username || 'User') + ' profile content'}"
    sandbox="allow-same-origin"
    referrerpolicy="no-referrer"
    srcdoc="${document}"
    data-controller="profile-content"
    data-profile-content-appearance-value="${String(appearance && !v.editing)}"
    data-action="load->profile-content#loaded resize@window->profile-content#refreshAppearance"
  ></iframe>`;
}
