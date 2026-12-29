import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { WallpaperService } from '../../services/wallpaper.service.js';
import type { CommentList, WallpaperModel } from '../../types/wallpaper.type.js';
@Component({
  selector: 'walltaker-link-comments',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { '(document:click)': 'outside($event)', '(document:keydown.escape)': 'close()' },
  templateUrl: './comments.component.html',
})
export class CommentsComponent {
  readonly context = input.required<WallpaperModel>();
  readonly comments = signal<CommentList['comments']>([]);
  readonly open = signal(location.hash.includes('comments'));
  readonly unseen = signal(0);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly draft = signal('');
  private readonly service = inject(WallpaperService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private controller?: AbortController;
  private mutation?: AbortController;
  private destroyed = false;
  private loaded = false;
  private refreshQueued = false;
  constructor() {
    queueMicrotask(() => {
      if (!this.destroyed) void this.refresh();
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.controller?.abort();
      this.mutation?.abort();
    });
  }
  close() {
    this.open.set(false);
  }
  toggle() {
    this.open.update((value) => !value);
    if (this.open()) this.unseen.set(0);
  }
  outside(event: Event) {
    if (this.open() && !this.root.contains(event.target as Node)) this.close();
  }
  private apply(data: CommentList) {
    const previous = new Set(this.comments().map((comment) => comment.id));
    if (this.loaded && !this.open())
      this.unseen.update((count) => count + data.comments.filter((c) => !previous.has(c.id)).length);
    this.comments.set(data.comments);
    this.loaded = true;
  }
  async refresh() {
    if (this.busy()) {
      this.refreshQueued = true;
      return;
    }
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    try {
      const data = await this.service.comments(this.context().id, controller.signal);
      if (!this.destroyed && !controller.signal.aborted) {
        this.apply(data);
        this.error.set('');
      }
    } catch (error) {
      if (!this.destroyed && !controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Comments could not be loaded.');
    }
  }
  async send(event: Event) {
    event.preventDefault();
    if (this.busy() || !this.draft().trim()) return;
    this.controller?.abort();
    this.busy.set(true);
    this.error.set('');
    const controller = new AbortController();
    this.mutation = controller;
    try {
      const data = await this.service.mutate<CommentList>(
        '/links/' + this.context().id + '/comments',
        this.context().csrf,
        { 'comment[content]': this.draft() },
        controller.signal,
        [422],
      );
      if (this.destroyed) return;
      if (data.error) {
        this.error.set(data.error);
        return;
      }
      this.apply(data);
      this.draft.set('');
      this.unseen.set(0);
    } catch (error) {
      if (!this.destroyed) this.error.set(error instanceof Error ? error.message : 'Comment could not be sent.');
    } finally {
      if (!this.destroyed) {
        this.busy.set(false);
        if (this.refreshQueued) {
          this.refreshQueued = false;
          void this.refresh();
        }
      }
    }
  }
}
