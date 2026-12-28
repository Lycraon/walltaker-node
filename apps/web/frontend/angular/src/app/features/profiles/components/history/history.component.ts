import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input } from '@angular/core';
import type { HistoryModel } from '../../types/profile.type.js';
@Component({
  selector: 'walltaker-wallpaper-history',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './history.component.html',
})
export class HistoryComponent {
  readonly model = input.required<HistoryModel>();
}
