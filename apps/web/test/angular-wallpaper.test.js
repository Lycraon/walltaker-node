import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { addWallpaperRoutes } from '../src/wallpaper-routes.js';
import { HttpError } from '../src/errors.js';
import { renderPage } from '../src/pages.js';

const headers = { accept: 'application/json', 'x-walltaker-view': 'wallpaper' };
const post = {
  id: 999,
  file: { url: 'https://static1.e621.net/data/aa/bb/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg' },
  preview: {
    url: 'https://static1.e621.net/data/preview/aa/bb/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg',
    width: 150,
    height: 150,
  },
  tags: { general: ['cat'] },
  rating: 's',
  description: 'Changed wallpaper',
};
const form = (fields, extra = headers) => ({
  method: 'POST',
  headers: { ...extra, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: 'valid', ...fields }),
});
async function fixture(t, config = {}) {
  const owner = {
    id: 7,
    username: 'Alice',
    mascot: 'ki',
    set_count: 0,
    api_key: 'PRIVATE-KEY',
    password_digest: 'PRIVATE-PASSWORD',
  };
  const state = {
    owner,
    viewer: owner,
    link: {
      id: 12,
      user_id: 7,
      never_expires: true,
      min_score: 0,
      terms: 'Original terms',
      blacklist: 'gore',
      theme: '',
      post_url: post.file.url,
      post_thumbnail_url: post.preview.url,
      post_description: 'Caption <b>with formatting</b>\nSecond line',
      last_ping: new Date().toISOString(),
    },
    latest: { id: 1, link_id: 12, set_by_id: 8, created_at: new Date(Date.now() - 86400000).toISOString() },
    abilities: [],
    comments: [],
    sent: [],
    calls: [],
    viewers: [],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: true }],
  };
  const graph = () => ({
    users: [owner, { id: 8, username: 'Bob' }, { id: 9, username: 'Owner' }],
    links: [state.link, ...(state.otherLink ? [state.otherLink] : [])],
    abilities: state.abilities,
    memberships: state.kinks.map((k, index) => ({ id: index + 1, user_id: 7, kink_id: k.id, is_starred: true })),
    kinks: state.kinks,
    past_links: [state.latest],
    viewer_users: state.viewers,
    leashes: state.leash ? [state.leash] : [],
    connected: [],
    clients: [],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'context') return { user: state.viewer, csrf_token: 'valid', graph: graph(), flags: {} };
      if (op === 'authorize') return state.surrendered ? { redirect: '/surrender' } : { allowed: true };
      if (op === 'link') {
        if (state.forbidden) throw new HttpError(404, 'This link is not available.');
        if (['destroy', 'edit'].includes(input.purpose) && state.viewer?.id !== 7)
          throw new HttpError(403, 'Not your link.');
        const link = graph().links.find(
          (link) => String(link.id) === input.identifier.replace(/\.json$/, ''),
        );
        if (!link) throw new HttpError(404, 'Missing link.');
        return { link_id: link.id, graph: graph(), has_friendship: true };
      }
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'user') return { user_id: 8, graph: graph() };
      if (op === 'sent-posts') return { post_ids: state.viewer ? state.sent : [] };
    }
    if (group === 'activity') return { visit: { id: 1 }, ban: !!state.banned };
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'comments') return { comments: state.comments };
      if (op === 'comment-create') {
        if (input.content === 'invalid') throw new HttpError(422, 'Comment rejected.');
        state.comments.push({
          id: state.comments.length + 1,
          user_id: state.viewer.id,
          content: input.content,
        });
        return {};
      }
    }
    if (group === 'e621') {
      if (op === 'query') return { suffix: '-gore' };
      if (op === 'search_page') {
        if (state.unavailable) throw new HttpError(503, 'Unavailable');
        return {
          posts: input.tags === 'missing' ? [] : [post, ...(input.page === 1 ? state.extraPosts || [] : [])],
          page: input.page,
          totalPages: 3,
        };
      }
      if (op === 'select') {
        if (String(input.post_id) !== '999') throw new HttpError(422, 'Invalid post.');
        return post;
      }
    }
    if (group === 'wallpaper') {
      if (op === 'update') {
        state.link = {
          ...state.link,
          post_url: input.post_url,
          post_thumbnail_url: input.post_thumbnail_url,
          post_description: input.post_description,
          e621_post_id: input.post_id,
          set_by_id: input.set_by_id,
        };
        state.latest = {
          ...state.latest,
          id: state.latest.id + 1,
          created_at: new Date().toISOString(),
          set_by_id: input.set_by_id,
        };
        if (state.viewer) state.sent.push(String(input.post_id));
        return {};
      }
      if (op === 'reaction') {
        if (input.owner_id !== state.link.user_id) throw new HttpError(403, 'Not your link.');
        Object.assign(state.link, { response_type: input.type, response_text: input.text });
        return {};
      }
    }
    if (group === 'links') {
      if (op === 'destroy') {
        state.deleted = true;
        return {};
      }
      if (op === 'toggle-ability') {
        if (state.viewer?.id !== state.leash?.master_id) throw new HttpError(403, 'Not the owner.');
        state.abilities = state.abilities.some((a) => a.ability === input.ability)
          ? []
          : [{ id: 1, link_id: 12, ability: input.ability }];
        return {};
      }
    }
    throw new Error(`Unexpected ${group}/${op}`);
  };
  const router = new Router();
  addWallpaperRoutes(router);
  for (const path of ['/', '/login', '/surrender'])
    router.add('GET', path, (ctx) => renderPage(ctx, { template: 'login' }));
  router.add('GET', '/api/users/:username.json', (ctx) =>
    ctx.send(200, JSON.stringify({ set_count: 0, online: false, flair: '' }), {
      'content-type': 'application/json',
    }),
  );
  const server = http.createServer(
    createApp(
      { baseUrl: 'http://localhost', secretKeyBase: 'angular-wallpaper', ...config },
      { router, backend, logger: { error() {} } },
    ),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const base = `http://localhost:${server.address().port}`;
  return { state, base, get: (path, options) => fetch(base + path, { redirect: 'manual', ...options }) };
}

