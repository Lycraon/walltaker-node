import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { INITIAL_PROFILE } from '../../profile.token.js';
import type { ShellModel } from '../../types/profile.type.js';
import { ProfileService } from '../../services/profile.service.js';
@Component({
  selector: 'walltaker-profile-shell',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './shell.component.html',
  host: { 'data-turbo': 'false' },
})
export class ProfileShellComponent {
  readonly model = inject(INITIAL_PROFILE) as ShellModel;
  readonly documentUrl = inject(DomSanitizer).bypassSecurityTrustResourceUrl(this.model.documentPath);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly frame = viewChild.required<ElementRef<HTMLIFrameElement>>('frame');
  readonly report = viewChild<ElementRef<HTMLElement>>('report');
  readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly service = inject(ProfileService);
  private readonly controller = new AbortController();
  private readonly observer = new ResizeObserver(() => this.sync());
  private header?: Element;
  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    root.removeAttribute('data-state');
    root.dataset['angularProfiles'] = 'ready';
    const resize = () => this.sync();
    window.addEventListener('resize', resize);
    inject(DestroyRef).onDestroy(() => {
      this.controller.abort();
      this.observer.disconnect();
      window.removeEventListener('resize', resize);
    });
  }
  sync() {
    const report = this.report()?.nativeElement;
    if (!report) return;
    let header: Element | null | undefined;
    try {
      header = this.frame().nativeElement.contentDocument?.querySelector('body > header');
    } catch {
      return;
    }
    if (!header) return;
    if (header !== this.header) {
      this.observer.disconnect();
      this.observer.observe(header);
      this.header = header;
    }
    const gap = matchMedia('(max-width: 600px)').matches ? 8 : 12;
    report.style.setProperty(
      '--profile-report-top',
      Math.max(gap, Math.ceil(header.getBoundingClientRect().bottom) + gap) + 'px',
    );
  }
  open() {
    this.dialog()?.nativeElement.showModal();
  }
  close() {
    this.dialog()?.nativeElement.close();
  }
  backdrop(event: Event) {
    if (event.target === event.currentTarget) this.close();
  }
  async submit(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const form = event.target as HTMLFormElement;
    const body = new URLSearchParams();
    new FormData(form).forEach((v, k) => {
      if (typeof v === 'string') body.append(k, v);
    });
    try {
      const data = await this.service.submit<{ ok: boolean; message: string }>(
        this.model.reportPath,
        body,
        this.controller.signal,
      );
      if (!this.controller.signal.aborted) {
        this.notice.set(data.message);
        form.reset();
        this.close();
      }
    } catch (error) {
      if (!this.controller.signal.aborted)
        this.error.set(error instanceof Error ? error.message : 'Your report could not be sent.');
    } finally {
      if (!this.controller.signal.aborted) this.busy.set(false);
    }
  }
}
