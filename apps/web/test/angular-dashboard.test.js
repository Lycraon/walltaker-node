import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { createRoutes } from '../src/routes.js';
import { HttpError } from '../src/errors.js';

const headers = { accept: 'application/json', 'x-walltaker-view': 'dashboard' };
const form = (method, token = 'valid') => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: token, _method: method }),
});
async function fixture(t, config = {}) {
  const owner = { id: 7, username: 'Alice', mascot: 'ki', api_key: 'PRIVATE-KEY', password_digest: 'PRIVATE-PASSWORD' };
  const bob = { id: 8, username: 'Bob' };
  const state = {
    owner,
    viewer: owner,
    calls: [],
    enabled: true,
    current: { id: 4, user_id: 7, year: 2026, created_at: '2026-11-01T12:00:00Z' },
    scoop: {
      id: 5,
      user_id: 7,
      details: 'Dashboard news <script>attack()</script>',
      created_at: '2026-11-01T12:00:00Z',
      updated_at: '2026-11-01T12:00:00Z',
      was_shown: false,
    },
    dashboard: {
      clients: [
        {
          name: 'Desktop Client',
          url: 'https://example.com/client',
          platform: 'Windows',
          section: 'clients',
          deprecated: false,
        },
        { name: 'Older Client', url: 'https://example.com/old', platform: 'Mac', section: 'clients', deprecated: true },
        { name: 'Companion Tool', url: 'https://example.com/tool', platform: 'Web', section: 'companion_apps' },
      ],
      recent_posts: Array.from({ length: 7 }, (_, i) => ({
        id: i + 1,
        user_id: i % 2 ? 7 : 8,
        post_thumbnail_url: 'https://example.com/preview.png',
      })),
      viewers: [
        { ...bob, viewing_link_id: 12 },
        { username: 'Hidden', deleted_at: '2020-01-01', viewing_link_id: 4 },
      ],
      online: 4,
      total: 100,
      your_total: 3,
      days: [
        { day: '2026-11-01', count: 2 },
        { day: '2026-11-02', count: 6 },
      ],
      today: [
        { ...owner, total: 1 },
        { ...bob, total: 20 },
      ],
      newest_user: bob,
    },
    leaderboard: [
      { ...owner, set_count: 1 },
      { ...bob, set_count: 3 },
    ],
  };
  const graph = () => ({
    users: [owner, bob],
    past_links: [{ id: 9, post_thumbnail_url: 'https://example.com/failed.png' }],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context') return { user: state.viewer, csrf_token: 'valid', graph: graph(), flags: {} };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') return state.surrendered ? { redirect: '/surrender' } : { allowed: true };
      if (op === 'hydrate') return { graph: graph() };
    }
    if (group === 'activity') return { visit: { id: 1 } };
    if (group === 'discovery' && op === 'dashboard') {
      if (state.unavailable) throw new HttpError(503, 'Dashboard temporarily unavailable.');
      return { ...state.dashboard, recent_scoop: state.scoop, graph: graph() };
    }
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'leaderboard') return { users: state.leaderboard };
      if (op === 'scoop-delete') {
        if (state.scoop?.user_id !== input.actor_id || state.scoop?.was_shown)
          throw new HttpError(403, 'Not your unpublished scoop.');
        state.scoop = null;
        return {};
      }
    }
    if (group === 'tracker') {
      if (op === 'pledge-status') return { nnn_enabled: state.enabled, current: state.current };
      if (op === 'pledge-fail') {
        if (!state.enabled) throw new HttpError(403, 'NNN is not currently enabled.');
        if (input.username !== state.viewer.username) throw new HttpError(403, 'Not your pledge.');
        state.current = { ...state.current, failed_on: '2026-11-02T12:00:00Z', past_link_id: 9 };
        return {};
      }
      if (op === 'pledges')
        return { user: owner, pledges: [state.current], current: state.current, past_links: graph().past_links };
    }
    throw new Error(`Unexpected ${group}/${op}`);
  };
  const router = createRoutes();
  // Public metadata lookup used by both the native and Angular user references.
  // Replace the production route with a deterministic fixture through a small adapter.
  const app = createApp(
    { baseUrl: 'http://localhost', secretKeyBase: 'dashboard-test', ...config },
    { router, backend, logger: { error() {} } },
  );
  const server = http.createServer((req, res) => {
    if (/^\/api\/users\/[^/]+\.json$/.test(req.url)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ set_count: 0, online: false, flair: '' }));
    }
    return app(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  return { state, base, get: (path, options) => fetch(base + path, { redirect: 'manual', ...options }) };
}

