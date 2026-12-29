import '@github/relative-time-element';
import 'iconify-icon';
import '@stefanjudis/sparkly-text';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  AppShellComponent,
  PAGE_COMPONENT,
  INITIAL_SHELL,
} from './app/core/components/app-shell/app-shell.component.js';
import { STANDALONE_ANGULAR } from './app/core/services/realtime.service.js';
import { DashboardComponent, INITIAL_DASHBOARD } from './app/features/dashboard/dashboard.component.js';
import { INITIAL_PROFILE } from './app/features/profiles/profile.token.js';
import { ProfilesComponent } from './app/features/profiles/profiles.component.js';
import { DiscoveryComponent, INITIAL_DISCOVERY } from './app/features/discovery/discovery.component.js';
import { LinkManagementComponent, INITIAL_LINKS } from './app/features/links/link-management.component.js';
import { WallpaperComponent, INITIAL_WALLPAPER } from './app/features/wallpaper/wallpaper.component.js';
import type { Type } from '@angular/core';
const features: Record<string, Type<unknown>> = {
  dashboard: DashboardComponent,
  profiles: ProfilesComponent,
  discovery: DiscoveryComponent,
  links: LinkManagementComponent,
  wallpaper: WallpaperComponent,
};
const root = document.querySelector<HTMLElement>('walltaker-app');
if (root) {
  const initial = JSON.parse(root.dataset['state'] || '{}');
  bootstrapApplication(AppShellComponent, {
    providers: [
      { provide: INITIAL_SHELL, useValue: initial.shell },
      { provide: PAGE_COMPONENT, useValue: features[initial.feature] },
      { provide: INITIAL_DASHBOARD, useValue: initial.page },
      { provide: INITIAL_PROFILE, useValue: initial.page },
      { provide: INITIAL_DISCOVERY, useValue: initial.page },
      { provide: INITIAL_LINKS, useValue: initial.page },
      { provide: INITIAL_WALLPAPER, useValue: initial.page },
      { provide: STANDALONE_ANGULAR, useValue: true },
    ],
  }).catch((error: unknown) => {
    console.error('Site controls could not start.', error);
    root.dataset['angularShell'] = 'failed';
  });
}