test('wallpaper Angular projection preserves legacy APIs, frames and rollback and excludes private account data', async (t) => {
  const { state, get } = await fixture(t);
  state.link.terms = '"</walltaker-wallpaper><script>attack()</script><b>formatted</b>';
  const response = await get('/links/12'),
    html = await response.text();
  assert.match(html, /<walltaker-wallpaper data-turbo="false" data-state=/);
  assert.match(html, /wallpaper\.[a-f0-9]{20}\.js/);
  assert.doesNotMatch(html, /PRIVATE-|<script>attack/);
  const projected = await get('/links/12', { headers });
  assert.equal(projected.headers.get('cache-control'), 'no-store');
  assert.match(projected.headers.get('vary'), /X-Walltaker-View/);
  const model = await projected.json();
  assert.equal(model.kind, 'wallpaper');
  assert.equal(model.own, true);
  assert.doesNotMatch(JSON.stringify(model), /PRIVATE-|password_digest|"api_key"|"graph"|<script|onerror=/);
  assert.match(model.descriptionHtml, /<b>with formatting<\/b><br/);
  assert.ok(model.streams.every((s) => /--[a-f0-9]{64}$/.test(s.signedStream)));
  const api = await (await get('/links/12', { headers: { accept: 'application/json' } })).json();
  assert.equal(api.id, 12);
  assert.equal(api.kind, undefined);
  const frame = await (await get('/links/12', { headers: { 'turbo-frame': 'link_12' } })).text();
  assert.doesNotMatch(frame, /<walltaker-wallpaper|<!doctype/);
  const fallback = await fixture(t, { angularWallpaper: false });
  assert.doesNotMatch(await (await fallback.get('/links/12')).text(), /<walltaker-wallpaper/);
  state.viewer = null;
  const anonymous = await (await get('/links/12', { headers })).json();
  assert.equal(anonymous.own, false);
  assert.equal(anonymous.signedIn, false);
});

