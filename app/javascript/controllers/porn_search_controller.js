import { Controller } from '@hotwired/stimulus';
import { WithModal } from 'modules/modal';

class PornSearchController extends Controller {
  static targets = ['thumbnail', 'search', 'tags', 'results', 'selectionActions', 'postLink'];
  static values = {
    secondsSinceLastWallpaper: Number,
  };

  connect() {
    this.timer = setInterval(() => {
      this.secondsSinceLastWallpaperValue++;
    }, 1000);
  }

  disconnect() {
    clearInterval(this.timer);
  }

  resultsTargetConnected() {
    if (this.resetHeightOnResults) {
      this.resetHeight();
      this.resetHeightOnResults = false;
    }
    this.clearSelection();
  }

  start_search() {
    this.resetHeightOnResults = true;
  }

  preserve_height(e) {
    if (this.hasResultsTarget && e.target === this.resultsTarget) {
      this.element.style.minHeight = getComputedStyle(this.element).height;
      this.reservedViewportWidth = window.innerWidth;
    }
  }

  resize() {
    if (this.reservedViewportWidth && this.reservedViewportWidth !== window.innerWidth) this.resetHeight();
  }

  resetHeight() {
    this.reservedViewportWidth = null;
    this.element.style.removeProperty('min-height');
  }

  selectionActionsTargetConnected() {
    this.clearSelection();
  }

  clearSelection() {
    this.selectedForm = null;
    this.thumbnailTargets.forEach((button) => button.setAttribute('aria-pressed', 'false'));
    if (this.hasSelectionActionsTarget) this.selectionActionsTarget.hidden = true;
    if (this.hasPostLinkTarget) this.postLinkTarget.removeAttribute('href');
    this.modal.close();
  }

  click_thumbnail(e) {
    const button = e.currentTarget;
    this.thumbnailTargets.forEach((thumbnail) => thumbnail.setAttribute('aria-pressed', String(thumbnail === button)));
    this.selectedForm = button.closest('form');
    this.postLinkTarget.href = `https://e621.net/posts/${button.dataset.postId}`;
    this.selectionActionsTarget.hidden = false;
  }

  add_kink(e) {
    e.preventDefault();
    this.tagsTarget.value = [this.tagsTarget.value.trim(), e.currentTarget.dataset.kink].filter(Boolean).join(' ');
    this.tagsTarget.focus();
  }

  clear() {
    this.tagsTarget.value = '';
    this.searchTarget.querySelectorAll('.e621-filters input').forEach((input) => {
      if (input.type === 'checkbox') input.checked = false;
      else input.value = '';
    });
    this.searchTarget.querySelectorAll('select').forEach((select) => (select.selectedIndex = 0));
    this.clearSelection();
    if (this.hasResultsTarget) this.resultsTarget.replaceChildren();
    this.resetHeightOnResults = false;
    this.resetHeight();
    this.tagsTarget.focus();
  }

  set_wallpaper(e) {
    if (!this.selectedForm?.isConnected) return;
    if (this.secondsSinceLastWallpaperValue && this.secondsSinceLastWallpaperValue < 60) {
      e.preventDefault();
      e.stopPropagation();
      this.modal.open();
    } else {
      this.selectedForm.requestSubmit();
    }
  }

  cancel() {
    this.modal.close();
  }

  confirm() {
    if (this.selectedForm?.isConnected) this.selectedForm.requestSubmit();
    this.modal.close();
  }
}

export default WithModal(PornSearchController);
