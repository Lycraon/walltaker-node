import { parseDocument, DomUtils } from 'htmlparser2';
import { html, empty } from './html.js';
import { layout } from './layout.js';
import { profileFormatting, profileLinks } from './profile-formatting.js';
import { renderedProfile } from '../profile-content.js';

function replace(node, source) {
  const replacements = parseDocument(source).children;
  const parent = node.parent,
    index = parent.children.indexOf(node);
  for (const replacement of replacements) replacement.parent = parent;
  parent.children.splice(index, 1, ...replacements);
}

// Parse application markup BEFORE inserting authored markup. Only application
// nodes receive bridge markers; profile HTML cannot forge data-* attributes.
export function prepareProfileSurface(v, content) {
  const tree = parseDocument(String(content));
  const privateKey = DomUtils.findOne((node) => node.attribs?.id === 'api_key_form', tree.children);
  let protectedHTML = '';
  if (privateKey) {
    const panel = privateKey.parent;
    protectedHTML = DomUtils.getOuterHTML(panel);
    replace(panel, '<div data-profile-protected-slot="owner-tools" style="min-height:440px"></div>');
  }
  const streams = DomUtils.findAll((node) => node.name === 'turbo-cable-stream-source', tree.children);
  const subscriptions = streams.map((node) => DomUtils.getOuterHTML(node)).join('');
  for (const stream of streams) replace(stream, '');
  markTrustedSurface(tree);
  const source = renderedProfile(v.details, v.targetUser?.advanced, { isolated: true });
  const links = profileLinks(source, v.baseUrl, { slots: true });
  const placeholder = DomUtils.findOne(
    (node) => node.attribs?.['data-profile-biography-slot'] != null,
    tree.children,
  );
  if (placeholder) replace(placeholder, '<div class="user-content">' + links.source + '</div>');
  // Reuse the exact sandbox/CSP/media pipeline, with full application markup as
  // the visual body. Source is already sanitized; it is never parsed as script.
  const chrome = parseDocument(String(layout(v, empty, 'Walltaker')));
  const footer = DomUtils.findOne((node) => node.name === 'footer', chrome.children);
  if (footer) markTrustedSurface(footer);
  const frame = profileFormatting(v, {
    appearance: true,
    surface:
      '<main>' + DomUtils.getInnerHTML(tree) + '</main>' + (footer ? DomUtils.getOuterHTML(footer) : ''),
  });
  const parsed = parseDocument(String(frame));
  const node = DomUtils.findOne((node) => node.name === 'iframe', parsed.children);
  return { document: node.attribs.srcdoc, links: links.links, protectedHTML, subscriptions };
}

export function markTrustedSurface(tree) {
  for (const node of DomUtils.findAll((node) => !!node.attribs, tree.children)) {
    if (node.name === 'input' && node.attribs.name === 'authenticity_token') {
      replace(node, '');
      continue;
    }
    if (node.attribs.id) node.attribs['data-profile-stream-target'] = '';
    if (node.name === 'script') {
      replace(node, '');
      continue;
    }
    if (node.name === 'a' && node.attribs.href) node.attribs['data-profile-navigation'] = '';
    if (node.name === 'form') node.attribs['data-profile-form'] = '';
    if (node.name === 'turbo-frame' && node.attribs.src) node.attribs['data-profile-lazy'] = '';
    if (node.attribs['data-controller'] === 'go')
      node.attribs['data-profile-card'] = node.attribs['data-go-to-value'];
  }
}

export function profileSurface(v, content) {
  const prepared = prepareProfileSurface(v, content);
  return html`<section class="profile-surface-container" data-profile-surface-container>
    <iframe
      class="profile-content__frame profile-surface__frame"
      title="${v.targetUser.username}'s profile"
      sandbox="allow-same-origin"
      referrerpolicy="no-referrer"
      srcdoc="${prepared.document}"
      data-controller="profile-content"
      data-profile-content-surface-value="true"
      data-profile-content-appearance-value="true"
      data-profile-content-destinations-value="${JSON.stringify(prepared.links)}"
      data-profile-content-refresh-url-value="${v.surfaceRefreshUrl}"
      data-action="load->profile-content#loaded resize@window->profile-content#refreshAppearance resize@window->profile-content#positionOverlays"
    ></iframe>
    <div hidden data-profile-streams>${html([prepared.subscriptions])}</div>
    <div class="profile-surface-overlays" data-profile-surface-overlays></div>
    ${prepared.protectedHTML ? html`<section class="profile-protected-tools" data-profile-protected-tools>${html([prepared.protectedHTML])}</section>` : empty}
    <p class="profile-surface-status" data-profile-surface-status role="status"></p>
  </section>`;
}
