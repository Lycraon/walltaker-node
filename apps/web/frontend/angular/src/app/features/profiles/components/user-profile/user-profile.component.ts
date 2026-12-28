import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input, output } from '@angular/core';
import type { UserProfileModel } from '../../types/profile.type.js';
import { UserReferenceComponent } from '../../../../shared/components/user-reference/user-reference.component.js';
import { LinkCardComponent } from '../../../../shared/components/link-card/link-card.component.js';
import { ActivityChartComponent } from '../../../../shared/components/activity-chart/activity-chart.component.js';
import { ProfileContentDirective } from '../../directives/profile-content.directive.js';
import { InterestsComponent } from '../interests/interests.component.js';
import { SegmentComponent } from '../segment/segment.component.js';
@Component({
  selector: 'walltaker-user-profile',
  standalone: true,
  imports: [
    UserReferenceComponent,
    LinkCardComponent,
    ActivityChartComponent,
    InterestsComponent,
    SegmentComponent,
    ProfileContentDirective,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './user-profile.component.html',
})
export class UserProfileComponent {
  readonly model = input.required<UserProfileModel>();
  readonly busy = input(false);
  readonly action = output<Event>();
}
