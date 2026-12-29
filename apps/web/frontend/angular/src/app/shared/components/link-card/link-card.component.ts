import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, inject, input } from '@angular/core';
import { STANDALONE_ANGULAR } from '../../../core/services/realtime.service.js';
import type { LinkCard } from '../../types/link-card.type.js';
import { TermsPipe } from '../../pipes/terms.pipe.js';

@Component({
  selector: 'walltaker-link-card',
  standalone: true,
  imports: [TermsPipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { class: 'link--anchor-shade-container', '[class.clickable]': 'clickable()', '[attr.id]': 'linkId' },
  templateUrl: './link-card.component.html',
})
export class LinkCardComponent {
  readonly standalone = inject(STANDALONE_ANGULAR);
  readonly card = input.required<LinkCard>();
  readonly clickable = input(true);
  get linkId() {
    return 'link_' + this.card().id;
  }
}
