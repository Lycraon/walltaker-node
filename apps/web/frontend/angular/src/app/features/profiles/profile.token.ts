import { InjectionToken } from '@angular/core';
import type { ProfileModel } from './types/profile.type.js';
export const INITIAL_PROFILE = new InjectionToken<ProfileModel>('Initial profile');
