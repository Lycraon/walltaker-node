import { Controller } from '@hotwired/stimulus';
import { observeProfileCsp } from '../../../apps/web/frontend/csp-reporting.js';
import ProfileSurface, { bindProfileTextLinks } from '../../../apps/web/frontend/profile-surface.js';
import { readAppearance, applyAppearance } from '../../../apps/web/frontend/profile-appearance.js';

export default class extends Controller {
  static values = { appearance: Boolean, surface: Boolean, refreshUrl: String };
  connect() {
    // The frame may finish loading before Stimulus attaches its load listener.
    if (this.element.contentDocument?.readyState === 'complete') this.loaded();
  }
  loaded() {
    const body = this.element.contentDocument?.body;
    if (!body) return;
    // A new iframe initially exposes a complete about:blank document, even
    // before its srcdoc has been parsed. Wait for the trusted surface markup.
    if (this.surfaceValue && !body.querySelector('[data-profile-chrome-space]')) return;
    if (this.loadedDocument === body.ownerDocument) {
      this.refreshAppearance();
      this.surface?.position();
      return;
    }
    this.observer?.disconnect();
    this.clearCspReporting?.();
    this.clearCspReporting = observeProfileCsp(body.ownerDocument, this.element.ownerDocument);
    this.clearTextLinks?.();
    this.clearTextLinks = bindProfileTextLinks(body.ownerDocument, this.element.ownerDocument);
    this.surface?.disconnect();
    this.surface = null;
    // A script-disabled sandbox suppresses native autoplay. The trusted parent
    // can start explicitly requested, muted media without enabling child scripts.
    for (const video of body.querySelectorAll('video[autoplay]')) {
      video.muted = true;
      video.play().catch(() => {});
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(body);
    this.resize();
    if (this.surfaceValue) {
      this.surface = new ProfileSurface(this.element, this.refreshUrlValue);
      const restored = Number(this.element.dataset.profileRestoreScroll || 0);
      this.element.contentWindow.scrollTo(0, restored);
    }
    this.loadedDocument = body.ownerDocument;
    this.refreshAppearance();
    this.headerObserver?.disconnect();
    const header = this.element.ownerDocument.querySelector('body > header');
    if (this.appearanceValue && header) {
      this.headerTitle = header.querySelector('#title');
      this.headerObserver = new MutationObserver(() => {
        const title = header.querySelector('#title');
        if (title && title !== this.headerTitle) {
          this.headerTitle = title;
          this.refreshAppearance();
        }
      });
      this.headerObserver.observe(header, { childList: true, subtree: true });
    }
    const document = body.ownerDocument;
    document.fonts?.ready.then(() => {
      if (this.element.isConnected && this.element.contentDocument === document && this.loadedDocument === document)
        this.refreshAppearance();
    });
  }
  refreshAppearance() {
    if (!this.appearanceValue) return;
    const doc = this.element.contentDocument;
    if (!doc?.body) return;
    // The child supplies no messages, code, selectors or parent DOM instructions.
    // Trusted code reads bounded computed values from its disposable probe.
    this.clearAppearance?.();
    this.clearAppearance = applyAppearance(
      this.element.ownerDocument,
      readAppearance(doc, this.element.ownerDocument.location.href),
      this.element.ownerDocument.location.href,
    );
  }
  positionOverlays() {
    this.surface?.position();
  }
  resize() {
    if (this.surfaceValue) {
      this.surface?.position();
      return;
    }
    const body = this.element.contentDocument?.body;
    if (!body) return;
    const height = Math.min(16000, Math.max(48, Math.ceil(body.scrollHeight)));
    if (this.height !== height) {
      this.height = height;
      this.element.style.height = height + 'px';
    }
  }
  disconnect() {
    this.headerObserver?.disconnect();
    this.clearCspReporting?.();
    this.clearTextLinks?.();
    this.surface?.disconnect();
    this.observer?.disconnect();
    this.clearAppearance?.();
    this.surface = null;
    this.loadedDocument = null;
  }
}
