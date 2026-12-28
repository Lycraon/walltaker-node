import '@github/relative-time-element';
import 'iconify-icon';
import '@stefanjudis/sparkly-text';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppShellComponent, INITIAL_PAGE, INITIAL_SHELL } from './app/core/components/app-shell/app-shell.component.js';
import { STANDALONE_ANGULAR } from './app/core/services/realtime.service.js';
import { INITIAL_DASHBOARD } from './app/features/dashboard/dashboard.component.js';
import { INITIAL_PROFILE } from './app/features/profiles/profile.token.js';
const root = document.querySelector<HTMLElement>('walltaker-app');
if (root) {
  const initial = JSON.parse(root.dataset['state'] || '{}');
  bootstrapApplication(AppShellComponent, {
    providers: [
      { provide: INITIAL_SHELL, useValue: initial.shell },
      { provide: INITIAL_PAGE, useValue: initial.page },
      { provide: INITIAL_DASHBOARD, useValue: initial.page },
      { provide: INITIAL_PROFILE, useValue: initial.page },
      { provide: STANDALONE_ANGULAR, useValue: true },
    ],
  }).catch((error: unknown) => {
    console.error('Site controls could not start.', error);
    root.dataset['angularShell'] = 'failed';
  });
}
