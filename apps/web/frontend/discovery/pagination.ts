import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

@Component({
  selector: 'walltaker-pagination',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  template: `
    <div class="center">
      <span class="pagy info">
        @if (!total()) { No {{ item() }}s found }
        @else if (total() === 1) { Displaying <b>1</b> {{ item() }} }
        @else { Displaying {{ item() }}s <b>{{ start() }}-{{ end() }}</b> of <b>{{ total() }}</b> in total }
      </span>
      <nav class="pagy nav" aria-label="Pages">
        @if (page() > 1) { <a [href]="url(page() - 1)" aria-label="Previous">&lt;</a> }
        @else { <a role="link" aria-disabled="true" disabled>&lt;</a> }
        @for (number of numbers(); track number) {@if (number === page()) {<a role="link" aria-current="page" class="current">{{ number }}</a>} @else {<a [href]="url(number)">{{ number }}</a>}}
        @if (page() < pages()) { <a [href]="url(page() + 1)" aria-label="Next">&gt;</a> }
        @else { <a role="link" aria-disabled="true" disabled>&gt;</a> }
      </nav>
    </div>
  `,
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
