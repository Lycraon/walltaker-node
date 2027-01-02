import { html, empty, json } from './html.js';
import { mediaMetadata, hideGlobalMedia, globalMediaMessage } from '../../../shared/e621-blacklist.mjs';

export function currentMedia(view, link) {
  const posts = [
    ...(view.graph.past_links || []),
    ...(view.graph.latest || []),
  ];
  return (
    posts.find((post) => String(post.link_id) === String(link.id) && post.post_url === link.post_url) || {
      post_url: link.post_url,
      e621_post_id: link.e621_post_id,
    }
  );
}

export function protectedMedia(view, record, content, mode) {
  // Ordinary pages without a global list keep their existing, lightweight DOM.
  // Shared broadcasts still carry metadata for recipients who do have a list.
  if (!view.globalBlacklist && !view.sharedBroadcast) return content;
  const media = mediaMetadata(record);
  const blocked = hideGlobalMedia(view.globalBlacklist, media);
  const warning =
    mode === 'preview'
      ? html`<span class="global-media__label">Blacklisted</span>`
      : mode === 'detail'
        ? html`<div class="global-media__warning"><p>${globalMediaMessage(view.globalBlacklist, media)}</p>
      <button type="button" class="global-media__reveal" data-action="click->global-media#reveal">Reveal media</button></div>`
        : empty;
  return html`<div class="global-media global-media--${mode}" data-controller="global-media"
    data-global-media-value="${json(media)}" data-global-media-mode="${mode}" data-global-media-blocked="${String(blocked)}">
    <template data-global-media-original>${blocked ? content : empty}</template>
    <div class="global-media__display" data-global-media-display>${blocked ? warning : content}</div>
  </div>`;
}
