import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  inject,
  InjectionToken,
  signal,
} from '@angular/core';
import { LinkCardComponent } from '../../shared/components/link-card/link-card.component.js';
import { PaginationComponent } from '../../shared/components/pagination/pagination.component.js';
import type { DiscoveryModel } from './types/discovery.type.js';
import { PageClientService } from '../../core/services/page-client.service.js';
import { STANDALONE_ANGULAR } from '../../core/services/realtime.service.js';
import { watchCardStreams } from '../../core/services/card-streams.js';

export const INITIAL_DISCOVERY = new InjectionToken<DiscoveryModel>('Initial discovery data');
export const discoveryPath = (path: string) =>
  /^\/(?:browse|search(?:\/(?:index|query|results))?|link_lists(?:\/[^/]+)?)$/.test(path);

@Component({
  selector: 'walltaker-discovery',
  standalone: true,
  imports: [LinkCardComponent, PaginationComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: {
    '(click)': 'follow($event)',
    '[attr.data-turbo]': 'standalone ? null : "false"',
    '[attr.aria-busy]': 'busy()',
  },
  templateUrl: './discovery.component.html',
})
export class DiscoveryComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly state = signal(inject(INITIAL_DISCOVERY));
  readonly busy = signal(false);
  readonly error = signal('');
  readonly announcement = signal('');
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly client = inject(PageClientService);
  private controller?: AbortController;
  private requestedURL = new URL(location.href);
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private refreshQueued = false;
  private destroyed = false;

  constructor() {
    if (this.standalone)
      watchCardStreams(
        () => [
          ...this.state().cards,
          ...this.state().newUserCards,
          ...this.state().groups.flatMap((group) => group.cards),
        ],
        () => this.queueRefresh(),
      );
    const popstate = () => void this.load(new URL(location.href), false);
    const leave = (event: Event) => {
      event.preventDefault();
      location.assign((event as CustomEvent<{ url: string }>).detail.url);
    };
    const stream = (event: Event) => {
      const element = (event as CustomEvent<{ newStream: Element }>).detail.newStream;
      const target = element.getAttribute('target') || '';
      if (!/^link_\d+$/.test(target) || !this.root.querySelector(`[id="${target}"]`)) return;
      // Turbo keeps its transport; Angular owns this subtree. Discard HTML
      // replacements and reload the authorized JSON projection instead.
      event.preventDefault();
      this.queueRefresh();
    };
    window.addEventListener('popstate', popstate);
    if (!this.standalone) {
      document.addEventListener('turbo:before-visit', leave);
      document.addEventListener('turbo:before-stream-render', stream);
    }
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) this.queueRefresh();
    };
    window.addEventListener('pageshow', restored);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      clearTimeout(this.refreshTimer);
      window.removeEventListener('popstate', popstate);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('turbo:before-visit', leave);
      document.removeEventListener('turbo:before-stream-render', stream);
    });
    this.root.removeAttribute('data-state');
    this.root.dataset.angularDiscovery = 'ready';
  }

  follow(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const anchor = (event.target as Element).closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin || !discoveryPath(url.pathname)) return;
    event.preventDefault();
    void this.load(url, true);
  }
  search(event: Event, query: string, onlyOnline: boolean) {
    event.preventDefault();
    void this.load(
      new URL(
        '/search/query?' + new URLSearchParams({ q: query, only_online: onlyOnline ? '1' : '0' }),
        location.origin,
      ),
      true,
    );
  }
  navigate(event: Event, path: string) {
    event.preventDefault();
    void this.load(new URL(path, location.origin), true);
  }
  filter(event: Event, query: string) {
    event.preventDefault();
    void this.load(
      new URL(
        '/link_lists?' + new URLSearchParams({ q: query, ...(this.state().mine ? { filter: 'mine' } : {}) }),
        location.origin,
      ),
      true,
    );
  }
  searchURL(page: number) {
    return (
      '/search/query?' +
      new URLSearchParams({
        q: this.state().query,
        only_online: this.state().onlyOnline ? '1' : '0',
        page: String(page),
      })
    );
  }
  interestParams(): Record<string, string> {
    return { q: this.state().query, ...(this.state().mine ? { filter: 'mine' } : {}) };
  }
  interestFilterURL() {
    return (
      '/link_lists?' + new URLSearchParams({ q: this.state().query, ...(!this.state().mine ? { filter: 'mine' } : {}) })
    );
  }
  interestTitle(name: string) {
    return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  }
  retry() {
    void this.load(this.requestedURL, true);
  }

  private queueRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (this.busy()) {
        this.refreshQueued = true;
        return;
      }
      void this.load(new URL(location.href), false, true);
    }, 150);
  }

  private async load(url: URL, pushHistory: boolean, silent = false) {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.requestedURL = url;
    this.busy.set(true);
    this.error.set('');
    try {
      const { data: model } = await this.client.request<DiscoveryModel>(url, { signal: controller.signal });
      if (controller.signal.aborted || this.destroyed) return;
      this.state.set(model);
      document.title = model.title;
      if (pushHistory && url.href !== location.href) history.pushState(null, '', url);
      if (!silent)
        this.announcement.set(
          model.kind === 'search'
            ? `Found ${model.total} results. Page ${model.page}.`
            : `${model.title}. Page ${model.page}.`,
        );
    } catch {
      if (!controller.signal.aborted && !this.destroyed)
        this.error.set('These links could not be loaded. Please try again.');
    } finally {
      if (!controller.signal.aborted && !this.destroyed) {
        this.busy.set(false);
        if (this.refreshQueued) {
          this.refreshQueued = false;
          this.queueRefresh();
        }
      }
    }
  }
}
