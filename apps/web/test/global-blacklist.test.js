import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { parseDocument, DomUtils } from 'htmlparser2';
import {
  blacklistRules,
  mediaMetadata,
  matchesBlacklist,
  normalizeBlacklist,
  effectiveBlacklist,
} from '../../shared/e621-blacklist.mjs';
import { protectedMedia } from '../src/templates/global-media.js';
import { card, details } from '../src/templates/wallpaper.js';
import { html, empty, json } from '../src/templates/html.js';
import { Router } from '../src/router.js';
import { createApp } from '../src/app.js';
import { nativeAssets, assetUrl } from '../src/native-assets.js';
import { linkPolicy } from '../src/wallpaper-routes.js';

const rules = blacklistRules('old_alias bad_* rating:q type:webm', ['blocked_tag']);
const record = (id, tags = 'blocked_tag rating:e') => ({
  id,
  e621_post_id: id,
  link_id: 4,
  user_id: 2,
  post_url: `/media/${id}.png`,
  post_thumbnail_url: `/media/${id}.png`,
  tags,
  created_at: new Date().toISOString(),
});
const view = (policy, post) => ({
  globalBlacklist: policy,
  user: { id: 1 },
  users: new Map([
    [
      '2',
      { id: 2, username: 'Bob' },
    ],
  ]),
  graph: { past_links: [post] },
  stream: () => empty,
  globalStream: () => '',
  media: (url) => url,
  csrf: 'valid',
  baseUrl: 'http://localhost',
});
const link = (post) => ({
  ...post,
  id: 4,
  user_id: 2,
  never_expires: true,
  post_description: 'Wallpaper details',
  blacklist: '',
});
const activeMarkup = (markup) => {
  const tree = parseDocument(String(markup));
  for (const node of DomUtils.findAll((node) => node.name === 'template', tree.children)) DomUtils.removeElement(node);
  return DomUtils.getOuterHTML(tree);
};

test('global rules share normalization, alias, wildcard, rating and file-type matching', () => {
  assert.equal(linkPolicy({ link: { id: '2', blacklist: 'local_tag' },
    graph: { links: [{ id: '2', effective_blacklist: 'local_tag global_tag' }] } }).blacklist, 'local_tag global_tag');
  assert.equal(normalizeBlacklist(' -FOO foo\nBar '), 'foo bar');
  assert.equal(effectiveBlacklist('local', 'GLOBAL'), 'local global');
  assert.equal(effectiveBlacklist(null, ''), null);
  for (const post of [
    record(1),
    record(2, 'bad_tag'),
    { ...record(3, 'fine'), rating: 'q' },
    { ...record(4, 'fine'), post_url: '/media/4.webm' },
  ])
    assert.equal(matchesBlacklist(rules, mediaMetadata(post)), true);
  assert.equal(matchesBlacklist(rules, mediaMetadata(record(5, 'fine_tag rating:s'))), false);
});

test('server rendering removes card media, keeps preview links and makes detail originals inert until reveal', () => {
  const post = record(101),
    v = view(rules, post);
  assert.doesNotMatch(activeMarkup(card(v, link(post))), /<img|link--backdrop/);
  const preview = html`<a href="/users/Bob">${protectedMedia(v, post, html`<img src="/media/101.png">`, 'preview')}</a>`;
  assert.match(activeMarkup(preview), /href="\/users\/Bob"/);
  assert.match(activeMarkup(preview), /Blacklisted/);
  assert.doesNotMatch(activeMarkup(preview), /<img/);
  const output = details(v, link(post));
  assert.match(activeMarkup(output), /This media contains one or more of your global blacklist tags/);
  assert.match(activeMarkup(output), /Reveal media/);
  assert.doesNotMatch(activeMarkup(output), /<img|Wallpaper details/);
  assert.match(String(output), /<template data-global-media-original><figure/);
  assert.match(activeMarkup(details(view(null, post), link(post))), /<img/);
});

test('missing historical tags and unavailable alias matching remain revealable without loading unchecked media', () => {
  const post = record(101, '');
  for (const policy of [
    rules,
    { unavailable: true },
  ]) {
    const markup = activeMarkup(details(view(policy, post), link(post)));
    assert.doesNotMatch(markup, /<img/);
    assert.match(markup, /could not be checked/);
    assert.match(markup, /Reveal media/);
  }
});

