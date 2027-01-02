import copy from './fixtures/original-copy.json' with { type: 'json' };
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseDocument, DomUtils } from 'htmlparser2';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { addProfileRoutes } from '../src/profile-routes.js';
import { addModerationRoutes } from '../src/moderation-routes.js';
import { HttpError } from '../src/errors.js';
import { blacklistRules } from '../../shared/e621-blacklist.mjs';
import { createBroadcastRenderer } from '../src/broadcasts.js';
import {
  MARKDOWN_MARKER,
  filterProfileDomains,
  renderedProfile,
  sanitizeProfileHTML,
  dumpMarkdown,
  normalizeHostname,
} from '../src/profile-content.js';

const formattingDocuments = (body) => DomUtils.findAll(
  node => node.name === 'iframe' && node.attribs?.class?.split(' ').includes('profile-content__frame'),
  parseDocument(body).children,
).map(node => node.attribs.srcdoc);

const now = new Date().toISOString();
const post = (fields) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/vnd.turbo-stream.html, text/html' },
  body: new URLSearchParams({ authenticity_token: 'valid', ...fields }),
});
async function fixture(t, { anonymous = false, implementation = null } = {}) {
  const app = implementation || { createApp, Router, addProfileRoutes, addModerationRoutes };
  const state = {
    requests: [],
    calls: [],
    anonymous,
    users: [
      { id: 7, username: 'Alice', mascot: 'ki', advanced: false, profile_id: 41, set_count: 30 },
      { id: 8, username: 'Bob', mascot: 'warren', advanced: true, profile_id: 42, set_count: 40 },
    ],
    profiles: [
      {
        id: 41,
        user_id: 7,
        name: 'First style',
        content: MARKDOWN_MARKER + '# Original\n\n**Biography**',
        public: true,
        updated_at: now,
      },
      { id: 42, user_id: 8, name: 'Private style', content: '<p>Other profile</p>', public: false, updated_at: now },
      {
        id: 43,
        user_id: 8,
        name: 'Shared style',
        content: '<div>Shared</div><style>body {--accent:green}</style>',
        public: true,
        updated_at: now,
      },
    ],
    memberships: [{ id: 1, user_id: 7, kink_id: 21, is_starred: true }],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: false }],
    links: [
      {
        id: 12,
        user_id: 7,
        never_expires: true,
        friends_only: false,
        terms: 'Link terms',
        blacklist: '',
        min_score: 0,
      },
    ],
  };
  state.leashes = [];
  state.icons = [];
  state.clients = [];
  state.abilities = [];
  const graph = () =>
    structuredClone({
      users: state.users,
      profiles: state.profiles,
      links: state.links,
      memberships: state.memberships,
      kinks: state.kinks,
      past_links: state.past_links || [],
      abilities: state.abilities,
      leashes: state.leashes,
      icons: state.icons,
      clients: state.clients,
    });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context')
        return {
          user: state.anonymous ? null : structuredClone(state.users[0]),
          graph: graph(),
          csrf_token: 'valid',
          flags: {},
          global_blacklist_policy: state.globalBlacklist || null,
        };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') {
        if (input.mode === 'admin' && !state.users[0].admin) throw new HttpError(403, 'Administrator access required.');
        return { allowed: true };
      }
      if (op === 'assume')
        return {
          user: state.users.find((u) => String(u.id) === String(input.user_id)),
          graph: graph(),
          csrf_token: 'rotated',
          clear_legacy: true,
          cookies: [{ name: 'walltaker_session', value: 'assumed-session' }],
        };
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'profile-page') {
        const user = state.users.find((u) => String(u.id) === String(input.username) || u.username === input.username);
        if (!user) throw new HttpError(404, 'User not found.');
        const g = graph();
        if (input.private && !state.anonymous && user.id === 7)
          g.users.find((u) => u.id === 7).api_key = 'OWNER-KEY-SENTINEL';
        return {
          user_id: user.id,
          graph: g,
          is_current_user: !state.anonymous && user.id === 7,
          has_friendship: false,
          link_ids: state.links.filter((l) => l.user_id === user.id).map((l) => l.id),
          past_link_ids: [],
          profile_ids:
            !state.anonymous && user.id === 7 ? state.profiles.filter((p) => p.user_id === 7).map((p) => p.id) : [],
          any_links_online: false,
        };
      }
      if (['profile-style', 'profile-preview'].includes(op)) {
        const profile = state.profiles.find((p) => String(p.id) === String(input.profile_id) && p.public);
        if (!profile) throw new HttpError(404, 'Profile not found.');
        return {
          profile_id: profile.id,
          preview_user_id: state.users.find((u) => u.id === 8)?.id || state.users[0].id,
          link_ids: [],
          past_link_ids: [],
          graph: graph(),
        };
      }
      if (op === 'profiles') {
        const profiles = state.profiles.filter(
          (p) => p.public && (input.user_id == null || String(p.user_id) === String(input.user_id)),
        );
        return {
          graph: graph(),
          profile_ids: profiles.map((p) => p.id),
          count: profiles.length,
          page: 1,
          user_id: input.user_id || null,
        };
      }
    }
    if (group === 'moderation')
      return op === 'domain-rules' ? { rules: [{ domain: 'blocked.invalid', status: 2 }] } : { recorded: true };
    if (group === 'tracker')
      return op === 'form'
        ? { pornlizard: null, friends: [], recent_setters: [] }
        : state.statistics?.[input.username] || { days: [], total: 0, caused: 0, nnn_enabled: false, current: null };
    if (group === 'activity') return { visit: { id: 1 } };
    if (group === 'accounts') {
      if (op === 'profile-source') {
        const profile = state.profiles.find(p => p.id === state.users[0].profile_id);
        return { profile_id: profile?.id || null, content: profile?.content ?? '', css_source: profile?.css_source ?? '', updated_at: profile?.updated_at || null };
      }
      const owned = () => {
        const p = state.profiles.find((p) => String(p.id) === String(input.profile_id) && p.user_id === 7);
        if (!p) throw new HttpError(403, 'Not authorized.');
        return p;
      };
      if (op === 'profile-content') {
        if (input.expected_advanced !== state.users[0].advanced) throw new HttpError(409, 'Mode changed');
        state.profiles.find((p) => p.id === state.users[0].profile_id).content = input.content;
        if (Object.hasOwn(input, 'css_source')) state.profiles.find((p) => p.id === state.users[0].profile_id).css_source = input.css_source;
      }
      if (op === 'profile-mode') {
        state.users[0].advanced = !state.users[0].advanced;
        if (input.html) state.profiles.find((p) => p.id === state.users[0].profile_id).content = input.html;
      }
      if (op === 'profile-create') {
        state.profiles.push({ id: 44, user_id: 7, name: 'New style', content: '', public: false, updated_at: now });
        state.users[0].profile_id = 44;
      }
      if (op === 'profile-rename') owned().name = input.name;
      if (op === 'profile-share') owned().public = input.public === '1';
      if (op === 'profile-select') state.users[0].profile_id = owned().id;
      if (op === 'profile-delete') {
        const p = owned();
        state.profiles = state.profiles.filter((row) => row.id !== p.id);
        if (state.users[0].profile_id === p.id) state.users[0].profile_id = 41;
      }
      if (op === 'profile-copy') {
        const p = state.profiles.find((p) => String(p.id) === String(input.profile_id) && p.public);
        if (!p) throw new HttpError(403, 'Private style');
        state.profiles.push({ ...p, id: 45, user_id: 7, public: false });
        state.users[0].profile_id = 45;
      }
      return {};
    }
    if (group === 'social') {
      if (op === 'notifications') return { notifications: state.notifications || [] };
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'kinks') {
        const u = state.users.find((u) => u.username === input.username);
        if (!u) throw new HttpError(404, 'Missing user');
        return {
          user: u,
          kinks: state.kinks.filter((k) => state.memberships.some((h) => h.user_id === u.id && h.kink_id === k.id)),
        };
      }
      if (op === 'kink')
        return {
          kink: state.kinks.find((k) => String(k.id) === String(input.kink_id)),
          users: state.users.slice(0, 1),
        };
      if (op === 'kink-star') {
        const h = state.memberships.find((h) => h.user_id === 7 && String(h.kink_id) === String(input.kink_id));
        h.is_starred = !h.is_starred;
        return { kink_id: h.kink_id };
      }
      if (op === 'kink-add') {
        if (!input.name?.trim()) throw new HttpError(422, 'Name cannot be blank.');
        state.kinks.push({ id: 22, name: input.name, works_on_e621: false });
        state.memberships.push({ id: 2, user_id: 7, kink_id: 22, is_starred: false });
        return { kink_id: 22 };
      }
      if (op === 'kink-remove') {
        state.memberships = state.memberships.filter(
          (h) => !(h.user_id === 7 && String(h.kink_id) === String(input.kink_id)),
        );
        return { kink_id: input.kink_id };
      }
      if (op === 'kink-check') {
        const kink = state.kinks.find(k => String(k.id) === String(input.kink_id));
        return { kink: { ...kink, works_on_e621: true }, works: true };
      }
      if (op === 'community-interests')
        return {
          count: 1,
          page: 1,
          kinks: state.kinks.slice(0, 1),
          previews: { 21: { count: 1, users: 1, links: state.links } },
        };
      if (op === 'community-links') return { count: 1, page: 1, kink: state.kinks[0], links: state.links };
    }
    throw new Error('Unexpected ' + group + '/' + op);
  };
  const router = new app.Router();
  app.addProfileRoutes(router);
  app.addModerationRoutes(router);
  const server = http.createServer(
    app.createApp(
      { baseUrl: 'http://localhost', allowedHosts: ['localhost', '127.0.0.1'], secretKeyBase: 'profile-tests', backendUrl: 'http://localhost' },
      {
        router,
        backend,
        proxy: () => {
          throw Error('Rails unavailable');
        },
        logger: { error() {} },
      },
    ),
  );
  server.on('request', request => state.requests.push(request.url));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return {
    state,
    router,
    get: (path, options = {}) =>
      fetch('http://localhost:' + server.address().port + path, { redirect: 'manual', ...options }),
  };
}
test(
  'profiles and editors retain main branch geometry, colors and interaction cues',
  { skip: !process.env.WALLTAKER_TEST_BROWSER || !process.env.WALLTAKER_PROFILE_BASELINE },
  async (t) => {
    const { pathToFileURL } = await import('node:url');
    const { writeFile, mkdir } = await import('node:fs/promises');
    const { chromium } = await import('playwright-core');
    const root = process.env.WALLTAKER_PROFILE_BASELINE;
    const load = (path) => import(pathToFileURL(root + '/apps/web/src/' + path).href);
    const implementation = {
      ...(await load('app.js')),
      ...(await load('router.js')),
      ...(await load('profile-routes.js')),
      ...(await load('moderation-routes.js')),
    };
    const baseline = await fixture(t, { implementation }),
      current = await fixture(t);
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const snapshots = [],
      differences = [];
    const artifact = process.env.WALLTAKER_TEST_ARTIFACT_DIR || '/tmp/walltaker-profile-main-comparison';
    await mkdir(artifact, { recursive: true });
    for (const [site, app] of [
      ['main', baseline],
      ['current', current],
    ]) {
      const base = new URL((await app.get('/users/Alice')).url).origin;
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      await page.addInitScript(() => {
        try {
          localStorage.setItem('age', 'true');
        } catch {}
      });
      await page.route('**/*', (route) =>
        route.request().url().startsWith(base) ||
        /^https:\/\/(unpkg.com|fonts.googleapis.com|fonts.gstatic.com)\//.test(route.request().url())
          ? route.continue()
          : route.abort(),
      );
      for (const styled of [false, true])
        for (const mode of ['owner', 'editor', 'visitor', 'anonymous'])
          for (const width of [1440, 390])
            for (const theme of ['light', 'dark']) {
              const editing = mode === 'editor',
                username = mode === 'visitor' ? 'Bob' : 'Alice';
              app.state.anonymous = mode === 'anonymous';
              app.state.users[1].advanced = styled;
              await page.emulateMedia({ colorScheme: theme });
              app.state.notifications =
                theme === 'light'
                  ? [{ id: 3, text: 'Example notification', notification_type: 0, created_at: now }]
                  : [];
              app.state.users[0].advanced = styled;
              app.state.users[0].colour_preference = theme;
              app.state.profiles[0].content = styled
                ? '<style>body{--accent:#800e5a;--bg:#212121;--accent-bg:#2b2b2b;--text:#fff} .bio-card{border:3px dashed purple;color:purple}</style><p class="bio-card">Original styled biography</p>'
                : MARKDOWN_MARKER + '# Original\n\n**Biography**';
              app.state.profiles[1].content = app.state.profiles[0].content;
              await page.setViewportSize({ width, height: 1000 });
              await page.goto(base + '/users/' + username + (editing ? '/edit' : ''));
              const host = editing ? page : page.frameLocator('iframe.profile-shell__document');
              const visual =
                site === 'current' && (!editing || styled) ? host.frameLocator('iframe.profile-surface__frame') : host;
              if (mode !== 'anonymous')
                await host.locator('.notification-bell[data-has-notifs]').waitFor({ state: 'attached' });
              if (!editing) await visual.locator('.kink_tools > .kinks').first().waitFor({state:'attached'});
              if ((!editing || styled) && site === 'current') await host.locator('header.profile-appearance').waitFor();
              if (editing && styled) await visual.locator('.bio-card').waitFor();
              if (mode !== 'anonymous')
                await host
                  .locator('.notification-bell ion-icon')
                  .evaluate((node) => node.componentOnReady?.());
              await host.locator('header').evaluate(async (node) => {
                await node.ownerDocument.fonts.ready;
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              });
              const capture = async (scope, selectors) => {
                const result = {};
                for (const selector of selectors)
                  result[selector] = await scope.locator(selector).evaluateAll((nodes) =>
                    nodes.map((node) => {
                      const style = getComputedStyle(node),
                        box = node.getBoundingClientRect();
                      let x = box.x,
                        y = box.y;
                      for (let win = node.ownerDocument.defaultView; win.frameElement; win = win.parent) {
                        const frame = win.frameElement.getBoundingClientRect();
                        x += frame.x;
                        y += frame.y;
                      }
                      return {
                        x,
                        y,
                        width: box.width,
                        height: box.height,
                        color: style.color,
                        background: style.backgroundColor,
                        font: style.font,
                        padding: style.padding,
                        margin: style.margin,
                        cursor: style.cursor,
                        border: style.border,
                        decoration: style.textDecorationLine,
                      };
                    }),
                  );
                return result;
              };
              const header = await capture(host, [
                'header',
                'header h1',
                'header h1>a',
                '#title .show-desktop',
                '#title .show-mobile',
                'header .user-tools',
                'header .username',
                'header a[href="/browse"]',
                'header .notification-bell',
                'header .user-tools a[href$="/edit"]',
              ]);
              const content = await capture(visual, [
                '#user > .task-tools',
                'h2.one-line',
                '.gios-user-grid',
                '.kink_tools > .kinks',
                '.details__container > .task-tools',
                '.bio-card',
                '.wall_editor > #wall',
                '#user > [data-controller="go"]',
                '#user > [data-controller="go"] .link',
                '.markdown-editor__toolbar',
                '.wall_editor > .task-tools',
              ]);
              if (editing && styled && site === 'current') {
                const toolbar = await capture(host, ['[data-profile-panel=editor-controls] > .task-tools']);
                content['.wall_editor > .task-tools'] = toolbar['[data-profile-panel=editor-controls] > .task-tools'];
              }
              const key = `${styled ? 'styled' : 'plain'}-${mode}-${width}-${theme}`;
              snapshots.push({ site, key, header, content });
              await page.screenshot({ path: artifact + '/' + site + '-' + key + '.png', fullPage: true });
            }
      await page.close();
    }
    for (const actual of snapshots.filter((row) => row.site === 'current')) {
      const reference = snapshots.find((row) => row.site === 'main' && row.key === actual.key);
      for (const group of ['header', 'content'])
        for (const [selector, elements] of Object.entries(reference[group])) {
          const got = actual[group][selector];
          if (got.length !== elements.length) {
            differences.push(`${actual.key} ${selector}: count ${elements.length} != ${got.length}`);
            continue;
          }
          elements.forEach((element, index) => {
            for (const [key, value] of Object.entries(element))
              if (
                typeof value === 'number' ? Math.abs(value - got[index][key]) > 1 : value !== got[index][key]
              )
                differences.push(
                  `${actual.key} ${selector}[${index}].${key}: ${value} != ${got[index][key]}`,
                );
          });
        }
    }
    await writeFile(artifact + '/comparison.json', JSON.stringify({ snapshots, differences }, null, 2));
    assert.deepEqual(differences, []);
  },
);

