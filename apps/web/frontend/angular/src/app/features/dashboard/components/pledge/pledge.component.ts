import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input, output } from '@angular/core';
import type { Pledge } from '../../types/dashboard.type.js';
@Component({
  selector: 'walltaker-dashboard-pledge',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './pledge.component.html',
})
export class PledgeComponent {
  readonly pledge = input.required<Pledge>();
  readonly csrf = input.required<string>();
  readonly busy = input(false);
  readonly failed = output<void>();
  fail(event: Event) {
    event.preventDefault();
    if (!this.busy() && window.confirm('Are you sure you want to mark your NNN pledge as failed?'))
      this.failed.emit();
  }
}
