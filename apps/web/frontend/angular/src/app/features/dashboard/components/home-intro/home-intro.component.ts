import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, computed, input } from '@angular/core';
import type { Client, DashboardModel } from '../../types/dashboard.type.js';
@Component({
  selector: 'walltaker-home-intro',
  standalone: true,
  imports: [NgTemplateOutlet],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  templateUrl: './home-intro.component.html',
})
export class HomeIntroComponent {
  readonly clients = input.required<Client[]>();
  readonly assets = input.required<DashboardModel['assets']>();
  readonly primary = computed(() => this.clients().filter((client) => client.section === 'clients'));
  readonly companion = computed(() => this.clients().filter((client) => client.section === 'companion_apps'));
}
