import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readSavedSearch,
  savedSearchURL,
  saveSearch,
  searchFields,
  searchQuery,
  searchStorageKey,
} from '../../../app/javascript/modules/e621_search_state.js';

function storage(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
      key: (index) => [...data.keys()][index] ?? null,
      get length() {
        return data.size;
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return data;
}

test('saved search keeps unfinished edits separate from the submitted query and page', (t) => {
  const data = storage(t);
  const query = searchQuery({ tags: 'forest', sort: 'random', page_number: 7, random_seed: '12345' });
  const draft = {
    ...searchFields,
    tags: 'forest sky',
    min_score: '0',
    favorited_by: 'Name being edited',
    rating_e: '1',
  };
  saveSearch('link:12', draft, query);
  assert.deepEqual(readSavedSearch('link:12'), { draft, query, advancedFiltersExpanded: false });
  assert.equal(readSavedSearch('link:13'), null);
  saveSearch('link:12', { ...searchFields }, null);
  assert.equal(data.has('link:12'), false);
});

test('shared preferences replace old per-link records and Clear keeps a shared reset for cached pages', (t) => {
  const data = storage(t);
  data.set(
    searchStorageKey + ':12',
    JSON.stringify({ draft: { ...searchFields, tags: 'old' }, query: null }),
  );
  data.set(
    searchStorageKey + ':13',
    JSON.stringify({ draft: { ...searchFields, tags: 'other' }, query: null }),
  );
  data.set('unrelated', 'keep');
  const query = searchQuery({ tags: 'forest', page_number: 3 });
  saveSearch(searchStorageKey, { ...searchFields, tags: 'forest' }, query);
  assert.deepEqual(readSavedSearch(searchStorageKey).query, query);
  assert.equal(data.has(searchStorageKey + ':12'), false);
  assert.equal(data.has(searchStorageKey + ':13'), false);
  assert.equal(data.get('unrelated'), 'keep');
  saveSearch(searchStorageKey, { ...searchFields }, null);
  assert.deepEqual(readSavedSearch(searchStorageKey), {
    draft: { ...searchFields },
    query: null,
    advancedFiltersExpanded: false,
  });
});

test('advanced filters default to collapsed and remember expansion independently of the query', (t) => {
  const data = storage(t);
  const draft = { ...searchFields, tags: 'forest' };
  const query = searchQuery({ ...draft, page_number: 2 });
  data.set(searchStorageKey, JSON.stringify({ draft, query }));
  assert.deepEqual(readSavedSearch(searchStorageKey), { draft, query, advancedFiltersExpanded: false });
  saveSearch(searchStorageKey, draft, query, true);
  assert.deepEqual(readSavedSearch(searchStorageKey), { draft, query, advancedFiltersExpanded: true });
  saveSearch(searchStorageKey, { ...searchFields }, null, true);
  assert.deepEqual(readSavedSearch(searchStorageKey), {
    draft: { ...searchFields },
    query: null,
    advancedFiltersExpanded: true,
  });
  saveSearch(searchStorageKey, draft, query, false);
  assert.deepEqual(readSavedSearch(searchStorageKey), { draft, query, advancedFiltersExpanded: false });
  data.set(searchStorageKey, JSON.stringify({ draft, query, advancedFiltersExpanded: 'true' }));
  assert.equal(readSavedSearch(searchStorageKey).advancedFiltersExpanded, false);
});

test('restored requests contain only search fields and use the current link', () => {
  const query = searchQuery({
    tags: 'forest & snow',
    rating_s: '1',
    page_number: 4,
    random_seed: '123',
    link: 99,
    authenticity_token: 'private',
    action: 'https://example.invalid',
    full_rerender: '1',
    advancedFiltersExpanded: true,
  });
  const url = new URL(savedSearchURL('12', query), 'https://example.test');
  assert.equal(url.pathname, '/porn_search/search');
  assert.equal(url.searchParams.get('link'), '12');
  assert.equal(url.searchParams.get('tags'), 'forest & snow');
  assert.equal(url.searchParams.get('page_number'), '4');
  assert.equal(url.searchParams.get('random_seed'), '123');
  for (const name of ['authenticity_token', 'action', 'full_rerender', 'advancedFiltersExpanded'])
    assert.equal(url.searchParams.has(name), false);
  for (const input of [
    null,
    [],
    { page_number: 0 },
    { page_number: 751 },
    { page_number: '4' },
    { tags: {}, page_number: 1 },
    { sort: 'bad', page_number: 1 },
    { min_score: 'invalid', page_number: 1 },
  ])
    assert.equal(searchQuery(input), null);
});

test('filtered pagination cursors survive saved searches and malformed cursors are discarded', (t) => {
  storage(t);
  const cursor = 'a'.repeat(64) + ':150:f';
  const query = searchQuery({ tags: 'forest', page_number: 2, search_cursor: cursor });
  saveSearch(searchStorageKey, { ...searchFields, tags: 'forest' }, query);
  assert.equal(readSavedSearch(searchStorageKey).query.search_cursor, cursor);
  const url = new URL(savedSearchURL('12', query), 'https://example.test');
  assert.equal(url.searchParams.get('search_cursor'), cursor);
  assert.equal(searchQuery({ page_number: 1, search_cursor: 'invalid' }).search_cursor, undefined);
});

test('corrupt, unavailable and full browser storage does not break searching', (t) => {
  const data = storage(t);
  data.set('bad', 'not json');
  assert.equal(readSavedSearch('bad'), null);
  data.set('bad', JSON.stringify({ draft: { tags: [] } }));
  assert.equal(readSavedSearch('bad'), null);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Storage disabled');
    },
  });
  assert.equal(readSavedSearch('bad'), null);
  assert.doesNotThrow(() => saveSearch('bad', { ...searchFields, tags: 'forest' }, null));
  assert.doesNotThrow(() => saveSearch('bad', { ...searchFields }, null));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem() {
        throw new Error('Storage quota exceeded');
      },
      removeItem() {},
    },
  });
  assert.doesNotThrow(() => saveSearch('full', { ...searchFields, tags: 'forest' }, null));
});