test('profile, editor, style and interest pages all render with the Rails fallback unavailable', async (t) => {
  const { get } = await fixture(t);
  for (const path of [
    '/users/Alice',
    '/users/Alice/edit',
    '/users/7/details',
    '/profiles',
    '/users/7/profiles',
    '/profiles/41',
    '/profiles/43/preview',
    '/users/Alice/kinks',
    '/kinks/new',
    '/kinks/21',
    '/link_lists',
    '/link_lists?filter=mine',
    '/link_lists/21',
  ]) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get('x-walltaker-renderer'), 'node-native', path);
    const body = await r.text();
    assert.doesNotMatch(body, /undefined/);
  }
});
test('Back to browse leaves the interests frame while its filters remain in the frame',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async t => {
    const { chromium } = await import('playwright-core');
    const { get, router } = await fixture(t);
    router.add('GET', '/browse', ctx => ctx.send(200, '<!doctype html><h1>Browse destination</h1>', {
      'content-type': 'text/html; charset=utf-8',
    }));
    const base = new URL((await get('/link_lists')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const filtered of [false, true]) {
      await page.goto(base + '/link_lists');
      if (filtered) {
        const filtering = page.waitForResponse(response =>
          new URL(response.url()).pathname === '/link_lists' && new URL(response.url()).searchParams.get('filter') === 'mine');
        await page.getByRole('button', { name: 'Just my kinks', exact: true }).click();
        const response = await filtering;
        assert.equal((await response.request().allHeaders())['turbo-frame'], 'link_lists');
        await page.getByRole('button', { name: 'All kinks', exact: true }).waitFor();
        assert.equal(page.url(), base + '/link_lists');
      }
      const navigating = page.waitForResponse(response => new URL(response.url()).pathname === '/browse');
      await page.getByRole('link', { name: 'Back to browse', exact: true }).click();
      const response = await navigating;
      assert.equal(response.status(), 200);
      assert.equal((await response.request().allHeaders())['turbo-frame'], undefined,
        'Back to browse must leave the link_lists frame');
      await page.waitForURL(base + '/browse');
      await page.getByRole('heading', { name: 'Browse destination', exact: true }).waitFor();
      assert.equal(await page.getByText('Content missing', { exact: true }).count(), 0);
    }
    assert.deepEqual(errors, []);
  });

test('custom profile content stays inside its document and report controls remain in the outer shell', async (t) => {
  const { get } = await fixture(t, { anonymous: true });
  const shell = await get('/users/Alice');
  const body = await shell.text();
  assert.match(body, /class="profile-shell__document"/);
  assert.match(body, /class="profile-shell__report"/);
  assert.doesNotMatch(body, /<h1>Original/);
  assert.doesNotMatch(body, /OWNER-KEY/);
  assert.equal((await get('/users/Alice/profile-document')).headers.get('location'), '/users/Alice');
  const document = await get('/users/Alice/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.equal(document.status, 200);
  assert.equal(document.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(shell.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(document.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(document.headers.get('content-security-policy'), /frame-src 'self';/);
  assert.equal(document.headers.get('x-frame-options'), 'SAMEORIGIN');
  const content = await document.text();
  assert.match(content, /<base\s+target="_top"\s*\/?>/);
  assert.match(formattingDocuments(content)[0], /<h1>Original/);
  assert.doesNotMatch(content, /OWNER-KEY/);
  assert.equal((await get('/users/Alice/edit')).headers.get('location'), '/login');
  assert.equal((await get('/profiles')).headers.get('location'), '/login');
});
test('own document contains private key only for the owner; foreign writes and private styles stay protected', async (t) => {
  const { get } = await fixture(t);
  const own = await get('/users/Alice/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  const ownHTML = await own.text();
  const ownSurface = formattingDocuments(ownHTML)[0];
  assert.match(ownSurface, /OWNER-KEY-SENTINEL/);
  assert.match(ownSurface, /id="orgasm_form"/);
  assert.doesNotMatch(ownHTML, /data-profile-protected-tools|data-profile-protected-slot="owner-tools"/);
  assert.doesNotMatch(ownSurface, /name="authenticity_token"|name="csrf-token"/);
  const other = await get('/users/Bob/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.doesNotMatch(await other.text(), /OWNER-KEY-SENTINEL/);
  for (const path of ['/users/Bob/profile-surface', '/profiles/43/preview']) {
    assert.doesNotMatch(await (await get(path)).text(), /OWNER-KEY-SENTINEL|id="orgasm_form"|id="api_key_form"/);
  }
  assert.equal((await get('/users/Bob/edit')).headers.get('location'), '/users/Bob');
  assert.equal((await get('/users/8', post({ _method: 'patch', 'user[details]': 'Stolen' }))).status, 403);
  assert.equal((await get('/profiles/42')).status, 404);
  assert.equal(
    (await get('/profiles/42', post({ _method: 'patch', 'profile_adder_form[profile_id]': '42' }))).status,
    403,
  );
  assert.equal(
    (await get('/profiles/42', post({ _method: 'patch', 'profile_rename_form[name]': 'Stolen' }))).status,
    403,
  );
});
test('Markdown saves use Node preparation, filter blocked domains, record seen domains and enforce CSRF', async (t) => {
  const { state, get } = await fixture(t);
  const result = await get(
    '/users/7',
    post({
      _method: 'patch',
      'user[details]': '# Saved\n\n[Blocked](https://blocked.invalid) [OK](https://example.com)',
      'user[advanced]': 'true',
    }),
  );
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), '/users/Alice');
  const saved = state.profiles[0].content;
  assert.ok(saved.startsWith(MARKDOWN_MARKER));
  assert.doesNotMatch(saved, /https:\/\/blocked/);
  assert.match(saved, /https:\/\/example.com/);
  assert.ok(state.calls.some((c) => c.group === 'moderation' && c.op === 'domain-seen'));
  const invalid = await get(
    '/users/7',
    post({ _method: 'patch', authenticity_token: 'bad', 'user[details]': 'Must not save' }),
  );
  assert.equal(invalid.status, 422);
  assert.equal(state.profiles[0].content, saved);
});
test('mode switching excludes prefetch/HEAD/foreign GETs and converts prepared Markdown once', async (t) => {
  const { state, get } = await fixture(t);
  await get('/users/Alice/toggle_details_mode', { method: 'HEAD' });
  assert.equal(state.users[0].advanced, false);
  assert.equal(
    (await get('/users/Alice/toggle_details_mode', { headers: { 'sec-fetch-site': 'cross-site' } })).status,
    403,
  );
  assert.equal(state.users[0].advanced, false);
  assert.equal((await get('/users/Alice/toggle_details_mode')).status, 302);
  assert.equal(state.users[0].advanced, true);
  assert.match(state.profiles[0].content, /<h1>Original/);
  const editor = await get('/users/Alice/edit');
  const body = await editor.text();
  assert.match(body, /data-wall-editor-source-url-value=/);
  assert.doesNotMatch(body, /data-wall-editor-source-value=|hey-monaco-editor|EDITORSPLIT/);
  await get(
    '/users/7',
    post({
      _method: 'patch',
      'user[details]': '<div>HTML</div><!-- EDITORSPLIT --><style>body {--accent:red}</style>',
    }),
  );
  assert.match(state.profiles[0].content, /EDITORSPLIT/);
});
test('style create, rename, share, install, select and delete preserve Node ownership and fresh state', async (t) => {
  const { state, get } = await fixture(t);
  assert.equal((await get('/profiles', post({}))).status, 303);
  assert.equal(state.users[0].profile_id, 44);
  await get(
    '/profiles/44',
    post({ _method: 'patch', 'profile_rename_form[name]': 'Renamed', 'profile_rename_form[profile_id]': '42' }),
  );
  assert.equal(state.profiles.find((p) => p.id === 44).name, 'Renamed');
  const invalid = await get('/profiles/44', post({ _method: 'patch' }));
  assert.equal(invalid.status, 400);
  assert.equal(state.profiles.find((p) => p.id === 44).public, false);
  const share = await get('/profiles/44', post({ _method: 'patch', 'profile[public]': '1' }));
  assert.match(share.headers.get('content-type'), /turbo-stream/);
  assert.match(await share.text(), /checked/);
  await get('/profiles/43', post({ _method: 'patch', 'profile_adder_form[profile_id]': '43' }));
  assert.equal(state.users[0].profile_id, 45);
  await get('/users/7/profile', post({ 'profile_selector_form[profile_id]': '41' }));
  assert.equal(state.users[0].profile_id, 41);
  await get('/profiles/44', post({ _method: 'delete' }));
  assert.ok(!state.profiles.some((p) => p.id === 44));
});
test('shared style previews use the signed-in viewer chart instead of mock-user statistics', async (t) => {
  const { state, get } = await fixture(t);
  state.statistics = {
    Alice: {
      days: [
        { day: '2026-10-24', count: 2 },
        { day: '2026-10-25', count: 3 },
      ],
      total: 5,
      caused: 7,
      nnn_enabled: true,
      current: { year: 2026 },
    },
    Bob: { days: [{ day: '2026-10-25', count: 99 }], total: 99, caused: 99 },
  };
  const response = await get('/profiles/43/preview');
  assert.equal(response.status, 200);
  const body = await response.text(),
    chart = formattingDocuments(body)[0].match(/data-dashboard-chart-data-value="([^"]*)"/);
  assert.deepEqual(JSON.parse(chart[1].replaceAll('&quot;', '"')), [
    ['2026-10-24', 2],
    ['2026-10-25', 3],
  ]);
  assert.match(body, /Had 5 orgasms in the last 7 days/);
  assert.match(body, /Caused 7 orgasms/);
  assert.doesNotMatch(body, /OWNER-KEY|No Nut November|api_key_form/);
  assert.ok(
    state.calls.some(
      (c) => c.group === 'tracker' && c.op === 'statistics' && c.input.actor_id === 7 && c.input.username === 'Alice',
    ),
  );
  state.anonymous = true;
  state.calls = [];
  assert.equal((await get('/profiles/43/preview')).headers.get('location'), '/login');
  assert.ok(!state.calls.some((c) => c.group === 'tracker'));
});

test('style previews have an independent identity without Evil’s real relationships or account actions', async (t) => {
  const { state, get } = await fixture(t);
  state.users[0].admin = true;
  Object.assign(state.users[1], { username: 'evil', viewing_link_id: 12 });
  state.leashes = [
    { id: 91, master_id: 7, pet_id: 8, flair: 'REAL-LEASH-FLAIR', created_at: now },
    { id: 92, master_id: 8, pet_id: 7, created_at: now },
  ];
  state.icons = [{ id: 1, user_id: 8, icon_name: 'REAL-USER-ICON' }];
  const before = structuredClone({ users: state.users, leashes: state.leashes });
  const response = await get('/profiles/43/preview');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /BrightFeather/);
  assert.match(formattingDocuments(body)[0], />Shared<\/div>/);
  assert.doesNotMatch(
    body,
    /user-leash|user-kennel|REAL-LEASH-FLAIR|REAL-USER-ICON|Currently viewing|\/mod_tools\/users\/assume\/|Edit my details|OWNER-KEY/,
  );
  assert.deepEqual({ users: state.users, leashes: state.leashes }, before);
  const original = await get('/users/evil/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.equal(original.status, 200);
  const realBody = await original.text();
  assert.match(realBody, /user-leash/);
  assert.match(realBody, /user-kennel/);
  assert.match(realBody, /REAL-LEASH-FLAIR/);
  assert.match(realBody, /Currently viewing/);
  // With no Evil account, the API uses the viewer as its base. That identity
  // must be isolated in exactly the same way.
  state.users.splice(1, 1);
  state.users[0].api_key = 'OWNER-KEY';
  state.profiles.find((p) => p.id === 43).user_id = 7;
  const fallback = await get('/profiles/43/preview');
  assert.equal(fallback.status, 200);
  assert.doesNotMatch(
    await fallback.text(),
    /user-leash|user-kennel|REAL-LEASH-FLAIR|\/mod_tools\/users\/assume\/|OWNER-KEY/,
  );
});

test('admin login from a user profile submits a protected POST and rotates the session at the top level', async (t) => {
  const { state, get } = await fixture(t);
  state.users[0].admin = true;
  const response = await get('/users/Bob/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.equal(response.status, 200);
  const body = await response.text(),
    form = /<form\b[^>]*method="post"[^>]*action="(\/mod_tools\/users\/assume\/8)"([^>]*)>([\s\S]*?)<\/form>/.exec(
      formattingDocuments(body)[0],
    );
  assert.ok(form);
  assert.match(body, /<base\s+target="_top"\s*\/?>/);
  assert.match(form[2], /data-turbo-frame="_top"/);
  assert.match(form[2], /data-turbo="false"/);
  assert.match(form[3], /Log in as Bob/);
  assert.doesNotMatch(body, /<a[^>]*href="\/mod_tools\/users\/assume\//);
  assert.doesNotMatch(form[3], /authenticity_token/);
  const csrf = /name="csrf-token" content="([^"]+)"/.exec(body)?.[1];
  assert.equal(csrf, 'valid');
  state.calls = [];
  assert.equal((await get(form[1])).status, 405);
  assert.equal(state.calls.length, 0);
  assert.equal((await get(form[1], post({ authenticity_token: 'invalid' }))).status, 422);
  assert.ok(!state.calls.some((c) => c.op === 'assume' || c.op === 'user-assume'));
  state.users[0].admin = false;
  assert.equal((await get(form[1], post({}))).status, 403);
  assert.ok(!state.calls.some((c) => c.op === 'assume' || c.op === 'user-assume'));
  const ordinary = await get('/users/Bob/profile-document', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.doesNotMatch(await ordinary.text(), /\/mod_tools\/users\/assume\//);
  state.users[0].admin = true;
  state.calls = [];
  const assumed = await get(form[1], post({ authenticity_token: csrf }));
  assert.equal(assumed.status, 303);
  assert.equal(assumed.headers.get('location'), '/');
  assert.ok(assumed.headers.getSetCookie().some((c) => c.startsWith('walltaker_session=assumed-session')));
  assert.equal(state.calls.find((c) => c.group === 'moderation' && c.op === 'user-assume').input.user_id, '8');
  assert.equal(state.calls.find((c) => c.group === 'browser' && c.op === 'assume').input.user_id, '8');
});
test('kink CRUD and stars update frames without stale context; e621 test updates its status', async (t) => {
  const { state, get } = await fixture(t);
  const star = await get('/kinks/21/star', post({}));
  assert.match(star.headers.get('content-type'), /turbo-stream/);
  const body = await star.text();
  assert.match(body, /name="star-outline"/);
  assert.doesNotMatch(body, /name="star"/);
  const added = await get('/kinks', post({ 'kink[name]': 'new_kink' }));
  assert.match(await added.text(), /new_kink/);
  const removed = await get('/kinks/22', post({ _method: 'delete' }));
  assert.match(await removed.text(), /action="remove" target="kink_22"/);
  assert.ok(!state.memberships.some((h) => h.kink_id === 22));
  assert.match(await (await get('/kinks/21/test/e621', post({}))).text(), /target="kink_21_e621_status"/);
  assert.ok(state.calls.some(call => call.group === 'social' && call.op === 'kink-check'));
  assert.ok(!state.calls.some(call => call.group === 'e621'));
});
test('native kink submissions redirect to the profile instead of displaying stream markup', async (t) => {
  const { state, get } = await fixture(t);
  const native = (fields) => ({
    ...post(fields),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
  });
  for (const [path, fields] of [
    ['/kinks', { 'kink[name]': 'new_kink' }],
    ['/kinks/22/star', {}],
    ['/kinks/22', { _method: 'delete' }],
    ['/kinks', { 'kink[name]': '' }],
  ]) {
    const response = await get(path, native(fields));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/users/Alice');
    assert.doesNotMatch(await response.text(), /<turbo-stream/);
  }
  assert.ok(!state.memberships.some((h) => h.kink_id === 22));
  const error = await get('/kinks', post({ 'kink[name]': '' }));
  assert.equal(error.status, 422);
  assert.match(error.headers.get('content-type'), /turbo-stream/);
  assert.match(await error.text(), /Name cannot be blank/);
});
test('profile sanitization retains layouts but strips scripts, handlers and unsafe URLs', () => {
  const html = renderedProfile(
    '<style>body {--accent:red}</style><div class="split"><script>alert(1)</script><img src="javascript:alert(1)" onerror="alert(1)"><a href="javascript:alert(1)">Click</a><iframe src="https://example.com"></iframe></div>',
    true,
  );
  assert.doesNotMatch(html, /<style|style=|class=|<iframe/);
  assert.doesNotMatch(html, /script|onerror|javascript/);
  assert.doesNotMatch(html, /iframe/);
  assert.equal(dumpMarkdown('x'.repeat(50001)).length, MARKDOWN_MARKER.length + 50001);
});
test('trusted-page sanitization strips CSS while ordinary content remains readable', () => {
  const css = 'html {scroll-behavior: smooth} :root {--accent: #800e5a} .details {border: 3px solid var(--accent)}';
  const source = '<div class="details" style="scroll-behavior: smooth">Biography</div><style>' + css + '</style>';
  const rendered = renderedProfile(source, true);
  assert.ok(!rendered.includes(css));
  assert.doesNotMatch(rendered, /<style|style=|class=/);
  assert.match(rendered, /Biography/);
  assert.equal(sanitizeProfileHTML(rendered), rendered);
  for (const property of ['behavior', 'BEHAVIOR', '-moz-binding']) {
    const dangerous = sanitizeProfileHTML(
      '<style>body {' +
        property +
        ': url(https://example.com/payload)}</style><p style="' +
        property +
        ': url(https://example.com/payload)">Biography</p>',
    );
    assert.doesNotMatch(dangerous, /<style|style=|payload/);
    assert.match(dangerous, /<p>Biography<\/p>/);
  }
});
test('stored CSS is confined to sandboxed formatting documents across public and preview routes', async (t) => {
  const { state, get } = await fixture(t);
  const css = 'html {scroll-behavior: smooth} :root {--accent: #800e5a} .details {border: 3px solid var(--accent)}';
  const source =
    '<div class="details" style="scroll-behavior: smooth">Custom biography</div><!-- EDITORSPLIT --><style>' +
    css +
    '</style>';
  state.users[0].advanced = true;
  state.profiles[0].content = source;
  for (const path of [
    '/users/Alice/profile-document',
    '/users/7/details',
    '/profiles/41/preview',
    '/users/Alice/edit',
  ]) {
    const response = await get(path, {
      headers: path.endsWith('profile-document') ? { 'sec-fetch-dest': 'iframe' } : {},
    });
    assert.equal(response.status, 200, path);
    const body = await response.text();
    const fragments = formattingDocuments(body);
    assert.equal(fragments.length, 1);
    assert.match(fragments[0], /script-src 'none'/);
    assert.ok(fragments[0].includes(css), 'original CSS is restored inside the isolated document');
    const outer = parseDocument(body);
    const profileFrames = DomUtils.findAll(node => node.name === 'iframe', outer.children);
    for (const frame of profileFrames) {
      assert.doesNotMatch(frame.attribs.sandbox, /allow-scripts/);
      delete frame.attribs.srcdoc;
    }
    assert.ok(!DomUtils.getOuterHTML(outer).includes(css), path + ' must keep CSS out of trusted markup');
  }
  assert.equal(state.profiles[0].content, source);
  const original = await get('/users/Alice/profile-source');
  assert.equal(original.status, 200);
  assert.equal((await original.json()).content, source);
  assert.equal((await get('/users/Bob/profile-source')).status, 403);
});
test('domain filtering covers HTML/CSS, subdomains, overrides, Markdown references and IDN normalization', () => {
  const rules = [
    { domain: 'blocked.invalid', status: 2 },
    { domain: 'allowed.blocked.invalid', status: 1 },
  ];
  const html = filterProfileDomains(
    '<a href="https://sub.blocked.invalid">bad</a><style>body{background:url(https://blocked.invalid/a)} @import "https://blocked.invalid/style";</style><img src="https://allowed.blocked.invalid/ok">',
    rules,
  );
  assert.deepEqual(html.blocked_domains, ['blocked.invalid']);
  assert.doesNotMatch(html.content, /https:\/\/sub\.blocked/);
  assert.match(html.content, /https:\/\/allowed.blocked/);
  assert.match(html.content, /url\(""\)/);
  const md = filterProfileDomains(
    MARKDOWN_MARKER + '[bad][ref]\n\n[ref]: https://blocked.invalid\n\n![bad](https://blocked.invalid/a)',
    rules,
  );
  assert.doesNotMatch(md.content, /https:\/\/blocked.invalid/);
  assert.equal(normalizeHostname('BÜCHER.DE.'), 'xn--bcher-kva.de');
  assert.equal(normalizeHostname('invalid..host'), null);
});

test('native profile editors and style pages preserve original static paragraph wording', async () => {
  const { readFile } = await import('node:fs/promises');
  const { profilePages } = await import('../src/templates/profiles.js');
  const u = { id: 7, username: 'Alice', set_count: 10, advanced: false, profile_id: 41 },
    p = { id: 41, user_id: 7, name: 'Style', content: '', public: true, updated_at: now };
  const v = {
    baseUrl: 'http://localhost',
    user: u,
    targetUser: u,
    profile: p,
    users: new Map([['7', u]]),
    graph: { users: [u], profiles: [p], memberships: [], kinks: [], links: [] },
    profile_ids: [41],
    link_ids: [],
    past_link_ids: [],
    isCurrent: true,
    editing: false,
    details: '',
    renderedDetails: '<p>Biography</p>',
    statistics: { days: [], total: 0, caused: 0 },
    orgasmForm: { pornlizard: null, friends: [], recent_setters: [] },
    csrf: 'test',
    asset: (n) => '/node-assets/' + n,
    stream: () => '',
    globalStream: () => '',
    flash: {},
  };
  const plain = (s) =>
    String(s)
      .replace(/<[^>]*>/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  for (const [source, name, values] of [
    ['app/views/users/show.html.erb', 'profile-user', v],
    [
      'app/views/users/_details_edit_advanced.html.erb',
      'profile-user',
      { ...v, editing: true, targetUser: { ...u, advanced: true }, editorHTML: '' },
    ],
    ['app/views/profiles/show.html.erb', 'profile-style', v],
    [
      'app/views/profiles/index.html.erb',
      'profile-styles',
      { ...v, count: 0, profiles: [], targetUser: null, page: 1 },
    ],
  ]) {
    const output = plain(profilePages[name](values));
    for (const paragraph of copy.paragraphs[source]) {
      if (paragraph.includes('This will delete')) continue;
      assert.ok(output.includes(plain(paragraph)), source + ': ' + plain(paragraph));
    }
  }
});
test('By Kinks filter buttons preserve GET parameters and profile kink forms work inside documents', async () => {
  const { profilePages } = await import('../src/templates/profiles.js');
  const v = {
    user: { id: 7 },
    targetUser: { id: 7, username: 'Alice' },
    users: new Map(),
    graph: { memberships: [], kinks: [] },
    isCurrent: true,
    csrf: 'test',
    query: 'some kink',
    mine: false,
    kinks: [],
    previews: {},
    page: 1,
    count: 0,
  };
  const output = String(profilePages['profile-community'](v));
  assert.match(output, /method="get" action="\/link_lists"/);
  assert.match(output, /name="filter" value="mine"/);
  assert.match(output, /name="q" value="some kink"/);
  v.graph.memberships = [{ id: 1, user_id: 7, kink_id: 21 }];
  v.graph.kinks = [{ id: 21, name: 'test_kink' }];
  const tools = String(profilePages['profile-interests'](v));
  assert.match(tools, /id="kink_tools" data-turbo="true"/);
  assert.match(tools, /id="kink_form" class="kink_form" data-turbo="true"/);
  for (const action of ['/kinks/21', '/kinks/21/star'])
    assert.ok(
      tools
        .match(/<form[^>]*>/g)
        .some((form) => form.includes(`action="${action}"`) && form.includes('data-turbo="true"')),
    );
});

test(
  'kink controls update inside a profile document without navigating the outer page',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage(),
      errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    await page.goto(base + '/users/Alice');
    const profile = page.frameLocator('iframe.profile-shell__document').frameLocator('iframe.profile-content__frame');
    await profile.locator('#kink_21').waitFor();
    const request = page.waitForRequest((r) => new URL(r.url()).pathname === '/kinks/21' && r.method() === 'POST');
    await profile.locator('#kink_21 form[action="/kinks/21"] button').click();
    assert.equal((await request).resourceType(), 'fetch', 'Removal must use the trusted parent bridge');
    await profile.locator('#kink_21').waitFor({ state: 'detached' });
    assert.ok(!state.memberships.some((h) => h.kink_id === 21));
    await profile.locator('#kink_name').fill('new_kink');
    await profile.locator('#kink_form input[type="submit"]').click();
    await profile.locator('#kink_22').waitFor();
    await profile.locator('#kink_22 form[action="/kinks/22/star"] button').click();
    await profile
      .locator('#kink_22 form[action="/kinks/22/star"] ion-icon[name="star"]')
      .waitFor({ state: 'attached' });
    assert.ok(state.memberships.find((h) => h.kink_id === 22).is_starred);
    await profile.locator('#kink_22 form[action="/kinks/22"] button').click();
    await profile.locator('#kink_22').waitFor({ state: 'detached' });
    assert.equal(page.url(), base + '/users/Alice');
    assert.ok(page.frames().some((frame) => frame.url() === base + '/users/Alice/profile-document'));
    assert.deepEqual(errors, []);
  },
);

test(
  'the editor previews full-page styling and saved changes without exposing its source fields',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.profiles[0].name = 'PRIVATE-STYLE-SENTINEL';
    state.profiles[0].public = false;
    const source =
      '<div class="details">Full profile preview</div><video id="background-video" muted></video><script>top.editorExecuted=true</script>';
    const css =
      'body{grid-template-columns:1fr;background:rgb(31,21,41)}body>*{grid-column:1/-1}main{grid-column:1/-1;width:100%;max-width:none;padding:0}.details{width:100%}h2.one-line{font-size:50px}.kinks{border:7px dashed red}#background-video{position:fixed;inset:0;width:100vw;height:100vh;z-index:-1;pointer-events:none}textarea,.monaco-editor{display:none!important}';
    state.profiles[0].content = source;
    state.profiles[0].css_source = css;
    const base = new URL((await get('/users/Alice/edit')).url).origin;
    assert.equal((await get('/users/Bob/profile-surface?editing=1')).status, 403);
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
      errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', (dialog) => dialog.accept());
    await page.addInitScript(() => {
      try {
        localStorage.setItem('age', 'true');
      } catch {}
    });
    await page.route('**/*', (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + '/users/Alice/edit');
      const visual = page.frameLocator('iframe.profile-surface__frame');
      await visual.locator('.details').waitFor();
      await page.locator('header.profile-appearance').waitFor();
      const frame = page.locator('iframe.profile-surface__frame');
      assert.equal(await frame.evaluate((node) => node.getBoundingClientRect().width), width);
      assert.ok((await frame.evaluate((node) => node.getBoundingClientRect().height)) > 480);
      assert.equal(
        await visual.locator('h2.one-line').evaluate((node) => getComputedStyle(node).fontSize),
        '50px',
      );
      assert.equal(
        await visual.locator('.kinks').evaluate((node) => getComputedStyle(node).borderTopWidth),
        '7px',
      );
      assert.equal(
        await visual.locator('#background-video').evaluate((node) => node.getBoundingClientRect().width),
        width,
      );
      assert.equal(
        await visual
          .locator(
            'script,textarea,[data-wall-editor-target],#profiles_manager,input[name=authenticity_token],.user-content iframe',
          )
          .count(),
        0,
      );
      assert.ok(!(await visual.locator('body').innerText()).includes('PRIVATE-STYLE-SENTINEL'));
      assert.ok((await page.locator('#profiles_manager').innerText()).includes('PRIVATE-STYLE-SENTINEL'));
      assert.equal(await frame.getAttribute('sandbox'), 'allow-same-origin');
      await page.waitForFunction(() => !document.querySelector('[data-wall-editor-target=editor]').disabled);
      assert.equal(await page.locator('[data-wall-editor-target=editor]').inputValue(), source);
      if (process.env.WALLTAKER_TEST_ARTIFACT_DIR) {
        await page.screenshot({
          path: process.env.WALLTAKER_TEST_ARTIFACT_DIR + '/editor-preview-top-' + width + '.png',
          fullPage: true,
        });
      }
      await visual.locator('[data-profile-protected-slot="editor-fields"]').scrollIntoViewIfNeeded();
      await page.locator('[data-wall-editor-target=cssCode] .monaco-editor').waitFor();
      await page.locator('[data-wall-editor-target=cssCode] .monaco-editor').click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.insertText(css + ' .details{color:rgb(10,80,120)}');
      await page.keyboard.press('ControlOrMeta+s');
      await page.waitForFunction(
        () => document.querySelector('[data-wall-editor-target=saveBtnText]').textContent === 'Saved!',
      );
      await page.waitForFunction(() => {
        const node = document
          .querySelector('iframe.profile-surface__frame')
          ?.contentDocument?.querySelector('.details');
        return node && node.ownerDocument.defaultView.getComputedStyle(node).color === 'rgb(10, 80, 120)';
      });
      assert.equal(await page.evaluate(() => window.editorExecuted), undefined);
      assert.ok(state.requests.some((path) => path === '/users/Alice/profile-surface?editing=1'));
      if (process.env.WALLTAKER_TEST_ARTIFACT_DIR) {
        const { mkdir } = await import('node:fs/promises');
        await mkdir(process.env.WALLTAKER_TEST_ARTIFACT_DIR, { recursive: true });
        await page.screenshot({
          path: process.env.WALLTAKER_TEST_ARTIFACT_DIR + '/full-page-editor-' + width + '.png',
          fullPage: true,
        });
      }
    }
    state.profiles[0].css_source = 'body{display:none!important}';
    await page.goto(base + '/users/Alice/edit');
    await page.locator('.profile-editor-fallback').waitFor();
    await page.locator('[data-wall-editor-target=cssCode] .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(css);
    await page.keyboard.press('ControlOrMeta+s');
    await page.frameLocator('iframe.profile-surface__frame').locator('.details').waitFor();
    assert.equal(await page.locator('.profile-editor-fallback').count(), 0);
    assert.deepEqual(errors, []);
    state.users[0].advanced = false;
    await page.goto(base + '/users/Alice/edit');
    await page.waitForFunction(() => !document.querySelector('[data-markdown-editor-target=input]').disabled);
    assert.equal(await page.locator('[data-markdown-editor-target=status]').textContent(), '');
    assert.equal(await page.locator('[data-markdown-editor-target=status]').isVisible(), false);
  },
);

test('editor loads original source as text and cannot be hidden by stored CSS',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    const source = '<style>body,textarea,header{display:none!important}</style><iframe hidden src="https://example.test"></iframe><svg onload="window.sourceRan=true"></svg><p>Original</p><!-- EDITORSPLIT -->';
    state.profiles[0].content = source;
    state.profiles[0].css_source = 'body{display:none!important}';
    const base = new URL((await get('/users/Alice/edit')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.goto(base + '/users/Alice/edit');
    const editor = page.locator('[data-wall-editor-target="editor"]');
    await page.waitForFunction(() => !document.querySelector('[data-wall-editor-target="editor"]').disabled);
    assert.equal(await editor.inputValue(), source);
    await page.locator('[data-wall-editor-target=htmlCode] .monaco-editor').waitFor();
    assert.ok(await page.locator('[data-wall-editor-target=htmlCode]').isVisible());
    assert.ok(await page.locator('body > header').isVisible());
    assert.equal(await page.locator('[data-wall-editor-target="csseditor"]').inputValue(), state.profiles[0].css_source);
    assert.equal(await page.locator('iframe.profile-content__frame').count(), 1);
    assert.doesNotMatch(await page.locator('iframe.profile-content__frame').getAttribute('sandbox'), /allow-scripts/);
    assert.equal(await page.evaluate(() => window.sourceRan), undefined);
    await page.goto(base + '/users/Alice');
    const profile = page.frameLocator('iframe.profile-shell__document');
    const formatting = profile.frameLocator('iframe.profile-content__frame');
    await formatting.locator('.user-content').first().waitFor({ state: 'attached' });
    assert.ok(await profile.locator('body > header').isVisible());
    assert.equal(await formatting.locator('.user-content iframe, .user-content script, .user-content svg').count(), 0);
    assert.equal(await formatting.locator('[title=\"Edit my details\"]').count(),1);
    assert.equal(await profile.locator('header [title=\"Edit my details\"]').count(),0);
    assert.equal(state.profiles[0].content, source, 'rendering must preserve original database source');

    state.users[0].advanced = false;
    const markdownSource = '**原文 👩🏽‍💻** [blocked link](https://blocked.invalid/original)\n' + source;
    state.profiles[0].content = MARKDOWN_MARKER + markdownSource;
    await page.goto(base + '/users/Alice/edit');
    const markdownInput = page.locator('[data-markdown-editor-target="input"]');
    await page.waitForFunction(() => !document.querySelector('[data-markdown-editor-target="input"]').disabled);
    assert.equal(await markdownInput.inputValue(), markdownSource, 'Markdown also fetches exact unrendered original source');
    assert.ok(await markdownInput.isVisible());
    assert.ok(await page.locator('body > header').isVisible());
    assert.equal(await page.evaluate(() => window.sourceRan), undefined);
  });

test('isolated profile formatting retains styling while scripts, controls and active attributes stay forbidden', () => {
  const source = '<style>.bio {color:purple}</style><section id="bio" class="bio" style="padding:12px" onclick="alert(1)">Hello</section><script>alert(1)</script><form><input name="password"></form><iframe src="https://example.com"></iframe>';
  const safe = sanitizeProfileHTML(source, { isolated: true });
  assert.match(safe, /<style>\.bio/);
  assert.match(safe, /id="bio" class="bio" style="padding:12px"/);
  assert.doesNotMatch(safe, /<script|onclick|<form|<input|<iframe/);
  assert.doesNotMatch(sanitizeProfileHTML(source), /<style|style=|class=|id=/);
});

test('CSS saves independently, filters blocked stylesheet domains and keeps source available to its owner', async (t) => {
  const { state, get } = await fixture(t);
  state.users[0].advanced = true;
  const response = await get('/users/7', post({
    _method: 'patch', 'user[details]': '<div class="bio">Styled biography</div>',
    'user[css_source]': '.bio{color:purple;background:url(https://blocked.invalid/image.png)}',
  }));
  assert.equal(response.status, 303);
  assert.match(state.profiles[0].css_source, /color:purple/);
  assert.doesNotMatch(state.profiles[0].css_source, /blocked\.invalid/);
  const source = await (await get('/users/Alice/profile-source')).json();
  assert.equal(source.css_source, state.profiles[0].css_source);
  const document = await get('/users/Alice/profile-document', {headers:{'sec-fetch-dest':'iframe'}});
  const formatted = formattingDocuments(await document.text())[0];
  assert.match(formatted, /\.bio\{color:purple/);
  assert.match(formatted, /OWNER-KEY-SENTINEL/);
  assert.doesNotMatch(formatted, /name="csrf-token"|name="authenticity_token"/);
});

test('the restored editor uses local code assets and permits only its local worker', async (t) => {
  const { state, get } = await fixture(t);
  state.users[0].advanced = true;
  const response = await get('/users/Alice/edit');
  const body = await response.text();
  assert.match(body, /Alice\.html/);
  assert.match(body, /Alice\.css/);
  assert.match(body, /full-width editors/);
  assert.match(body, /Learn HTML/);
  assert.match(body, /Learn CSS/);
  assert.match(body, /data-wall-editor-worker-url-value="\/node-assets\/monaco-worker-/);
  assert.match(body, /application-[A-Z0-9]+\.css/);
  assert.match(response.headers.get('content-security-policy'), /worker-src 'self'/);
  assert.doesNotMatch(response.headers.get('content-security-policy'), /script-src[^;]*unsafe-(inline|eval)/);
  assert.match((await get('/users/Alice')).headers.get('content-security-policy'), /worker-src 'none'/);
});

test('restored CSS renders in a sandbox, cannot hide trusted controls or request authenticated actions, and the editor saves it',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.profiles[0].content = '<div class="bio-card">Readable profile</div>';
    state.profiles[0].css_source = '.bio-card{color:rgb(120,40,160);border:3px solid rgb(120,40,160);padding:16px} header,.wall_editor{display:none!important} .intrusion{position:fixed;inset:0;z-index:2147483647} body{background-image:url(/logout)}';
    const base = new URL((await get('/users/Alice/edit')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args:['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport:{width:1440,height:1100} });
    const pageErrors = [], workers = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('worker', worker => workers.push(worker.url()));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(() => localStorage.setItem('age','true'));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.goto(base + '/users/Alice');
    const profile = page.frameLocator('iframe.profile-shell__document');
    const content = profile.frameLocator('iframe.profile-content__frame');
    await content.locator('.bio-card').waitFor();
    assert.equal(await content.locator('.bio-card').evaluate(node => getComputedStyle(node).color), 'rgb(120, 40, 160)');
    assert.ok(await profile.locator('body > header').isVisible());
    assert.ok(await content.locator('[title="Edit my details"]').isVisible());
    assert.equal(await content.locator('meta[name="csrf-token"],input[name="authenticity_token"]').count(),0);
    assert.equal(state.requests.filter(path => path === '/logout').length,0,'profile resources cannot call authenticated application actions');
    assert.doesNotMatch(await profile.locator('body').innerText(), /OWNER-KEY-SENTINEL/);
    assert.match(await content.locator('body').innerText(), /OWNER-KEY-SENTINEL/);
    await page.goto(base + '/users/Alice/edit');
    await page.locator('[data-wall-editor-target="cssCode"] .monaco-editor').waitFor();
    assert.ok(await page.locator('body > header').isVisible());
    assert.ok(await page.locator('[data-wall-editor-target="htmlCode"]').isVisible());
    await page.locator('[data-wall-editor-target="cssCode"] .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText('.bio-card { color: rgb(10, 80, 120); }');
    await page.locator('[data-wall-editor-target="saveBtnText"]').click();
    await page.waitForFunction(() => document.querySelector('[data-wall-editor-target="saveBtnText"]').textContent === 'Saved!');
    assert.equal(state.profiles[0].css_source, '.bio-card { color: rgb(10, 80, 120); }');
    assert.ok(workers.every(url => url.startsWith(base + '/node-assets/')));
    assert.deepEqual(pageErrors, []);
    if (process.env.WALLTAKER_TEST_ARTIFACT_DIR) {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(process.env.WALLTAKER_TEST_ARTIFACT_DIR, {recursive:true});
      await page.screenshot({path:process.env.WALLTAKER_TEST_ARTIFACT_DIR + '/restored-editor.png',fullPage:true});
      if (process.env.WALLTAKER_PROFILE_SNAPSHOT) {
        const { readFile } = await import('node:fs/promises');
        const original = JSON.parse(await readFile(process.env.WALLTAKER_PROFILE_SNAPSHOT, 'utf8'));
        state.profiles[0].content = original.content;
        state.profiles[0].css_source = original.css_source || '';
        await page.goto(base + '/users/Alice');
        const frame = page.frameLocator('iframe.profile-shell__document').frameLocator('iframe.profile-content__frame');
        await frame.locator('.details').waitFor({state:'attached'});
        assert.equal(await frame.locator('style').count() >= 2, true);
        await page.screenshot({path:process.env.WALLTAKER_TEST_ARTIFACT_DIR + '/ggthekitty-isolated-preview.png',fullPage:true});
      }
    }
  });


test('profile CSP allows HTTPS e621 images and media without executable permissions', async () => {
  const { profileFormatting } = await import('../src/templates/profile-formatting.js');
  const body = String(profileFormatting({
    baseUrl: 'https://example.test', asset: name => '/node-assets/' + name,
    targetUser: {username:'Alice',advanced:true}, details:'<p>Safe content</p>',
  }));
  const doc = parseDocument(formattingDocuments(body)[0]);
  const policy = DomUtils.findOne(node => node.name === 'meta' && node.attribs['http-equiv'] === 'Content-Security-Policy',doc.children).attribs.content;
  const directives = new Map(policy.split(';').map(value => {
    const [name, ...sources] = value.trim().split(/\s+/);
    return [name, sources];
  }));
  for (const directive of ['img-src', 'media-src']) {
    assert.ok(directives.get(directive).includes('https://e621.net'));
    assert.ok(directives.get(directive).includes('https://*.e621.net'));
  }
  for (const directive of ['script-src', 'frame-src', 'connect-src', 'worker-src'])
    assert.deepEqual(directives.get(directive), ["'none'"]);
  for (const directive of ['style-src', 'font-src'])
    assert.ok(!directives.get(directive).some(source => source.includes('e621.net')));
});

test('profile images, CSS and muted background video load through the signed streaming proxy',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { readFile } = await import('node:fs/promises');
    const { createMediaServer } = await import('../../e621-media/src/server.js');
    const videoBytes = await readFile(new URL('./fixtures/profile-video.webm', import.meta.url));
    const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZKZkAAAAASUVORK5CYII=','base64');
    const upstreamRequests = [];
    const upstream = http.createServer((req, res) => {
      upstreamRequests.push({path:req.url,headers:req.headers});
      const video = req.url.endsWith('.webm');
      const bytes = video ? videoBytes : imageBytes;
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range && range[2] ? Math.min(Number(range[2]),bytes.length-1) : bytes.length-1;
      res.writeHead(range ? 206 : 200, {
        'content-type': video ? 'video/webm' : 'image/png',
        'content-length':end-start+1, 'accept-ranges':'bytes',
        ...(range ? {'content-range':`bytes ${start}-${end}/${bytes.length}`} : {}),
      });
      res.end(bytes.subarray(start,end+1));
    });
    await new Promise(resolve => upstream.listen(0,'127.0.0.1',resolve));
    t.after(() => new Promise(resolve => {upstream.close(resolve);upstream.closeAllConnections();}));
    const mediaProxy = createMediaServer({
      secretKeyBase:'profile-tests', userAgent:'Walltaker-test (by test on e621)', logger:{warn(){}},
      upstreamRequest:(source,options,callback)=>http.request(new URL(source.pathname,`http://127.0.0.1:${upstream.address().port}`),options,callback),
    });
    const { state, get, router } = await fixture(t);
    router.add('GET','/e621-media',ctx => {ctx.handled=true;mediaProxy.emit('request',ctx.req,ctx.res);},{public:true});
    const image = 'https://static1.e621.net/data/sample/ab/cd/abcdef0123456789abcdef0123456789.jpg';
    const preview = image.replace('/sample/','/preview/');
    const video = image.replace('/sample/','/').replace('.jpg','.webm');
    const source = `<div class="bio-card" style="background-image:url(${image})">Profile</div><img src="${preview}"><video autoplay loop muted playsinline crossorigin="use-credentials" poster="${image}"><source src="${video}"></video>`;
    const css = `.bio-card{min-height:40px;background-image:url("${image}")}`;
    state.users[0].advanced = true;
    state.profiles[0].content = source;
    state.profiles[0].css_source = css;
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('age','true'));
    const directE621 = [];
    await page.route('**/*',async route => {
      if(route.request().url().startsWith(base)) {
        // Exercise a formatting frame that finishes before Stimulus connects.
        if (new URL(route.request().url()).pathname.includes('/application-'))
          await new Promise(resolve => setTimeout(resolve,200));
        return route.continue();
      }
      if(new URL(route.request().url()).hostname.endsWith('.e621.net'))directE621.push(route.request().url());
      return route.abort();
    });
    await page.goto(base+'/users/Alice',{waitUntil:'networkidle'});
    await page.waitForFunction(() => {
      const doc = document.querySelector('iframe.profile-shell__document')?.contentDocument?.querySelector('iframe.profile-content__frame')?.contentDocument;
      const video = doc?.querySelector('video');
      return video && video.readyState >= 2 && !video.paused && video.currentTime > 0;
    },null,{timeout:15000});
    const content = page.frameLocator('iframe.profile-shell__document').frameLocator('iframe.profile-content__frame');
    assert.ok(await content.locator('.user-content img').evaluate(img=>img.complete && img.naturalWidth===1));
    assert.ok((await content.locator('.bio-card').evaluate(node=>getComputedStyle(node).backgroundImage)).includes('/e621-media?token='));
    assert.equal(await content.locator('video').getAttribute('crossorigin'),'anonymous');
    assert.equal(await content.locator('script').count(),0);
    assert.doesNotMatch(await page.frameLocator('iframe.profile-shell__document').locator('iframe.profile-content__frame').getAttribute('sandbox'),/allow-scripts/);
    assert.deepEqual(directE621,[]);
    assert.ok(upstreamRequests.some(req=>req.path.includes('/data/sample/')));
    assert.ok(upstreamRequests.some(req=>req.path.includes('/data/preview/')));
    assert.ok(upstreamRequests.some(req=>req.path.endsWith('.webm') && req.headers.range));
    for(const req of upstreamRequests){
      assert.equal(req.headers.referer,'https://e621.net/');
      assert.equal(req.headers.cookie,undefined);
      assert.equal(req.headers.authorization,undefined);
    }
    const original = await (await get('/users/Alice/profile-source')).json();
    assert.equal(original.content,source);
    assert.equal(original.css_source,css);
  });

test('profile CSS can load e621 images referenced only inside an external stylesheet',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.profiles[0].content = '<link rel="stylesheet" href="https://styles.example.org/profile.css"><div class="bio-card">Profile</div>';
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args:['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('age','true'));
    const mediaRequests = [];
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.continue();
      if (url === 'https://styles.example.org/profile.css')
        return route.fulfill({contentType:'text/css',body:'.bio-card{background-image:url(https://static1.e621.net/fixture.png);min-height:40px}'});
      if (url === 'https://static1.e621.net/fixture.png') {
        mediaRequests.push(url);
        return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZKZkAAAAASUVORK5CYII=','base64')});
      }
      return route.abort();
    });
    await page.goto(base + '/users/Alice', {waitUntil:'networkidle'});
    const content = page.frameLocator('iframe.profile-shell__document').frameLocator('iframe.profile-content__frame');
    assert.equal(await content.locator('.bio-card').evaluate(node => getComputedStyle(node).backgroundImage),'url("https://static1.e621.net/fixture.png")');
    assert.deepEqual(mediaRequests,['https://static1.e621.net/fixture.png']);
  });

test('CSS source cannot terminate its style element or expose trusted account data', async () => {
  const { profileFormatting } = await import('../src/templates/profile-formatting.js');
  const body = String(profileFormatting({
    baseUrl: 'https://example.test', asset: name => '/node-assets/' + name,
    targetUser: {username:'Alice',advanced:true}, details:'<p>Safe content</p>',
    profileCss:'p::after{content:"</style><script>top.pwned=true</script>"} .probe{background:url(https://example.test:8443/logout)} .image{background:url(https://media.example.org/a.png)}',
    csrf:'PRIVATE-CSRF-SENTINEL', user:{api_key:'PRIVATE-KEY-SENTINEL'},
  }));
  const source = formattingDocuments(body)[0];
  const doc = parseDocument(source);
  assert.equal(DomUtils.findAll(node => node.name === 'script',doc.children).length,0);
  assert.doesNotMatch(source,/PRIVATE-CSRF-SENTINEL|PRIVATE-KEY-SENTINEL/);
  assert.ok(source.includes('\\3c /style>'));
  const policy = DomUtils.findOne(node => node.name === 'meta' && node.attribs['http-equiv'] === 'Content-Security-Policy',doc.children).attribs.content;
  assert.doesNotMatch(policy,/example\.test:8443/);
  assert.match(policy,/https:\/\/media\.example\.org/);
});


test('header warning and branding accept text-only cosmetics while navigation retains its geometry and actions',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async t => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    const metrics = node => {
      const origin = node.querySelector('.header__inner').getBoundingClientRect();
      return [...node.querySelectorAll('h1 > a,.user-tools a')].map(link => {
        const box = link.getBoundingClientRect(), style = getComputedStyle(link);
        return { href: link.getAttribute('href'), x: box.x, y: box.y - origin.y, width: box.width, height: box.height, size: style.fontSize };
      });
    };
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      state.profiles[0].css_source = '';
      await page.goto(base + '/users/Alice');
      const host = page.frameLocator('.profile-shell__document');
      await host.locator('header.profile-appearance').waitFor();
      assert.ok(await host.locator('.profile-appearance-text').evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1 || !node.clientWidth)), 'unchanged site labels must not acquire an ellipsis from template whitespace');
      const before = await host.locator('body > header').evaluate(metrics);
      const headingSize = await host.locator('h1').evaluate(node => getComputedStyle(node).fontSize);
      state.profiles[0].css_source = `
        :root{--accent:rgba(1,2,3,.4)!important;--text:rgba(230,220,210,.8)!important}
        .header__age-warning{font-size:0!important;background:rgba(12,34,56,.7)!important}
        .header__age-warning::after{content:'🔞 Welcome, kitty 🐱';font-size:20px;color:rgb(240,200,100);font-family:Georgia}
        h1>a{background-color:rgba(120,20,80,.6)}
        #title .show-desktop,#title .show-mobile{font-size:0!important}
        #title .show-desktop::after,#title .show-mobile::after{content:'<img src=x onerror=top.headerExecuted=true>';font-size:300px;font-family:Georgia;color:rgb(30,210,180)}
        .user-tools{display:flex!important;flex-direction:row-reverse;position:fixed;inset:0;font-size:200px!important}
        .user-tools a{font-family:'Courier New';font-size:0;color:rgba(220,20,30,.4);background:rgba(20,40,60,.5)}
        .user-tools a[href='/logout']::after{content:'Browse';font-size:300px}
        .user-tools a[href='/browse']::after{content:'A very long renamed navigation label 🐱';font-size:300px}
      `;
      await page.goto(base + '/users/Alice');
      await host.locator('header.profile-appearance').waitFor();
      const warning = host.locator('.header__age-warning');
      assert.equal(await warning.textContent(), '🔞 Welcome, kitty 🐱');
      assert.equal(await warning.locator('a,button,img,svg,iframe,form').count(), 0);
      assert.equal(await warning.evaluate(node => getComputedStyle(node).fontSize), '20px');
      assert.equal(await warning.evaluate(node => getComputedStyle(node).fontFamily), 'Georgia');
      assert.equal(await warning.evaluate(node => getComputedStyle(node).color), 'rgb(240, 200, 100)');
      assert.equal(await warning.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(12, 34, 56, 0.7)');
      assert.equal(await host.locator('body > header').evaluate(node => node.style.getPropertyValue('--accent')), 'rgba(1, 2, 3, 0.4)');
      assert.notEqual(await host.locator('html').evaluate(node => node.style.getPropertyValue('--accent')), 'rgba(1, 2, 3, 0.4)', 'translucent header palettes cannot hide source-editor controls');
      assert.equal(await host.locator('h1 > a').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(120, 20, 80, 0.6)');
      assert.equal(await host.locator('h1').evaluate(node => getComputedStyle(node).fontSize), headingSize);
      const brand = host.locator(width === 1440 ? '#title .show-desktop' : '#title .show-mobile');
      assert.ok((await brand.textContent()).includes('<img src=x onerror=top.headerExecuted=true>'));
      assert.equal(await brand.locator('.profile-appearance-text').evaluate(node => getComputedStyle(node).fontFamily), 'Georgia');
      assert.equal(await brand.locator('.profile-appearance-text').evaluate(node => getComputedStyle(node).color), 'rgb(30, 210, 180)');
      assert.equal(await host.locator('header img[src="x"]').count(), 0);
      const logout = host.locator('.user-tools a[href="/logout"]');
      assert.equal((await logout.textContent()).trim(), 'Browse');
      assert.equal(await logout.getAttribute('data-turbo'), 'false');
      assert.equal(await logout.evaluate(node => getComputedStyle(node).color), 'rgba(220, 20, 30, 0.4)');
      assert.equal(await logout.locator('.profile-appearance-text').evaluate(node => getComputedStyle(node).fontFamily), '"Courier New"');
      const after = await host.locator('body > header').evaluate(metrics);
      assert.equal(after.length, before.length);
      for (let index = 0; index < before.length; index++) {
        assert.equal(after[index].href, before[index].href);
        assert.equal(after[index].size, before[index].size);
        for (const key of ['x', 'y', 'width', 'height'])
          assert.ok(Math.abs(after[index][key] - before[index][key]) < 1, `${width}/${index}/${key}: navigation geometry must remain fixed`);
      }
      assert.equal(await page.evaluate(() => window.headerExecuted), undefined);
      assert.equal(state.requests.filter(path => path === '/logout').length, 0);
      const parent = await (await page.locator('.profile-shell__document').elementHandle()).contentFrame();
      await parent.evaluate(() => window.Turbo.renderStreamMessage('<turbo-stream action="replace" target="title"><template><turbo-frame id="title"><span class="show-desktop">Walltaker</span><span class="show-mobile">WT</span></turbo-frame></template></turbo-stream>'));
      await brand.locator('.profile-appearance-text').waitFor();
      assert.ok((await brand.textContent()).includes('<img src=x onerror=top.headerExecuted=true>'), 'branding survives trusted title updates');
    }
    state.anonymous = true;
    state.profiles[0].css_source = `
      .header__age-warning{font-size:0!important;background-image:url(/logout)}
      .header__age-warning::after{content:'<a href="/logout">🔞 Hello</a>';font-size:5000px}
      .user-tools a[href='/signup']{font-size:0}
      .user-tools a[href='/signup']::after{content:'<button>Join</button>';font-size:300px}
    `;
    await page.goto(base + '/users/Alice');
    const guest = page.frameLocator('.profile-shell__document');
    await guest.locator('header.profile-appearance').waitFor();
    assert.equal(await guest.locator('.header__age-warning').textContent(), '<a href="/logout">🔞 Hello</a>');
    assert.equal(await guest.locator('.header__age-warning').evaluate(node => getComputedStyle(node).fontSize), '28px');
    assert.equal(await guest.locator('.header__age-warning').evaluate(node => getComputedStyle(node).backgroundImage), 'none');
    assert.equal(await guest.locator('.header__age-warning *').count(), 0, 'warning replacements contain only a text node');
    assert.equal((await guest.locator('.user-tools a[href="/signup"]').textContent()).trim(), '<button>Join</button>');
    assert.equal(await guest.locator('.user-tools button').count(), 0);
    assert.deepEqual(await guest.locator('.user-tools a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), ['/browse', '/signup', '/login']);
    assert.equal(state.requests.filter(path => path === '/logout').length, 0);
    assert.deepEqual(errors, []);
  });

test('legacy palettes, generated titles and mascot replacements cross the boundary only as trusted appearance values',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    const mascot = 'https://images.example.org/mascot.png';
    state.profiles[0].content = '<div class="bio-card">Original styled content</div><a href="https://destination.example.org/elsewhere"><img src="https://images.example.org/picture.png" alt="Picture"></a>';
    const css = `:root:not(.force-light){--bg:#212121;--accent-bg:#2b2b2b;--accent:#800e5a;--text:#ffffff;--link-color:#ffffff}
      #title .show-desktop{font-size:0} #title .show-desktop::after{content:"Kittytaker";font-size:48px;font-family:Georgia}
      #title .show-mobile{font-size:0} #title .show-mobile::after{content:"Kitty";font-size:32px} .mascot{content:url(${mascot});position:fixed;inset:0;z-index:2147483647}
      body{background-image:url(https://images.example.org/background.png)}
      .bio-card{border:3px dashed purple;color:purple} a{position:fixed;inset:0;opacity:0}
      header .user-tools{display:none!important}`;
    state.profiles[0].css_source = css;
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page = await browser.newPage({viewport:{width:1440,height:1000},colorScheme:'dark'});
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{ try { localStorage.setItem('age','true'); } catch {} });
    await page.route('**/*',route => {
      if (route.request().url().startsWith(base)) return route.continue();
      if (route.request().url().startsWith('https://images.example.org/')) return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZKZkAAAAASUVORK5CYII=','base64')});
      return route.abort();
    });
    await page.goto(base+'/users/Alice');
    const profile = page.frameLocator('iframe.profile-shell__document');
    await profile.locator('header.profile-appearance').waitFor();
    assert.equal((await profile.locator('#title .show-desktop').textContent()).trim(),'Kittytaker');
    assert.equal(await profile.locator('html').evaluate(node=>node.style.getPropertyValue('--accent')),'rgb(128, 14, 90)');
    const replacement=profile.locator('#title iframe.profile-custom-mascot').first();
    assert.ok((await replacement.getAttribute('srcdoc')).includes(mascot));
    assert.equal(await replacement.getAttribute('sandbox'),'');
    assert.equal(await replacement.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
    assert.equal(await profile.locator('header h1 > a').getAttribute('href'),'/');
    assert.ok(await profile.locator('header a[href="/browse"]').isVisible());
    assert.equal(await profile.locator('header [title="Edit my details"]').count(),0);
    const bell = profile.locator('[data-notifications-target="trigger"]');
    await bell.evaluate(node => { node.textContent = 'Notifications'; });
    await bell.click();
    const popover = profile.locator('[data-notifications-target="popover"]');
    await popover.waitFor({state:'visible'});
    assert.ok(await popover.evaluate(node => {
      const box=node.getBoundingClientRect();
      return !!node.ownerDocument.elementFromPoint(box.x+box.width/2,box.bottom-5)?.closest('.notifications__popover');
    }), 'themed topbar must not clip notification actions');
    await bell.click();
    const frame=profile.frameLocator('iframe.profile-content__frame');
    assert.equal(await frame.locator('.bio-card').evaluate(node=>getComputedStyle(node).color),'rgb(128, 0, 128)');
    assert.equal(await frame.locator('.user-content a[href]').count(),0);
    assert.equal(await profile.locator('.profile-destination-label,.profile-destination-links,[data-profile-surface-overlays]').count(),0);
    assert.equal(await frame.locator('[data-profile-destination-slot]').count(),0);
    assert.equal(await profile.locator('.profile-decorative-background').evaluate(node=>getComputedStyle(node).pointerEvents),'none');
    assert.equal(await profile.locator('.profile-decorative-background').getAttribute('sandbox'),'');
    await page.setViewportSize({width:390,height:850});
    await profile.locator('#title .show-mobile').waitFor({state:'visible'});
    assert.equal((await profile.locator('#title .show-mobile').textContent()).trim(),'Kitty');
    assert.ok(await profile.locator('header a[href="/browse"]').isVisible());
    assert.equal(state.profiles[0].css_source,css);
    assert.deepEqual(errors,[]);
    state.profiles[0].css_source = `#title .show-desktop{font-size:0} #title .show-desktop::after{font-size:48px;content:'<img src=x onerror=top.brandExecuted=true>'} header{display:none!important} body{background-image:url(/logout)}`;
    await page.setViewportSize({width:1440,height:1000});
    await page.goto(base+'/users/Alice');
    await profile.locator('header.profile-appearance').waitFor();
    assert.ok((await profile.locator('#title .show-desktop').textContent()).includes('<img src=x onerror=top.brandExecuted=true>'));
    assert.equal(await profile.locator('header img[src="x"]').count(),0);
    assert.equal(await page.evaluate(()=>window.brandExecuted),undefined);
    assert.equal(state.requests.filter(path=>path==='/logout').length,0);
    assert.ok(await profile.locator('header a[href="/browse"]').isVisible());
  });

test(
  'profile controls keep their original placement, clickable cursors and empty/unread bell colors',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.profiles[0].content =
      '<style>body{--accent:#800e5a;--text:#fff} header{display:none!important}</style><p>Biography</p>';
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addInitScript(() => {
      try {
        localStorage.setItem('age', 'true');
      } catch {}
    });
    await page.route('**/*', (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    for (const width of [1440, 390])
      for (const editing of [false, true])
        for (const unread of [false, true]) {
          state.notifications = unread
            ? [{ id: 3, text: 'Example notification', notification_type: 0, created_at: now }]
            : [];
          await page.setViewportSize({ width, height: 1000 });
          await page.goto(base + '/users/Alice' + (editing ? '/edit' : ''));
          const host = editing ? page : page.frameLocator('iframe.profile-shell__document');
          if (editing) {
            await page.frameLocator('iframe.profile-content__frame').locator('.user-content').waitFor();
            assert.equal(
              await page
                .locator('iframe.profile-content__frame')
                .getAttribute('data-profile-content-appearance-value'),
              'true',
            );
            await page.locator('header.profile-appearance').waitFor();
            assert.ok(
              await page.locator('body>header').isVisible(),
              'preview CSS must not hide the editor header',
            );
          } else {
            await host.locator('header.profile-appearance').waitFor();
            const visual = host.frameLocator('iframe.profile-surface__frame');
            assert.equal(await host.locator('header a[href$="/edit"]').count(), 0);
            assert.equal(await visual.locator('a[title="Edit my details"]').count(), 1);
            await host.locator('.hang').waitFor({ state: 'visible' });
            const card = visual.locator('[data-profile-card]').first();
            await card.scrollIntoViewIfNeeded();
            assert.equal(await card.evaluate((node) => getComputedStyle(node).cursor), 'pointer');
            assert.equal(
              await card.locator('.link').evaluate((node) => getComputedStyle(node).cursor),
              'pointer',
            );
          }
          const bell = host.locator('.notification-bell');
          await host
            .locator('.notification-bell[data-has-notifs="' + unread + '"]')
            .waitFor({ state: 'attached' });
          const colors = await bell.evaluate((node) => ({
            bell: getComputedStyle(node).color,
            expected: getComputedStyle(
              node.ownerDocument.querySelector(
                'header ' + (node.dataset.hasNotifs === 'true' ? 'a[href="/browse"]' : '.username'),
              ),
            ).color,
          }));
          assert.equal(
            colors.bell,
            colors.expected,
            `${width}/${editing}/${unread}: bell must reflect notification state`,
          );
        }
  },
);

test('profile text links work in place while linked images and CSS backgrounds cannot navigate',
  {skip:!process.env.WALLTAKER_TEST_BROWSER}, async t => {
    const {chromium}=await import('playwright-core');
    const {state,get}=await fixture(t);
    state.users[0].advanced=true;
    const original='<p><a id="text-link" href="https://destination.example.org/text">Ordinary text link</a></p><a id="image-link" href="https://destination.example.org/image"><img width="40" height="40" src="https://images.example.org/picture.png" alt="Linked picture">Image caption</a><a id="background-link" href="https://destination.example.org/background">Background text</a><a id="replacement-link" href="https://destination.example.org/replaced">Replaced text</a>';
    state.profiles[0].content=original;
    state.profiles[0].css_source='#background-link{display:block;width:300px;height:100px;background:purple}#replacement-link{content:url(https://images.example.org/picture.png);display:block;width:40px;height:40px}';
    const base=new URL((await get('/users/Alice')).url).origin;
    const browser=await chromium.launch({executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const context=await browser.newContext();
    await context.addInitScript(()=>{try{localStorage.setItem('age','true')}catch{}});
    await context.route('**/*',route=>{
      if(route.request().url().startsWith(base))return route.continue();
      if(route.request().url().startsWith('https://images.example.org/'))return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZKZkAAAAASUVORK5CYII=','base64')});
      if(route.request().url().startsWith('https://destination.example.org/'))return route.fulfill({contentType:'text/html',body:'Destination'});
      return route.abort();
    });
    const page=await context.newPage(),opened=[];
    context.on('page',popup=>opened.push(popup));
    await page.goto(base+'/users/Alice');
    const host=page.frameLocator('iframe.profile-shell__document');
    const visual=host.frameLocator('iframe.profile-surface__frame');
    await host.locator('header.profile-appearance').waitFor();
    assert.equal(await host.locator('.profile-destination-label,.profile-destination-links,[data-profile-surface-overlays]').count(),0);
    assert.equal(await visual.locator('[data-profile-destination-slot]').count(),0);
    assert.equal(await visual.locator('#text-link').textContent(),'Ordinary text link');
    assert.equal(await visual.locator('#image-link').getAttribute('href'),null);
    const popupPromise=context.waitForEvent('page');
    await visual.locator('#text-link').click();
    const popup=await popupPromise;
    await popup.waitForURL('https://destination.example.org/text');
    assert.equal(await popup.evaluate(()=>window.opener),null);
    await popup.close();
    await visual.locator('#text-link').focus();
    const keyboardPopupPromise=context.waitForEvent('page');
    await page.keyboard.press('Enter');
    const keyboardPopup=await keyboardPopupPromise;
    await keyboardPopup.waitForURL('https://destination.example.org/text');
    await keyboardPopup.close();
    await visual.locator('#image-link img').click();
    await visual.locator('#background-link').click({position:{x:250,y:80}});
    await visual.locator('#replacement-link').click({position:{x:20,y:20}});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(opened.length,2,'only actual text activation opens a destination');
    assert.equal(page.url(),base+'/users/Alice');
    assert.equal(await host.locator('iframe.profile-surface__frame').getAttribute('sandbox'),'allow-same-origin');
    assert.equal(await visual.locator('script').count(),0);
    assert.equal(state.profiles[0].content,original);
  });

test('existing stored profile corpus keeps its originals and applies safe appearance without executing content',
  { skip: !process.env.WALLTAKER_PROFILE_CORPUS || !process.env.WALLTAKER_TEST_BROWSER }, async t => {
    const { readFile } = await import('node:fs/promises');
    const { chromium } = await import('playwright-core');
    const corpus = JSON.parse(await readFile(process.env.WALLTAKER_PROFILE_CORPUS,'utf8'));
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page = await browser.newPage({viewport:{width:1440,height:1000},colorScheme:'dark'});
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{try{localStorage.setItem('age','true')}catch{}});
    await page.route('**/*',route=>route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const original of corpus) {
      state.profiles[0].content = original.content;
      state.profiles[0].css_source = original.css_source || '';
      await page.goto(base+'/users/Alice');
      const profile=page.frameLocator('iframe.profile-shell__document');
      await profile.locator('header.profile-appearance').waitFor();
      assert.ok(await profile.locator('header a[href="/browse"]').isVisible());
      assert.equal(await profile.locator('header [title="Edit my details"]').count(),0);
      const content=profile.frameLocator('iframe.profile-content__frame');
      assert.equal(await content.locator('script,object,embed,.user-content iframe,.user-content a[href]:has(img),input[name=authenticity_token]').count(),0);
      if ((original.content+original.css_source).includes('--accent: #800e5a'))
        assert.equal(await profile.locator('html').evaluate(node=>node.style.getPropertyValue('--accent')),'rgb(128, 14, 90)');
      if(process.env.WALLTAKER_TEST_ARTIFACT_DIR){
        const {mkdir}=await import('node:fs/promises'); await mkdir(process.env.WALLTAKER_TEST_ARTIFACT_DIR,{recursive:true});
        await page.screenshot({path:process.env.WALLTAKER_TEST_ARTIFACT_DIR+'/profile-surface-'+original.id+'.png',fullPage:true});
      }
      assert.equal(state.profiles[0].content, original.content);
      assert.equal(state.profiles[0].css_source, original.css_source || '');
      await page.goto(base+'/users/Alice/edit');
      await page.locator('header.profile-appearance').waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-wall-editor-target=editor]').disabled);
      assert.equal(await page.locator('[data-wall-editor-target=editor]').inputValue(),original.content.replace(/\r\n?/g,'\n'));
      assert.equal(await page.locator('[data-wall-editor-target=csseditor]').inputValue(),(original.css_source || '').replace(/\r\n?/g,'\n'));
      assert.equal(state.profiles[0].content,original.content);
      assert.equal(state.profiles[0].css_source,original.css_source || '');
      const editor=page.frameLocator('iframe.profile-surface__frame');
      assert.equal(await editor.locator('script,textarea,[data-wall-editor-target],#profiles_manager,input[name=authenticity_token]').count(),0);
      assert.ok(await page.locator('header a[href="/browse"]').isVisible());
      if(process.env.WALLTAKER_TEST_ARTIFACT_DIR)await page.screenshot({path:process.env.WALLTAKER_TEST_ARTIFACT_DIR+'/stored-profile-editor-'+original.id+'.png',fullPage:true});
    }
    assert.deepEqual(errors,[]);
  });

test('the complete visual profile fills the surface below navigation and retains full-page CSS and fixed backgrounds',
  {skip:!process.env.WALLTAKER_TEST_BROWSER}, async t=>{
    const {chromium}=await import('playwright-core');
    const {state,get}=await fixture(t);
    state.users[0].advanced=true;
    state.profiles[0].content='<div class="details">Full-page design</div><video id="background-video" muted></video><a data-profile-navigation href="/logout">forged action</a>';
    state.profiles[0].css_source='body{grid-template-columns:1fr;background-color:rgb(31,21,41)}body>*{grid-column:1/-1}main{grid-column:1/-1;width:100%;max-width:none;padding:0}.details__container{width:100%}h2{font-size:50px}.kinks{border:7px dashed red}#background-video{position:fixed;inset:0;width:100vw;height:100vh;z-index:-1;pointer-events:none}';
    const base=new URL((await get('/users/Alice')).url).origin;
    const response=await get('/users/Alice/profile-surface');
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-security-policy'),/sandbox allow-same-origin/);
    assert.match(response.headers.get('content-security-policy'),/script-src 'none'/);
    const raw=await response.text();
    assert.match(raw,/OWNER-KEY-SENTINEL/);
    assert.doesNotMatch(raw,/name="authenticity_token"|name="csrf-token"/);
    const browser=await chromium.launch({executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    await page.addInitScript(()=>{try{localStorage.setItem('age','true')}catch{}});
    await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
    await page.goto(base+'/users/Alice');
    const host=page.frameLocator('iframe.profile-shell__document');
    const surface=host.locator('iframe.profile-surface__frame');
    const visual=host.frameLocator('iframe.profile-surface__frame');
    await visual.locator('#kink_21').waitFor();
    const geometry=await surface.evaluate(node=>({frame:node.getBoundingClientRect().toJSON(),header:node.ownerDocument.querySelector('body>header').getBoundingClientRect().toJSON(),width:node.ownerDocument.defaultView.innerWidth}));
    assert.equal(geometry.frame.width,geometry.width,'sandbox spans the complete viewport width');
    assert.equal(geometry.frame.y,0,'profile background also fills the space behind the hanging controls');
    assert.ok(geometry.frame.height>600,'visual surface is not a biography-sized box');
    assert.equal(await host.locator('header').evaluate(node=>getComputedStyle(node).overflow),'visible');
    assert.equal(await visual.locator('.details__container').evaluate(node=>Math.round(node.getBoundingClientRect().width)),1440);
    assert.equal(await visual.locator('h2.one-line').evaluate(node=>getComputedStyle(node).fontSize),'50px');
    assert.equal(await visual.locator('.kinks').evaluate(node=>getComputedStyle(node).borderTopWidth),'7px');
    const background=await visual.locator('#background-video').evaluate(node=>({box:node.getBoundingClientRect().toJSON(),contain:getComputedStyle(node.closest('.user-content')).contain,viewport:innerWidth}));
    assert.equal(background.box.x,0);assert.equal(background.box.y,0);assert.equal(background.box.width,background.viewport);assert.equal(background.contain,'none');
    assert.equal(await visual.locator('.user-content [data-profile-navigation],input[name=authenticity_token]').count(),0);
    assert.equal(await visual.locator('#api_key_form').count(),1,'owner cards participate in the profile layout');
    assert.equal(await host.locator('#api_key_form').count(),0);
    await visual.locator('#api_key_form').scrollIntoViewIfNeeded();
    assert.ok((await visual.locator('#api_key_form').textContent()).includes('OWNER-KEY-SENTINEL'));
    await visual.locator('.details').scrollIntoViewIfNeeded();
    assert.equal(await visual.locator('iframe.profile-content__frame').count(),0,'there is no nested biography box');
    const before=page.url();
    await visual.locator('.user-content a').evaluate(node=>{node.style.cssText='position:fixed;inset:0;opacity:0';});
    const box=await surface.boundingBox();await page.mouse.click(box.x+10,box.y+box.height-10);
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(page.url(),before);assert.equal(state.requests.filter(path=>path==='/logout').length,0);
    if(process.env.WALLTAKER_TEST_ARTIFACT_DIR){const{mkdir}=await import('node:fs/promises');await mkdir(process.env.WALLTAKER_TEST_ARTIFACT_DIR,{recursive:true});await page.screenshot({path:process.env.WALLTAKER_TEST_ARTIFACT_DIR+'/full-width-profile.png',fullPage:true});}
  });

test('viewport-based profile decorations stay stable with one native scrollbar and transparent hanging controls',
  { skip: !process.env.WALLTAKER_TEST_BROWSER, timeout: 30000 }, async t => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.profiles[0].content = '<div class="details"><div style="width:100px">Viewport profile</div></div><div class="floating-decoration">Decoration</div>';
    state.profiles[0].css_source = 'body{background:linear-gradient(#212121,#402030)}.details{margin:25px auto;padding:20px;border:2px solid red}.floating-decoration{position:absolute;top:580vh;height:200px;pointer-events:none}.link{min-height:50vh}';
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base + '/users/Alice');
      const host = page.frameLocator('iframe.profile-shell__document');
      const surface = host.locator('iframe.profile-surface__frame');
      const visual = host.frameLocator('iframe.profile-surface__frame');
      await visual.locator('#kink_21').waitFor();
      const frame = await (await surface.elementHandle()).contentFrame();
      const hostFrame = await (await page.locator('iframe.profile-shell__document').elementHandle()).contentFrame();
      assert.equal(await frame.evaluate(() => innerHeight), 900);
      assert.equal(await visual.locator('.link').first().evaluate(node => getComputedStyle(node).minHeight), '450px');
      assert.equal(await visual.locator('.floating-decoration').evaluate(node => node.getBoundingClientRect().top), 5220);
      assert.equal(await visual.locator('.details').evaluate(node => node.getBoundingClientRect().width), 144, 'authored panels retain their original grid-item sizing');
      assert.equal(await host.locator('.hang').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal((await surface.boundingBox()).y, 0, 'profile background reaches behind the hanging buttons');
      const samples = [];
      for (let i = 0; i < 20; i++) {
        await page.waitForTimeout(30);
        samples.push(await frame.evaluate(() => [innerHeight, document.documentElement.scrollHeight]));
      }
      assert.ok(samples.every(([viewport, height]) => viewport === 900 && height < 10000), 'viewport units cannot cause an unbounded resize loop');
      const initialHeight = samples.at(-1)[1];
      await page.mouse.move(width - 30, 20);
      await page.mouse.wheel(0, 100);
      await hostFrame.waitForFunction(() => document.querySelector('.profile-surface__frame').contentWindow.scrollY >= 100);
      assert.equal(await hostFrame.evaluate(() => scrollY), 0, 'wheeling over the topbar uses the profile scroller too');
      await page.mouse.move(width - 30, 700);
      for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 180);
      await hostFrame.waitForFunction(() => document.querySelector('.profile-surface__frame').contentWindow.scrollY > 300);
      assert.equal(await hostFrame.evaluate(() => scrollY), 0);
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert.equal(await frame.evaluate(() => innerHeight), 900);
      assert.equal(await frame.evaluate(() => document.documentElement.scrollHeight), initialHeight);
      assert.ok(await host.locator('body > header').evaluate(node => node.getBoundingClientRect().bottom < 0), 'topbar follows the same native scroll');
      await visual.locator('.floating-decoration').scrollIntoViewIfNeeded();
      assert.equal(await frame.evaluate(() => innerHeight), 900);
      assert.equal(await frame.evaluate(() => document.documentElement.scrollHeight), initialHeight);
    }
    assert.deepEqual(errors, []);
  });

test('owner cards follow native profile scrolling and remain customizable while navigation stays protected',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) => route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const advanced of [false, true]) {
      state.users[0].advanced = advanced;
      state.profiles[0].content = advanced ? '<div class="details">My profile</div>' : MARKDOWN_MARKER + '# My profile';
      state.profiles[0].css_source = advanced
        ? 'header,.user-tools{display:none!important}#api_key_form{border:5px solid rgb(120,40,160)}#orgasm_form .accent-block{border:5px solid rgb(120,40,160)}'
        : '';
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(base + '/users/Alice');
        const host = page.frameLocator('iframe.profile-shell__document');
        const visual = host.frameLocator('iframe.profile-surface__frame');
        const parent = page.frames().find((frame) => frame.url().endsWith('/profile-document'));
        const surface = host.locator('iframe.profile-surface__frame');
        await visual.locator('#kink_21').waitFor();
        assert.ok(await host.locator('header a[href="/browse"]').isVisible());
        assert.equal(await host.locator('[data-profile-protected-tools]').count(), 0);
        if (advanced) {
          for (const selector of ['#api_key_form', '#orgasm_form .accent-block'])
            assert.equal(await visual.locator(selector).evaluate((node) => getComputedStyle(node).borderTopColor), 'rgb(120, 40, 160)');
        }
        await visual.locator('#api_key_form').scrollIntoViewIfNeeded();
        const scrollWindow = await (await surface.elementHandle()).contentFrame();
        await parent.waitForFunction(() => document.querySelector('.profile-surface__frame').contentWindow.scrollY > 0);
        const before = await visual.locator('#api_key_form').boundingBox();
        const scrollBefore = await scrollWindow.evaluate(() => scrollY);
        const frameHeight = await surface.evaluate((node) => node.clientHeight);
        assert.ok(await parent.evaluate(() => document.querySelector('body>header').getBoundingClientRect().bottom <= 0), 'topbar scrolls out of view');
        await page.mouse.move(before.x + before.width / 2, before.y + Math.min(40, before.height / 2));
        await page.mouse.wheel(0, 120);
        await parent.waitForFunction((previous) => document.querySelector('.profile-surface__frame').contentWindow.scrollY > previous, scrollBefore);
        const scrollAfter = await scrollWindow.evaluate(() => scrollY);
        const after = await visual.locator('#api_key_form').boundingBox();
        assert.ok(Math.abs((before.y - after.y) - (scrollAfter - scrollBefore)) <= 1, 'cards move by the native document scroll distance');
        assert.equal(await parent.evaluate(() => scrollY), 0, 'the trusted host has no second scroll offset');
        await visual.locator('.api-key__key').click();
        assert.equal(await visual.locator('.api-key__key').evaluate((node) => node.ownerDocument.defaultView.getSelection().toString().trim()), 'OWNER-KEY-SENTINEL');
        const contentHeight = await scrollWindow.evaluate(() => document.body.scrollHeight);
        await visual.locator('main').evaluate((node) => {
          const block = node.ownerDocument.createElement('div');
          block.id = 'late-content';
          block.style.height = '1200px';
          node.append(block);
        });
        await parent.waitForFunction((before) => document.querySelector('.profile-surface__frame').contentDocument.body.scrollHeight >= before + 1199, contentHeight);
        assert.equal(await surface.evaluate(node => node.clientHeight), frameHeight, 'new content does not resize the viewport');
        await visual.locator('#late-content').evaluate((node) => node.remove());
        await parent.waitForFunction((before) => document.querySelector('.profile-surface__frame').contentDocument.body.scrollHeight <= before + 1, contentHeight);
      }
    }
    const host = page.frameLocator('iframe.profile-shell__document');
    const visual = host.frameLocator('iframe.profile-surface__frame');
    for (const [path, selector] of [
      ['/users/Alice/key', '#api_key_form button'],
      ['/nut/orgasms', '#orgasm_form input[type="submit"]'],
    ]) {
      await page.route(base + path, (route) => route.fulfill({ status: 303, headers: { location: '/users/Alice' } }));
      if (path === '/nut/orgasms') {
        await visual.locator('#orgasm_rating_5').check();
        await visual.locator('#orgasm_is_ruined').check();
      }
      const request = page.waitForRequest((request) => request.url() === base + path && request.method() === 'POST');
      const navigation = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
      await visual.locator(selector).click();
      const fields = new URLSearchParams((await request).postData());
      assert.equal(fields.get('authenticity_token'), 'valid', 'the trusted parent supplies the submission token');
      if (path === '/nut/orgasms') {
        assert.equal(fields.get('orgasm[rating]'), '5');
        assert.equal(fields.getAll('orgasm[is_ruined]').at(-1), '1');
      }
      await navigation;
      await page.waitForLoadState();
      await visual.locator('#kink_21').waitFor();
    }
    assert.deepEqual(errors, []);
  });

test('profile surfaces wait for their real document and recover after refresh and reconnect',
  { skip: !process.env.WALLTAKER_TEST_BROWSER, timeout: 30000 }, async t => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && /Error (?:connecting|disconnecting) controller/.test(message.text()))
        errors.push(message.text());
    });
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.goto(base + '/users/Alice');
    const host = page.frames().find(frame => frame.url().endsWith('/profile-document'));
    await host.waitForFunction(() => {
      const frame = document.querySelector('iframe.profile-surface__frame');
      return window.Stimulus.getControllerForElementAndIdentifier(frame, 'profile-content')?.surface;
    });
    const initial = await host.evaluate(async () => {
      const source = document.querySelector('iframe.profile-surface__frame').getAttribute('srcdoc');
      const container = document.createElement('section');
      container.className = 'profile-surface-container';
      container.setAttribute('data-profile-surface-container', '');
      const frame = document.createElement('iframe');
      frame.id = 'delayed-profile-surface';
      frame.className = 'profile-content__frame profile-surface__frame';
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.setAttribute('data-controller', 'profile-content');
      frame.setAttribute('data-profile-content-surface-value', 'true');
      frame.setAttribute('data-action', 'load->profile-content#loaded');
      const status = document.createElement('p');
      status.setAttribute('data-profile-surface-status', '');
      container.append(frame, status);
      document.querySelector('main').append(container);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const controller = window.Stimulus.getControllerForElementAndIdentifier(frame, 'profile-content');
      return { source, initialized: !!controller.surface, hasLoadedDocument: !!controller.loadedDocument };
    });
    assert.equal(initial.initialized, false);
    assert.equal(initial.hasLoadedDocument, false, 'the initial about:blank document must not initialize the surface');
    assert.deepEqual(errors, []);
    await host.evaluate(source => document.querySelector('#delayed-profile-surface').srcdoc = source, initial.source);
    const ready = (fresh = false) => host.waitForFunction(needsFresh => {
      const frame = document.querySelector('#delayed-profile-surface');
      const surface = window.Stimulus.getControllerForElementAndIdentifier(frame, 'profile-content')?.surface;
      return surface && !surface.disposed && surface.doc === frame.contentDocument && surface.chromeSpace?.isConnected &&
        (!needsFresh || surface !== frame.surfaceBeforeRefresh);
    }, fresh);
    await ready();
    const visual = page.frameLocator('iframe.profile-shell__document').frameLocator('#delayed-profile-surface');
    await visual.locator('#kink_21').waitFor();
    await visual.locator('ion-icon svg').first().waitFor({ state: 'attached' });
    await host.evaluate(() => {
      const frame = document.querySelector('#delayed-profile-surface');
      const controller = window.Stimulus.getControllerForElementAndIdentifier(frame, 'profile-content');
      const old = controller.surface;
      controller.loaded();
      if (controller.surface !== old) throw Error('Duplicate load replaced an initialized surface');
      frame.surfaceBeforeRefresh = old;
      frame.srcdoc = frame.getAttribute('srcdoc');
    });
    await ready(true);
    await visual.locator('#kink_21').waitFor();
    await host.evaluate(async () => {
      const frame = document.querySelector('#delayed-profile-surface'), parent = frame.parentElement;
      frame.remove();
      await new Promise(resolve => requestAnimationFrame(resolve));
      parent.prepend(frame);
    });
    await ready();
    await visual.locator('#kink_21').waitFor();
    assert.deepEqual(errors, []);
  });

