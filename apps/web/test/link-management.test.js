import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { addWallpaperRoutes } from '../src/wallpaper-routes.js';
import { addProfileRoutes } from '../src/profile-routes.js';
import { renderPage } from '../src/pages.js';
import { HttpError } from '../src/errors.js';
import { normalizeSettings } from '../../wallpaper-api/src/link-settings.js';
import { mkdir, writeFile } from 'node:fs/promises';

const viewHeaders = { accept: 'application/json', 'x-walltaker-view': 'links' };
const form = (fields, headers = viewHeaders) => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: 'valid', ...fields }),
});
async function fixture(t, config = {}) {
  const state = {
    user: {
      id: 7,
      username: 'Alice',
      set_count: 400,
      mascot: 'ki',
      api_key: 'PRIVATE-KEY',
      password_digest: 'PRIVATE-PASSWORD',
    },
    link: {
      id: 12,
      user_id: 7,
      never_expires: true,
      friends_only: false,
      min_score: 0,
      terms: 'Original terms',
      blacklist: 'gore',
      theme: '',
      custom_url: '',
      post_url: 'https://example.test/post.jpg',
    },
    abilities: [],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: true }],
    memberships: [{ id: 1, user_id: 7, kink_id: 21, is_starred: false }],
    calls: [],
  };
  const graph = () => ({
    users: [state.user],
    links: [state.link],
    abilities: state.abilities,
    kinks: state.kinks,
    memberships: state.memberships,
    past_links: [],
    connected: [],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'context')
        return { user: state.anonymous ? null : state.user, graph: graph(), csrf_token: 'valid', flags: {} };
      if (op === 'authorize') return state.surrendered ? { redirect: '/surrender' } : { allowed: true };
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'link') {
        if (state.forbidden) throw new HttpError(403, 'This link is not available.');
        return { link_id: 12, graph: graph() };
      }
      if (op === 'user') return { user_id: 7, graph: graph() };
    }
    if (group === 'activity') return { visit: { id: 1 } };
    if (group === 'e621' && op === 'search') {
      if (state.e621Down) throw new HttpError(503, 'Unavailable');
      return [];
    }
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'kink-add') {
        if (!input.name?.trim()) throw new HttpError(422, 'Enter an interest name.');
        state.kinks.push({ id: 22, name: input.name, works_on_e621: false });
        state.memberships.push({ id: 2, user_id: 7, kink_id: 22, is_starred: false });
        return { kink_id: 22 };
      }
      if (op === 'kink-star') {
        const m = state.memberships.find((m) => String(m.kink_id) === input.kink_id);
        m.is_starred = !m.is_starred;
        return { kink_id: input.kink_id };
      }
      if (op === 'kink-remove') {
        state.memberships = state.memberships.filter((m) => String(m.kink_id) !== input.kink_id);
        return { kink_id: input.kink_id };
      }
    }
    if (group === 'links') {
      if (op === 'list') {
        if (state.unavailable) throw new HttpError(503, 'Unavailable');
        return { links: state.empty ? [] : [state.link, ...(state.extraLinks || [])] };
      }
      if (op === 'create' || op === 'update') {
        try {
          state.link = {
            ...state.link,
            ...normalizeSettings(input.attributes, state.link, state.user.set_count),
          };
        } catch (error) {
          const failure = new HttpError(422, error.message);
          failure.errors = error.errors;
          throw failure;
        }
        return { link: state.link };
      }
      if (op === 'toggle-ability') {
        const existing = state.abilities.find((a) => a.ability === input.ability);
        state.abilities = existing
          ? state.abilities.filter((a) => a !== existing)
          : [...state.abilities, { id: 1, link_id: 12, ability: input.ability }];
        return {};
      }
    }
    throw new Error(`Unexpected ${group}/${op}`);
  };
  const router = new Router();
  addWallpaperRoutes(router);
  addProfileRoutes(router);
  for (const path of ['/', '/login', '/surrender'])
    router.add('GET', path, (ctx) => renderPage(ctx, { template: 'login' }));
  const server = http.createServer(
    createApp({ baseUrl: 'http://localhost', secretKeyBase: 'links-test', angularShell: false, ...config }, { router, backend }),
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

test('link management mounts Angular, projects safe state, retains fragments, rollback and existing JSON API', async (t) => {
  const { state, get } = await fixture(t);
  state.link.terms = 'Text "</walltaker-links><script>attack()</script> & <b>formatted</b>';
  for (const path of ['/links', '/links/new', '/links/12/edit']) {
    const response = await get(path),
      body = await response.text();
    assert.equal(response.status, 200);
    assert.match(body, /<walltaker-links data-turbo="false" data-state=/);
    assert.match(body, /link-management\.[a-f0-9]{20}\.js/);
    assert.match(body, /turbo-visit-control" content="reload/);
    assert.doesNotMatch(body, /PRIVATE-|<script>attack/);
    const modelResponse = await get(path, { headers: viewHeaders });
    assert.equal(modelResponse.headers.get('cache-control'), 'no-store');
    assert.match(modelResponse.headers.get('vary'), /X-Walltaker-View/);
    const model = await modelResponse.json();
    assert.equal(model.kind, path === '/links' ? 'list' : 'form');
    assert.doesNotMatch(JSON.stringify(model), /PRIVATE-|password_digest|"api_key"|"graph"/);
  }
  for (const path of ['/links', '/links.json']) {
    const api = await (await get(path, { headers: { accept: 'application/json' } })).json();
    assert.ok(Array.isArray(api));
    assert.equal(api[0].id, 12);
  }
  assert.ok(Array.isArray(await (await get('/links.json', { headers: viewHeaders })).json()));
  assert.doesNotMatch(
    await (await get('/links/12/edit', { headers: { 'turbo-frame': 'link_form_abilities' } })).text(),
    /<walltaker-links\b|link-management\.[a-f0-9]/,
  );
  const legacy = await fixture(t, { angularLinks: false });
  assert.doesNotMatch(await (await legacy.get('/links')).text(), /<walltaker-links\b|link-management\.[a-f0-9]/);
});

test('Angular saves preserve validation values, allowed attributes, authorization and CSRF', async (t) => {
  const { state, get } = await fixture(t);
  let response = await get(
    '/links/12',
    form({
      _method: 'patch',
      'link[theme]': 'two tags',
      'link[terms]': 'Keep <me>',
      'link[never_expires]': '0',
      'link[friends_only]': '0',
    }),
  );
  assert.equal(response.status, 422);
  let model = await response.json();
  assert.equal(model.kind, 'form');
  assert.equal(model.fields.terms, 'Keep <me>');
  assert.equal(model.fields.never_expires, false);
  assert.equal(model.fields.friends_only, false);
  assert.ok(model.errors.length);
  response = await get(
    '/links/12',
    form({
      _method: 'patch',
      'link[terms]': 'Changed',
      'link[user_id]': '8',
      'link[post_url]': 'https://evil.invalid',
    }),
  );
  assert.deepEqual(await response.json(), { redirect: '/links/12' });
  assert.equal(state.link.user_id, 7);
  assert.equal(state.link.post_url, 'https://example.test/post.jpg');
  response = await get('/links', form({ 'link[terms]': 'New link' }));
  assert.deepEqual(await response.json(), { redirect: '/links/12' });
  response = await get(
    '/links/12',
    form({ _method: 'patch', authenticity_token: 'bad', 'link[terms]': 'Forbidden' }),
  );
  assert.equal(response.status, 422);
  assert.equal(state.link.terms, 'New link');
  state.forbidden = true;
  assert.equal((await get('/links/12/edit', { headers: viewHeaders })).status, 403);
  state.forbidden = false;
  state.user.quarantined = true;
  assert.equal((await get('/links', form({ 'link[terms]': 'Forbidden' }))).status, 403);
  state.user.quarantined = false;
  state.anonymous = true;
  assert.equal((await get('/links')).headers.get('location'), '/login');
  state.anonymous = false;
  state.surrendered = true;
  assert.equal((await get('/links/new')).headers.get('location'), '/surrender');
});

test('Angular abilities and interests mutate through existing authorized services', async (t) => {
  const { state, get } = await fixture(t);
  const response = await get('/links/12/abilities/is_kink_aligned', form({}));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).abilities.find((a) => a.name === 'is_kink_aligned').enabled, true);
  assert.deepEqual(await (await get('/kinks', form({ 'kink[name]': 'new_interest' }))).json(), { ok: true });
  assert.equal((await get('/kinks', form({ 'kink[name]': '' }))).status, 422);
  await get('/kinks/21/star', form({}));
  let model = await (await get('/links/12/edit', { headers: viewHeaders })).json();
  assert.equal(model.kinks[0].starred, true);
  assert.equal(model.kinks.length, 2);
  await get('/kinks/21', form({ _method: 'delete' }));
  model = await (await get('/links/12/edit', { headers: viewHeaders })).json();
  assert.equal(model.kinks.length, 1);
  state.e621Down = true;
  const tested = await get(
    '/links/12',
    form({ _method: 'patch', 'link[terms]': 'Saved', commit: 'Update and Test' }),
  );
  assert.equal(tested.status, 303);
  assert.equal(tested.headers.get('location'), '/links/12/edit');
  assert.equal(state.link.terms, 'Saved');
});

