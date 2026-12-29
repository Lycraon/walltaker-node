import { Controller } from '@hotwired/stimulus';
import { readAppearance, applyAppearance } from '../../../apps/web/frontend/profile-appearance.js';

export default class extends Controller {
  static values = { appearance: Boolean };
  connect() {
    // The frame may finish loading before Stimulus attaches its load listener.
    if (this.element.contentDocument?.readyState === 'complete') this.loaded();
  }
  loaded() {
    this.observer?.disconnect();
    const body = this.element.contentDocument?.body;
    if (!body) return;
    // A script-disabled sandbox suppresses native autoplay. The trusted parent
    // can start explicitly requested, muted media without enabling child scripts.
    for (const video of body.querySelectorAll('video[autoplay]')) {
      video.muted = true;
      video.play().catch(() => {});
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(body);
    this.resize();
    this.refreshAppearance();
    this.element.contentDocument.fonts?.ready.then(() => {
      if (this.element.isConnected) this.refreshAppearance();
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
  resize() {
    const body = this.element.contentDocument?.body;
    if (!body) return;
    const height = Math.min(16000, Math.max(48, Math.ceil(body.scrollHeight)));
    if (this.height !== height) {
      this.height = height;
      this.element.style.height = height + 'px';
    }
  }
  disconnect() {
    this.observer?.disconnect();
    this.clearAppearance?.();
  }
}
