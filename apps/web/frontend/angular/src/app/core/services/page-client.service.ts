import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class PageClientService {
  async request<T>(url: string | URL, options: RequestInit = {}, acceptedStatuses: number[] = []) {
    const response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...options.headers },
    });
    // The server owns authentication and rollout switches. A login redirect or
    // a disabled feature returns HTML and resumes ordinary document navigation.
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      const target = window.frameElement?.classList.contains('profile-shell__document') ? window.parent : window;
      target.location.assign(response.url);
      throw new Error('Opening the requested page…');
    }
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('The request could not be completed. Please try again.');
    const data = await response.json();
    if (
      !response.ok &&
      !acceptedStatuses.includes(response.status) &&
      !(response.status === 422 && data.kind === 'form')
    )
      throw new Error(data.message || 'The request could not be completed. Please try again.');
    return { response, data: data as T };
  }
}
