import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  effect,
  DestroyRef,
  ElementRef,
  inject,
  InjectionToken,
  signal,
  viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { LinkCardComponent } from '../../shared/components/link-card/link-card.component.js';
import { UserReferenceComponent } from '../../shared/components/user-reference/user-reference.component.js';
import { E621SearchComponent } from './components/e621-search/e621-search.component.js';
import { CommentsComponent } from './components/comments/comments.component.js';
import { PreviewComponent } from './components/preview/preview.component.js';
import { WallpaperService } from './services/wallpaper.service.js';
import type { WallpaperModel } from './types/wallpaper.type.js';
import { RealtimeService, STANDALONE_ANGULAR } from '../../core/services/realtime.service.js';
export const INITIAL_WALLPAPER = new InjectionToken<WallpaperModel>('Initial wallpaper');

@Component({
  selector: 'walltaker-wallpaper',
  standalone: true,
  imports: [LinkCardComponent, E621SearchComponent, CommentsComponent, PreviewComponent, UserReferenceComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './wallpaper.component.html',
})
export class WallpaperComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly state = signal(inject(INITIAL_WALLPAPER));
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notices = signal<WallpaperModel['notices']>([]);
  readonly tab = signal('Search');
  readonly setupExpanded = signal(false);
  readonly forksExpanded = signal(location.hash === '#getting-started-make-a-link');
  readonly copied = signal('Copy');
  readonly now = signal(Date.now());
  readonly deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');
  readonly widgetDialog = viewChild.required<ElementRef<HTMLDialogElement>>('widgetDialog');
  private readonly comments = viewChild(CommentsComponent);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly service = inject(WallpaperService);
  private readonly sanitizer = inject(DomSanitizer);
  private controller?: AbortController;
  private mutation?: AbortController;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private epoch = 0;
  constructor() {
    let leavePresence: (() => void) | undefined;
    if (this.standalone) {
      const realtime = inject(RealtimeService);
      leavePresence = realtime.viewLink(this.state().id);
      const feeds = computed(() =>
        JSON.stringify([
          ...this.state().streams,
          { target: 'link_' + this.state().id, signedStream: this.state().card.signedStream },
        ]),
      );
      effect((cleanup) => {
        const streams = JSON.parse(feeds()) as WallpaperModel['streams'];
        const stops = streams.map((s) =>
          realtime.subscribe(
            s.signedStream,
            () => {
              if (s.target === 'link_comments_' + this.state().id) void this.comments()?.refresh();
              else this.queueRefresh();
            },
            () => {
              this.queueRefresh();
              if (this.state().signedIn) void this.comments()?.refresh();
            },
          ),
        );
        cleanup(() => stops.forEach((stop) => stop()));
      });
    }
    const leave = (event: Event) => {
      event.preventDefault();
      location.assign((event as CustomEvent<{ url: string }>).detail.url);
    };
    const stream = (event: Event) => {
      const update = (event as CustomEvent<{ newStream: Element }>).detail.newStream;
      const target = update.getAttribute('target') || update.getAttribute('targets')?.replace(/^#/, '') || '';
      const targets = ['link_' + this.state().id, ...this.state().streams.map((s) => s.target)];
      const commentTarget =
        this.state().signedIn &&
        (target === 'link_comments' ||
          target === 'link_comments_' + this.state().id ||
          (/^comment_\d+$/.test(target) && !!this.root.querySelector('#' + target)));
      const affected = commentTarget || targets.includes(target);
      if (!affected) return;
      event.preventDefault();
      if (commentTarget) void this.comments()?.refresh();
      else this.queueRefresh();
    };
    if (!this.standalone) {
      document.addEventListener('turbo:before-visit', leave);
      document.addEventListener('turbo:before-stream-render', stream);
    }
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        this.queueRefresh();
        if (this.state().signedIn) void this.comments()?.refresh();
      }
    };
    window.addEventListener('pageshow', restored);
    let joined = false;
    const presence = setTimeout(() => {
      if (!this.standalone && window.webPresenceConsumer) {
        window.webPresenceConsumer.viewLink(Number(this.state().id));
        joined = true;
      }
    }, 2000);
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      this.mutation?.abort();
      clearTimeout(this.refreshTimer);
      clearTimeout(presence);
      clearInterval(timer);
      if (joined) window.webPresenceConsumer?.leaveLink();
      leavePresence?.();
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('turbo:before-visit', leave);
      document.removeEventListener('turbo:before-stream-render', stream);
    });
    this.root.removeAttribute('data-state');
    this.root.dataset['angularWallpaper'] = 'ready';
  }
  recent() {
    return !!this.state().lastChangedAt && this.now() - Date.parse(this.state().lastChangedAt!) < 120000;
  }
  friendshipURL() {
    return '/friendships/new?with=' + encodeURIComponent(this.state().owner?.username || '');
  }
  e621URL() {
    return 'https://e621.net/posts?tags=' + encodeURIComponent(this.state().searchSuffix);
  }
  accept(model: WallpaperModel) {
    this.epoch++;
    this.controller?.abort();
    this.state.set(model);
    this.notices.set(model.notices);
    this.error.set('');
    document.title = model.title;
  }
  private queueRefresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (this.busy()) this.queueRefresh();
      else void this.refresh();
    }, 150);
  }
  async refresh() {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const epoch = ++this.epoch;
    try {
      const model = await this.service.view(this.state().id, controller.signal);
      if (!this.destroyed && !controller.signal.aborted && epoch === this.epoch) {
        this.state.set(model);
        this.error.set('');
      }
    } catch (error) {
      if (!this.destroyed && !controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Link could not be refreshed.');
    }
  }
  async copy(event: Event) {
    event.preventDefault();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(this.state().copyURL);
      else {
        const field = document.createElement('textarea');
        field.value = this.state().copyURL;
        field.style.position = 'fixed';
        field.style.left = '-9999px';
        document.body.append(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Copy unavailable');
      }
      this.copied.set('Copied!');
    } catch {
      this.copied.set('Not supported :(');
    }
  }
  confirmDelete() {
    this.deleteDialog().nativeElement.showModal();
    this.deleteDialog().nativeElement.querySelector<HTMLButtonElement>('button')?.focus();
  }
  cancelDelete() {
    this.deleteDialog().nativeElement.close();
  }
  widgetURL() {
    return this.sanitizer.bypassSecurityTrustUrl(
      'widget://add_widget?url=' + this.state().baseUrl + '/api/links/' + this.state().id + '/widget.json',
    );
  }
  async submit(event: Event) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const fields = Object.fromEntries(new FormData(form)) as Record<string, string>;
    await this.mutate(form.getAttribute('action') || '/links/' + this.state().id, fields);
  }
  async mutate(path: string, fields: Record<string, string>) {
    if (this.busy()) return;
    this.epoch++;
    this.controller?.abort();
    this.busy.set(true);
    this.error.set('');
    const controller = new AbortController();
    this.mutation = controller;
    try {
      const data = await this.service.mutate<WallpaperModel | { redirect: string }>(
        path,
        this.state().csrf,
        fields,
        controller.signal,
      );
      if (this.destroyed) return;
      if ('redirect' in data) {
        location.assign(data.redirect);
        return;
      }
      this.accept(data);
    } catch (error) {
      if (!this.destroyed) this.error.set(error instanceof Error ? error.message : 'Your changes could not be saved.');
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }
}