test('dashboard projects display data without account secrets, preserves frames and rollback, and does not track refreshes as visits', async (t) => {
  const { state, get } = await fixture(t);
  const html = await (await get('/')).text();
  assert.match(html, /<walltaker-dashboard data-turbo="false" data-state=/);
  assert.match(html, /dashboard\.[a-f0-9]{20}\.js/);
  assert.doesNotMatch(html, /PRIVATE-|<script>attack/);
  const activity = state.calls.filter((c) => c.group === 'activity').length;
  const response = await get('/', { headers });
  const data = await response.json();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('vary'), /X-Walltaker-View/);
  assert.equal(data.kind, 'dashboard');
  assert.equal(data.widgets.today[0].total, 1);
  assert.equal(data.widgets.viewers.length, 1);
  assert.equal(data.widgets.scoop.details, state.scoop.details);
  assert.equal(data.widgets.scoop.own, true);
  assert.equal(data.pledge.signedDate, 'November 1, 2026');
  assert.equal(data.streams.length, 2);
  assert.ok(data.streams.every((s) => /--[a-f0-9]{64}$/.test(s.signedStream)));
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE-|password_digest|"api_key"|"graph"|"actor_id"/);
  assert.equal(state.calls.filter((c) => c.group === 'activity').length, activity);
  const frame = await (await get('/', { headers: { 'turbo-frame': 'recent_posts' } })).text();
  assert.doesNotMatch(frame, /<walltaker-dashboard/);
  const fallback = await fixture(t, { angularDashboard: false });
  assert.doesNotMatch(await (await fallback.get('/')).text(), /<walltaker-dashboard/);
  assert.match((await fallback.get('/', { headers })).headers.get('content-type'), /text\/html/);
  state.viewer = null;
  const anon = await (await get('/', { headers })).json();
  assert.equal(anon.widgets, null);
  assert.equal(anon.pledge, null);
  assert.deepEqual(anon.streams, []);
  assert.equal(anon.csrf, '');
  assert.equal(anon.clients.length, 3);
  state.viewer = state.owner;
  state.enabled = false;
  assert.equal((await (await get('/', { headers })).json()).pledge, null);
});

test('dashboard actions keep existing CSRF, authorization, ownership and seasonal gates', async (t) => {
  const { state, get } = await fixture(t);
  assert.equal((await get('/users/Alice/nut_pledge', form('put', 'bad'))).status, 422);
  assert.equal(state.calls.filter((c) => c.op === 'pledge-fail').length, 0);
  assert.equal((await get('/users/Bob/nut_pledge', form('put'))).status, 403);
  const failed = await (await get('/users/Alice/nut_pledge', form('put'))).json();
  assert.equal(failed.pledge.failed, true);
  assert.equal(failed.pledge.failedDay, 2);
  assert.equal(failed.pledge.thumbnail, 'https://example.com/failed.png');
  const call = state.calls.findLast((c) => c.op === 'pledge-fail');
  assert.equal(call.input.actor_id, 7);
  assert.match(call.input.request_key, /^web:/);
  state.enabled = false;
  const disabled = await get('/users/Alice/nut_pledge', form('put'));
  assert.equal(disabled.status, 303);
  assert.equal(disabled.headers.get('location'), '/');
  assert.equal((await get('/scoops/5', form('delete', 'bad'))).status, 422);
  state.scoop.was_shown = true;
  assert.equal((await get('/scoops/5', form('delete'))).status, 403);
  state.scoop.was_shown = false;
  state.viewer = { id: 8, username: 'Bob' };
  assert.equal((await get('/scoops/5', form('delete'))).status, 403);
  state.viewer = state.owner;
  state.surrendered = true;
  assert.equal((await get('/scoops/5', form('delete'))).headers.get('location'), '/surrender');
  state.surrendered = false;
  const removed = await (await get('/scoops/5', form('delete'))).json();
  assert.equal(removed.widgets.scoop, null);
  assert.deepEqual(removed.notices, [{ type: 'success', message: 'Scoop removed.' }]);
  state.viewer = null;
  assert.equal((await get('/scoops/5', form('delete'))).status, 303);
});

