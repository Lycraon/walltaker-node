import test from 'node:test';
import assert from 'node:assert/strict';
import { contentText, contentURL, decorativeDocument, replacementText } from '../frontend/profile-appearance.js';
import { profileLinks, profileFormatting } from '../src/templates/profile-formatting.js';
import { parseDocument, DomUtils } from 'htmlparser2';

test('legacy generated headings become bounded plain text, including CSS escapes', () => {
  assert.equal(contentText('"Kittytaker"'), 'Kittytaker');
  assert.equal(contentText('"\\57 alltaker" " Club"'), 'Walltaker Club');
  assert.equal(contentText('"<script>hello</script>"'), '<script>hello</script>');
  for (const value of [
    'none',
    'normal',
    'url(https://example.test)',
    'attr(title)',
    '"\\E0061"',
    '"\\202eHello"',
    '"' + 'a'.repeat(101) + '"',
  ])
    assert.equal(contentText(value), null, value);
});
test('generated labels combine only bounded text and emoji with the original trusted label', () => {
  assert.equal(replacementText({ replacement: '🔞 Hello 🐱' }, 'Original'), '🔞 Hello 🐱');
  assert.equal(replacementText({ prefix: '🐱', suffix: '~', includeOriginal: true }, 'Alice'), '🐱 Alice ~');
  assert.equal(replacementText({ replacement: '<a href="/logout">Browse</a>' }, 'Logout'), '<a href="/logout">Browse</a>');
  assert.equal(replacementText({ replacement: 'x'.repeat(101) }, 'Original'), null);
  assert.equal(replacementText({ replacement: '\u202eHidden' }, 'Original'), null);
});
test('decorative media accepts ordinary HTTPS and signed media but cannot call application actions', () => {
  const base = 'https://walltaker.test';
  assert.equal(
    contentURL('url(https://images.example.test/mascot.png)', base),
    'https://images.example.test/mascot.png',
  );
  assert.equal(contentURL('url(/e621-media?token=example)', base), base + '/e621-media?token=example');
  for (const value of [
    'url(/logout)',
    'url(//walltaker.test:1234/logout)',
    'url(javascript:alert(1))',
    'url(data:image/svg+xml,anything)',
    'url(http://127.0.0.1/image)',
    'url(https://user:password@remote.test/a)',
  ])
    assert.equal(contentURL(value, base), null, value);
  const document = decorativeDocument('https://images.example.test/mascot.png?a="&b=<script>', base);
  const tree = parseDocument(document);
  assert.equal(DomUtils.findAll((node) => node.name === 'script', tree.children).length, 0);
  const csp = DomUtils.findOne((node) => node.name === 'meta' && node.attribs['http-equiv'], tree.children)
    .attribs.content;
  assert.match(csp, /script-src 'none'/);
  assert.doesNotMatch(csp, /img-src[^;]*'self'/);
  assert.match(csp, /img-src https:\/\/images.example.test;/);
});
test('text links remain in place while image, media, empty and unsafe links are inert', () => {
  const source =
    '<a href="https://elsewhere.test/page"><img src="https://images.test/a.png">Caption</a><a href="https://images.test/a.png"><img src="https://images.test/a.png"></a><a href="/browse">Browse</a><a href="mailto:hello@example.test">Email</a><a href="/logout" style="background-image:url(image.png)"></a><a href="javascript:alert(1)">Unsafe</a><a href="/video"><video></video>Video</a>';
  const result = profileLinks(source, 'https://walltaker.test');
  const tree = parseDocument(result.source);
  const anchors = DomUtils.findAll((node) => node.name === 'a', tree.children);
  assert.equal(anchors[0].attribs.href, undefined);
  assert.equal(anchors[1].attribs.href, undefined);
  assert.equal(anchors[2].attribs.href, 'https://walltaker.test/browse');
  assert.equal(anchors[2].attribs['data-profile-text-link'], '');
  assert.equal(anchors[2].attribs.target, '_blank');
  assert.equal(anchors[2].attribs.rel, 'noopener noreferrer');
  assert.equal(anchors[3].attribs.href, 'mailto:hello@example.test');
  for (const anchor of anchors.slice(4)) assert.equal(anchor.attribs.href, undefined);
  assert.doesNotMatch(result.source, /destination-slot|Profile links|Image link/);
  assert.ok(source.includes('href="/browse"'), 'stored source is untouched');
});
test('disabled appearance flags are explicit false strings rather than truthy empty attributes', () => {
  const view = {
    baseUrl: 'https://walltaker.test',
    details: '<p>Preview</p>',
    asset: (name) => '/node-assets/' + name,
    targetUser: { username: 'Alice', advanced: true },
  };
  for (const options of [{ appearance: false }, { appearance: true }]) {
    const tree = parseDocument(String(profileFormatting(view, options)));
    const frame = DomUtils.findOne((node) => node.name === 'iframe', tree.children);
    assert.equal(frame.attribs['data-profile-content-appearance-value'], String(options.appearance));
  }
});