test('wallpaper JSON search, send, comments, reactions and deletion keep service policy and CSRF checks', async (t) => {
  const { state, get } = await fixture(t);
  let response = await get('/porn_search/search?link=12&tags=cat&sort=score&page_number=2', { headers });
  let data = await response.json();
  assert.equal(data.kind, 'wallpaper-search');
  assert.equal(data.page, 2);
  assert.equal(data.posts[0].width, 150);
  assert.match(state.calls.find((c) => c.op === 'search_page').input.tags, /cat order:score/);
  state.unavailable = true;
  response = await get('/porn_search/search?link=12&tags=cat', { headers });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).unavailable, true);
  state.unavailable = false;
  response = await get('/links/12', form({ _method: 'patch', 'link[post_id]': '0' }));
  assert.equal(response.status, 422);
  response = await get('/links/12', form({ _method: 'patch', 'link[post_id]': '999' }));
  data = await response.json();
  assert.equal(data.kind, 'wallpaper');
  assert.equal(data.sentPostId, '999');
  assert.equal(state.calls.find((c) => c.op === 'update').input.expected_policy.blacklist, 'gore');
  response = await get(
    '/links/12',
    form({ _method: 'patch', 'link[response_type]': 'horny', 'link[response_text]': 'Thanks!' }),
  );
  assert.equal((await response.json()).card.response.text, 'Thanks!');
  response = await get('/links/12/comments', form({ 'comment[content]': 'Hello' }));
  assert.equal((await response.json()).comments[0].text, 'Hello');
  response = await get('/links/12/comments', form({ 'comment[content]': 'invalid' }));
  assert.equal(response.status, 422);
  assert.equal((await response.json()).draft, 'invalid');
  const before = state.calls.filter((c) => c.op === 'update').length;
  assert.equal(
    (await get('/links/12', form({ authenticity_token: 'bad', _method: 'patch', 'link[post_id]': '999' })))
      .status,
    422,
  );
  assert.equal(state.calls.filter((c) => c.op === 'update').length, before);
  state.banned = true;
  assert.equal((await get('/porn_search/search?link=12', { headers })).status, 403);
  state.banned = false;
  state.abilities = [{ id: 1, link_id: 12, ability: 'is_master_only' }];
  state.leash = { pet_id: 7, master_id: 9 };
  assert.equal((await (await get('/links/12', { headers })).json()).canSelect, false);
  assert.equal((await get('/links/12', form({ _method: 'patch', 'link[post_id]': '999' }))).status, 403);
  state.viewer = { id: 9, username: 'Owner' };
  assert.equal((await (await get('/links/12', { headers })).json()).canSelect, true);
  state.viewer = state.owner;
  state.owner.quarantined = true;
  assert.equal((await get('/links/12/comments', form({ 'comment[content]': 'Blocked' }))).status, 403);
  state.owner.quarantined = false;
  state.forbidden = true;
  assert.equal((await get('/links/12', { headers })).status, 404);
  state.forbidden = false;
  response = await get('/links/12', form({ _method: 'delete' }));
  assert.deepEqual(await response.json(), { redirect: '/links' });
  assert.equal(state.deleted, true);
});

async function browserPage(t, fixture) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: process.env.WALLTAKER_TEST_BROWSER,
    headless: true,
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    localStorage.setItem('age', 'true');
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copiedLink = value;
        },
      },
    });
  });
  await page.route('**/*', (route) => {
    if (route.request().resourceType() === 'image')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>',
      });
    return new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort();
  });
  return page;
}

