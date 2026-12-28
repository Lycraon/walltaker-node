import { bootstrapApplication } from '@angular/platform-browser';
import { ProfilesComponent, INITIAL_PROFILE } from './app/features/profiles/profiles.component.js';
import { ProfileShellComponent } from './app/features/profiles/components/shell/shell.component.js';
const root = document.querySelector<HTMLElement>('walltaker-profiles, walltaker-profile-shell');
if (root)
  bootstrapApplication(root.matches('walltaker-profile-shell') ? ProfileShellComponent : ProfilesComponent, {
    providers: [{ provide: INITIAL_PROFILE, useValue: JSON.parse(root.dataset['state'] || '{}') }],
  }).catch((error: unknown) => {
    console.error('Profile could not start.', error);
    root.dataset['angularProfiles'] = 'failed';
  });
