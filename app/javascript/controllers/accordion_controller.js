import { Controller } from '@hotwired/stimulus';

export default class AccordionController extends Controller {
  static targets = ['content', 'trigger'];
  static values = {
    expand: {
      type: Boolean,
      default: window.location.hash === '#getting-started-make-a-link',
    },
  };

  connect() {
    this.isOpen = this.expandValue;
    this.tick();
  }

  toggle() {
    this.expandValue = !this.isOpen;
    this.isOpen = this.expandValue;
    this.tick();
    this.dispatch('toggle', { detail: { expanded: this.isOpen } });
  }

  expandValueChanged(value) {
    this.isOpen = value;
    this.tick();
  }

  tick() {
    if (this.hasContentTarget) {
      this.contentTarget.style.display = this.isOpen ? 'block' : 'none';
      this.contentTarget.setAttribute('aria-visible', this.isOpen);
      this.contentTarget.setAttribute('aria-hidden', !this.isOpen);
    }

    if (this.element) {
      this.element.setAttribute('aria-expanded', this.isOpen);
    }
    this.triggerTargets.forEach((trigger) => trigger.setAttribute('aria-expanded', this.isOpen));
  }
}
