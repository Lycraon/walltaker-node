import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseDocument } from 'htmlparser2';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { addWallpaperRoutes } from '../src/wallpaper-routes.js';
import { addProfileRoutes } from '../src/profile-routes.js';
import { renderPage } from '../src/pages.js';
import { HttpError } from '../src/errors.js';

async function fixture(t, options = {}) {
  const state = {
    anonymous: false,
    unavailable: false,
    calls: [],
    user: {
      id: 7,
      username: 'Alice',
      mascot: 'ki',
      api_key: 'PRIVATE-API-KEY',
      password_digest: 'PRIVATE-PASSWORD',
    },
    link: {
      id: 12,
      user_id: 7,
      never_expires: true,
      terms: 'Original terms',
      blacklist: 'gore feet',
      friends_only: false,
      min_score: 0,
      last_ping: new Date().toISOString(),
    },
  };
  const graph = () => ({
    users: [state.user],
    links: [state.link, ...(state.extraLinks || [])],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: true }],
    memberships: [{ user_id: 7, kink_id: 21, is_starred: true }],
    profiles: [],
    abilities: state.abilities || [],
    connected: state.connected || [],
    past_links: [],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser' && op === 'context')
      return { user: state.anonymous ? null : state.user, graph: graph(), csrf_token: 'valid', flags: {} };
    if (group === 'browser' && op === 'hydrate') return { graph: graph() };
    if (group === 'browser' && op === 'authorize') return { allowed: true };
    if (group === 'discovery') {
      if (state.unavailable) throw new HttpError(503, 'Unavailable');
      const page = Math.max(1, Number(input.page) || 1);
      const links =
        input.query === 'missing' || state.emptyDiscovery
          ? []
          : [state.link, ...(state.extraLinks || [])].map((link) => ({
              ...link,
              id: page === 1 ? link.id : link.id + 1,
            }));
      return {
        links,
        new_user_links:
          op === 'browse' && !state.emptyDiscovery
            ? [state.link, ...(state.extraLinks || [])].slice(0, 2)
            : [],
        graph: graph(),
        query: input.query || '',
        only_online: input.only_online === '1',
        page,
        total: links.length ? 6 : 0,
        has_next: links.length > 0 && page === 1,
      };
    }
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'community-interests')
        return {
          count: input.query === 'missing' ? 0 : 6,
          page: Number(input.page) || 1,
          kinks: input.query === 'missing' ? [] : [{ id: 21, name: 'test_kink' }],
          previews: { 21: { count: 2, users: 1, links: [state.link, ...(state.extraLinks || [])] } },
        };
      if (op === 'community-links')
        return {
          count: 26,
          page: Number(input.page) || 1,
          kink: { id: 21, name: 'test_kink' },
          links: [state.link, ...(state.extraLinks || [])],
        };
    }
    throw new Error(`Unexpected ${group}/${op}`);
  };
  const router = new Router();
  addWallpaperRoutes(router);
  addProfileRoutes(router);
  router.add('GET', '/', (ctx) => renderPage(ctx, { template: 'login' }));
  const server = http.createServer(
    createApp(
      { baseUrl: 'http://localhost', secretKeyBase: 'discovery-test', angularShell: false, ...options },
      { router, backend },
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
const json = { headers: { accept: 'application/json' } };

test('discovery pages mount Angular with escaped initial data and preserve legacy fragments and rollback', async (t) => {
  const { state, get } = await fixture(t);
  state.link.terms = 'Text "</walltaker-discovery><script>attack()</script> & <b>formatted</b>';
  for (const path of [
    '/browse',
    '/search',
    '/search/index',
    '/search?q=cat',
    '/search/query?q=cat',
    '/search/results?q=cat',
    '/link_lists',
    '/link_lists/21',
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    const body = await response.text();
    assert.match(body, /<walltaker-discovery data-turbo="false" data-state=/, path);
    assert.match(body, /discovery\.[a-f0-9]{20}\.js/, path);
    assert.match(body, /turbo-visit-control" content="reload/);
    assert.doesNotMatch(body, /<script>attack|PRIVATE-API-KEY|PRIVATE-PASSWORD/);
    const document = parseDocument(body);
    const find = (nodes) =>
      nodes.flatMap((node) => (node.name === 'walltaker-discovery' ? [node] : find(node.children || [])));
    const root = find(document.children)[0];
    assert.equal(
      JSON.parse(root.attribs['data-state']).kind,
      path.startsWith('/link_lists/')
        ? 'interest'
        : path === '/link_lists'
          ? 'interests'
          : path === '/browse'
            ? 'browse'
            : 'search',
    );
  }
  const frame = await get('/search/query?q=cat', { headers: { 'turbo-frame': 'link_search_results' } });
  assert.doesNotMatch(await frame.text(), /<walltaker-discovery|<!doctype/);
  const rollback = await fixture(t, { angularDiscovery: false });
  assert.doesNotMatch(
    await (await rollback.get('/browse')).text(),
    /<walltaker-discovery|discovery\.[a-f0-9]{20}\.js/,
  );
  assert.doesNotMatch(await (await get('/')).text(), /discovery\.[a-f0-9]{20}\.js/);
});

test('discovery JSON preserves filters, pagination and safe card fields without exposing account graphs', async (t) => {
  const { state, get } = await fixture(t);
  state.link.terms =
    '<p style="color: red" onclick="attack()">Hello</p><script>attack()</script><img src=x onerror=attack()><a href="javascript:attack()">bad</a>';
  state.link.post_thumbnail_url = 'javascript:attack()';
  const response = await get('/search/query?q=cat&only_online=1&page=2', json);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('vary'), /Accept/);
  const model = await response.json();
  assert.deepEqual(
    [model.kind, model.query, model.onlyOnline, model.page, model.total, model.hasNext],
    ['search', 'cat', true, 2, 6, false],
  );
  assert.deepEqual(state.calls.find((c) => c.op === 'search').input, {
    query: 'cat',
    only_online: '1',
    page: '2',
  });
  assert.match(model.cards[0].termsHtml, /color:red/);
  assert.doesNotMatch(
    JSON.stringify(model),
    /PRIVATE-|password_digest|api_key|javascript:|<script|onerror|onclick|csrf_token|"graph"/,
  );
  assert.match(model.cards[0].signedStream, /--[a-f0-9]{64}$/);
  assert.deepEqual(model.cards[0].blacklist, ['gore', 'feet']);
  const missing = await (await get('/search/query?q=missing', json)).json();
  assert.equal(missing.total, 0);
  assert.deepEqual(missing.cards, []);
  const initial = await (await get('/search?only_online=1', json)).json();
  assert.equal(initial.searched, false);
  assert.equal(initial.onlyOnline, true);
  const community = await (await get('/link_lists?q=cat&filter=mine&page=2', json)).json();
  assert.deepEqual(
    [community.kind, community.mine, community.query, community.page],
    ['interests', true, 'cat', 2],
  );
  assert.equal(community.groups[0].cards[0].id, '12');
  const links = await (await get('/link_lists/21?page=2', json)).json();
  assert.deepEqual([links.kind, links.page, links.total], ['interest', 2, 26]);
  state.anonymous = true;
  assert.equal((await get('/link_lists?filter=mine', json)).status, 302);
  const publicModel = await (await get('/browse', json)).json();
  assert.equal(publicModel.signedIn, false);
  state.unavailable = true;
  assert.equal((await get('/search/query?q=cat', json)).status, 503);
});

test(
  'Angular discovery supports navigation, live updates, failures and legacy boundaries in a browser',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, base } = await fixture(t);
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('https://**/*', (route) => route.abort());
    const ready = () => page.locator('walltaker-discovery[data-angular-discovery="ready"]').waitFor();
    await page.goto(base + '/search');
    await ready();
    await page.evaluate(() => {
      window.discoveryDocument = document;
    });
    await page.locator('#q').fill('cat');
    await page.locator('input[name="only_online"]').check();
    await page.locator('input[type="submit"]').click();
    await page.waitForURL('**/search/query?q=cat&only_online=1');
    await page.locator('walltaker-link-card').waitFor();
    assert.equal(await page.locator('walltaker-link-card .link--terms').innerText(), 'Original terms');
    assert.equal(await page.evaluate(() => document === window.discoveryDocument), true);
    await page.locator('.linksearch_results__buttons a').last().click();
    await page.waitForURL('**/search/query?q=cat&only_online=1&page=2');
    assert.equal(await page.locator('walltaker-link-card').getAttribute('id'), 'link_13');
    await page.goBack();
    await page.locator('#link_12').waitFor();
    await page.reload();
    await ready();
    assert.equal(await page.locator('#q').inputValue(), 'cat');
    assert.equal(await page.locator('input[name="only_online"]').isChecked(), true);
    state.link.terms = 'Live updated terms';
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="link_12"><template><p>Turbo must not replace Angular</p></template></turbo-stream>',
      ),
    );
    await page.waitForFunction(() =>
      document.querySelector('walltaker-link-card .link--terms')?.textContent.includes('Live updated terms'),
    );
    assert.equal(await page.locator('text=Turbo must not replace Angular').count(), 0);
    state.unavailable = true;
    await page.locator('#q').fill('another');
    await page.locator('input[type="submit"]').click();
    await page.locator('walltaker-discovery [role="alert"]').waitFor();
    state.unavailable = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForURL('**/search/query?q=another&only_online=1');
    await page.locator('#q').fill('missing');
    await page.locator('input[type="submit"]').click();
    await page.waitForFunction(
      () => document.querySelector('.search-heading')?.textContent.trim() === 'Found 0 results',
    );
    assert.equal(await page.locator('walltaker-link-card').count(), 0);
    let releaseSlow;
    let startedSlow;
    let finishedSlow;
    const slowGate = new Promise((resolve) => {
      releaseSlow = resolve;
    });
    const slowStarted = new Promise((resolve) => {
      startedSlow = resolve;
    });
    const slowFinished = new Promise((resolve) => {
      finishedSlow = resolve;
    });
    await page.route('**/search/query?**', async (route) => {
      if (new URL(route.request().url()).searchParams.get('q') === 'slow') {
        startedSlow();
        await slowGate;
        try {
          await route.continue();
        } finally {
          finishedSlow();
        }
      } else await route.continue();
    });
    await page.locator('#q').fill('slow');
    const headingBeforeLoad = await page.locator('.woogle').boundingBox();
    await page.locator('input[type="submit"]').click();
    await slowStarted;
    assert.equal(
      (await page.locator('.woogle').boundingBox()).y,
      headingBeforeLoad.y,
      'Loading must not move the page content',
    );
    await page.locator('#q').fill('latest');
    await page.locator('input[type="submit"]').click();
    await page.waitForURL('**/search/query?q=latest&only_online=1');
    releaseSlow();
    await slowFinished;
    assert.equal(await page.locator('#q').inputValue(), 'latest');
    assert.match(page.url(), /q=latest/);
    await page.unroute('**/search/query?**');
    await page.getByRole('link', { name: 'Back to browse' }).click();
    await page.waitForURL('**/browse');
    await page.locator('#new-user-links walltaker-link-card').waitFor();
    await page.getByRole('button', { name: 'By Kinks' }).click();
    await page.waitForURL('**/link_lists');
    await page.getByRole('button', { name: 'Just my kinks' }).click();
    await page.waitForURL('**/link_lists?q=&filter=mine');
    await page.locator('#q').fill('test');
    await page.locator('#q').press('Enter');
    await page.waitForURL('**/link_lists?q=test&filter=mine');
    await page.getByRole('link', { name: 'See more test_kink links' }).click();
    await page.waitForURL('**/link_lists/21');
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await page.waitForURL('**/link_lists/21?page=2');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await page.screenshot({ path: '/tmp/walltaker-angular-mobile.png', fullPage: true });
    await page.locator('header h1 a').click();
    await page.waitForURL(base + '/');
    assert.equal(await page.locator('walltaker-discovery').count(), 0);
    await page.locator('header a[href="/browse"]').click();
    await page.waitForURL(base + '/browse');
    await ready();
    assert.equal(await page.locator('#links walltaker-link-card').count(), 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'Angular discovery matches the existing page layout in both themes and at desktop/mobile widths',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { mkdir, writeFile } = await import('node:fs/promises');
    const folder = '/tmp/walltaker-angular-parity';
    await mkdir(folder, { recursive: true });
    const fixtures = [await fixture(t, { angularDiscovery: false }), await fixture(t)];
    for (const { state } of fixtures) {
      state.link.terms = '<p><b>Main screen</b></p><p>Use landscape pictures.<br>A second line.</p>';
      state.link.theme = 'landscape';
      state.link.min_score = 18;
      state.extraLinks = [
        {
          ...state.link,
          id: 14,
          terms: 'Second screen',
          theme: '',
          min_score: 0,
          response_type: 'ok',
          response_text: 'Thank you!',
          blacklist: 'gore feet text logo monochrome',
        },
        { ...state.link, id: 15, terms: 'Third screen', theme: '', min_score: 0 },
      ];
      state.abilities = [
        { link_id: 12, ability: 'can_show_videos' },
        { link_id: 14, ability: 'is_kink_aligned' },
      ];
      state.connected = [12];
    }
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const pages = await Promise.all(
      fixtures.map(async () => {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        await page.addInitScript(() => localStorage.setItem('age', 'true'));
        await page.route('https://**/*', (route) => route.abort());
        return page;
      }),
    );
    const selectors = [
      '.task-tools',
      '.task-tools .right button',
      '.task-tools + h2',
      '.browse-links__subheading',
      '.woogle',
      '.link-search',
      '.link-search input[type=text]',
      '.link-search input[type=submit]',
      '.link-search label',
      '#link_search_results .search-heading',
      '.linksearch_results__buttons',
      '.linksearch_results__buttons a',
      'form[action="/link_lists"] .form__row',
      '.accent-block.no-charm',
      '.accent-block.no-charm h3',
      '.link',
      '.link--terms',
      '.link--terms blockquote',
      '.link--terms .kink_tools',
      '.kinks .kink',
      '.link--status-bar',
      '.link--response',
      '.center-button',
      '.pagy.info',
      '.pagy.nav',
      '.pagy.nav a',
      '.accent-block.spaced',
      'footer',
    ];
    const differences = [];
    const snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark']) {
        for (const [name, path] of [
          ['browse', '/browse'],
          ['browse-empty', '/browse'],
          ['search', '/search'],
          ['results', '/search?q=cat'],
          ['results-empty', '/search?q=missing'],
          ['interests', '/link_lists'],
          ['interests-mine', '/link_lists?filter=mine'],
          ['interests-empty', '/link_lists?q=missing'],
          ['interest', '/link_lists/21'],
        ]) {
          const pair = [];
          for (let i = 0; i < pages.length; i++) {
            const page = pages[i];
            fixtures[i].state.emptyDiscovery = name === 'browse-empty';
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(fixtures[i].base + path, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
            if (i === 1) await page.locator('walltaker-discovery[data-angular-discovery=ready]').waitFor();
            if (name.startsWith('results')) await page.locator('.search-heading').waitFor();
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
                  [...document.querySelectorAll(selector)].map((element) => {
                    const rect = element.getBoundingClientRect(),
                      css = getComputedStyle(element);
                    return {
                      x: rect.x - origin.x,
                      y: rect.y - origin.y,
                      width: rect.width,
                      height: rect.height,
                      background: css.backgroundColor,
                      color: css.color,
                      padding: css.padding,
                      fontSize: css.fontSize,
                      lineHeight: css.lineHeight,
                      ...(selector === '.pagy.info'
                        ? { text: element.textContent.replace(/\s+/g, ' ').trim() }
                        : {}),
                    };
                  }),
                ]),
              );
            }, selectors);
            snapshots.push({ name, width, theme, renderer: i ? 'angular' : 'legacy', snapshot });
            pair.push(snapshot);
            await page.screenshot({
              path: `${folder}/${name}-${width}-${theme}-${i ? 'angular' : 'legacy'}.png`,
              fullPage: true,
            });
          }
          for (const selector of selectors) {
            const [reference, actual] = pair.map((x) => x[selector]);
            if (reference.length !== actual.length) {
              differences.push(
                `${name}/${width}/${theme} ${selector}: ${reference.length} != ${actual.length} elements`,
              );
              continue;
            }
            reference.forEach((expected, index) => {
              for (const [key, value] of Object.entries(expected)) {
                const got = actual[index][key];
                if (typeof value === 'number' ? Math.abs(value - got) > 1 : value !== got)
                  differences.push(
                    `${name}/${width}/${theme} ${selector}[${index}] ${key}: ${value} != ${got}`,
                  );
              }
            });
          }
        }
      }
    await writeFile(`${folder}/snapshots.json`, JSON.stringify(snapshots, null, 2));
    await writeFile(`${folder}/differences.txt`, differences.join('\n'));
    assert.equal(
      differences.length,
      0,
      differences.slice(0, 40).join('\n') + `\nAll differences: ${folder}/differences.txt`,
    );
  },
);
