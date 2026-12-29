import { Controller } from '@hotwired/stimulus';

export default class extends Controller {
  loaded() {
    this.observer?.disconnect();
    const body = this.element.contentDocument?.body;
    if (!body) return;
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
