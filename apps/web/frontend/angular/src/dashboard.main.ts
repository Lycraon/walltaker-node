import { bootstrapApplication } from '@angular/platform-browser';
import { DashboardComponent, INITIAL_DASHBOARD } from './app/features/dashboard/dashboard.component.js';
const root = document.querySelector<HTMLElement>('walltaker-dashboard');
if (root)
  bootstrapApplication(DashboardComponent, {
    providers: [{ provide: INITIAL_DASHBOARD, useValue: JSON.parse(root.dataset['state'] || '{}') }],
  }).catch((error: unknown) => {
    console.error('Dashboard could not start.', error);
    root.dataset['angularDashboard'] = 'failed';
  });