test(
  'Angular wallpaper preserves drafts, tag toggles, paging, confirmation, sending, comments, reactions and live updates',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const fixtureData = await fixture(t),
      { state, base } = fixtureData;
    state.extraPosts = Array.from({ length: 5 }, (_, i) => ({ ...post, id: 1000 + i }));
    const page = await browserPage(t, fixtureData),
      errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base + '/links/12');
    await page.locator('walltaker-wallpaper[data-angular-wallpaper=ready]').waitFor();
    await page.locator('#tags').waitFor();
    const preview = page.locator('walltaker-wallpaper-preview figure');
    const thumbnail = await preview.locator('img').getAttribute('src');
    await preview.locator('.embiggen-button-container button').click();
    await page.waitForFunction(() =>
      document.querySelector('walltaker-wallpaper-preview figure')?.classList.contains('embiggened'),
    );
    assert.notEqual(await preview.locator('img').getAttribute('src'), thumbnail);
    assert.equal(
      await page.locator('walltaker-wallpaper turbo-frame, walltaker-wallpaper [data-controller]').count(),
      0,
    );
    await page.evaluate(() => {
      window.wallpaperDocument = document;
    });
    const tag = page.locator('[data-search-kink]').first();
    await tag.click();
    await page.waitForFunction(
      () => document.querySelector('[data-search-kink]')?.getAttribute('aria-pressed') === 'true',
    );
    assert.deepEqual(
      await tag.evaluate((tag) => {
        const css = getComputedStyle(tag.closest('.kink'));
        return [css.outlineWidth, css.outlineOffset];
      }),
      ['3px', '4px'],
    );
    assert.equal(await page.locator('#tags').inputValue(), 'test_kink');
    await tag.click();
    await page.waitForFunction(() => document.querySelector('#tags').value === '');
    await page.locator('#tags').fill('TEST_KINK test_kink -test_kink test_kink_extra');
    await tag.click();
    await page.waitForFunction(() => document.querySelector('#tags').value === '-test_kink test_kink_extra');
    await page.getByRole('button', { name: 'Advanced Filters', exact: true }).click();
    await page.locator('[name=sort]').selectOption('score');
    await page.locator('#tags').fill('cat');
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.locator('[data-post-id="999"]').waitFor();
    const resultsHeight = (await page.locator('walltaker-e621-search').boundingBox()).height;
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await page.waitForFunction(
      () => document.querySelector('[aria-current=page]')?.textContent.trim() === '2',
    );
    assert.ok(
      (await page.locator('walltaker-e621-search').boundingBox()).height >= resultsHeight - 1,
      'Shorter pages must preserve the search height',
    );
    await page.locator('#tags').fill('unfinished draft');
    await page.reload();
    await page.locator('[data-post-id="999"]').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), 'unfinished draft');
    assert.equal(
      await page.getByRole('button', { name: 'Advanced Filters', exact: true }).getAttribute('aria-expanded'),
      'true',
    );
    state.latest.created_at = new Date().toISOString();
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="link_details_12"><template><p>Do not insert Turbo HTML</p></template></turbo-stream>',
      ),
    );
    await page.getByText('Wallpaper was just changed').waitFor();
    assert.equal(await page.getByText('Do not insert Turbo HTML').count(), 0);
    assert.equal(await page.locator('#tags').inputValue(), 'unfinished draft');
    await page.locator('[data-post-id="999"]').click();
    await page.getByRole('button', { name: 'Set Wallpaper', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    assert.equal(state.calls.filter((c) => c.op === 'update').length, 0);
    assert.ok(
      await page.locator('dialog[open]').evaluate((dialog) => {
        const rect = dialog.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
      }),
      'The confirmation must fit the mobile viewport',
    );
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Set Wallpaper', exact: true }).click();
    assert.ok(
      await page.locator('dialog[open]').evaluate((dialog) => {
        const rect = dialog.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
      }),
      'The confirmation must fit the desktop viewport',
    );
    await page.getByRole('button', { name: 'Yes, Use This Wallpaper', exact: true }).click();
    await page.locator('[data-post-id="999"] .e621-sent-badge').waitFor();
    assert.equal(state.calls.filter((c) => c.op === 'update').length, 1);
    state.unavailable = true;
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.getByText(/Search is temporarily unavailable/).waitFor();
    assert.equal(await page.locator('[data-post-id="999"]').count(), 1);
    state.unavailable = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('walltaker-e621-search [role=alert]'));
    await page.getByRole('button', { name: 'Toggle comments', exact: true }).click();
    await page.locator('#comment_content').fill('invalid');
    await page.locator('.new_comment_form input[type=submit]').click();
    await page.getByText('Comment rejected.').waitFor();
    assert.equal(await page.locator('#comment_content').inputValue(), 'invalid');
    await page.locator('#comment_content').fill('Hello');
    await page.locator('.new_comment_form input[type=submit]').click();
    await page.locator('#comment_1').waitFor();
    await page.keyboard.press('Escape');
    state.comments.push({ id: 2, user_id: 8, content: 'Live comment' });
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="prepend" target="link_comments"><template><p>Wrong comment HTML</p></template></turbo-stream>',
      ),
    );
    await page.waitForFunction(() => document.querySelector('.toggle-badge')?.textContent === '1');
    assert.equal(await page.getByText('Wrong comment HTML').count(), 0);
    await page.getByRole('button', { name: 'Toggle comments', exact: true }).click();
    assert.ok(await page.evaluate(() => document.querySelector('#comment_1').getBoundingClientRect().top < document.querySelector('#comment_2').getBoundingClientRect().top), 'New comments must appear below older comments');
    await page.keyboard.press('Escape');
    await page.locator('#link_response_text').fill('Thanks!');
    await page.locator('.set-post-response input[type=submit]').click();
    await page.locator('.link--response').getByText('Thanks!', { exact: false }).waitFor();
    await page.getByText('Copy', { exact: true }).click();
    assert.equal(await page.evaluate(() => window.copiedLink), 'http://localhost/links/12');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(state.deleted, undefined);
    await page.getByRole('button', { name: /Need help getting set up/ }).click();
    await page.getByRole('button', { name: /Install iOS Widget/ }).click();
    await page.locator('dialog[open]').getByRole('heading', { name: 'iOS Widget Installation' }).waitFor();
    assert.match(await page.locator('dialog[open] a').last().getAttribute('href'), /^widget:\/\/add_widget/);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.locator('[data-post-id]').first().waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-post-id]').count(), 0);
    await page.locator('#tags').fill('shared search');
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.locator('[data-post-id="999"]').waitFor();
    await page.locator('#tags').fill('unfinished cross-link draft');
    state.otherLink = {
      ...state.link,
      id: 13,
      user_id: 8,
      blacklist: 'different_policy',
      theme: 'different_theme',
      e621_post_id: null,
      set_by_id: null,
    };
    await page.goto(base + '/links/13');
    await page.locator('[data-post-id="999"]').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), 'unfinished cross-link draft');
    assert.equal(
      state.calls.findLast((call) => call.op === 'search_page').input.policy.blacklist,
      'different_policy',
    );
    assert.equal(state.calls.findLast((call) => call.op === 'sent-posts').input.link_id, 13);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  },
);