async function browserPage(t, fixture) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: process.env.WALLTAKER_TEST_BROWSER,
    headless: true,
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => localStorage.setItem('age', 'true'));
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
  'Angular dashboard refreshes widgets and chart without Turbo HTML, retains data on errors, confirms pledge failure and removes scoops',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t),
      { state, base } = f;
    const page = await browserPage(t, f),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + '/');
    await page.locator('walltaker-dashboard[data-angular-dashboard=ready]').waitFor();
    await page.locator('walltaker-dashboard-chart[data-chart-state=ready] canvas').waitFor();
    assert.equal(
      await page.locator('walltaker-dashboard turbo-frame, walltaker-dashboard [data-controller]').count(),
      0,
    );
    assert.equal(await page.locator('.dashboard__recent img').count(), 7);
    assert.equal(await page.getByText(state.scoop.details, { exact: true }).count(), 1);
    await page.evaluate(() => {
      window.initialDocument = document;
      window.initialChart = document.querySelector('walltaker-dashboard canvas').toDataURL();
    });
    state.dashboard.online = 42;
    state.dashboard.recent_posts.pop();
    state.dashboard.days.push({ day: '2026-11-03', count: 80 });
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="recent_posts"><template><p>Wrong Turbo markup</p></template></turbo-stream>',
      ),
    );
    await page.waitForFunction(() => document.querySelector('.dashboard__online__content').textContent === '42');
    assert.equal(await page.locator('.dashboard__recent img').count(), 6);
    assert.equal(await page.locator('walltaker-dashboard canvas').count(), 1);
    await page.waitForFunction(
      () => window.initialChart !== document.querySelector('walltaker-dashboard canvas').toDataURL(),
    );
    assert.equal(await page.getByText('Wrong Turbo markup').count(), 0);
    state.unavailable = true;
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="users_viewing_links"><template><p>Wrong viewers</p></template></turbo-stream>',
      ),
    );
    await page.getByRole('alert').getByText('Dashboard temporarily unavailable.', { exact: false }).waitFor();
    assert.equal(await page.locator('.dashboard__online__content').textContent(), '42');
    assert.equal(await page.getByText('Wrong viewers').count(), 0);
    state.unavailable = false;
    await page.getByRole('button', { name: 'Refresh dashboard', exact: true }).click();
    await page.getByRole('alert').waitFor({ state: 'detached' });
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'I Failed', exact: true }).click();
    assert.equal(state.calls.filter((c) => c.op === 'pledge-fail').length, 0);
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'I Failed', exact: true }).click();
    await page.getByText('Failed NNN2026 on day 2', { exact: false }).waitFor();
    assert.equal(state.calls.filter((c) => c.op === 'pledge-fail').length, 1);
    assert.equal(await page.getByAltText('Pledge failure wallpaper').count(), 1);
    await page.getByRole('button', { name: 'Stop the presses!', exact: true }).click();
    await page.getByText('Scoop removed.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Stop the presses!', exact: true }).count(), 0);
    assert.equal(state.calls.filter((c) => c.op === 'scoop-delete').length, 1);
    assert.equal(await page.evaluate(() => window.initialDocument === document), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  },
);

