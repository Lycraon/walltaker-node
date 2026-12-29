import { html, escape } from './html.js';
import { renderedProfile } from '../profile-content.js';
import { contentPolicy } from '../user-content.js';
import { profileMedia } from '../profile-media.js';

// This document contains user-authored formatting only: no session, CSRF token,
// API key, account controls, trusted script, or live application fragments.
export function profileFormatting(v) {
  let source = renderedProfile(v.details, v.targetUser?.advanced, { isolated: true });
  let css = contentPolicy.inspect(String(v.profileCss || ''), 'css', {
    maxCharacters: 100000,
    maxBytes: 400000,
  }).valid
    ? String(v.profileCss || '')
    : '';
  ({ source, css } = profileMedia(source, css, v.profileMedia));
  // CSS raw-text must never be able to terminate its style element.
  const stylesheet = css.replaceAll('<', '\\3c ');
  const origin = new URL(v.baseUrl).origin;
  const applicationHost = new URL(v.baseUrl).hostname;
  const resources = new Set([origin + '/node-assets/']);
  // Same-origin profile resources may load immutable assets only. In particular,
  // CSS/images cannot issue credentialed requests to application actions.
  for (const match of (source + '\n' + css).matchAll(/https?:\/\/[^\s"'<>;)]+/gi)) {
    try {
      const url = new URL(match[0]);
      if (url.hostname !== applicationHost && !url.username && !url.password) resources.add(url.origin);
    } catch {}
  }
  const sources = [...resources].join(' ');
  // Linked stylesheets can reference e621 media hosts absent from the HTML.
  // Permit those HTTPS resources without granting scripts, frames or fetches.
  const mediaSources = `${sources} ${origin}/e621-media https://e621.net https://*.e621.net`;
  const theme =
    { 1: 'force-light', 2: 'force-dark', light: 'force-light', dark: 'force-dark' }[v.user?.colour_preference] || '';
  const document = `<!doctype html><html class="${theme}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; script-src-attr 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'; worker-src 'none'; style-src 'unsafe-inline' ${sources} https://fonts.googleapis.com; img-src ${mediaSources} data:; font-src ${sources} https://fonts.gstatic.com data:; media-src ${mediaSources};">
    <meta name="referrer" content="no-referrer">
    <link rel="stylesheet" href="${escape(new URL(v.asset('application.css'), v.baseUrl).href)}">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans:ital,wght@0,100..700;1,100..700&amp;family=Lacquer&amp;family=Mrs+Saint+Delafield&amp;family=Vibur&amp;display=swap">
    <style>html,body{margin:0;padding:0;min-height:0;max-width:100%;background:transparent}body{display:block;width:auto;overflow-wrap:anywhere}body>.user-content{contain:layout paint style;isolation:isolate;position:relative;overflow:hidden;max-width:100%}.user-content img{max-width:100%;height:auto}.user-content pre{white-space:pre-wrap}</style>
    </head><body><div class="user-content">${source}</div><style>${stylesheet}</style></body></html>`;
  return html`<iframe
    class="profile-content__frame"
    title="${(v.targetUser?.username || 'User') + ' profile content'}"
    sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
    referrerpolicy="no-referrer"
    srcdoc="${document}"
    data-controller="profile-content"
    data-action="load->profile-content#loaded"
  ></iframe>`;
}
