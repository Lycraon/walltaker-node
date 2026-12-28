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
} from '@angular/core';
import { UserReferenceComponent } from '../../shared/components/user-reference/user-reference.component.js';
import { ActivityChartComponent } from '../../shared/components/activity-chart/activity-chart.component.js';
import { PledgeComponent } from './components/pledge/pledge.component.js';
import { HomeIntroComponent } from './components/home-intro/home-intro.component.js';
import { DashboardService } from './services/dashboard.service.js';
import type { DashboardModel } from './types/dashboard.type.js';
import { RealtimeService, STANDALONE_ANGULAR } from '../../core/services/realtime.service.js';
export const INITIAL_DASHBOARD = new InjectionToken<DashboardModel>('Initial dashboard');
@Component({
  selector: 'walltaker-dashboard',
  standalone: true,
  imports: [UserReferenceComponent, ActivityChartComponent, PledgeComponent, HomeIntroComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { '[attr.data-turbo]': 'standalone ? null : "false"', '[attr.aria-busy]': 'busy() || loading()' },
  templateUrl: './dashboard.component.html',
})
export class DashboardComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly state = signal(inject(INITIAL_DASHBOARD));
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notices = signal<DashboardModel['notices']>([]);
  private readonly service = inject(DashboardService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private controller?: AbortController;
  private mutation?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private epoch = 0;
  constructor() {
    if (this.standalone) {
      const realtime = inject(RealtimeService);
      const keys = computed(() =>
        this.state()
          .streams.map((s) => s.signedStream)
          .join('|'),
      );
      effect((cleanup) => {
        const stops = keys()
          .split('|')
          .filter(Boolean)
          .map((key) =>
            realtime.subscribe(
              key,
              () => this.queueRefresh(),
              () => this.queueRefresh(),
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
      if (
        !this.state().streams.some((stream) => stream.target === target) &&
        !['pledge', 'leaderboard'].includes(target)
      )
        return;
      if (!this.root.querySelector('#' + target)) return;
      event.preventDefault();
      this.queueRefresh();
    };
    const visible = () => {
      if (document.visibilityState === 'visible' && this.state().signedIn) this.queueRefresh();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) this.queueRefresh();
    };
    if (!this.standalone) {
      document.addEventListener('turbo:before-visit', leave);
      document.addEventListener('turbo:before-stream-render', stream);
    }
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', restored);
    const poll = setInterval(visible, 60000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      this.mutation?.abort();
      clearTimeout(this.timer);
      clearInterval(poll);
      document.removeEventListener('turbo:before-visit', leave);
      document.removeEventListener('turbo:before-stream-render', stream);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', restored);
    });
    this.root.removeAttribute('data-state');
    this.root.dataset['angularDashboard'] = 'ready';
  }
  private queueRefresh() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.busy()) this.queueRefresh();
      else void this.refresh();
    }, 150);
  }
  private apply(model: DashboardModel) {
    if (model.viewer?.username !== this.state().viewer?.username) {
      location.assign('/');
      return;
    }
    this.state.set(model);
    document.title = model.title;
  }
  async refresh() {
    if (this.busy()) {
      this.queueRefresh();
      return;
    }
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const epoch = ++this.epoch;
    this.loading.set(true);
    this.error.set('');
    try {
      const model = await this.service.load(controller.signal);
      if (!this.destroyed && !controller.signal.aborted && epoch === this.epoch) this.apply(model);
    } catch (error) {
      if (!this.destroyed && !controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Dashboard could not be refreshed.');
    } finally {
      if (!this.destroyed && !controller.signal.aborted) this.loading.set(false);
    }
  }
  failPledge() {
    const pledge = this.state().pledge;
    if (pledge) void this.mutate(pledge.path, 'put');
  }
  stopScoop(event: Event, id: string) {
    event.preventDefault();
    void this.mutate('/scoops/' + id, 'delete');
  }
  private async mutate(path: string, method: string) {
    if (this.busy()) return;
    this.controller?.abort();
    this.epoch++;
    this.busy.set(true);
    this.loading.set(false);
    this.error.set('');
    this.notices.set([]);
    const controller = new AbortController();
    this.mutation = controller;
    try {
      const model = await this.service.mutate(path, this.state().csrf, method, controller.signal);
      if (!this.destroyed) {
        this.apply(model);
        this.notices.set(model.notices);
      }
    } catch (error) {
      if (!this.destroyed) this.error.set(error instanceof Error ? error.message : 'Your changes could not be saved.');
    } finally {
      if (!this.destroyed) this.busy.set(false);
    }
  }
}
