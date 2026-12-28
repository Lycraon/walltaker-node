import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { INITIAL_PROFILE } from './profile.token.js';
import { STANDALONE_ANGULAR } from '../../core/services/realtime.service.js';
export { INITIAL_PROFILE } from './profile.token.js';
import { ProfileService } from './services/profile.service.js';
import { InterestsComponent } from './components/interests/interests.component.js';
import { InterestComponent } from './components/interest/interest.component.js';
import { HistoryComponent } from './components/history/history.component.js';
import { UserProfileComponent } from './components/user-profile/user-profile.component.js';
@Component({
  selector: 'walltaker-profiles',
  standalone: true,
  imports: [InterestsComponent, InterestComponent, HistoryComponent, UserProfileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { '[attr.data-turbo]': 'standalone ? null : "false"', '[attr.aria-busy]': 'busy() || loading()' },
  templateUrl: './profiles.component.html',
})
export class ProfilesComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly state = signal(inject(INITIAL_PROFILE));
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private readonly client = inject(ProfileService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private read?: AbortController;
  private write?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  constructor() {
    const leave = (event: Event) => {
      event.preventDefault();
      this.navigate((event as CustomEvent<{ url: string }>).detail.url);
    };
    const stream = (event: Event) => {
      const update = (event as CustomEvent<{ newStream: Element }>).detail.newStream;
      const id = update.getAttribute('target') || update.getAttribute('targets')?.replace(/^#/, '');
      if (!id || !this.root.querySelector('#' + CSS.escape(id))) return;
      event.preventDefault();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(), 150);
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void this.refresh();
    };
    if (!this.standalone) {
      document.addEventListener('turbo:before-visit', leave);
      document.addEventListener('turbo:before-stream-render', stream);
    }
    window.addEventListener('pageshow', restored);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.read?.abort();
      this.write?.abort();
      clearTimeout(this.timer);
      document.removeEventListener('turbo:before-visit', leave);
      document.removeEventListener('turbo:before-stream-render', stream);
      window.removeEventListener('pageshow', restored);
    });
    this.root.removeAttribute('data-state');
    this.root.dataset['angularProfiles'] = 'ready';
  }
  private navigate(url: string) {
    const target = window.frameElement?.classList.contains('profile-shell__document') ? window.parent : window;
    target.location.assign(url);
  }
  async refresh() {
    if (this.busy()) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.refresh(), 150);
      return;
    }
    this.read?.abort();
    const read = new AbortController();
    this.read = read;
    this.loading.set(true);
    this.error.set('');
    try {
      const data = await this.client.load(location.pathname + location.search, read.signal);
      if (!this.destroyed && !read.signal.aborted) {
        if (data.viewer?.id !== this.state().viewer?.id || data.kind !== this.state().kind)
          return this.navigate(location.href);
        this.state.set(data);
        document.title = data.title;
        document.dispatchEvent(new Event('walltaker:profile-refresh'));
      }
    } catch (error) {
      if (!read.signal.aborted && !this.destroyed)
        this.error.set(error instanceof Error ? error.message : 'The page could not be refreshed.');
    } finally {
      if (!read.signal.aborted && !this.destroyed) this.loading.set(false);
    }
  }
  async submit(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    const form = event.target as HTMLFormElement;
    if (form.dataset['confirm'] && !window.confirm(form.dataset['confirm'])) return;
    const body = new URLSearchParams();
    new FormData(form).forEach((v, k) => {
      if (typeof v === 'string') body.append(k, v);
    });
    this.read?.abort();
    this.loading.set(false);
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    const write = new AbortController();
    this.write = write;
    try {
      const data = await this.client.submit<{ ok: boolean; message?: string }>(form.action, body, write.signal);
      if (!this.destroyed) {
        if (data.message) this.notice.set(data.message);
        if (form.classList.contains('orgasms-log')) form.reset();
        this.busy.set(false);
        await this.refresh();
      }
    } catch (error) {
      if (!this.destroyed) this.error.set(error instanceof Error ? error.message : 'Your changes could not be saved.');
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }
}
