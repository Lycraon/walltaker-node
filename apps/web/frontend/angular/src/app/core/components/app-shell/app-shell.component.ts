import { NgComponentOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  InjectionToken,
  computed,
  effect,
  inject,
  signal,
  viewChild,
  type Type,
} from '@angular/core';
import type { DashboardModel } from '../../../features/dashboard/types/dashboard.type.js';
import type { HistoryModel } from '../../../features/profiles/types/profile.type.js';
import { DashboardComponent } from '../../../features/dashboard/dashboard.component.js';
import { ProfilesComponent } from '../../../features/profiles/profiles.component.js';
import type { ShellFlash, ShellModel } from '../../types/shell.type.js';
import { ShellService } from '../../services/shell.service.js';
import { RealtimeService, type StreamUpdate } from '../../services/realtime.service.js';
export const INITIAL_SHELL = new InjectionToken<ShellModel>('Initial site controls');
export const INITIAL_PAGE = new InjectionToken<DashboardModel | HistoryModel>('Initial standalone page');
@Component({
  selector: 'walltaker-app',
  standalone: true,
  imports: [NgComponentOutlet],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './app-shell.component.html',
})
export class AppShellComponent {
  readonly state = signal(inject(INITIAL_SHELL));
  readonly component: Type<unknown> =
    inject(INITIAL_PAGE).kind === 'dashboard' ? DashboardComponent : ProfilesComponent;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notificationsOpen = signal(false);
  readonly flashes = signal<ShellFlash[]>(this.state().flashes);
  readonly chyron = signal('');
  readonly ageDialog = viewChild<ElementRef<HTMLDialogElement>>('ageDialog');
  readonly discordDialog = viewChild<ElementRef<HTMLDialogElement>>('discordDialog');
  readonly bell = viewChild<ElementRef<HTMLButtonElement>>('bell');
  readonly popover = viewChild<ElementRef<HTMLElement>>('popover');
  private readonly service = inject(ShellService);
  private readonly realtime = inject(RealtimeService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private read?: AbortController;
  private write?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private readonly streamKey = computed(() => JSON.stringify(this.state().streams));
  constructor() {
    this.realtime.trackPresence();
    effect((cleanup) => {
      const streams = JSON.parse(this.streamKey()) as ShellModel['streams'];
      const stops = streams.map((s) =>
        this.realtime.subscribe(
          s.signedStream,
          (updates) => this.update(s.kind, updates),
          () => this.queueRefresh(),
        ),
      );
      cleanup(() => stops.forEach((stop) => stop()));
    });
    const click = (event: Event) => {
      const target = event.target as Node;
      if (!this.bell()?.nativeElement.contains(target) && !this.popover()?.nativeElement.contains(target))
        this.notificationsOpen.set(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') this.notificationsOpen.set(false);
    };
    const visible = () => {
      if (document.visibilityState === 'visible') this.queueRefresh();
    };
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    document.addEventListener('visibilitychange', visible);
    const poll = setInterval(visible, 60000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.read?.abort();
      this.write?.abort();
      clearTimeout(this.timer);
      clearInterval(poll);
      document.removeEventListener('click', click);
      document.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', visible);
    });
    afterNextRender(() => {
      let accepted = false;
      try {
        accepted = !!localStorage.getItem('age');
      } catch {
        /* Session-only consent remains available. */
      }
      if (!accepted) this.ageDialog()?.nativeElement.showModal();
      this.root.removeAttribute('data-state');
      this.root.dataset['angularShell'] = 'ready';
      document.documentElement.dataset['nodeFrontend'] = 'ready';
    });
  }
  acceptAge() {
    try {
      localStorage.setItem('age', 'true');
    } catch {
      /* Keep the current page usable when storage is unavailable. */
    }
    this.ageDialog()?.nativeElement.close();
  }
  declineAge() {
    location.assign('https://google.com');
  }
  openDiscord() {
    this.discordDialog()?.nativeElement.showModal();
  }
  closeDiscord() {
    this.discordDialog()?.nativeElement.close();
  }
  private update(kind: string, updates: StreamUpdate[]) {
    for (const update of updates) {
      if (kind === 'state') {
        this.queueRefresh();
        continue;
      }
      if (kind === 'chyron' && update.target === 'chyron') {
        this.chyron.set(
          update.action === 'remove'
            ? ''
            : (update.content.querySelector('.chyron > div:last-child')?.textContent || '').trim(),
        );
        continue;
      }
      if (kind === 'flashes') {
        if (update.action === 'remove') {
          this.flashes.update((rows) =>
            update.target === 'flashes' ? [] : rows.filter((r) => r.id !== update.target),
          );
          continue;
        }
        if (!['append', 'prepend', 'replace', 'update'].includes(update.action)) continue;
        const rows = [...update.content.querySelectorAll('.flash')].map((el, i) => ({
          id: el.closest('[id]')?.id || update.target + '-' + i,
          type: (el.classList.contains('flash--success') ? 'success' : 'danger') as ShellFlash['type'],
          message: el.textContent || '',
        }));
        if (!rows.length) continue;
        this.flashes.update((old) =>
          ['replace', 'update'].includes(update.action) && update.target === 'flashes'
            ? rows
            : [...old.filter((r) => !rows.some((n) => n.id === r.id)), ...rows],
        );
      }
    }
  }
  private queueRefresh() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.busy()) this.queueRefresh();
      else void this.refresh();
    }, 150);
  }
  private apply(data: ShellModel) {
    if (data.viewer?.id !== this.state().viewer?.id) {
      location.reload();
      return;
    }
    this.state.set(data);
    this.flashes.update((old) => [...old.filter((r) => !data.flashes.some((n) => n.id === r.id)), ...data.flashes]);
    for (const cls of [...document.documentElement.classList])
      if (cls.startsWith('current-mascot-')) document.documentElement.classList.remove(cls);
    document.documentElement.classList.add('current-mascot-' + data.mascot.key);
    document.documentElement.classList.toggle('currently-perverted', data.mascot.perverted);
  }
  async refresh() {
    if (this.busy()) {
      this.queueRefresh();
      return;
    }
    this.read?.abort();
    const read = new AbortController();
    this.read = read;
    this.error.set('');
    try {
      const data = await this.service.load(read.signal);
      if (!read.signal.aborted && !this.destroyed) this.apply(data);
    } catch (error) {
      if (!read.signal.aborted && !this.destroyed)
        this.error.set(error instanceof Error ? error.message : 'The site controls could not be refreshed.');
    }
  }
  async mutate(event: Event, path: string, method = 'post') {
    event.preventDefault();
    if (this.busy()) return;
    this.read?.abort();
    this.busy.set(true);
    this.error.set('');
    const write = new AbortController();
    this.write = write;
    try {
      const data = await this.service.mutate(path, this.state().csrf, write.signal, method);
      if (!this.destroyed) this.apply(data);
    } catch (error) {
      if (!this.destroyed) this.error.set(error instanceof Error ? error.message : 'Your changes could not be saved.');
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }
}
