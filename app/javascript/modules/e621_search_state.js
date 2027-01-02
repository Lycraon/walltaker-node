export const searchStorageKey = 'walltaker:e621-search:v1';

export const searchFields = {
  tags: '',
  sort: 'latest',
  min_score: '',
  favorited_by: '',
  rating_e: '',
  rating_q: '',
  rating_s: '',
  filetype: 'any',
};

function filters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = { ...searchFields };
  for (const name of Object.keys(result)) {
    if (value[name] == null) continue;
    if (typeof value[name] !== 'string') return null;
    result[name] = value[name];
  }
  if (
    result.tags.length > 8192 ||
    result.favorited_by.length > 100 ||
    result.min_score.length > 32 ||
    !['latest', 'oldest', 'score', 'random'].includes(result.sort) ||
    !['any', 'image', 'gif', 'video'].includes(result.filetype) ||
    ['rating_e', 'rating_q', 'rating_s'].some((name) => !['', '1'].includes(result[name]))
  )
    return null;
  return result;
}

export function searchQuery(value) {
  const result = filters(value);
  if (
    !result ||
    !Number.isInteger(value.page_number) ||
    value.page_number < 1 ||
    value.page_number > 750 ||
    (result.min_score !== '' &&
      (!/^-?\d+$/.test(result.min_score) || !Number.isSafeInteger(Number(result.min_score)))) ||
    /[\s":]/.test(result.favorited_by)
  )
    return null;
  result.page_number = value.page_number;
  if (typeof value.random_seed === 'string' && /^\d{1,10}$/.test(value.random_seed))
    result.random_seed = value.random_seed;
  if (typeof value.search_cursor === 'string' && /^[a-f0-9]{64}:\d{1,6}:[fb]$/.test(value.search_cursor))
    result.search_cursor = value.search_cursor;
  return result;
}

export function readSearchFields(form) {
  return Object.fromEntries(
    Object.entries(searchFields).map(([name, fallback]) => {
      const input = form.elements.namedItem(name);
      return [
        name,
        input ? (input.type === 'checkbox' ? (input.checked ? '1' : '') : input.value) : fallback,
      ];
    }),
  );
}

export function writeSearchFields(form, fields) {
  for (const [name, fallback] of Object.entries(searchFields)) {
    const input = form.elements.namedItem(name);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = fields[name] === '1';
    else input.value = fields[name] ?? fallback;
  }
}

export function readSavedSearch(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    const draft = filters(value?.draft);
    return draft
      ? {
          draft,
          query: searchQuery(value.query),
          advancedFiltersExpanded: value.advancedFiltersExpanded === true,
        }
      : null;
  } catch {
    return null;
  }
}

export function saveSearch(key, draft, query, advancedFiltersExpanded = false) {
  try {
    if (
      key !== searchStorageKey &&
      !query &&
      !advancedFiltersExpanded &&
      Object.entries(searchFields).every(([name, fallback]) => draft[name] === fallback)
    )
      localStorage.removeItem(key);
    else
      localStorage.setItem(
        key,
        JSON.stringify({ draft, query, advancedFiltersExpanded: advancedFiltersExpanded === true }),
      );
    if (key === searchStorageKey) {
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const oldKey = localStorage.key(index);
        if (oldKey?.startsWith(key + ':') && /^\d+$/.test(oldKey.slice(key.length + 1)))
          localStorage.removeItem(oldKey);
      }
    }
  } catch {
    // Search remains usable when browser storage is unavailable or full.
  }
}

export function savedSearchURL(linkId, query) {
  const params = new URLSearchParams({ link: linkId });
  for (const name of [...Object.keys(searchFields), 'page_number', 'random_seed', 'search_cursor'])
    if (query[name] != null && query[name] !== '') params.set(name, String(query[name]));
  return '/porn_search/search?' + params;
}
