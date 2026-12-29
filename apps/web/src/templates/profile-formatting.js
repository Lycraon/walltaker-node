import { html, escape, empty, safeUrl } from './html.js';
import { title } from './layout.js';
import { renderedProfile } from '../profile-content.js';
import { contentPolicy } from '../user-content.js';
import { profileMedia } from '../profile-media.js';
import { parseDocument, DomUtils } from 'htmlparser2';

// Keep all authored navigation outside the CSS boundary. Even an invisible,
// viewport-sized anchor or an image supplied through CSS becomes inert here.
export function profileLinks(source, baseUrl, { slots = false } = {}) {
  const document = parseDocument(source),
    links = [];
  let total = 0;
  for (const node of DomUtils.findAll((node) => node.name === 'a', document.children)) {
    const original = node.attribs.href;
    delete node.attribs.href;
    delete node.attribs.target;
    delete node.attribs.rel;
    if (!original) continue;
    const allowed = safeUrl(original, '');
    if (!allowed && !/^mailto:[^\s<>]+$/i.test(original)) continue;
    const url = new URL(allowed || original, baseUrl);
    total++;
    if (links.length >= 200) continue;
    const images = DomUtils.findAll((child) => child.name === 'img', node.children);
    const image = images.length > 0;
    const ownImage =
      image &&
      images.some((image) => {
        try {
          return new URL(image.attribs.src, baseUrl).href === url.href;
        } catch {
          return false;
        }
      });
    if (slots) {
      const slot = parseDocument(`<span data-profile-destination-slot="${links.length}" style="display:block;min-height:28px"></span>`).children[0];
      slot.parent = node;
      node.children.push(slot);
    }
    links.push({
      href: url.href,
      destination: url.protocol === 'mailto:' ? url.pathname : url.host,
      label: ownImage ? 'View image' : image ? 'Image link' : 'Profile link',
    });
  }
  return { source: DomUtils.getInnerHTML(document), links, total };
}

// No sessions, CSRF tokens, account controls or trusted scripts enter this
// document. The hidden header is a disposable legacy-selector probe only.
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
  // Only static decorative title markup is reused. Never serialize a live header.
  const mirror = `<header data-profile-theme-probe style="display:none!important"><div class="header__inner"><h1><a>${title({ user: v.user, asset: v.asset, surrender: null })}</a></h1><div class="user-tools"><a>Account</a><span class="user-tools__browse"><a>Browse</a></span></div></div></header>`;
  const surfaceReset = surface == null ? '' : 'ion-icon,iconify-icon{display:inline-block;width:1em;height:1em;vertical-align:-.125em}ion-icon svg,iconify-icon svg{display:block;width:100%;height:100%}html,body{height:auto;min-height:100%;width:100%}body{display:grid;grid-template-columns:1fr min(45rem,90%) 1fr}body>.user-content{contain:none;isolation:auto;overflow:visible;position:static}main .user-content{contain:none;isolation:auto;overflow:visible;position:static;max-width:none}';
  const visualBody = surface == null ? '<div class="user-content">' + source + '</div>' : source;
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
      data-profile-content-appearance-value="${appearance && !v.editing}"
      data-action="load->profile-content#loaded resize@window->profile-content#refreshAppearance"
    ></iframe
    >${
      navigation.links.length
        ? html`<nav class="profile-destination-links" aria-label="Profile links">
            <h3>Profile links</h3>
            <ul>
              ${navigation.links.map((link) => html`<li><a href="${link.href}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${link.label} — ${link.destination}</a></li>`)}
            </ul>
            ${navigation.total > navigation.links.length ? html`<p>Showing the first 200 destinations.</p>` : empty}
          </nav>`
        : empty
    }`;
}
