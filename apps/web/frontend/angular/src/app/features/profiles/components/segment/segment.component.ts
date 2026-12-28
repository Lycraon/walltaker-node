import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input } from '@angular/core';
import type { Segment } from '../../types/profile.type.js';
import { UserReferenceComponent } from '../../../../shared/components/user-reference/user-reference.component.js';
import { InterestsComponent } from '../interests/interests.component.js';
@Component({
  selector: 'walltaker-user-segment',
  standalone: true,
  imports: [UserReferenceComponent, InterestsComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { class: 'user_segment' },
  templateUrl: './segment.component.html',
})
export class SegmentComponent {
  readonly user = input.required<Segment>();
}
