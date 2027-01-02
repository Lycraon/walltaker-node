import { Application } from '@hotwired/stimulus';
import GlobalMedia from '../../../app/javascript/controllers/global_media_controller.js';
import UserReference from '../../../app/javascript/controllers/user_reference_controller.js';
import DashboardChart from './dashboard-chart.js';
import ApiKeyForm from '../../../app/javascript/controllers/api_key_form_controller.js';

const safeURL = (value, base, local = false) => {
  try {
    const url = new URL(value, base);
    return (local ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:']).includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (!local || url.origin === new URL(base).origin)
      ? url
      : null;
  } catch {
    return null;
  }
};

const iconCache = new Map();
// Match the component's drawing rules without running scripts in the profile.
// A passive shadow root also keeps profile-wide SVG rules out of these icons.
const staticIconStyle = `
  :host { display:inline-block; width:1em; height:1em; contain:strict; fill:currentColor; box-sizing:content-box!important; }
  svg { display:block; width:100%; height:100%; }
  :host(ion-icon) svg { stroke:currentColor; }
  .ionicon-fill-none { fill:none; }
  .ionicon-stroke-width { stroke-width:var(--ionicon-stroke-width,32px); }
  :host(.flip-rtl) svg { transform:scaleX(-1); }
`;
const query = (root, selector) => [
  ...(root.matches?.(selector) ? [root] : []),
  ...root.querySelectorAll(selector),
];

export async function refreshProfileSurface(frame, refreshURL) {
  const refresh = safeURL(refreshURL, frame.ownerDocument.location.href, true);
  if (!refresh) throw Error('Profile refresh is unavailable. Reload the page.');
  const scroll = frame.contentWindow?.scrollY || 0;
  const response = await fetch(refresh, {
    headers: { accept: 'text/html' },
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) throw Error('Saved. Reload the page to refresh your profile.');
  frame.dataset.profileRestoreScroll = String(scroll);
  frame.srcdoc = await response.text();
}

// The sandbox never receives popup or script permission. Only actual text
// clicks are forwarded by trusted parent code; CSS backgrounds stay inert.
export function bindProfileTextLinks(doc, host) {
  const click = (event) => {
    const anchor = event.target.closest?.('a[data-profile-text-link]');
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'auxclick' || !event.isTrusted) return;
    const url = safeURL(anchor.getAttribute('href'), host.location.href);
    if (!url || anchor.querySelector('img,video,audio,picture,source')) return;
    const walker = doc.createTreeWalker(anchor, 4);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.textContent.trim() || text.parentElement.closest('style,script')) continue;
      let visible = true;
      for (let node = text.parentElement; node; node = node.parentElement) {
        const style = doc.defaultView.getComputedStyle(node);
        if (
          Number(style.opacity) < 0.5 ||
          style.visibility !== 'visible' ||
          style.display === 'none' ||
          /url\(/i.test(style.content)
        ) {
          visible = false;
          break;
        }
      }
      if (!visible) continue;
      const range = doc.createRange();
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.width > 480 || rect.height <= 0 || rect.height > 128) continue;
        const keyboard = event.detail === 0 && doc.activeElement === anchor;
        if (
          keyboard ||
          (event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom)
        ) {
          host.defaultView.open(url.href, '_blank', 'noopener,noreferrer');
          return;
        }
      }
    }
  };
  doc.addEventListener('click', click, true);
  doc.addEventListener('auxclick', click, true);
  return () => {
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('auxclick', click, true);
  };
}