test(
  'Angular dashboard matches native layout in both themes on desktop and mobile, including empty, signed-out and seasonal states',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const fixtures = [await fixture(t, { angularDashboard: false }), await fixture(t)];
    const pages = [await browserPage(t, fixtures[0]), await browserPage(t, fixtures[1])];
    const folder = '/tmp/walltaker-angular-dashboard-parity';
    await mkdir(folder, { recursive: true });
    const selectors = [
      'main > walltaker-dashboard > .accent-block, main > .accent-block',
      '#pledge .accent-block',
      '#pledge p',
      '#pledge button',
      '.dashboard-header',
      '.dashboard',
      '.dashboard > div',
      '.dashboard h2',
      '.dashboard img',
      '#users_viewing_links',
      '#users_viewing_links a',
      '.dashboard .chart',
      '.dashboard table',
      '.dashboard th',
      '.dashboard td',
      '.news-room__panel .accent-block',
      '.news-room__panel .accent-block__charm',
      '.news-room__panel button',
      '.news-room__panel .button-like',
      '.dashboard__leaderboard li',
      '.dashboard__leaderboard li a',
      '.dashboard__leaderboard li > span',
      '#what-do-i-need',
      '.explainer_graphic',
      '#companion-apps',
      '#extra-apps',
      '.wallpaper-clients',
      '.wallpaper-clients td',
      '.kofi-button button',
      'footer',
    ];
    const differences = [],
      snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark'])
        for (const scenario of ['active', 'failed', 'empty', 'anonymous']) {
          const pair = [];
          for (let i = 0; i < pages.length; i++) {
            const page = pages[i],
              { state, base } = fixtures[i];
            state.viewer = scenario === 'anonymous' ? null : state.owner;
            state.current =
              scenario === 'empty'
                ? null
                : {
                    id: 4,
                    user_id: 7,
                    year: 2026,
                    created_at: '2026-11-01T12:00:00Z',
                    ...(scenario === 'failed' ? { failed_on: '2026-11-02T12:00:00Z', past_link_id: 9 } : {}),
                  };
            if (scenario === 'failed') {
              state.scoop.user_id = 8;
              state.scoop.was_shown = true;
            }
            if (scenario === 'empty') {
              Object.assign(state.dashboard, {
                recent_posts: [],
                viewers: [],
                your_total: 0,
                days: [],
                today: [],
                newest_user: null,
              });
              state.scoop = null;
              state.leaderboard = [];
            }
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
            if (i) await page.locator('walltaker-dashboard[data-angular-dashboard=ready]').waitFor();
            if (scenario !== 'anonymous' && scenario !== 'empty')
              await page.locator('#dashboard-changes-chart canvas').waitFor();
            if (scenario === 'empty')
              await page.locator('#dashboard-changes-chart').getByText('No data', { exact: true }).waitFor();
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
                    .map((e) => {
                      const rect = e.getBoundingClientRect(),
                        css = getComputedStyle(e);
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
            snapshots.push({ scenario, width, theme, renderer: i ? 'angular' : 'native', snapshot });
            await page.screenshot({
              path: `${folder}/${scenario}-${width}-${theme}-${i ? 'angular' : 'native'}.png`,
              fullPage: true,
            });
            if (i)
              assert.ok(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                `${scenario} must fit ${width}px`,
              );
          }
          for (const selector of selectors) {
            const [expected, actual] = pair.map((p) => p[selector]);
            if (expected.length !== actual.length) {
              differences.push(
                `${scenario}/${width}/${theme} ${selector}: count ${expected.length} != ${actual.length}`,
              );
              continue;
            }
            expected.forEach((row, index) => {
              for (const [key, value] of Object.entries(row)) {
                const got = actual[index][key];
                if (typeof value === 'number' ? Math.abs(value - got) > 1 : value !== got)
                  differences.push(`${scenario}/${width}/${theme} ${selector}[${index}].${key}: ${value} != ${got}`);
              }
            });
          }
          // Restore each fixture before the next width/theme iteration.
          for (const { state } of fixtures) {
            state.scoop = {
              id: 5,
              user_id: 7,
              details: 'Dashboard news <script>attack()</script>',
              created_at: '2026-11-01T12:00:00Z',
              updated_at: '2026-11-01T12:00:00Z',
              was_shown: false,
            };
            state.dashboard.recent_posts = Array.from({ length: 7 }, (_, i) => ({
              id: i + 1,
              user_id: i % 2 ? 7 : 8,
              post_thumbnail_url: 'https://example.com/preview.png',
            }));
            Object.assign(state.dashboard, {
              viewers: [{ id: 8, username: 'Bob', viewing_link_id: 12 }],
              your_total: 3,
              days: [
                { day: '2026-11-01', count: 2 },
                { day: '2026-11-02', count: 6 },
              ],
              today: [
                { ...state.owner, total: 1 },
                { username: 'Bob', total: 20 },
              ],
              newest_user: { username: 'Bob' },
            });
            state.leaderboard = [
              { ...state.owner, set_count: 1 },
              { id: 8, username: 'Bob', set_count: 3 },
            ];
          }
        }
    await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
    await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
    assert.deepEqual(differences.slice(0, 50), [], `All differences: ${folder}/differences.json`);
  },
);
