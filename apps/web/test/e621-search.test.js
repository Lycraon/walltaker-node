import assert from 'node:assert/strict';
import test from 'node:test';
import { filteredTags, searchFilters } from '../src/e621-search.js';

test('default filters add no tags, and explicit zero is a minimum score', () => {
  assert.equal(filteredTags('cat', searchFilters({}), '123'), 'cat');
  assert.equal(filteredTags('cat', searchFilters({ min_score: '0' }), '123'), 'cat score:>=0');
  assert.equal(filteredTags('', searchFilters({ min_score: '-5' }), '123'), 'score:>=-5');
});

test('all rating combinations produce the requested inclusion or exclusion', () => {
  const cases = ['', 'rating:e', 'rating:q', '-rating:s', 'rating:s', '-rating:q', '-rating:e', ''];
  for (let mask = 0; mask < 8; mask++) {
    const input = Object.fromEntries(
      ['e', 'q', 's'].filter((_, i) => mask & (1 << i)).map((r) => ['rating_' + r, '1']),
    );
    assert.equal(filteredTags('', searchFilters(input), '123'), cases[mask]);
  }
});

test('sorts, filetypes and favorites compose without changing the typed tags', () => {
  const sorts = { latest: '', oldest: 'order:id_asc', score: 'order:score', random: 'order:random randseed:123' };
  const types = { any: '', image: '-animated', gif: 'type:gif', video: 'animated -type:gif' };
  for (const [sort, order] of Object.entries(sorts)) {
    for (const [filetype, type] of Object.entries(types)) {
      assert.equal(
        filteredTags(
          'cat dog',
          searchFilters({ sort, filetype, favorited_by: 'Example_User', min_score: '20' }),
          '123',
        ),
        ['cat dog', order, 'score:>=20', 'fav:Example_User', type].filter(Boolean).join(' '),
      );
    }
  }
});

test('malformed filters are rejected', () => {
  for (const input of [
    { sort: 'bogus' },
    { filetype: 'bogus' },
    { min_score: '1.5' },
    { min_score: 'Infinity' },
    { min_score: '99999999999999999999' },
    { favorited_by: 'name rating:e' },
    { favorited_by: 'name:bad' },
  ]) {
    assert.throws(() => searchFilters(input), { status: 422 });
  }
});