test('the complete Ionicons collection loads locally and profile link icons retain component drawing styles',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async t => {
    const { chromium } = await import('playwright-core');
    const { createRequire } = await import('node:module');
    const { readdir } = await import('node:fs/promises');
    const { dirname, join } = await import('node:path');
    const require = createRequire(import.meta.url);
    const names = (await readdir(join(dirname(require.resolve('ionicons/package.json')), 'dist/svg')))
      .filter(name => name.endsWith('.svg')).map(name => name.slice(0, -4)).sort();
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.links[0].last_ping_user_agent = 'offline-icon-test';
    state.clients = [{ id: 1, match_text: 'offline-icon-test', link_name: 'Desktop client', icon_name: 'desktop-outline' }];
    state.abilities = [{ id: 1, link_id: 12, ability: 'can_be_set_by_porn_bot' }];
    state.profiles[0].css_source = 'svg,path,rect,ellipse{fill:lime!important;stroke:lime!important;stroke-width:200px!important}';
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/unpkg\.com|cdn\.jsdelivr\.net/.test(request.url())) requests.push(request.url()); });
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await page.goto(base + '/users/Alice');
    const host = page.frameLocator('.profile-shell__document');
    const visual = host.frameLocator('.profile-surface__frame');
    await visual.locator('.link--device-in-use ion-icon svg').waitFor();
    assert.deepEqual(await page.evaluate(() => [...window.Ionicons.map.keys()].sort()), names, 'every icon is available locally, including names not used by current templates');
    assert.ok(await page.evaluate(() => [...window.Ionicons.map.values()].every(url => url.startsWith(location.origin + '/node-assets/'))), 'every registered icon URL must use local assets');
    const samples = ['infinite', 'dice-outline', 'desktop-outline', 'accessibility-outline', 'logo-tux'];
    await host.locator('body').evaluate((body, names) => {
      for (const name of names) {
        const icon = body.ownerDocument.createElement('ion-icon');
        icon.setAttribute('name', name);
        icon.setAttribute('lazy', 'false');
        icon.dataset.iconReference = '';
        icon.style.cssText = 'color:rgb(80,90,100);--ionicon-stroke-width:40px';
        body.append(icon);
      }
    }, samples);
    const drawing = node => {
      const root = node.shadowRoot;
      return [...root.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line')].map(shape => {
        const style = shape.ownerDocument.defaultView.getComputedStyle(shape);
        return { tag: shape.tagName, fill: style.fill, stroke: style.stroke, width: style.strokeWidth };
      });
    };
    for (const name of samples) {
      const reference = host.locator(`[data-icon-reference][name="${name}"]`);
      await reference.locator('svg').waitFor();
      if (!['infinite', 'dice-outline', 'desktop-outline'].includes(name)) continue;
      const icon = visual.locator(`.link ion-icon[name="${name}"]`).first();
      await icon.locator('svg').waitFor();
      await icon.evaluate(node => node.style.cssText = 'color:rgb(80,90,100);--ionicon-stroke-width:40px');
      assert.deepEqual(await icon.evaluate(drawing), await reference.evaluate(drawing), name + ' must match the original component, including outline and stroke rules');
      assert.ok(await icon.evaluate(node => node.shadowRoot && !node.querySelector('svg')), 'copied SVG styles stay isolated from authored CSS');
    }
    const parent = await (await page.locator('.profile-shell__document').elementHandle()).contentFrame();
    await parent.evaluate(() => window.Turbo.renderStreamMessage('<turbo-stream action="replace" target="link_12"><template><turbo-frame id="link_12"><ion-icon name="dice-outline"></ion-icon></turbo-frame></template></turbo-stream>'));
    const streamed = visual.locator('turbo-frame#link_12 ion-icon[name="dice-outline"]');
    await streamed.locator('svg .ionicon-fill-none').first().waitFor({ state: 'attached' });
    assert.equal(await streamed.locator('svg .ionicon-fill-none').first().evaluate(node => getComputedStyle(node).fill), 'none');
    assert.deepEqual(requests, [], 'Ionicons must not make any CDN requests');
    assert.deepEqual(errors, []);
  });