export default class ProfileSurface {
  constructor(frame, refreshURL) {
    this.frame = frame;
    this.doc = frame.contentDocument;
    this.host = frame.ownerDocument;
    this.container = frame.closest('[data-profile-surface-container]');
    this.container.classList.remove('profile-editor-fallback');
    this.status = this.container.querySelector('[data-profile-surface-status]');
    this.refreshURL = refreshURL;
    this.cleanups = [];
    this.bind(this.doc);
    this.iconObserver = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) if (node.nodeType === 1) this.upgradeIcons(node);
    });
    this.iconObserver.observe(this.doc.body, { childList: true, subtree: true });
    this.streamHandler = (event) => this.stream(event);
    this.host.addEventListener('turbo:before-stream-render', this.streamHandler);
    this.application = Application.start(this.doc.documentElement);
    // Only these audited controllers run, from the trusted parent bundle. The
    // child has no script permission and authored data-* attributes are removed.
    this.application.register('user-reference', UserReference);
    this.application.register('dashboard-chart', DashboardChart);
    this.application.register('api-key-form', ApiKeyForm);
    this.application.register('global-media', GlobalMedia);
    this.sync = () => this.position();
    this.chrome = [...this.host.querySelectorAll('body > header, body > .hang')];
    this.chromeSpace = this.doc.querySelector('[data-profile-chrome-space]');
    this.chromeObserver = new ResizeObserver(this.sync);
    for (const node of this.chrome) this.chromeObserver.observe(node);
    this.doc.defaultView.addEventListener('scroll', this.sync, { passive: true });
    // Wheel events over trusted chrome cannot bubble into its sibling iframe.
    // Send those deltas to the same native scroller as the profile beneath it.
    this.wheel = event => {
      if (this.disposed || !this.doc.defaultView || this.doc !== this.frame.contentDocument) return;
      if (!this.chrome.some(node => node.contains(event.target))) return;
      if (this.container.classList.contains('profile-editor-fallback')) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.frame.clientHeight : 1;
      event.preventDefault();
      this.doc.defaultView.scrollBy({ left: event.deltaX * unit, top: event.deltaY * unit, behavior: 'instant' });
    };
    this.host.addEventListener('wheel', this.wheel, { passive: false });
    this.doc.documentElement.style.setProperty('overflow-y', 'auto', 'important');
    this.doc.body.style.setProperty('overflow', 'visible', 'important');
    this.observer = new ResizeObserver(this.sync);
    this.observer.observe(this.doc.body);
    this.editorPanels = [...this.container.querySelectorAll('[data-profile-panel]')];
    if (this.editorPanels.length) {
      this.panelObserver = new ResizeObserver(this.sync);
      for (const panel of this.editorPanels) this.panelObserver.observe(panel);
    }
    this.position();
  }
  bind(root) {
    for (const anchor of query(root, 'a[data-profile-navigation]')) {
      const handler = (event) => {
        event.preventDefault();
        if (!this.hit(event, anchor)) return;
        const url = safeURL(anchor.getAttribute('href'), this.host.location.href);
        if (!url) return;
        event.preventDefault();
        if (anchor.target === '_blank' || event.ctrlKey || event.metaKey)
          this.host.defaultView.open(url.href, '_blank', 'noopener,noreferrer');
        else this.host.defaultView.top.location.assign(url.href);
      };
      anchor.addEventListener('click', handler);
      this.cleanups.push(() => anchor.removeEventListener('click', handler));
    }
    for (const form of query(root, 'form[data-profile-form]')) {
      const submit = (event) => {
        event.preventDefault();
        const button = event.submitter || event.target.closest('button,input[type=submit]');
        if (this.hit(event, button || event.target)) this.submit(form, button);
      };
      const click = (event) => {
        if (event.target.closest('button:not([type=button]):not([type=reset]),input[type=submit]'))
          submit(event);
      };
      const key = (event) => {
        if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') submit(event);
      };
      form.addEventListener('submit', submit);
      form.addEventListener('click', click);
      form.addEventListener('keydown', key);
      this.cleanups.push(() => {
        form.removeEventListener('submit', submit);
        form.removeEventListener('click', click);
        form.removeEventListener('keydown', key);
      });
    }
    for (const card of query(root, '[data-profile-card]')) {
      card.classList.add('link--anchor-shade-container', 'clickable');
      const click = (event) => {
        if (!event.target.closest('a,button,input,select,textarea,form') && this.hit(event, card)) {
          const url = safeURL(card.dataset.profileCard, this.host.location.href, true);
          if (url) this.host.defaultView.top.location.assign(url.href);
        }
      };
      card.addEventListener('click', click);
      this.cleanups.push(() => card.removeEventListener('click', click));
    }
    for (const frame of query(root, 'turbo-frame[data-profile-lazy]')) this.load(frame);
    // Upgrade trusted template icons using the parent's registered components.
    // Authored custom elements are removed by the profile sanitizer.
    this.upgradeIcons(root);
  }
  upgradeIcons(root) {
    for (const icon of query(root, 'ion-icon,iconify-icon')) {
      if (icon.dataset.profileStaticIcon) continue;
      const type = this.host.defaultView.customElements.get(icon.localName);
      if (!type) {
        this.host.defaultView.customElements.whenDefined(icon.localName).then(() => {
          if (!this.disposed) this.upgradeIcons(root);
        });
        continue;
      }
      icon.dataset.profileStaticIcon = 'true';
      const key = icon.localName + ':' + (icon.getAttribute('name') || icon.getAttribute('icon'));
      const copy = (svg) => {
        if (this.disposed || !icon.isConnected) return;
        const shadow = icon.shadowRoot || icon.attachShadow({ mode: 'open' });
        const style = this.doc.createElement('style');
        style.textContent = staticIconStyle;
        shadow.replaceChildren(style, this.doc.importNode(svg, true));
      };
      if (iconCache.has(key)) {
        copy(iconCache.get(key));
        continue;
      }
      const proxy = this.host.createElement(icon.localName);
      for (const name of ['name', 'icon', 'aria-label'])
        if (icon.hasAttribute(name)) proxy.setAttribute(name, icon.getAttribute(name));
      proxy.setAttribute('loading', 'eager');
      proxy.setAttribute('lazy', 'false');
      proxy.style.cssText =
        'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;width:1px;height:1px';
      this.host.body.append(proxy);
      let timer,
        attempts = 0;
      const cleanup = () => {
        clearTimeout(timer);
        proxy.remove();
      };
      this.cleanups.push(cleanup);
      const poll = () => {
        if (this.disposed || ++attempts > 160) {
          cleanup();
          return;
        }
        const svg = proxy.shadowRoot?.querySelector('svg') || proxy.querySelector('svg');
        if (!svg) {
          timer = setTimeout(poll, 50);
          return;
        }
        const clean = svg.cloneNode(true);
        const tags = new Set([
          'svg',
          'g',
          'path',
          'circle',
          'rect',
          'ellipse',
          'polyline',
          'polygon',
          'line',
          'defs',
          'clippath',
          'lineargradient',
          'radialgradient',
          'stop',
          'mask',
          'title',
          'desc',
        ]);
        const attrs = new Set([
          'viewbox',
          'class',
          'width',
          'height',
          'd',
          'fill',
          'fill-rule',
          'stroke',
          'stroke-width',
          'stroke-linecap',
          'stroke-linejoin',
          'stroke-miterlimit',
          'stroke-dasharray',
          'stroke-dashoffset',
          'opacity',
          'fill-opacity',
          'stroke-opacity',
          'transform',
          'x',
          'y',
          'x1',
          'x2',
          'y1',
          'y2',
          'cx',
          'cy',
          'r',
          'rx',
          'ry',
          'points',
          'id',
          'clip-path',
          'offset',
          'stop-color',
          'stop-opacity',
          'gradientunits',
          'gradienttransform',
          'xmlns',
        ]);
        for (const node of [clean, ...clean.querySelectorAll('*')]) {
          if (!tags.has(node.localName.toLowerCase())) {
            node.remove();
            continue;
          }
          for (const attribute of [...node.attributes])
            if (
              !attrs.has(attribute.name.toLowerCase()) ||
              (/url\(/i.test(attribute.value) && !/^url\(#[\w-]+\)$/.test(attribute.value))
            )
              node.removeAttribute(attribute.name);
        }
        if (!clean.hasAttribute('fill')) clean.setAttribute('fill', 'currentColor');
        clean.setAttribute('width', '100%');
        clean.setAttribute('height', '100%');
        iconCache.set(key, clean);
        copy(clean);
        cleanup();
      };
      poll();
    }
  }
  stream(event) {
    const stream = event.detail?.newStream;
    const id = stream?.getAttribute('target');
    if (!id) return;
    const target = [...this.doc.querySelectorAll('[data-profile-stream-target]')].find(
      (node) => node.id === id,
    );
    if (!target) return;
    const action = stream.getAttribute('action');
    if (!['replace', 'update', 'append', 'prepend', 'before', 'after', 'remove'].includes(action)) return;
    event.detail.render = async () => {
      if (this.disposed) return;
      if (action === 'remove') {
        target.remove();
        return;
      }
      const fragment = stream.querySelector('template')?.content.cloneNode(true);
      if (!fragment) return;
      for (const node of fragment.querySelectorAll('script,input[name=authenticity_token]')) node.remove();
      for (const source of fragment.querySelectorAll('turbo-cable-stream-source')) {
        const holder = this.container.querySelector('[data-profile-streams]');
        if (
          holder &&
          ![...holder.children].some(
            (node) => node.getAttribute('signed-stream-name') === source.getAttribute('signed-stream-name'),
          )
        )
          holder.append(source.cloneNode(true));
        source.remove();
      }
      for (const node of fragment.querySelectorAll('a[href],form,[id],[data-controller=go]')) {
        if (node.id) node.dataset.profileStreamTarget = '';
        if (node.localName === 'a') node.dataset.profileNavigation = '';
        if (node.localName === 'form') node.dataset.profileForm = '';
        if (node.getAttribute('data-controller') === 'go')
          node.dataset.profileCard = node.getAttribute('data-go-to-value');
      }
      const nodes = [...fragment.children];
      if (action === 'replace') target.replaceWith(fragment);
      else if (action === 'update') target.replaceChildren(fragment);
      else target[action](fragment);
      for (const node of nodes) this.bind(node);
      this.position();
    };
  }
  hit(event, node) {
    if (!node?.getBoundingClientRect) return false;
    for (
      let current = node;
      current && current !== this.doc.documentElement;
      current = current.parentElement
    ) {
      const style = this.doc.defaultView.getComputedStyle(current);
      if (Number(style.opacity) < 0.5 || style.visibility === 'hidden' || style.display === 'none')
        return false;
    }
    const box = node.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return false;
    if (box.width <= 480 && box.height <= 128) return true;
    if (
      node.querySelector('img') &&
      box.width * box.height < this.frame.clientWidth * this.frame.clientHeight * 0.65
    )
      return true;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return false;
    const walker = this.doc.createTreeWalker(node, 4);
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      const range = this.doc.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects())
        if (
          rect.width <= 480 &&
          rect.height <= 128 &&
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        )
          return true;
    }
    return false;
  }
  async load(frame) {
    frame.removeAttribute('data-profile-lazy');
    const url = safeURL(frame.getAttribute('src'), this.host.location.href, true);
    if (!url || !/^\/users\/[^/]+\/kinks$/.test(url.pathname)) return;
    try {
      const response = await fetch(url, {
        headers: { accept: 'text/html', 'turbo-frame': frame.id },
        redirect: 'error',
        cache: 'no-store',
      });
      if (!response.ok) throw Error('Profile interests could not be loaded.');
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (this.disposed || !frame.isConnected) return;
      for (const node of parsed.querySelectorAll('script,input[name=authenticity_token]')) node.remove();
      const replacement = parsed.querySelector('turbo-frame');
      const root = replacement || parsed.body;
      for (const node of root.querySelectorAll('a[href],form,turbo-frame[src]')) {
        if (node.localName === 'a') node.dataset.profileNavigation = '';
        if (node.localName === 'form') node.dataset.profileForm = '';
      }
      frame.replaceChildren(...root.childNodes);
      this.bind(frame);
      this.position();
    } catch (error) {
      if (this.frame.isConnected) this.status.textContent = error.message;
    }
  }
  async submit(form, submitter) {
    if (this.busy) return;
    const url = safeURL(
      form.getAttribute('action') || this.host.location.href,
      this.host.location.href,
      true,
    );
    if (!url) return;
    const data = new FormData(form);
    if (submitter?.name) data.set(submitter.name, submitter.value);
    const method = (form.getAttribute('method') || 'get').toUpperCase();
    if (method === 'GET') {
      for (const [key, value] of data) if (typeof value === 'string') url.searchParams.append(key, value);
      this.host.defaultView.top.location.assign(url.href);
      return;
    }
    data.set('authenticity_token', this.host.querySelector('meta[name="csrf-token"]')?.content || '');
    if (!url.pathname.startsWith('/kinks')) {
      const transfer = this.host.createElement('form');
      transfer.method = 'post';
      transfer.action = url.href;
      transfer.target = '_top';
      transfer.hidden = true;
      for (const [name, value] of data) {
        if (typeof value !== 'string') continue;
        const input = this.host.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        transfer.append(input);
      }
      this.host.body.append(transfer);
      transfer.submit();
      return;
    }
    this.busy = true;
    try {
      const response = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams([...data].filter(([, value]) => typeof value === 'string')),
        headers: { accept: 'text/vnd.turbo-stream.html, text/html' },
        redirect: 'error',
      });
      if (!response.ok) throw Error('The change could not be saved. Check the entered value and try again.');
      await this.refresh();
    } catch (error) {
      this.status.textContent = error.message;
    } finally {
      this.busy = false;
    }
  }
  async refresh() {
    await refreshProfileSurface(this.frame, this.refreshURL);
  }
  position() {
    if (this.disposed || !this.doc.defaultView || this.doc !== this.frame.contentDocument || !this.chromeSpace?.isConnected) return;
    // Never resize this iframe to its content: authored viewport units and
    // absolute decorations would then resize that content again indefinitely.
    const chromeHeight = Math.max(0, ...this.chrome.map(node => node.getBoundingClientRect().bottom + (this.chromeOffset || 0)));
    if (this.chromeHeight !== chromeHeight) {
      this.chromeHeight = chromeHeight;
      this.chromeSpace.style.height = chromeHeight + 'px';
      this.container.style.setProperty('--profile-chrome-height', chromeHeight + 'px');
    }
    const bounds = this.frame.getBoundingClientRect();
    const place = (node, slot, heightLimit = 48) => {
      if (!slot) {
        node.hidden = true;
        return;
      }
      const box = slot.getBoundingClientRect();
      const visible =
        box.width > 0 &&
        box.height > 0 &&
        box.bottom > 0 &&
        box.top < bounds.height &&
        box.right > 0 &&
        box.left < bounds.width;
      node.hidden = !visible;
      if (!visible) return;
      node.style.left = Math.max(0, Math.min(bounds.width - 100, box.left)) + 'px';
      node.style.top = box.top + 'px';
      node.style.maxWidth = Math.min(480, Math.max(100, bounds.width - box.left)) + 'px';
      node.style.maxHeight = heightLimit + 'px';
    };
    let fallback = false;
    for (const panel of this.editorPanels) {
      const slot = this.doc.querySelector(`[data-profile-protected-slot="${panel.dataset.profilePanel}"]`);
      let visible = !!slot && slot.getBoundingClientRect().width > 0;
      for (let node = slot; node && visible; node = node.parentElement) {
        const style = this.doc.defaultView.getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) < 0.5)
          visible = false;
      }
      if (!visible) {
        fallback = true;
        break;
      }
    }
    this.container.classList.toggle('profile-editor-fallback', fallback);
    const scroll = fallback ? 0 : this.doc.defaultView.scrollY;
    if (this.chromeOffset !== scroll) {
      this.chromeOffset = scroll;
      for (const node of this.chrome) node.style.translate = `0 ${-scroll}px`;
    }
    for (const panel of this.editorPanels) {
      if (fallback) {
        panel.hidden = false;
        panel.removeAttribute('style');
        continue;
      }
      const slot = this.doc.querySelector(`[data-profile-protected-slot="${panel.dataset.profilePanel}"]`);
      const width = slot.getBoundingClientRect().width;
      panel.style.width = width + 'px';
      panel.style.maxWidth = width + 'px';
      const measured = panel.scrollHeight;
      if (measured > 0) panel.dataset.profilePanelHeight = String(measured);
      slot.style.minHeight =
        Math.ceil(
          Number(panel.dataset.profilePanelHeight) ||
            (panel.dataset.profilePanel === 'editor-fields' ? 600 : 40),
        ) + 'px';
      place(panel, slot, 16000);
      panel.style.left = slot.getBoundingClientRect().left + 'px';
      panel.style.maxWidth = width + 'px';
    }
  }
  disconnect() {
    this.disposed = true;
    this.host.removeEventListener('turbo:before-stream-render', this.streamHandler);
    this.iconObserver?.disconnect();
    this.application?.unload('user-reference', 'dashboard-chart', 'api-key-form');
    this.application?.stop();
    this.observer?.disconnect();
    this.panelObserver?.disconnect();
    this.chromeObserver?.disconnect();
    this.doc.defaultView?.removeEventListener('scroll', this.sync);
    this.host.removeEventListener('wheel', this.wheel);
    for (const node of this.chrome) node.style.removeProperty('translate');
    for (const cleanup of this.cleanups) cleanup();
  }
}
