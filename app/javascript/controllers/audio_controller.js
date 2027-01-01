import { Controller } from '@hotwired/stimulus';

// Connects to data-controller="audio"
export default class extends Controller {
  static targets = ['player'];
  connect() {
    this.listeners = new AbortController();
    this.element.ownerDocument.addEventListener(
      'click',
      () => {
        if (!this.hasPlayerTarget) return;
        if (window.location.pathname.indexOf('news_room') > -1) {
          this.playerTarget.play();
        } else {
          this.playerTarget.remove();
        }
      },
      { signal: this.listeners.signal },
    );
  }

  disconnect() {
    this.listeners.abort();
    if (this.hasPlayerTarget) this.playerTarget.remove();
  }
}
