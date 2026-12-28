import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { InterestsModel } from '../../types/profile.type.js';
import { ProfileService } from '../../services/profile.service.js';
@Component({
  selector: 'walltaker-interests',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './interests.component.html',
})
export class InterestsComponent {
  readonly username = input.required<string>();
  readonly initial = input<InterestsModel>();
  readonly state = signal<InterestsModel | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly draft = signal('');
  private readonly service = inject(ProfileService);
  private controller?: AbortController;
  private epoch = 0;
  private queued = false;
  constructor() {
    const refreshed = () => {
      if (this.busy()) this.queued = true;
      else void this.retry();
    };
    document.addEventListener('walltaker:profile-refresh', refreshed);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('walltaker:profile-refresh', refreshed));
    effect((cleanup) => {
      const username = this.username();
      const initial = untracked(() => this.initial());
      const controller = new AbortController();
      this.controller = controller;
      this.epoch++;
      this.busy.set(false);
      if (initial) this.state.set(initial);
      else {
        this.state.set(null);
        void this.load(username, controller.signal);
      }
      cleanup(() => controller.abort());
    });
    effect(() => {
      const initial = this.initial();
      if (initial && !untracked(() => this.busy())) this.state.set(initial);
    });
  }
  async retry() {
    if (this.controller) await this.load(this.username(), this.controller.signal);
  }
  private async load(username: string, signal: AbortSignal) {
    const epoch = ++this.epoch;
    this.error.set('');
    try {
      const data = await this.service.load('/users/' + encodeURIComponent(username) + '/kinks', signal);
      if (!signal.aborted && epoch === this.epoch && data.kind === 'interests') this.state.set(data);
    } catch (error) {
      if (!signal.aborted && epoch === this.epoch)
        this.error.set(error instanceof Error ? error.message : 'Interests could not be loaded.');
    }
  }
  async mutate(event: Event, path: string, method = 'post', add = false) {
    event.preventDefault();
    if (this.busy() || !this.state()?.own) return;
    const state = this.state()!;
    const signal = this.controller?.signal;
    this.epoch++;
    this.busy.set(true);
    this.error.set('');
    const body = new URLSearchParams({ authenticity_token: state.csrf });
    if (method !== 'post') body.set('_method', method);
    if (add) body.set('kink[name]', this.draft());
    try {
      const data = await this.service.submit<InterestsModel>(path, body, signal);
      if (!signal?.aborted && data.kind === 'interests') {
        this.state.set(data);
        if (add) this.draft.set('');
      }
    } catch (error) {
      if (!signal?.aborted)
        this.error.set(error instanceof Error ? error.message : 'Your interests could not be saved.');
    } finally {
      if (!signal?.aborted) {
        this.busy.set(false);
        if (this.queued) {
          this.queued = false;
          void this.retry();
        }
      }
    }
  }
}