test(
  'Angular wallpaper matches the existing page layout in both themes at desktop and mobile sizes',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const fixtures = [await fixture(t, { angularWallpaper: false }), await fixture(t)];
    const pages = [await browserPage(t, fixtures[0]), await browserPage(t, fixtures[1])];
    const folder = '/tmp/walltaker-angular-wallpaper-parity';
    await mkdir(folder, { recursive: true });
    const selectors = [
      '.task-tools',
      '.task-tools .right > a',
      '.task-tools .right > button',
      '.link',
      '.link--terms',
      '.set-post-response',
      '.client-configs__wrapper',
      '.client-configs__wrapper > .accent-block__charm--accordion-header',
      '.client-configs',
      '.client-configs > a',
      '.client-configs > .as-link',
      'h2.one-line',
      '.background-sample',
      '.embiggen-button-container',
      'figcaption.link--description',
      '.tabs',
      '.tabs__charm',
      '.tabs__labels',
      '.tabs__labels button',
      '#tags',
      '.e621-search-submit',
      '.e621-advanced-filters',
      '.kinks .kink',
      '.viewing-users__users',
      'footer',
    ];
    const differences = [],
      snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark']) {
        for (const scenario of ['owner', 'owner-setup', 'visitor', 'anonymous', 'restricted']) {
          const pair = [];
          for (let i = 0; i < pages.length; i++) {
            const page = pages[i],
              { state, base } = fixtures[i];
            state.viewer =
              scenario === 'anonymous'
                ? null
                : scenario === 'visitor'
                  ? { id: 8, username: 'Bob' }
                  : state.owner;
            state.abilities =
              scenario === 'restricted' ? [{ id: 1, link_id: 12, ability: 'is_master_only' }] : [];
            state.leash = scenario === 'restricted' ? { pet_id: 7, master_id: 9 } : null;
            state.latest.created_at = '2020-01-01T12:00:00Z';
        state.kinks = [{ id: 21, name: 'test_kink', works_on_e621: true }, { id: 22, name: 'another_kink', works_on_e621: false }, { id: 23, name: 'longer_interest_name', works_on_e621: true }];
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(base + '/links/12', { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
            if (i) await page.locator('walltaker-wallpaper[data-angular-wallpaper=ready]').waitFor();
        if (scenario !== 'restricted') {
          await page.locator('#tags').waitFor();
          assert.equal(await page.locator('#pornsearch .kink').count(), 3);
        }
            if (scenario === 'owner-setup') {
              await page.locator('.client-configs__wrapper > .accent-block__charm--accordion-header').click();
              await page.locator('.client-configs > a').waitFor({ state: 'visible' });
            }
            await page.evaluate(async (theme) => {
              document.documentElement.classList.remove('force-light', 'force-dark');
              document.documentElement.classList.add('force-' + theme);
              document.activeElement?.blur();
              await document.fonts.ready;
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            }, theme);
            const snapshot = await page.evaluate((selectors) => {
              const origin = document.querySelector('main').getBoundingClientRect();
              return Object.fromEntries(
                selectors.map((selector) => [
                  selector,
                  [...document.querySelectorAll(selector)]
                    .filter((e) => e.getClientRects().length)
                    .map((element) => {
                      const rect = element.getBoundingClientRect(),
                        css = getComputedStyle(element);
                      return {
                        x: rect.x - origin.x,
                        y: rect.y - origin.y,
                        width: rect.width,
                        height: rect.height,
                        color: css.color,
                        background: css.backgroundColor,
                        padding: css.padding,
                        fontSize: css.fontSize,
                      };
                    }),
                ]),
              );
            }, selectors);
            pair.push(snapshot);
            snapshots.push({ scenario, width, theme, renderer: i ? 'angular' : 'legacy', snapshot });
            await page.screenshot({
              path: `${folder}/${scenario}-${width}-${theme}-${i ? 'angular' : 'legacy'}.png`,
              fullPage: true,
            });
            if (i)
              assert.ok(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                `${scenario} must fit the viewport`,
              );
          }
          for (const selector of selectors) {
            const [reference, actual] = pair.map((p) => p[selector]);
            if (reference.length !== actual.length) {
              differences.push(
                `${scenario}/${width}/${theme} ${selector}: count ${reference.length} != ${actual.length}`,
              );
              continue;
            }
            reference.forEach((expected, index) => {
              for (const [key, value] of Object.entries(expected)) {
                const got = actual[index][key];
                if (typeof value === 'number' ? Math.abs(value - got) > 1 : value !== got)
                  differences.push(
                    `${scenario}/${width}/${theme} ${selector}[${index}].${key}: ${value} != ${got}`,
                  );
              }
            });
          }
        }
      }
    await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
    await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
    assert.deepEqual(differences.slice(0, 50), [], `All differences: ${folder}/differences.json`);
  },
);
