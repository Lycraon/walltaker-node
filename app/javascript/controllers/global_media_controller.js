import { Controller } from '@hotwired/stimulus';
import { applyGlobalMedia, revealGlobalMedia } from '../../../apps/web/frontend/global-media.js';

export default class extends Controller {
  connect() {
    applyGlobalMedia(this.element);
  }
  reveal(event) {
    event.preventDefault();
    event.stopPropagation();
    revealGlobalMedia(this.element);
  }
}
