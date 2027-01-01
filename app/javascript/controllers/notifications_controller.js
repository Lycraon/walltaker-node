import { Controller } from '@hotwired/stimulus';

class NotificationsController extends Controller {
  static targets = [
    'trigger',
    'popover',
  ];

  connect() {
    this.listeners = new AbortController();
    const body = this.element.ownerDocument.body;
    body.addEventListener(
      'click',
      (e) => {
        if (!this.popoverTarget.contains(e.target) && !this.triggerTarget.contains(e.target)) {
          this.close();
        }
      },
      { signal: this.listeners.signal },
    );

    body.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          this.close();
        }
      },
      { signal: this.listeners.signal },
    );

    this.shown = false;
    this.hasNotifs = this.popoverTarget.querySelectorAll('.notification').length > 0;
    this.set();
  }

  disconnect() {
    this.listeners.abort();
  }

  close() {
    this.shown = false;
    this.set();
  }

  toggle() {
    this.shown = !this.shown;
    this.set();
  }

  set() {
    this.popoverTarget.dataset.open = this.shown;
    this.triggerTarget.dataset.hasNotifs = this.hasNotifs;
  }
}

export default NotificationsController;
