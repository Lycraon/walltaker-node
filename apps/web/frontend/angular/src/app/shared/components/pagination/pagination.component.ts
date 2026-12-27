import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

@Component({
  selector: 'walltaker-pagination',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './pagination.component.html',
})
export class PaginationComponent {
  readonly page = input.required<number>();
  readonly total = input.required<number>();
  readonly perPage = input.required<number>();
  readonly path = input.required<string>();
  readonly item = input.required<string>();
  readonly params = input<Record<string, string>>({});
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.perPage())));
  readonly start = computed(() => (this.page() - 1) * this.perPage() + 1);
  readonly end = computed(() => Math.min(this.page() * this.perPage(), this.total()));
  readonly numbers = computed(() =>
    Array.from(
      { length: Math.min(this.pages(), 7) },
      (_, i) => Math.min(Math.max(1, this.page() - 3), Math.max(1, this.pages() - 6)) + i,
    ),
  );
  url(page: number) {
    return this.path() + '?' + new URLSearchParams({ ...this.params(), page: String(page) });
  }
}
