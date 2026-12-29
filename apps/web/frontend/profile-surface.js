import { Application } from '@hotwired/stimulus';
import UserReference from '../../../app/javascript/controllers/user_reference_controller.js';
import DashboardChart from './dashboard-chart.js';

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

export default class ProfileSurface {
  constructor(frame, destinations, refreshURL) {
    this.frame = frame;
    this.doc = frame.contentDocument;
    this.host = frame.ownerDocument;
    this.container = frame.closest('[data-profile-surface-container]');
    this.overlay = this.container.querySelector('[data-profile-surface-overlays]');
    this.status = this.container.querySelector('[data-profile-surface-status]');
    this.destinations = destinations;
    this.refreshURL = refreshURL;
    this.cleanups = [];
    this.links = [];
    this.overlay.replaceChildren();
    this.bind(this.doc);
    this.application = Application.start(this.doc.documentElement);
    // Only these audited controllers run, from the trusted parent bundle. The
    // child has no script permission and authored data-* attributes are removed.
    this.application.register('user-reference', UserReference);
    this.application.register('dashboard-chart', DashboardChart);
    for (const [index, destination] of destinations.entries()) {
      const url = safeURL(destination.href, this.host.location.href);
      if (!url) continue;
      const link = this.host.createElement('a');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      link.className = 'profile-destination-label';
      link.style.textDecoration = 'underline';
      link.textContent = `${destination.label} — ${destination.destination}`;
      this.overlay.append(link);
      this.links.push({ index, link });
    }
    this.sync = () => this.position();
    this.doc.defaultView.addEventListener('scroll', this.sync, { passive: true });
    this.observer = new ResizeObserver(this.sync);
    this.observer.observe(this.doc.body);
    this.privatePanel = this.container.querySelector('[data-profile-protected-tools]');
    if (this.privatePanel) {
      this.panelObserver = new ResizeObserver(this.sync);
      this.panelObserver.observe(this.privatePanel);
    }
    this.position();
  }
  bind(root) {
    for (const anchor of root.querySelectorAll('a[data-profile-navigation]')) {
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
    for (const form of root.querySelectorAll('form[data-profile-form]')) {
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
    for (const card of root.querySelectorAll('[data-profile-card]')) {
      const click = (event) => {
        if (!event.target.closest('a,button,input,select,textarea,form') && this.hit(event, card)) {
          const url = safeURL(card.dataset.profileCard, this.host.location.href, true);
          if (url) this.host.defaultView.top.location.assign(url.href);
        }
      };
      card.addEventListener('click', click);
      this.cleanups.push(() => card.removeEventListener('click', click));
    }
    for (const frame of root.querySelectorAll('turbo-frame[data-profile-lazy]')) this.load(frame);
    // Upgrade trusted template icons using the parent's registered components.
    // Authored custom elements are removed by the profile sanitizer.
    this.upgradeIcons(root);
  }
  upgradeIcons(root) {
    for (const icon of root.querySelectorAll('ion-icon,iconify-icon')) {
      const type = this.host.defaultView.customElements.get(icon.localName);
      if (!type) {
        this.host.defaultView.customElements.whenDefined(icon.localName).then(() => {
          if (!this.disposed) this.upgradeIcons(root);
        });
        continue;
      }
      if (icon instanceof type) continue;
      const replacement = this.host.createElement(icon.localName);
      for (const attr of icon.attributes) replacement.setAttribute(attr.name, attr.value);
      icon.replaceWith(replacement);
    }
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
      const refresh = safeURL(this.refreshURL, this.host.location.href, true);
      if (!refresh) throw Error('Profile refresh is unavailable. Reload the page.');
      const scroll = this.doc.defaultView.scrollY;
      const next = await fetch(refresh, {
        headers: { accept: 'text/html' },
        cache: 'no-store',
        redirect: 'error',
      });
      if (!next.ok) throw Error('Saved. Reload the page to refresh your profile.');
      this.frame.dataset.profileRestoreScroll = String(scroll);
      this.frame.srcdoc = await next.text();
    } catch (error) {
      this.status.textContent = error.message;
    } finally {
      this.busy = false;
    }
  }
  position() {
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
    for (const { index, link } of this.links)
      place(link, this.doc.querySelector(`[data-profile-destination-slot="${index}"]`));
    if (this.privatePanel) {
      const slot = this.doc.querySelector('[data-profile-protected-slot="owner-tools"]');
      if (slot) {
        const width = slot.getBoundingClientRect().width;
        this.privatePanel.style.width = width + 'px';
        this.privatePanel.style.maxWidth = width + 'px';
        const measured = this.privatePanel.scrollHeight;
        if (measured > 0) this.panelHeight = measured;
        slot.style.minHeight = Math.ceil(this.panelHeight || 440) + 'px';
        place(this.privatePanel, slot, 10000);
        this.privatePanel.style.maxWidth = width + 'px';
      }
    }
  }
  disconnect() {
    this.disposed = true;
    this.application?.unload('user-reference', 'dashboard-chart');
    this.application?.stop();
    this.observer?.disconnect();
    this.panelObserver?.disconnect();
    this.doc.defaultView?.removeEventListener('scroll', this.sync);
    for (const cleanup of this.cleanups) cleanup();
    this.overlay.replaceChildren();
  }
}
