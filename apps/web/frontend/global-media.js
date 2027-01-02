import { hideGlobalMedia, globalMediaMessage } from '../../shared/e621-blacklist.mjs';

const states = new WeakMap();
const policies = new WeakMap();
export function globalMediaPolicy(document) {
  for (let depth = 0; document && depth < 6; depth++) {
    const meta = document.querySelector('meta[name="walltaker-global-blacklist"]');
    if (meta) {
      const cached = policies.get(meta);
      if (cached?.source === meta.content) return cached.policy;
      let policy;
      try {
        policy = JSON.parse(meta.content);
      } catch {
        policy = { unavailable: true };
      }
      policies.set(meta, { source: meta.content, policy });
      return policy;
    }
    document = document.defaultView?.frameElement?.ownerDocument;
  }
  return null;
}

function stateFor(document) {
  let state = states.get(document);
  if (!state) {
    state = { revealed: new Set() };
    states.set(document, state);
    document.addEventListener('turbo:before-render', () => state.revealed.clear());
    document.addEventListener('turbo:before-cache', () => {
      state.revealed.clear();
      applyGlobalMedia(document, globalMediaPolicy(document), state);
    });
  }
  return state;
}

export function applyGlobalMedia(
  root,
  policy = globalMediaPolicy(root.ownerDocument || root),
  state = stateFor(root.ownerDocument || root),
) {
  const elements = [
    ...(root.matches?.('[data-global-media-value]') ? [root] : []),
    ...root.querySelectorAll('[data-global-media-value]'),
  ];
  for (const element of elements) {
    const media = JSON.parse(element.dataset.globalMediaValue);
    const blocked = hideGlobalMedia(policy, media) && !state.revealed.has(media.key);
    if (element.dataset.globalMediaBlocked === String(blocked)) continue;
    const display = element.querySelector('[data-global-media-display]');
    if (!blocked)
      display.replaceChildren(element.querySelector('[data-global-media-original]').content.cloneNode(true));
    else {
      const original = element.querySelector('[data-global-media-original]');
      if (!original.content.childNodes.length) original.content.append(...display.childNodes);
      display.replaceChildren();
      if (element.dataset.globalMediaMode === 'preview') {
        const label = element.ownerDocument.createElement('span');
        label.className = 'global-media__label';
        label.textContent = 'Blacklisted';
        display.append(label);
      } else if (element.dataset.globalMediaMode === 'detail') {
        const warning = element.ownerDocument.createElement('div');
        warning.className = 'global-media__warning';
        const message = element.ownerDocument.createElement('p');
        message.textContent = globalMediaMessage(policy, media);
        const reveal = element.ownerDocument.createElement('button');
        reveal.type = 'button';
        reveal.className = 'global-media__reveal';
        reveal.dataset.action = 'click->global-media#reveal';
        reveal.textContent = 'Reveal media';
        warning.append(message, reveal);
        display.append(warning);
      }
    }
    element.dataset.globalMediaBlocked = String(blocked);
  }
}

export function revealGlobalMedia(element) {
  const state = stateFor(element.ownerDocument);
  state.revealed.add(JSON.parse(element.dataset.globalMediaValue).key);
  applyGlobalMedia(element, globalMediaPolicy(element.ownerDocument), state);
}

// Filter shared broadcasts while their HTML is still inert, before images can
// load or a profile bridge copies the fragment into its isolated document.
document.addEventListener(
  'turbo:before-stream-render',
  (event) => {
    const content = event.detail.newStream.querySelector('template')?.content;
    if (content) applyGlobalMedia(content, globalMediaPolicy(document), stateFor(document));
  },
  true,
);
