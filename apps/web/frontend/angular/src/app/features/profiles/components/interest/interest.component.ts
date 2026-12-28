import {
  ChangeDetectionStrategy,
  Component,
  computed,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import type { InterestModel } from '../../types/profile.type.js';
import { SegmentComponent } from '../segment/segment.component.js';
import { ProfileService } from '../../services/profile.service.js';
@Component({
  selector: 'walltaker-interest',
  standalone: true,
  imports: [SegmentComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './interest.component.html',
})
export class InterestComponent {
  readonly model = input.required<InterestModel>();
  readonly e621Url = computed(() => 'https://e621.net/posts?tags=' + encodeURIComponent(this.model().kink.name));
  readonly busy = signal(false);
  readonly valid = signal(false);
  readonly failed = signal(false);
  readonly error = signal('');
  private readonly service = inject(ProfileService);
  private readonly controller = new AbortController();
  constructor() {
    effect(() => {
      this.valid.set(this.model().kink.valid);
      this.failed.set(false);
    });
    inject(DestroyRef).onDestroy(() => this.controller.abort());
  }
  async check(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const data = await this.service.submit<{ valid: boolean }>(
        '/kinks/' + this.model().kink.id + '/test/e621',
        new URLSearchParams({ authenticity_token: this.model().csrf }),
        this.controller.signal,
      );
      if (!this.controller.signal.aborted) {
        this.valid.set(data.valid);
        this.failed.set(!data.valid);
      }
    } catch (error) {
      if (!this.controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'The tag could not be checked.');
    } finally {
      if (!this.controller.signal.aborted) this.busy.set(false);
    }
  }
}
