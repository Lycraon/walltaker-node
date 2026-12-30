import { Controller } from '@hotwired/stimulus';

export default class extends Controller {
  static targets = ['frame', 'report'];

  connect() {
    this.syncPosition = () => this.syncReportPosition();
    this.headerObserver = new ResizeObserver(this.syncPosition);
  }

  disconnect() {
    this.headerObserver.disconnect();
    this.scrollWindow?.removeEventListener('scroll', this.syncPosition);
  }

  syncReportPosition() {
    if (!this.hasFrameTarget || !this.hasReportTarget) return;

    const header = this.frameTarget.contentDocument?.querySelector('body > header');
    if (!header) return;

    if (this.observedHeader !== header) {
      this.headerObserver.disconnect();
      this.headerObserver.observe(header);
      this.observedHeader = header;
    }

    const scrollWindow = this.frameTarget.contentDocument.querySelector('.profile-surface__frame')?.contentWindow || header.ownerDocument.defaultView;
    if (this.scrollWindow !== scrollWindow) {
      this.scrollWindow?.removeEventListener('scroll', this.syncPosition);
      this.scrollWindow = scrollWindow;
      scrollWindow.addEventListener('scroll', this.syncPosition, { passive: true });
    }

    const gap = window.matchMedia('(max-width: 600px)').matches ? 8 : 12;
    const top = Math.max(gap, Math.ceil(header.getBoundingClientRect().bottom) + gap);
    this.reportTarget.style.setProperty('--profile-report-top', `${top}px`);
  }
}