test('trusted icons render locally and live card streams work across the profile boundary without exposing subscription tokens',
  {skip:!process.env.WALLTAKER_TEST_BROWSER}, async t=>{
    const {chromium}=await import('playwright-core');
    const {state,get}=await fixture(t);
    state.users[0].advanced=true;
    state.leashes=[{id:91,master_id:8,pet_id:7,created_at:now}];
    state.profiles[0].content='<div id="link_12">authored duplicate</div><p>Profile</p>';
    const base=new URL((await get('/users/Alice')).url).origin;
    const browser=await chromium.launch({executablePath:process.env.WALLTAKER_TEST_BROWSER,headless:true,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const iconRequests = [], iconViolations = [];
    page.on('request', request => {
      if (/api\.(?:iconify\.design|simplesvg\.com|unisvg\.com)/.test(request.url())) iconRequests.push(request.url());
    });
    await page.exposeFunction('recordIconViolation', uri => iconViolations.push(uri));
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event => {
      if (/api\.(?:iconify\.design|simplesvg\.com|unisvg\.com)/.test(event.blockedURI)) window.recordIconViolation(event.blockedURI);
    }));
    await page.addInitScript(()=>{try{localStorage.setItem('age','true')}catch{}});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===base)return route.continue();
      return route.abort();
    });
    await page.goto(base+'/users/Alice');
    const host=page.frameLocator('iframe.profile-shell__document');
    const visual=host.frameLocator('iframe.profile-surface__frame');
    await visual.locator('.user-leash iconify-icon svg').waitFor();
    const { mdiDogService, mdiDogSide } = await import('@mdi/js');
    assert.equal(await visual.locator('.user-leash iconify-icon svg path').getAttribute('d'), mdiDogService);
    assert.equal(await visual.locator('.user-leash iconify-icon svg').getAttribute('viewBox'), '0 0 24 24');
    const parent=page.frames().find(frame=>frame.url().endsWith('/profile-document'));
    await parent.evaluate(async () => {
      const icon = document.createElement('iconify-icon');
      icon.id = 'local-dog-side';
      icon.setAttribute('icon', 'mdi:dog-side');
      document.body.append(icon);
      const missing = document.createElement('iconify-icon');
      missing.setAttribute('icon', 'mdi:walltaker-unregistered-icon');
      document.body.append(missing);
      await new Promise(resolve => customElements.get('iconify-icon').loadIcons(
        ['mdi:walltaker-unregistered-icon'], () => resolve(),
      ));
    });
    await host.locator('#local-dog-side svg').waitFor();
    assert.equal(await host.locator('#local-dog-side svg path').getAttribute('d'), mdiDogSide);
    assert.equal(await visual.locator('turbo-cable-stream-source').count(),0);
    assert.ok(await host.locator('[data-profile-streams] turbo-cable-stream-source').count()>0);
    await parent.evaluate(()=>window.Turbo.renderStreamMessage('<turbo-stream action="replace" target="link_12"><template><turbo-frame id="link_12"><p>Live card refreshed</p><iconify-icon icon="mdi:dog-side"></iconify-icon><script>top.profileStreamExecuted=true</script><input name="authenticity_token" value="secret"></turbo-frame></template></turbo-stream>'));
    await visual.locator('turbo-frame#link_12').getByText('Live card refreshed').waitFor();
    await visual.locator('turbo-frame#link_12 iconify-icon svg').waitFor();
    assert.equal(await visual.locator('turbo-frame#link_12 iconify-icon svg path').getAttribute('d'), mdiDogSide);
    assert.equal(await visual.locator('.user-content #link_12').textContent(),'authored duplicate');
    assert.equal(await visual.locator('script,input[name=authenticity_token]').count(),0);
    assert.equal(await page.evaluate(()=>window.profileStreamExecuted),undefined);
    assert.deepEqual(iconRequests, [], 'Iconify artwork must render without API requests');
    assert.deepEqual(iconViolations, [], 'Iconify must not even attempt CSP-blocked API requests');
    assert.deepEqual(errors,[]);
  });

