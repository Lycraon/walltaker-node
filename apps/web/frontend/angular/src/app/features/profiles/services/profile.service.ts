import { Injectable, inject } from '@angular/core';
import { PageClientService } from '../../../core/services/page-client.service.js';
import type { ProfileModel } from '../types/profile.type.js';
const headers = { 'X-Walltaker-View': 'profiles' };
@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly client = inject(PageClientService);
  async load(url: string, signal?: AbortSignal) {
    const { data } = await this.client.request<ProfileModel>(url, { headers, signal });
    if (!['shell', 'profile', 'interests', 'interest', 'history'].includes(data.kind))
      throw new Error('The page could not be refreshed.');
    return data;
  }
  async submit<T>(path: string, body: URLSearchParams, signal?: AbortSignal) {
    return (await this.client.request<T>(path, { method: 'POST', headers, body, signal })).data;
  }
}
