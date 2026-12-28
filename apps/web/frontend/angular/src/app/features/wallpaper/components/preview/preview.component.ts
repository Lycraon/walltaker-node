import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input, signal } from '@angular/core';
import type { WallpaperModel } from '../../types/wallpaper.type.js';
import { TermsPipe } from '../../../../shared/pipes/terms.pipe.js';
import { UserReferenceComponent } from '../../../../shared/components/user-reference/user-reference.component.js';
@Component({
  selector: 'walltaker-wallpaper-preview',
  standalone: true,
  imports: [TermsPipe, UserReferenceComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './preview.component.html',
})
export class PreviewComponent {
  readonly context = input.required<WallpaperModel>();
  readonly expanded = signal(this.readExpanded());
  readonly failedOriginal = signal('');
  private readExpanded() {
    try {
      return localStorage.getItem('embiggen-link-image') === 'true';
    } catch {
      return false;
    }
  }
  toggle() {
    this.expanded.update((value) => !value);
    try {
      localStorage.setItem('embiggen-link-image', String(this.expanded()));
    } catch {
      // Keep the toggle usable when browser storage is unavailable.
    }
  }
  source() {
    return this.expanded() && this.failedOriginal() !== this.context().original
      ? this.context().original
      : this.context().thumbnail;
  }
  imageError() {
    this.failedOriginal.set(this.context().original);
  }
}