test(
  'browser filtering covers initial pages, shared live updates, independent viewers and per-post reveal',
  { skip: !process.env.WALLTAKER_TEST_BROWSER, timeout: 30000 },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { assets } = await nativeAssets();
    const router = new Router(),
      requests = [];
    const first = record(101),
      next = record(102);
    const fragments = (post) => {
      const v = view(null, post);
      v.sharedBroadcast = true;
      return String(html`<turbo-stream action="replace" target="link_4"><template>${card(v, link(post))}</template></turbo-stream>
        <turbo-stream action="replace" target="link_details_4"><template>${details(v, link(post))}</template></turbo-stream>
        <turbo-stream action="update" target="recent"><template><a href="/users/Bob">${protectedMedia(v, post, html`<img src="${post.post_url}">`, 'preview')}</a></template></turbo-stream>`);
    };
    router.add(
      'GET',
      '/blacklist-test',
      (ctx) => {
        const policy = ctx.query.filtered === '1' ? rules : null,
          v = view(policy, first);
        ctx.send(
          200,
          String(html`<!doctype html><html><head><meta name="csp-nonce" content="${ctx.cspNonce}">
        <meta name="walltaker-global-blacklist" content="${json(policy)}">
        <script nonce="${ctx.cspNonce}" type="module" src="${assetUrl(assets, 'application.js')}"></script></head><body>
        ${card(v, link(first))}${details(v, link(first))}<div id="recent"><a href="/users/Bob">${protectedMedia(v, first, html`<img src="${first.post_url}">`, 'preview')}</a></div>
        <a id="navigate" href="/blacklist-test?filtered=1">Next page</a></body></html>`),
          { 'content-type': 'text/html' },
        );
      },
      { public: true },
    );
    const handler = createApp(
      { baseUrl: 'http://localhost', secretKeyBase: 'global-tests', backendUrl: 'http://localhost' },
      { router },
    );
    const server = http.createServer((req, res) => {
      if (req.url.startsWith('/media/')) {
        requests.push(req.url);
        res.writeHead(200, { 'content-type': 'image/png' });
        return res.end(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lxsAAAAASUVORK5CYII=',
            'base64',
          ),
        );
      }
      return handler(req, res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(async () => {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    });
    const context = await browser.newContext(),
      filtered = await context.newPage(),
      unfiltered = await context.newPage();
    const errors = [];
    const filteredRequests = [];
    filtered.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/media/')) filteredRequests.push(new URL(request.url()).pathname);
    });
    for (const page of [
      filtered,
      unfiltered,
    ])
      page.on('pageerror', (error) => errors.push(error.message));
    const base = `http://127.0.0.1:${server.address().port}`;
    await filtered.goto(base + '/blacklist-test?filtered=1');
    await filtered.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    assert.equal(await filtered.locator('#link_4 img, #link_details_4 img, #recent img').count(), 0);
    assert.deepEqual(requests, [], 'blocked initial media must not be fetched');
    assert.equal(
      await filtered
        .locator('#recent a')
        .textContent()
        .then((text) => text.trim()),
      'Blacklisted',
    );
    await unfiltered.goto(base + '/blacklist-test');
    await unfiltered.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    assert.equal(await unfiltered.locator('#link_4 img, #link_details_4 img, #recent img').count(), 3);
    await filtered.getByRole('button', { name: 'Reveal media', exact: true }).click();
    await filtered.locator('#link_details_4 img').waitFor();
    await filtered.locator('#link_details_4 [data-action="click->embiggen-toggle#toggle"]').click();
    await filtered.waitForFunction(() => document.querySelector('#link_details_4 figure').classList.contains('embiggened'));
    await filtered.evaluate((markup) => window.Turbo.renderStreamMessage(markup), fragments(first));
    await filtered.locator('#link_details_4 img').waitFor();
    const markup = fragments(next);
    await Promise.all(
      [
        filtered,
        unfiltered,
      ].map((page) => page.evaluate((markup) => window.Turbo.renderStreamMessage(markup), markup)),
    );
    await filtered.getByRole('button', { name: 'Reveal media', exact: true }).waitFor();
    assert.equal(await filtered.locator('#link_4 img, #link_details_4 img, #recent img').count(), 0);
    assert.equal(
      filteredRequests.includes('/media/102.png'),
      false,
      'blocked live replacements must not fetch new media',
    );
    await unfiltered.waitForFunction(
      () => document.querySelector('#link_details_4 img')?.getAttribute('src') === '/media/102.png',
    );
    assert.equal(await filtered.locator('#recent a').getAttribute('href'), '/users/Bob');
    await filtered.getByRole('button', { name: 'Reveal media', exact: true }).click();
    await filtered.locator('#link_details_4 img').waitFor();
    await filtered.click('#navigate');
    await filtered.getByRole('button', { name: 'Reveal media', exact: true }).waitFor();
    assert.equal(await filtered.locator('#link_details_4 img').count(), 0, 'navigation clears per-page reveals');
    assert.deepEqual(errors, []);
  },
);
