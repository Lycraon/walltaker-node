import { Controller } from '@hotwired/stimulus';

export default class extends Controller {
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
  }
}
