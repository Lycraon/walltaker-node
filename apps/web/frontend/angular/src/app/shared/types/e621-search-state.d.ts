declare module 'modules/e621_search_state' {
  export type SearchFields = Record<'tags' | 'sort' | 'min_score' | 'favorited_by' | 'rating_e' | 'rating_q' | 'rating_s' | 'filetype', string>;
  export type SearchQuery = SearchFields & { page_number: number; random_seed?: string };
  export const searchStorageKey: string;
  export const searchFields: SearchFields;
  export function readSavedSearch(key: string): { draft: SearchFields; query: SearchQuery | null; advancedFiltersExpanded: boolean } | null;
  export function saveSearch(key: string, draft: SearchFields, query: SearchQuery | null, expanded?: boolean): void;
  export function readSearchFields(form: HTMLFormElement): SearchFields;
  export function searchQuery(value: unknown): SearchQuery | null;
  export function savedSearchURL(id: string, query: SearchQuery): string;
}
