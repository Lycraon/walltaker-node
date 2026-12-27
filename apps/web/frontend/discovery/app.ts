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
import { LinkCardComponent } from './link-card.js';
import { PaginationComponent } from './pagination.js';
import type { DiscoveryModel } from './model.js';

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
  host: { '(click)': 'follow($event)', 'data-turbo': 'false', '[attr.aria-busy]': 'busy()' },
  template: `
    @if (error()) { <div class="error" role="alert">{{ error() }} <button type="button" (click)="retry()">Try again</button></div> }
    @if (busy()) { <div class="turbo-progress-bar" style="width: 100%" role="status"><span class="discovery-status">Loading…</span></div> }
    <div class="discovery-status" role="status" aria-live="polite">{{ announcement() }}</div>
    @switch (state().kind) {
      @case ('search') {
        <div class="task-tools"><div class="left"><a href="/browse">Back to browse</a></div></div>
        <h1 class="woogle">Woogle</h1>
        <form method="get" action="/search/query" class="link-search" (submit)="search($event, query.value, online.checked)">
          <input #query type="text" id="q" name="q" [value]="state().query" aria-label="Search links" />
          <input type="submit" value="Search Links" />
          <label><strong class="online">Online</strong> Only <input #online type="checkbox" name="only_online" value="1" [checked]="state().onlyOnline" /></label>
        </form>
        <div id="link_search_results">
          @if (state().searched) {
            <strong class="search-heading">Found {{ state().total }} {{ state().total === 1 ? 'result' : 'results' }}</strong>
            @for (card of state().cards; track card.id) { <walltaker-link-card [card]="card" /> }
            <div class="linksearch_results__buttons">
              @if (state().page > 1) { <a [href]="searchURL(state().page - 1)">Prev</a> }
              @else { <a disabled aria-disabled="true" tabindex="-1">Prev</a> }
              <span>{{ state().page }}</span>
              @if (state().hasNext) { <a [href]="searchURL(state().page + 1)">Next</a> }
              @else { <a disabled aria-disabled="true" tabindex="-1">Next</a> }
            </div>
          } @else {
            <div class="accent-block spaced"><div class="accent-block__charm"><ion-icon role="presentation" name="sparkles-sharp"></ion-icon>Tip</div>
              <p>Woogle searches for links, but will look at the user's bio and username as well.
                <strong>This means you may see links that don't seem to contain your search term.</strong>
                This just means the word appeared in their user profile.</p>
            </div>
          }
        </div>
      }
      @case ('browse') {
        <div class="task-tools"><div class="left"><a href="/">Back</a></div><div class="right">
          <form class="button_to" method="get" action="/link_lists" (submit)="navigate($event, '/link_lists')"><button type="submit"><ion-icon role="presentation" name="bookmark"></ion-icon> By Kinks</button></form>
          <form class="button_to" method="get" action="/search" (submit)="navigate($event, '/search')"><button type="submit"><ion-icon role="presentation" name="search-sharp"></ion-icon> By Search</button></form>
        </div></div>
        <h2><ion-icon role="presentation" name="documents" class="big"></ion-icon> Browse Links<small>All public online links ordered by who needs the most attention at the top.</small></h2>
        @if (state().newUserCards.length) {
          <section class="browse-links__subheading"><h3>New User's Links</h3><p>User's who created their account recently get featured here for a short amount of time.</p></section>
          <div id="new-user-links" class="browse-links">@for (card of state().newUserCards; track card.id) { <walltaker-link-card [card]="card" /> }</div>
          <section class="browse-links__subheading"><h3>The "Algorithm"</h3><p>My arbitrary algorithm that determines the order of this list.</p></section>
        }
        <div id="links" [class.browse-links]="state().cards.length > 0">
          @for (card of state().cards; track card.id) { <walltaker-link-card [card]="card" /> }
          @empty { <h4>No one is online!</h4><p>No links are currently being used. Maybe you should use your own? Click <strong>Links</strong> in the navigation bar to get started.</p> }
        </div>
      }
      @case ('interests') {
        <div class="task-tools"><div class="left"><a href="/browse">Back to browse</a></div><div class="right">
          @if (state().signedIn) {
            <form class="button_to" method="get" action="/link_lists" (submit)="navigate($event, interestFilterURL())">
              @if (state().query) { <input type="hidden" name="q" [value]="state().query" /> }
              @if (!state().mine) { <input type="hidden" name="filter" value="mine" /> }
              <button type="submit"><ion-icon role="presentation" [attr.name]="state().mine ? 'bookmark' : 'person'"></ion-icon> {{ state().mine ? 'All kinks' : 'Just my kinks' }}</button>
            </form>
          }
        </div></div>
        <h2><ion-icon role="presentation" name="documents" class="big"></ion-icon> Browse by {{ state().mine ? 'my Kinks' : 'Kink' }}<small>Links grouped by profile kinks of the link's user. This list doesn't take into account theme tags!</small></h2>
        <form method="get" action="/link_lists" (submit)="filter($event, interestQuery.value)">
          <div class="form__row"><label for="q" class="form__row__charm"><ion-icon role="presentation" name="search-outline"></ion-icon><span class="discovery-status">Filter interests</span></label>
            <input #interestQuery type="text" name="q" id="q" [value]="state().query" autofocus class="full-span" />
          </div>
        </form>
        @for (group of state().groups; track group.id) {
          <div class="accent-block no-charm">
            <a [href]="'/link_lists/' + group.id" class="no-underline"><h3>{{ interestTitle(group.name) }}<small>{{ group.total }} {{ group.total === 1 ? 'link' : 'links' }}, across {{ group.users }} {{ group.users === 1 ? 'user' : 'users' }}.</small></h3></a>
            @for (card of group.cards; track card.id) { <walltaker-link-card [card]="card" /> }
            @if (group.total > 1) { <a [href]="'/link_lists/' + group.id" class="button-like no-underline center-button">See more {{ group.name }} links</a> }
          </div>
        }
        <br /><walltaker-pagination path="/link_lists" item="kink" [page]="state().page" [total]="state().total" [perPage]="5" [params]="interestParams()" />
      }
      @case ('interest') {
        <div class="task-tools"><div class="left"><a href="/link_lists">Back</a></div></div>
        @for (group of state().groups; track group.id) {
          <a [href]="'/kinks/' + group.id" class="no-underline"><h2>{{ interestTitle(group.name) }}<small>{{ group.total }} {{ group.total === 1 ? 'link' : 'links' }}, across {{ group.users }} {{ group.users === 1 ? 'user' : 'users' }}.</small></h2></a>
          @for (card of group.cards; track card.id) { <walltaker-link-card [card]="card" /> }
          <br /><br /><walltaker-pagination [path]="'/link_lists/' + group.id" item="link" [page]="state().page" [total]="state().total" [perPage]="25" />
        }
      }
    }
  `,
})
export class DiscoveryComponent {
  readonly state = signal(inject(INITIAL_DISCOVERY));
  readonly busy = signal(false);
  readonly error = signal('');
  readonly announcement = signal('');
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private controller?: AbortController;
  private requestedURL = new URL(location.href);
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private refreshQueued = false;
  private destroyed = false;

  constructor() {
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
    document.addEventListener('turbo:before-visit', leave);
    document.addEventListener('turbo:before-stream-render', stream);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      clearTimeout(this.refreshTimer);
      window.removeEventListener('popstate', popstate);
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
      '/link_lists?' +
      new URLSearchParams({ q: this.state().query, ...(!this.state().mine ? { filter: 'mine' } : {}) })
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
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      // Also handles a rollout switch being disabled while this tab is open.
      if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
        location.assign(response.url);
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new Error('Request failed');
      const model: DiscoveryModel = await response.json();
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
