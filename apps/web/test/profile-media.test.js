import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, DomUtils } from 'htmlparser2';
import { profileMedia } from '../src/profile-media.js';
import { sanitizeProfileHTML } from '../src/profile-content.js';
import { createTokenIssuer, createTokenResolver } from '../../e621-media/src/token.js';

const image = 'https://static1.e621.net/data/sample/ab/cd/abcdef0123456789abcdef0123456789.jpg';
const video = image.replace('/sample/', '/').replace('.jpg', '.webm');
const issue = createTokenIssuer('profile-media-tests', { allowThumbnails: true });
const resolve = createTokenResolver('profile-media-tests');
const media = source => {
  const token = issue(source);
  return token ? '/e621-media?token=' + encodeURIComponent(token) : source;
};
const original = path => resolve(new URL(path, 'https://example.test').searchParams.get('token'))?.href;

test('signed proxy URLs replace profile images, video sources, posters and CSS URLs at render time', () => {
  const source = `<img src="${image}"><video src="${video}" poster="${image}"><source src="${video}"></video>
    <div style="background-image:url('${image}')"></div><style>.bio{content:url(${image})}</style><a href="${image}">Original link</a>`;
  const css = `.cover{background:/* media */url( "${image}" )} .caption::after{content:"${image}"}`;
  const rendered = profileMedia(sanitizeProfileHTML(source, { isolated: true }), css, media);
  const doc = parseDocument(rendered.source);
  for (const node of DomUtils.findAll(node => ['img','video','source'].includes(node.name), doc.children)) {
    assert.equal(original(node.attribs.src), node.name === 'img' ? image : video);
    if (node.name === 'video') assert.equal(original(node.attribs.poster), image);
  }
  const div = DomUtils.findOne(node => node.name === 'div', doc.children);
  assert.ok(div.attribs.style.includes('/e621-media?token='));
  assert.ok(DomUtils.findOne(node => node.name === 'style', doc.children).children[0].data.includes('/e621-media?token='));
  assert.ok(rendered.css.includes('/e621-media?token='));
  assert.ok(rendered.css.includes(`content:"${image}"`), 'literal CSS text is preserved');
  assert.equal(DomUtils.findOne(node => node.name === 'a', doc.children).attribs.href, image);
  assert.ok(source.includes(image) && css.includes(image), 'stored inputs are unchanged');
});

test('profile proxy rewrites cannot turn arbitrary hosts, paths or actions into signed resources', () => {
  const urls = [
    'http://127.0.0.1/private', '/logout',
    image.replace('static1.e621.net','static1.e621.net.evil.test'),
    image + '?redirect=http://127.0.0.1', image.replace('.jpg','.svg'),
    image.replace('/sample/', '/sample/../'),
  ];
  for (const url of urls) {
    assert.equal(media(url), url);
    const rendered = profileMedia(`<img src="${url}">`, `.x{background:url("${url}")}`, media);
    assert.ok(!rendered.source.includes('/e621-media?token='));
    assert.ok(!rendered.css.includes('/e621-media?token='));
  }
});

test('commented-out images stay inactive and videos cannot opt into upstream credentials', () => {
  const safe = sanitizeProfileHTML(`<!-- <img src="${image}"> --><video autoplay crossorigin="use-credentials" onload="alert(1)"><source src="${video}"></video>`, { isolated: true });
  const rendered = profileMedia(safe, '', media);
  const doc = parseDocument(rendered.source);
  assert.equal(DomUtils.findAll(node => node.name === 'img',doc.children).length,0);
  const attrs = DomUtils.findOne(node => node.name === 'video',doc.children).attribs;
  assert.equal(attrs.crossorigin,'anonymous');
  assert.ok(Object.hasOwn(attrs,'muted'));
  assert.equal(attrs.onload,undefined);
});
