import { bootstrapApplication } from '@angular/platform-browser';
import { WallpaperComponent, INITIAL_WALLPAPER } from './app/features/wallpaper/wallpaper.component.js';
const root = document.querySelector<HTMLElement>('walltaker-wallpaper');
if (root) bootstrapApplication(WallpaperComponent, {
  providers: [{ provide: INITIAL_WALLPAPER, useValue: JSON.parse(root.dataset['state'] || '{}') }],
}).catch((error: unknown) => {
  console.error('Wallpaper could not start.', error); root.dataset['angularWallpaper'] = 'failed';
});