test('global media hiding survives isolated profile surfaces and their shared live card updates',
  { skip: !process.env.WALLTAKER_TEST_BROWSER, timeout: 30000 }, async t => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.users[0].advanced = true;
    state.globalBlacklist = blacklistRules('blocked_tag');
    Object.assign(state.links[0], { post_url: 'https://example.test/blocked.png', post_thumbnail_url: 'https://example.test/blocked.png' });
    state.past_links = [{ id: 101, e621_post_id: 101, link_id: 12, user_id: 7, tags: 'blocked_tag rating:e',
      post_url: state.links[0].post_url, created_at: now }];
    const base = new URL((await get('/users/Alice')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [], mediaRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('https://example.test/')) mediaRequests.push(url);
      return url.startsWith(base) ? route.continue() : route.abort();
    });
    await page.goto(base + '/users/Alice');
    const visual = page.frameLocator('.profile-shell__document').frameLocator('.profile-surface__frame');
    await visual.locator('#link_12 [data-global-media-blocked="true"]').waitFor({ state: 'attached' });
    assert.equal(await visual.locator('#link_12 img').count(), 0);
    assert.deepEqual(mediaRequests, []);
    const render = createBroadcastRenderer({ baseUrl: base, secretKeyBase: 'global-profile-test' });
    const host = page.frames().find(frame => frame.url().endsWith('/profile-document'));
    const send = async () => {
      const card = await render({ template: 'links/link', graph: { users: state.users, links: state.links,
        past_links: state.past_links }, locals: { link: 12 } });
      await host.evaluate(card => window.Turbo.renderStreamMessage(`<turbo-stream action="replace" target="link_12"><template>${card}</template></turbo-stream>`), card);
    };
    state.links[0].terms = 'Updated terms';
    await send();
    await visual.locator('#link_12').getByText('Updated terms', { exact: true }).waitFor();
    assert.equal(await visual.locator('#link_12 img').count(), 0);
    assert.deepEqual(mediaRequests, []);
    Object.assign(state.links[0], { post_url: 'https://example.test/allowed.png', post_thumbnail_url: 'https://example.test/allowed.png' });
    Object.assign(state.past_links[0], { post_url: state.links[0].post_url, tags: 'forest rating:s' });
    await send();
    await visual.locator('#link_12 img').waitFor({ state: 'attached' });
    assert.deepEqual(errors, []);
  });
