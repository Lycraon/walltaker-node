import test from 'node:test';
import assert from 'node:assert/strict';
import { contentText, contentURL, contrast, decorativeDocument } from '../frontend/profile-appearance.js';
import { profileLinks } from '../src/templates/profile-formatting.js';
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
test('every authored anchor is inert; image destinations become explicit trusted links', () => {
  const source =
    '<a href="https://elsewhere.test/page" style="position:fixed;inset:0;opacity:0"><img src="https://images.test/a.png"></a><a href="https://images.test/a.png"><img src="https://images.test/a.png"></a><a href="/browse">Browse</a>';
  const result = profileLinks(source, 'https://walltaker.test');
  assert.equal(result.links.length, 3);
  assert.equal(result.links[0].label, 'Image link');
  assert.equal(result.links[0].destination, 'elsewhere.test');
  assert.equal(result.links[1].label, 'View image');
  assert.equal(result.links[2].href, 'https://walltaker.test/browse');
  assert.doesNotMatch(result.source, /href=|target=/);
  assert.ok(source.includes('href='), 'stored source is untouched');
});
test('theme colours have measurable contrast; transparent values cannot pass', () => {
  assert.equal(contrast('rgb(255, 255, 255)', 'rgb(0, 0, 0)'), 21);
  assert.equal(contrast('rgba(255, 255, 255, 0)', 'rgb(0, 0, 0)'), 0);
  assert.equal(contrast('rgb(0, 0, 0)', 'rgb(0, 0, 0)'), 1);
});
