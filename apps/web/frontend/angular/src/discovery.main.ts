import { bootstrapApplication } from '@angular/platform-browser';
import { DiscoveryComponent, INITIAL_DISCOVERY } from './app/features/discovery/discovery.component.js';
import type { DiscoveryModel } from './app/features/discovery/types/discovery.type.js';

const root = document.querySelector<HTMLElement>('walltaker-discovery');
if (root) {
  const initial: DiscoveryModel = JSON.parse(root.dataset['state'] || '{}');
  bootstrapApplication(DiscoveryComponent, {
    providers: [{ provide: INITIAL_DISCOVERY, useValue: initial }],
  }).catch((error: unknown) => {
    console.error('Discovery could not start.', error);
    root.dataset['angularDiscovery'] = 'failed';
  });
}
