import { Injectable, inject } from '@angular/core';
import { PageClientService } from '../../../core/services/page-client.service.js';
import type { DashboardModel } from '../types/dashboard.type.js';
const headers = { 'X-Walltaker-View': 'dashboard' };
@Injectable({ providedIn: 'root' })
export class DashboardService {
  private readonly client = inject(PageClientService);
  async load(signal: AbortSignal) {
    const { data } = await this.client.request<DashboardModel>('/', { headers, signal });
    if (data.kind !== 'dashboard') throw new Error('The dashboard could not be loaded.');
    return data;
  }
  async mutate(path: string, csrf: string, method: string, signal: AbortSignal) {
    const { data } = await this.client.request<DashboardModel>(path, {
      method: 'POST',
      headers,
      signal,
      body: new URLSearchParams({ authenticity_token: csrf, _method: method }),
    });
    if (data.kind !== 'dashboard') throw new Error('The dashboard could not be refreshed.');
    return data;
  }
}