test('Angular management matches the existing layouts on desktop and mobile in both themes', { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
  const { chromium } = await import('playwright-core');
  const fixtures = [await fixture(t, { angularLinks: false }), await fixture(t)];
  const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const pages = await Promise.all(fixtures.map(async () => {
    const page = await browser.newPage(); page.setDefaultTimeout(10000);
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('https://**/*', (route) => route.abort());
    return page;
  }));
  const selectors = ['.task-tools', '.task-tools .right button', 'h2', '.link', '.link--terms', '.link--response',
    '.link--form__section', '.link--form__section > h3', '.link--form__section > p', '.accent-block',
    '.link-settings textarea', '.link-settings input[type=text]', '.link-settings input[type=range]',
    '.link-settings input[type=checkbox]', '.link--form--submit-row', '.link--form--submit-row > input',
    '.abilities__ability', '.abilities__ability__title', '.abilities__ability__controls button', '.kinks .kink', 'footer'];
  const differences = [], snapshots = [], folder = '/tmp/walltaker-angular-management-parity';
  await mkdir(folder, { recursive: true });
  for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
    for (const [name, path] of [['list', '/links'], ['empty', '/links'], ['new', '/links/new'], ['edit', '/links/12/edit'], ['edit-enabled', '/links/12/edit']]) {
      const pair = [];
      for (let index = 0; index < 2; index++) {
        const { state, base } = fixtures[index], page = pages[index];
        state.empty = name === 'empty';
        state.kinks = [{ id: 21, name: 'test_kink', works_on_e621: true }, { id: 22, name: 'another_kink', works_on_e621: false }, { id: 23, name: 'longer_interest_name', works_on_e621: true }];
        state.memberships = state.kinks.map((k, index) => ({ id: index + 1, user_id: 7, kink_id: k.id, is_starred: false }));
        state.extraLinks = [{ ...state.link, id: 13, never_expires: false, expires: '2020-01-01', response_type: 'horny', response_text: 'Thanks!' }];
        state.abilities = name === 'edit-enabled' ? ['can_show_videos', 'can_be_set_by_porn_bot', 'can_be_set_by_lizard', 'is_kink_aligned', 'requires_api_key'].map((ability, id) => ({ id, link_id: 12, ability })) : [];
        state.link.theme = name === 'edit-enabled' ? 'cat' : '';
        state.link.custom_url = name === 'edit-enabled' ? 'test-link' : '';
        state.link.never_expires = name !== 'edit-enabled';
        state.link.expires = '2030-01-01T12:00:00Z';
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(base + path, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
        if (index) await page.locator('walltaker-links[data-angular-links=ready]').waitFor();
        if (name === 'edit-enabled') assert.equal(await page.locator('#kink_list .kink').count(), 3);
        await page.evaluate(async (theme) => {
          document.documentElement.classList.remove('force-dark', 'force-light');
          document.documentElement.classList.add('force-' + theme);
          document.activeElement?.blur(); await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, theme);
        const snapshot = await page.evaluate((selectors) => {
          const origin = document.querySelector('main').getBoundingClientRect();
          return Object.fromEntries(selectors.map((selector) => [selector, [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length).map((element) => {
            const rect = element.getBoundingClientRect(), css = getComputedStyle(element);
            return { x: rect.x - origin.x, y: rect.y - origin.y, width: rect.width, height: rect.height,
              padding: css.padding, color: css.color, background: css.backgroundColor, fontSize: css.fontSize };
          })]));
        }, selectors);
        pair.push(snapshot); snapshots.push({ name, width, theme, renderer: index ? 'angular' : 'legacy', snapshot });
        await page.screenshot({ path: `${folder}/${name}-${width}-${theme}-${index ? 'angular' : 'legacy'}.png`, fullPage: true });
        if (index) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} must fit the viewport`);
      }
      for (const selector of selectors) {
        const [reference, actual] = pair.map((snapshot) => snapshot[selector]);
        if (reference.length !== actual.length) { differences.push(`${name}/${width}/${theme} ${selector}: count ${reference.length} != ${actual.length}`); continue; }
        reference.forEach((expected, index) => {
          for (const [key, value] of Object.entries(expected)) {
            const got = actual[index][key];
            if (typeof value === 'number' ? Math.abs(value - got) > 1 : value !== got)
              differences.push(`${name}/${width}/${theme} ${selector}[${index}].${key}: ${value} != ${got}`);
          }
        });
      }
    }
  }
  await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
  await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
  assert.deepEqual(differences, []);
});

test(
  'Angular link management supports navigation, form controls, validation, abilities, interests and live cards',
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
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const ready = () => page.locator('walltaker-links[data-angular-links=ready]').waitFor();
    await page.goto(base + '/links');
    await ready();
    await page.evaluate(() => {
      window.managementDocument = document;
    });
    state.link.terms = 'Updated live';
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="link_12"><template><p>Wrong renderer</p></template></turbo-stream>',
      ),
    );
    await page.waitForFunction(() =>
      document.querySelector('walltaker-link-card .link--terms')?.textContent.includes('Updated live'),
    );
    assert.equal(await page.getByText('Wrong renderer').count(), 0);
    await page.getByRole('button', { name: 'New link', exact: true }).click();
    await page.waitForURL('**/links/new');
    assert.equal(await page.evaluate(() => document === window.managementDocument), true);
    await page.locator('#link_terms').fill('Keep this draft on a failed navigation');
    state.unavailable = true;
    await page.getByRole('link', { name: 'Back to links', exact: true }).click();
    await page.locator('walltaker-links > [role=alert]').waitFor();
    assert.equal(await page.locator('#link_terms').inputValue(), 'Keep this draft on a failed navigation');
    state.unavailable = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.waitForURL('**/links');
    await page.goBack();
    await page.waitForURL('**/links/new');
    await page.goto(base + '/links/12/edit');
    await ready();
    await page.locator('#link_terms').fill('Unsaved draft');
    await page.getByRole('button', { name: 'Enable videos', exact: true }).click();
    await page.getByRole('button', { name: 'Disable videos', exact: true }).waitFor();
    assert.equal(await page.locator('#link_terms').inputValue(), 'Unsaved draft');
    await page.getByRole('button', { name: 'Be strict', exact: true }).click();
    await page.locator('#kink_name').waitFor();
    await page.getByRole('button', { name: 'Star test_kink', exact: true }).click();
    await page.getByRole('button', { name: 'Unstar test_kink', exact: true }).waitFor();
    await page.locator('#kink_name').fill('new_interest');
    await page.locator('#kink_form input[type=submit]').click();
    await page.locator('#kink_22').waitFor();
    await page.getByRole('button', { name: 'Remove test_kink', exact: true }).click();
    await page.locator('#kink_21').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#link_terms').inputValue(), 'Unsaved draft');
    await page.locator('#link_never_expires').uncheck();
    await page.locator('#link_expires').waitFor({ state: 'visible' });
    await page.locator('#link_expires').fill('2030-01-01T12:00');
    await page.locator('#link_never_expires').check();
    await page.waitForFunction(() => document.querySelector('#link_expires').value === '');
    assert.equal(await page.locator('#link_expires').inputValue(), '');
    const themeSwitch = page.locator('.link--form--theme').last().locator('input[type=checkbox]');
    await themeSwitch.check();
    await page.locator('#link_theme').fill('two tags');
    await page.locator('input[value="Update Link"]').click();
    await page.locator('.link-settings [role=alert]').waitFor();
    assert.equal(await page.locator('#link_terms').inputValue(), 'Unsaved draft');
    await themeSwitch.uncheck();
    await page.waitForFunction(() => document.querySelector('#link_theme').value === '');
    assert.equal(await page.locator('#link_theme').inputValue(), '');
    await page.locator('#link_custom_url_checkbox').check();
    await page.locator('#link_custom_url').fill('test-link');
    await page.locator('#link_custom_url_checkbox').uncheck();
    await page.waitForFunction(() => document.querySelector('#link_custom_url').value === '');
    assert.equal(await page.locator('#link_custom_url').inputValue(), '');
    await page.locator('#link_min_score').fill('60');
    await page.waitForFunction(() => document.querySelector('output').textContent === 'score > 60');
    assert.equal(await page.locator('output').innerText(), 'score > 60');
    state.e621Down = true;
    await page.locator('input[value="Update and Test"]').click();
    await page.getByText(/can't verify that posts match/).waitFor();
    assert.equal(state.link.terms, 'Unsaved draft');
    await page.reload();
    await ready();
    assert.equal(await page.locator('#link_terms').inputValue(), 'Unsaved draft');
    state.empty = true;
    await page.goto(base + '/links');
    await ready();
    await page.getByRole('heading', { name: 'No links?' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  },
);
