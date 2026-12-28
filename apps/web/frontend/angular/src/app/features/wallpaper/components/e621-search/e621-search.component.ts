import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  readSavedSearch,
  readSearchFields,
  saveSearch,
  searchFields,
  searchQuery,
  searchStorageKey,
  type SearchFields,
  type SearchQuery,
} from 'modules/e621_search_state';
import { WallpaperService } from '../../services/wallpaper.service.js';
import type { SearchResults, WallpaperModel } from '../../types/wallpaper.type.js';

@Component({
  selector: 'walltaker-e621-search',
  standalone: true,
  imports: [NgTemplateOutlet],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { id: 'pornsearch', '[style.min-height.px]': 'reservedHeight()', '(window:resize)': 'resize()' },
  templateUrl: './e621-search.component.html',
})
export class E621SearchComponent {
  readonly context = input.required<WallpaperModel>();
  readonly updated = output<WallpaperModel>();
  readonly draft = signal<SearchFields>({ ...searchFields });
  readonly expanded = signal(false);
  readonly results = signal<SearchResults | null>(null);
  readonly busy = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  readonly selected = signal('');
  readonly reservedHeight = signal<number | null>(null);
  readonly confirmDialog = viewChild.required<ElementRef<HTMLDialogElement>>('confirmDialog');
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly service = inject(WallpaperService);
  private activeQuery: SearchQuery | null = null;
  private retryQuery: SearchQuery | null = null;
  private controller?: AbortController;
  private mutationController?: AbortController;
  private destroyed = false;

  constructor() {
    queueMicrotask(() => {
      if (this.destroyed) return;
      const saved =
        readSavedSearch(searchStorageKey) || readSavedSearch(searchStorageKey + ':' + this.context().id);
      if (saved) {
        this.draft.set(saved.draft);
        this.expanded.set(saved.advancedFiltersExpanded);
        this.activeQuery = saved.query;
        this.remember();
        if (saved.query) void this.load(saved.query);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      this.mutationController?.abort();
    });
  }
  capture(event: Event) {
    this.draft.set(readSearchFields(event.currentTarget as HTMLFormElement));
    this.remember();
  }
  remember() {
    saveSearch(searchStorageKey, this.draft(), this.activeQuery, this.expanded());
  }
  toggleFilters() {
    this.expanded.update((v) => !v);
    this.reservedHeight.set(null);
    this.remember();
  }
  highlighted(name: string) {
    return this.draft().tags.toLowerCase().split(/\s+/).includes(name.toLowerCase());
  }
  toggleKink(event: Event, name: string) {
    event.preventDefault();
    const tags = this.highlighted(name)
      ? this.draft()
          .tags.split(/\s+/)
          .filter((tag) => tag && tag.toLowerCase() !== name.toLowerCase())
          .join(' ')
      : [this.draft().tags.trim(), name].filter(Boolean).join(' ');
    this.draft.update((draft) => ({ ...draft, tags }));
    this.remember();
    this.root.querySelector<HTMLInputElement>('#tags')?.focus();
  }
  clear() {
    this.controller?.abort();
    this.busy.set(false);
    this.draft.set({ ...searchFields });
    this.activeQuery = null;
    this.retryQuery = null;
    this.results.set(null);
    this.selected.set('');
    this.error.set('');
    this.reservedHeight.set(null);
    this.confirmDialog().nativeElement.close();
    this.remember();
    this.root.querySelector<HTMLInputElement>('#tags')?.focus();
  }
  search(event: Event) {
    event.preventDefault();
    this.draft.set(readSearchFields(event.currentTarget as HTMLFormElement));
    const query = searchQuery({ ...this.draft(), page_number: 1 });
    this.reservedHeight.set(null);
    if (query) void this.load(query);
    else {
      this.error.set('Invalid search filters.');
      this.remember();
    }
  }
  go(event: Event, page: number) {
    event.preventDefault();
    if (!this.activeQuery || page < 1 || page > (this.results()?.totalPages || 1)) return;
    this.reservedHeight.set(Math.max(this.root.getBoundingClientRect().height, this.reservedHeight() || 0));
    void this.load({ ...this.activeQuery, page_number: page });
  }
  pageURL(page: number) {
    const query = this.activeQuery;
    return (
      '/porn_search/search?' +
      new URLSearchParams({ link: this.context().id, ...(query || {}), page_number: String(page) } as Record<
        string,
        string
      >)
    );
  }
  beforePages() {
    const current = this.results()?.page || 1;
    return Array.from({ length: current - Math.max(1, current - 2) }, (_, i) => Math.max(1, current - 2) + i);
  }
  afterPages() {
    const current = this.results()?.page || 1;
    return Array.from(
      { length: Math.min(this.results()?.totalPages || 1, current + 2) - current },
      (_, i) => current + i + 1,
    );
  }
  resize() {
    this.reservedHeight.set(null);
  }
  retry() {
    if (this.retryQuery) void this.load(this.retryQuery);
  }
  private async load(query: SearchQuery) {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.busy.set(true);
    this.error.set('');
    this.retryQuery = query;
    this.activeQuery = query;
    this.remember();
    try {
      const results = await this.service.search(this.context().id, query, controller.signal);
      if (this.destroyed || controller.signal.aborted) return;
      if (results.unavailable) {
        this.error.set('Search is temporarily unavailable. Please try again shortly.');
        return;
      }
      this.results.set(results);
      this.activeQuery = searchQuery(results.query);
      this.selected.set('');
      this.confirmDialog().nativeElement.close();
      this.remember();
    } catch (error) {
      if (!this.destroyed && !controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Search failed.');
    } finally {
      if (!this.destroyed && !controller.signal.aborted) this.busy.set(false);
    }
  }
  choose(id: string) {
    if (!this.sending()) this.selected.set(id);
  }
  setWallpaper() {
    if (!this.selected() || this.sending()) return;
    const changed = this.context().lastChangedAt;
    if (changed && Date.now() - Date.parse(changed) < 60000) this.confirmDialog().nativeElement.showModal();
    else void this.send();
  }
  cancel() {
    this.confirmDialog().nativeElement.close();
  }
  async send() {
    if (!this.selected() || this.sending()) return;
    this.sending.set(true);
    this.error.set('');
    this.confirmDialog().nativeElement.close();
    const controller = new AbortController();
    this.mutationController = controller;
    const postId = this.selected();
    try {
      const model = await this.service.mutate<WallpaperModel>(
        '/links/' + this.context().id,
        this.context().csrf,
        { _method: 'patch', 'link[post_id]': postId },
        controller.signal,
      );
      if (this.destroyed) return;
      this.results.update((results) =>
        results
          ? {
              ...results,
              posts: results.posts.map((post) =>
                post.id === postId ? { ...post, sent: this.context().signedIn || post.sent } : post,
              ),
            }
          : null,
      );
      this.selected.set('');
      this.updated.emit(model);
    } catch (error) {
      if (!this.destroyed)
        this.error.set(error instanceof Error ? error.message : 'Wallpaper could not be set.');
    } finally {
      if (!this.destroyed) this.sending.set(false);
    }
  }
}
