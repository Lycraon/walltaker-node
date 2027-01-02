import assert from 'node:assert/strict';
import test from 'node:test';
import { e621Policy, wallpaperPolicy, selectionFingerprint } from '../src/automation-wallpaper.js';
import { buildSearch } from '../src/e621-policy.js';

test('human and automated selections use the combined list and detect changed global rules', () => {
  const row = { user_id: '1', blacklist: 'local_tag', global_blacklist: 'global_tag', abilities: [], kinks: [] };
  assert.equal(e621Policy(row).blacklist, 'local_tag global_tag');
  assert.equal(wallpaperPolicy(row).blacklist, 'local_tag global_tag');
  assert.notEqual(selectionFingerprint(row), selectionFingerprint({ ...row, global_blacklist: 'other_tag' }));
  assert.equal(buildSearch({ tags: 'forest', policy: e621Policy(row) }).blacklist, 'local_tag global_tag');
  assert.equal(buildSearch({ tags: 'forest', policy: e621Policy(row) }).tags.includes('global_tag'), false);
});
