import { bootstrapApplication } from '@angular/platform-browser';
import { LinkManagementComponent, INITIAL_LINKS } from './app/features/links/link-management.component.js';

const root = document.querySelector<HTMLElement>('walltaker-links');
if (root) {
  bootstrapApplication(LinkManagementComponent, {
    providers: [{ provide: INITIAL_LINKS, useValue: JSON.parse(root.dataset['state'] || '{}') }],
  }).catch((error: unknown) => {
    console.error('Link management could not start.', error);
    root.dataset['angularLinks'] = 'failed';
  });
}
