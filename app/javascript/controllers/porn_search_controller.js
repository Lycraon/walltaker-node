import { Controller } from '@hotwired/stimulus';
import { WithModal } from 'modules/modal';
import {
  readSavedSearch,
  readSearchFields,
  savedSearchURL,
  saveSearch,
  searchQuery,
  searchStorageKey,
  writeSearchFields,
} from 'modules/e621_search_state';

class PornSearchController extends Controller {
  static targets = [
    'thumbnail',
    'search',
    'tags',
    'results',
    'query',
    'selectionActions',
    'postLink',
    'sentBadge',
    'advancedFilters',
    'kink',
  ];
  static values = {
    secondsSinceLastWallpaper: Number,
    linkId: String,
    sentPostId: String,
  };

  connect() {
    this.thumbnailTargets.forEach((button) => this.thumbnailTargetConnected(button));
    this.timer = setInterval(() => {
      this.secondsSinceLastWallpaperValue++;
    }, 1000);
  }

  disconnect() {
    clearInterval(this.timer);
  }

  thumbnailTargetConnected(button) {
    if (
      this.sentPostIdValue &&
      button.dataset.postId === this.sentPostIdValue &&
      this.hasSentBadgeTarget &&
      !button.querySelector('.e621-sent-badge')
    )
      button.append(this.sentBadgeTarget.content.cloneNode(true));
  }

  get storageKey() {
    return searchStorageKey;
  }

  restore_page(e) {
    if (!e.persisted || !this.hasSearchTarget) return;
    this.initializedSearch = false;
    this.ignoredQuery = null;
    this.ignoreResults = false;
    this.searchTargetConnected(this.searchTarget);
  }

  searchTargetConnected(form) {
    if (this.ignoreResults && this.draft) writeSearchFields(form, this.draft);
    this.highlight_kinks();
    if (this.initializedSearch || !this.hasLinkIdValue) return;
    this.initializedSearch = true;
    const currentQuery = this.hasQueryTarget ? this.queryTarget : null;
    const saved =
      readSavedSearch(this.storageKey) || readSavedSearch(`${this.storageKey}:${this.linkIdValue}`);
    this.restore_filter_visibility(saved?.advancedFiltersExpanded ?? this.advancedFiltersExpanded ?? false);
    if (!saved) {
      if (currentQuery) this.queryTargetConnected(currentQuery);
      return;
    }
    writeSearchFields(form, saved.draft);
    this.activeQuery = saved.query;
    this.save_search();
    if (JSON.stringify(this.readQuery(currentQuery)) === JSON.stringify(saved.query)) return;
    this.ignoredQuery = currentQuery;
    if (saved.query)
      queueMicrotask(() => {
        if (this.element.isConnected && this.hasResultsTarget && !this.ignoreResults)
          this.resultsTarget.src = savedSearchURL(this.linkIdValue, saved.query);
      });
    else if (this.hasResultsTarget) {
      this.resultsTarget.replaceChildren();
      this.resetHeight();
    }
  }

  queryTargetConnected(element) {
    if (!this.initializedSearch || element === this.ignoredQuery) return;
    if (this.ignoreResults) {
      if (this.hasResultsTarget) this.resultsTarget.replaceChildren();
      this.resetHeight();
      return;
    }
    const query = this.readQuery(element);
    if (!query) return;
    this.activeQuery = query;
    this.save_search();
  }

  readQuery(element) {
    try {
      return searchQuery(JSON.parse(element?.dataset.searchState));
    } catch {
      return null;
    }
  }

  save_search(e) {
    if (!this.hasLinkIdValue || !this.hasSearchTarget || (e && !this.searchTarget.contains(e.target))) return;
    this.highlight_kinks();
    this.draft = readSearchFields(this.searchTarget);
    saveSearch(this.storageKey, this.draft, this.activeQuery || null, this.advancedFiltersExpanded ?? false);
  }

  advancedFiltersTargetConnected() {
    if (this.advancedFiltersExpanded === undefined) {
      const saved =
        readSavedSearch(this.storageKey) || readSavedSearch(`${this.storageKey}:${this.linkIdValue}`);
      this.advancedFiltersExpanded = saved?.advancedFiltersExpanded ?? false;
    }
    this.restore_filter_visibility(this.advancedFiltersExpanded);
  }

  restore_filter_visibility(expanded) {
    this.advancedFiltersExpanded = expanded === true;
    if (this.hasAdvancedFiltersTarget)
      this.advancedFiltersTarget.dataset.accordionExpandValue = String(this.advancedFiltersExpanded);
  }

  save_filter_visibility(e) {
    if (!this.hasAdvancedFiltersTarget || e.target !== this.advancedFiltersTarget) return;
    this.advancedFiltersExpanded = e.detail.expanded === true;
    this.resetHeight();
    this.save_search();
  }

  resultsTargetConnected() {
    if (this.resetHeightOnResults) {
      this.resetHeight();
      this.resetHeightOnResults = false;
    }
    this.clearSelection();
  }

  start_search() {
    this.ignoreResults = false;
    this.activeQuery = searchQuery({ ...readSearchFields(this.searchTarget), page_number: 1 });
    this.save_search();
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
    this.thumbnailTargets.forEach((thumbnail) =>
      thumbnail.setAttribute('aria-pressed', String(thumbnail === button)),
    );
    this.selectedForm = button.closest('form');
    this.postLinkTarget.href = `https://e621.net/posts/${button.dataset.postId}`;
    this.selectionActionsTarget.hidden = false;
  }

  add_kink(e) {
    e.preventDefault();
    const kink = e.currentTarget.dataset.kink;
    if (this.search_tags().has(kink.toLowerCase())) {
      this.tagsTarget.value = this.tagsTarget.value
        .split(/\s+/)
        .filter((tag) => tag && tag.toLowerCase() !== kink.toLowerCase())
        .join(' ');
    } else {
      this.tagsTarget.value = [this.tagsTarget.value.trim(), kink].filter(Boolean).join(' ');
    }
    this.save_search();
    this.tagsTarget.focus();
  }

  search_tags() {
    const value = this.hasTagsTarget ? this.tagsTarget.value : '';
    return new Set(value.toLowerCase().split(/\s+/).filter(Boolean));
  }

  tagsTargetConnected() {
    this.highlight_kinks();
  }

  kinkTargetConnected(kink) {
    this.highlight_kinks([kink]);
  }

  highlight_kinks(kinks = this.kinkTargets) {
    const tags = this.search_tags();
    kinks.forEach((kink) =>
      kink.setAttribute('aria-pressed', String(tags.has(kink.dataset.kink.toLowerCase()))),
    );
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
    this.ignoreResults = true;
    this.activeQuery = null;
    this.save_search();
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
