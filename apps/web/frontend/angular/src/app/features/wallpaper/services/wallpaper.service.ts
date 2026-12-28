import { Injectable, inject } from '@angular/core';
import { PageClientService } from '../../../core/services/page-client.service.js';
import type { WallpaperModel, SearchResults, CommentList } from '../types/wallpaper.type.js';
import { savedSearchURL, type SearchQuery } from 'modules/e621_search_state';
const headers = { 'X-Walltaker-View': 'wallpaper' };
@Injectable({ providedIn: 'root' })
export class WallpaperService {
  private readonly client = inject(PageClientService);
  async view(id: string, signal?: AbortSignal) {
    return (
      await this.client.request<WallpaperModel>('/links/' + encodeURIComponent(id), { headers, signal })
    ).data;
  }
  async search(id: string, query: SearchQuery, signal: AbortSignal) {
    const { data } = await this.client.request<SearchResults>(
      savedSearchURL(id, query),
      { headers, signal },
      [503],
    );
    if (data.kind !== 'wallpaper-search') throw new Error('Search could not be loaded.');
    return data;
  }
  async comments(id: string, signal?: AbortSignal) {
    return (await this.client.request<CommentList>('/links/' + id + '/comments', { headers, signal })).data;
  }
  async mutate<T>(
    path: string,
    csrf: string,
    fields: Record<string, string>,
    signal?: AbortSignal,
    acceptedStatuses: number[] = [],
  ) {
    return (
      await this.client.request<T>(
        path,
        {
          method: 'POST',
          headers,
          signal,
          body: new URLSearchParams({ authenticity_token: csrf, ...fields }),
        },
        acceptedStatuses,
      )
    ).data;
  }
}
