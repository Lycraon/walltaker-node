import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentPolicy, revealInvisible, LIMITS } from '../../shared/user-content.mjs';
import { parseDocument } from 'htmlparser2';
import { createAccounts } from '../../accounts/src/accounts.js';
import { createSocial } from '../src/social.js';
import { createModeration } from '../src/moderation.js';
import { createLinkManager } from '../src/link-manager.js';
import { createReactionWriter } from '../src/reactions.js';
import { createWallpaperWriter } from '../src/updates.js';
const policy = createContentPolicy(parseDocument);

test('literal and parsed-HTML concealed Unicode is rejected, including tag characters in attributes', () => {
  for (const input of [
    '\u{e0000}',
    '\u{e0001}',
    '\u{e007f}',
    'hello\u{e0061}',
    '\u200b'.repeat(8),
    '\u00ad'.repeat(9),
    '\u202e'.repeat(8),
    'text ' + '\u2060'.repeat(40),
    '<span>&#xE0061;</span>',
    '<a title="&#917601;">normal</a>',
    '<p>' + '&ZeroWidthSpace;'.repeat(12) + '</p>',
    '<b>&#x200b;</b>'.repeat(8),
    '\u200c',
  ])
    assert.throws(() => policy.validate(input), { status: 422 }, JSON.stringify(input));
  assert.match(revealInvisible('x\u{e0061}\u202e'), /x\[U\+E0061\]\[U\+202E\]/);
  const nested = '<b>'.repeat(4000) + '&#xE0061;' + '</b>'.repeat(4000);
  assert.throws(() => policy.validate(nested, 'snapshot'), { status: 422 });
});
test('international text, ordinary emoji and language joining survive without format-character stripping', () => {
  for (const input of [
    'Hello 世界 مرحبا שלום नमस्ते',
    'می\u200cروم',
    'क्\u200dष',
    '👩‍👩‍👧‍👦 👩🏽‍💻 ❤️ 1️⃣',
    'abc\u2067שלום\u2069 xyz',
    'co\u00adoperate',
  ])
    assert.equal(policy.validate(input), input);
  assert.equal(
    policy.validate('<p>こんにちは <strong>world</strong></p>'),
    '<p>こんにちは <strong>world</strong></p>',
  );
});
test('all text kinds have code-point and UTF-8 byte limits; oversize writes are never truncated', () => {
  for (const [kind, limit] of Object.entries(LIMITS)) {
    assert.equal(policy.validate('😀'.repeat(limit), kind).length, limit * 2);
    assert.throws(() => policy.validate('x'.repeat(limit + 1), kind), { status: 422 }, kind);
  }
  assert.throws(
    () => policy.validate('😀'.repeat(10), 'label', { maxCharacters: 10, maxBytes: 30 }),
    /UTF-8 bytes/,
  );
  assert.equal(policy.validate('SGVsbG8gd29ybGQ='), 'SGVsbG8gd29ybGQ=');
});
test('every backend write entry rejects concealed/oversized text before acquiring a database connection', async () => {
  const pool = {
    connect() {
      assert.fail('Invalid text reached a database connection');
    },
  };
  const accounts = createAccounts({ pool, passwords: {}, secretKeyBase: 'test' });
  const social = createSocial(pool);
  const moderation = createModeration({ pool, secretKeyBase: 'test' });
  const links = createLinkManager(pool, { baseUrl: 'https://example.test', disconnectLink: async () => {} });
  const bad = 'visible\u{e0061}';
  const calls = [
    () => accounts('signup', { request_key: 'test', username: 'Alice', details: bad }),
    () => accounts('profile-content', { request_key: 'test', content: bad }),
    () => accounts('profile-rename', { request_key: 'test', name: bad }),
    () => social('comment-create', { content: bad }),
    () => social('message-send', { content: 'x'.repeat(4001) }),
    () => social('leash-update', { flair: 'x'.repeat(31) }),
    () => social('leash-create', { flair: 'x'.repeat(31) }),
    () => moderation('user-update', { attributes: { details: bad } }),
    () => links('update', { attributes: { terms: bad } }),
    () => links('create', { attributes: { terms: 'x'.repeat(4001) } }),
    () => createReactionWriter(pool)({ type: 'ok', text: bad }),
    () => createWallpaperWriter(pool)({ post_description: bad }),
  ];
  for (const call of calls) await assert.rejects(call(), { status: 422 });
});

test('flairs accept 30 Unicode code points and reject 31 without truncation', () => {
  assert.equal(LIMITS.flair, 30);
  for (const character of ['x', '界', '😀']) {
    const flair = character.repeat(30);
    assert.equal(policy.validate(flair, 'flair'), flair);
    assert.throws(() => policy.validate(flair + character, 'flair'), { status: 422 });
  }
  assert.equal(policy.validate('', 'flair'), '');
});
