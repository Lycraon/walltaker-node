import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { PageClientService } from '../../../core/services/page-client.service.js';
import { NgTemplateOutlet } from '@angular/common';
const medals = [
  [50, 'driftwood'],
  [75, 'tin'],
  [150, 'bronze'],
  [300, 'silver'],
  [500, 'gold'],
  [800, 'platinum'],
  [1000, 'uranium'],
  [1400, 'ruby'],
  [1800, 'jade'],
  [2400, 'regal-purple'],
  [4200, 'green'],
  [6900, 'cum'],
] as const;
interface Decoration {
  online?: boolean;
  flair?: string;
  set_count?: number;
  is_reporter?: boolean;
  is_cutie?: boolean;
}
@Component({
  selector: 'walltaker-user-reference',
  standalone: true,
  imports: [NgTemplateOutlet],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './user-reference.component.html',
})
export class UserReferenceComponent {
  readonly person = input.required<{ username: string; href: string }>();
  readonly textOnly = input(false);
  readonly hideOnline = input(false);
  readonly decoration = signal<Decoration>({});
  readonly medal = computed(() => medals.filter(([over]) => (this.decoration().set_count || 0) >= over).at(-1));
  private readonly client = inject(PageClientService);
  constructor() {
    effect((cleanup) => {
      const username = this.person().username,
        controller = new AbortController();
      this.decoration.set({});
      void this.client
        .request<Decoration>('/api/users/' + encodeURIComponent(username) + '.json', {
          signal: controller.signal,
        })
        .then(({ data }) => {
          if (!controller.signal.aborted) this.decoration.set(data);
        })
        .catch(() => {});
      cleanup(() => controller.abort());
    });
  }
}
