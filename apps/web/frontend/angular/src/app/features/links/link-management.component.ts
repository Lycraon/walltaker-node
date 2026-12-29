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
import type { LinkFields, LinkManagementModel } from './types/link-management.type.js';
import { PageClientService } from '../../core/services/page-client.service.js';
import { STANDALONE_ANGULAR } from '../../core/services/realtime.service.js';
import { watchCardStreams } from '../../core/services/card-streams.js';

export const INITIAL_LINKS = new InjectionToken<LinkManagementModel>('Initial link management');
export const linkManagementPath = (path: string) => /^\/links(?:\/new|\/[^/]+\/edit)?$/.test(path);
const headers = { Accept: 'application/json', 'X-Walltaker-View': 'links' };
type LinkResponse = LinkManagementModel | { redirect: string } | { ok: true };

@Component({
  selector: 'walltaker-links',
  standalone: true,
  imports: [LinkCardComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: {
    '(click)': 'follow($event)',
    '[attr.data-turbo]': 'standalone ? null : "false"',
    '[attr.aria-busy]': 'busy()',
  },
  templateUrl: './link-management.component.html',
})
export class LinkManagementComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly state = signal(inject(INITIAL_LINKS));
  readonly draft = signal<LinkFields>(this.state().fields || this.emptyFields());
  readonly themeEnabled = signal(!!this.draft().theme);
  readonly customEnabled = signal(!!this.draft().custom_url);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notices = signal<LinkManagementModel['notices']>([]);
  readonly announcement = signal('');
  readonly retryURL = signal('');
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly client = inject(PageClientService);
  private controller?: AbortController;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private refreshQueued = false;

  constructor() {
    if (this.standalone)
      watchCardStreams(
        () => (this.state().kind === 'list' ? this.state().cards || [] : []),
        () => this.queueRefresh(),
      );
    const popstate = () => void this.load(new URL(location.href));
    const leave = (event: Event) => {
      event.preventDefault();
      location.assign((event as CustomEvent<{ url: string }>).detail.url);
    };
    const stream = (event: Event) => {
      if (this.state().kind !== 'list') return;
      const target = (event as CustomEvent<{ newStream: Element }>).detail.newStream.getAttribute('target') || '';
      if (!/^link_\d+$/.test(target) || !this.root.querySelector(`[id="${target}"]`)) return;
      event.preventDefault();
      this.queueRefresh();
    };
    window.addEventListener('popstate', popstate);
    if (!this.standalone) {
      document.addEventListener('turbo:before-visit', leave);
      document.addEventListener('turbo:before-stream-render', stream);
    }
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted && this.state().kind === 'list') this.queueRefresh();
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
    this.root.dataset['angularLinks'] = 'ready';
  }

  private queueRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (this.state().kind !== 'list') return;
      if (this.busy()) {
        this.refreshQueued = true;
        return;
      }
      void this.load(new URL(location.href), false, true);
    }, 150);
  }
  private idle() {
    this.busy.set(false);
    if (this.refreshQueued) {
      this.refreshQueued = false;
      this.queueRefresh();
    }
  }

  private emptyFields(): LinkFields {
    return {
      terms: '',
      custom_url: '',
      expires: '',
      never_expires: false,
      friends_only: false,
      blacklist: '',
      min_score: '0',
      theme: '',
    };
  }
  formPath() {
    return this.state().creating ? '/links' : '/links/' + this.state().linkId;
  }
  capture(event: Event) {
    const form = event.currentTarget as HTMLFormElement;
    const values = Object.fromEntries(new FormData(form));
    this.draft.set({
      terms: String(values['link[terms]'] || ''),
      custom_url: this.customEnabled() ? String(values['link[custom_url]'] || '') : '',
      expires: values['link[never_expires]'] === '1' ? '' : String(values['link[expires]'] || ''),
      never_expires: values['link[never_expires]'] === '1',
      friends_only: values['link[friends_only]'] === '1',
      blacklist: String(values['link[blacklist]'] || ''),
      min_score: String(values['link[min_score]'] || '0'),
      theme: this.themeEnabled() ? String(values['link[theme]'] || '') : '',
    });
  }
  toggleTheme(enabled: boolean) {
    this.themeEnabled.set(enabled);
    if (!enabled) this.draft.update((draft) => ({ ...draft, theme: '' }));
  }
  toggleCustom(enabled: boolean) {
    this.customEnabled.set(enabled);
    if (!enabled) this.draft.update((draft) => ({ ...draft, custom_url: '' }));
  }
  toggleExpiry(never: boolean) {
    this.draft.update((draft) => ({ ...draft, never_expires: never, expires: never ? '' : draft.expires }));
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
    if (url.origin !== location.origin || !linkManagementPath(url.pathname)) return;
    event.preventDefault();
    void this.load(url, true);
  }
  navigate(event: Event, path: string) {
    event.preventDefault();
    void this.load(new URL(path, location.origin), true);
  }
  retry() {
    if (this.retryURL()) void this.load(new URL(this.retryURL()), true);
  }

  private apply(model: LinkManagementModel, preserveDraft = false) {
    this.state.set(model);
    this.notices.set(model.notices || []);
    if (!preserveDraft) {
      this.draft.set(model.fields || this.emptyFields());
      this.themeEnabled.set(!!model.fields?.theme);
      this.customEnabled.set(!!model.fields?.custom_url);
    }
    document.title = model.title;
    this.announcement.set(model.title);
  }
  private async load(url: URL, push = false, silent = false) {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.busy.set(true);
    this.error.set('');
    this.retryURL.set('');
    try {
      const { data: model } = await this.client.request<LinkResponse>(url, {
        headers,
        signal: controller.signal,
      });
      if (controller.signal.aborted || this.destroyed) return;
      if (!('kind' in model)) throw new Error('These links could not be loaded.');
      this.apply(model, silent);
      if (push && url.href !== location.href) history.pushState(null, '', url);
    } catch (error) {
      if (!controller.signal.aborted && !this.destroyed) {
        this.error.set(error instanceof Error ? error.message : 'These links could not be loaded.');
        this.retryURL.set(url.href);
      }
    } finally {
      if (!controller.signal.aborted && !this.destroyed) this.idle();
    }
  }
  async save(event: Event) {
    await this.submit(event, false);
  }
  async mutate(event: Event) {
    await this.submit(event, true);
  }
  private async submit(event: Event, preserveDraft: boolean) {
    event.preventDefault();
    if (this.busy()) return;
    const form = event.currentTarget as HTMLFormElement;
    const submitter = (event as SubmitEvent).submitter as HTMLInputElement | HTMLButtonElement | null;
    const body = new URLSearchParams(new FormData(form, submitter) as unknown as Record<string, string>);
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.busy.set(true);
    this.error.set('');
    this.retryURL.set('');
    this.notices.set([]);
    try {
      const result = await this.client.request<LinkResponse>(form.action, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });
      const response = result.response;
      let data = result.data;
      if (this.destroyed || controller.signal.aborted) return;
      if ('redirect' in data) {
        location.assign(data.redirect);
        return;
      }
      if ('ok' in data) {
        data = (await this.client.request<LinkResponse>(location.href, { headers, signal: controller.signal })).data;
        if (form.id === 'kink_form') form.reset();
      }
      if (this.destroyed || controller.signal.aborted || !('kind' in data)) return;
      this.apply(data, preserveDraft);
      if (response.redirected && linkManagementPath(new URL(response.url).pathname))
        history.replaceState(null, '', response.url);
      if (data.errors?.length)
        queueMicrotask(() => this.root.querySelector<HTMLElement>('.link-settings [role="alert"]')?.focus());
    } catch (error) {
      if (!this.destroyed && !controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Your changes could not be saved.');
    } finally {
      if (!this.destroyed && !controller.signal.aborted) this.idle();
    }
  }
}
