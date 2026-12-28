import { Injectable, inject } from '@angular/core';
import { PageClientService } from './page-client.service.js';
import type { ShellModel } from '../types/shell.type.js';
const headers = { 'X-Walltaker-View': 'shell' };
@Injectable({ providedIn: 'root' })
export class ShellService {
  private readonly client = inject(PageClientService);
  async load(signal: AbortSignal) {
    const { data } = await this.client.request<ShellModel>('/frontend/shell', { headers, signal });
    if (data.kind !== 'shell') throw new Error('The site controls could not be refreshed.');
    return data;
  }
  async mutate(path: string, csrf: string, signal: AbortSignal, method = 'post') {
    const body = new URLSearchParams({ authenticity_token: csrf });
    if (method !== 'post') body.set('_method', method);
    const { data } = await this.client.request<ShellModel>(path, { headers, signal, method: 'POST', body });
    if (data.kind !== 'shell') throw new Error('The site controls could not be refreshed.');
    return data;
  }
}
