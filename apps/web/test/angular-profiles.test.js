import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { HttpError } from '../src/errors.js';

const headers = { accept: 'application/json', 'x-walltaker-view': 'profiles' };
const post = (fields = {}, token = 'valid') => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: token, ...fields }),
});
async function fixture(t, config = {}) {
  const alice = {
    id: 7,
    username: 'Alice',
    mascot: 'ki',
    profile_id: 41,
    advanced: true,
    set_count: 23,
    api_key: 'OWNER-KEY',
    password_digest: 'PRIVATE-PASSWORD',
    email: 'PRIVATE-EMAIL',
  };
  const bob = {
    id: 8,
    username: 'Bob',
    mascot: 'warren',
    profile_id: 42,
    advanced: false,
    set_count: 30,
    api_key: 'OTHER-KEY',
  };
  const state = {
    viewer: alice,
    alice,
    bob,
    calls: [],
    unavailable: false,
    profiles: [
      {
        id: 41,
        user_id: 7,
        name: 'My style',
        origin_id: 43,
        content:
          '<style>body { --profile-test: preserved; } .profile-shell__report {display:none!important}</style><p id="bio">Hello <b>profile</b></p><script>attack()</script><a href="https://blocked.invalid/">Blocked</a>',
      },
      { id: 42, user_id: 8, name: 'Bob style', content: '<!-- walltaker:markdown -->\n**Hello from Bob**' },
      { id: 43, user_id: 8, name: 'Community style', content: '<p>Shared</p>' },
    ],
    links: [
      {
        id: 12,
        user_id: 7,
        never_expires: true,
        terms: 'Wallpaper terms',
        blacklist: 'gore',
        post_thumbnail_url: 'https://example.com/preview.png',
        last_ping: '2020-01-01T12:00:00Z',
      },
    ],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: false }],
    memberships: [
      { id: 1, user_id: 7, kink_id: 21, is_starred: true },
      { id: 2, user_id: 8, kink_id: 21, is_starred: false },
    ],
    leashes: [{ id: 31, master_id: 7, pet_id: 8, created_at: '2020-01-01T12:00:00Z', flair: 'Good pet' }],
    posts: Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      user_id: 7,
      set_by_id: i === 7 ? null : 8,
      set_by_username: i === 7 ? null : 'Bob',
      post_url: 'https://example.com/full.png',
      post_thumbnail_url: i === 6 ? null : 'https://example.com/preview.png',
    })),
    pledge: { id: 5, user_id: 7, year: 2026, created_at: '2026-11-01T12:00:00Z' },
    total: 3,
    caused: 1,
  };
  const graph = () => ({
    users: [alice, bob],
    profiles: state.profiles,
    links: state.links,
    kinks: state.kinks,
    memberships: state.memberships,
    leashes: state.leashes,
    past_links: state.posts,
    recent_sets: state.posts,
    icons: [],
    abilities: [],
    clients: [],
  });
  const user = (name) => [alice, bob].find((u) => u.username === name || String(u.id) === String(name));
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context') return { user: state.viewer, csrf_token: 'valid', graph: graph(), flags: {} };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') return state.surrendered ? { redirect: '/surrender' } : { allowed: true };
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'user') {
        const u = user(input.username);
        if (!u) throw new HttpError(404, 'Missing user.');
        return { user_id: u.id, graph: graph() };
      }
      if (op === 'profile-page') {
        if (state.unavailable) throw new HttpError(503, 'Profile temporarily unavailable.');
        const u = user(input.username);
        if (!u) throw new HttpError(404, 'Missing user.');
        return {
          user_id: u.id,
          graph: graph(),
          link_ids: state.links.filter((l) => l.user_id === u.id).map((l) => l.id),
          past_link_ids: state.posts.slice(0, 6).map((p) => p.id),
          most_recent_pinged_link_id: 12,
          any_links_online: false,
          has_friendship: !!state.friends,
        };
      }
    }
    if (group === 'activity') return { visit: { id: 1 } };
    if (group === 'moderation') {
      if (op === 'domain-rules') return { rules: [{ domain: 'blocked.invalid', status: 2 }] };
      if (op === 'report-create') {
        if (!input.reason.trim()) throw new HttpError(422, 'Please provide a reason.');
        return {};
      }
    }
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'kinks') {
        const u = user(input.username);
        return {
          user: u,
          kinks: state.memberships
            .filter((m) => m.user_id === u.id)
            .map((m) => ({ ...state.kinks.find((k) => k.id === m.kink_id), is_starred: m.is_starred })),
        };
      }
      if (op === 'kink') return { kink: state.kinks[0], users: state.empty ? [] : [alice, bob] };
      if (op === 'kink-check') {
        state.kinks[0].works_on_e621 = !!state.validTag;
        return { kink: state.kinks[0], works: !!state.validTag };
      }
      if (op === 'kink-add') {
        if (state.holdInterest) await state.holdInterest;
        if (!input.name || input.name === 'invalid') throw new HttpError(422, 'Interest rejected.');
        const name = input.name.trim().toLowerCase().replaceAll(' ', '_');
        let k = state.kinks.find((k) => k.name === name);
        if (!k) {
          k = { id: 22, name, works_on_e621: true };
          state.kinks.push(k);
        }
        if (!state.memberships.some((m) => m.user_id === input.actor_id && m.kink_id === k.id))
          state.memberships.push({ id: 10, user_id: input.actor_id, kink_id: k.id, is_starred: false });
        return { kink_id: k.id };
      }
      if (['kink-star', 'kink-remove'].includes(op)) {
        const m = state.memberships.find(
          (m) => m.user_id === input.actor_id && String(m.kink_id) === String(input.kink_id),
        );
        if (!m) throw new HttpError(403, 'Not your interest.');
        if (op === 'kink-star') m.is_starred = !m.is_starred;
        else state.memberships = state.memberships.filter((row) => row !== m);
        return { kink_id: input.kink_id };
      }
      if (op === 'leash-delete') {
        const l = state.leashes.find((l) => String(l.id) === String(input.leash_id));
        if (l.master_id !== input.actor_id) throw new HttpError(403, 'Not your leash.');
        state.leashes = [];
        return {};
      }
    }
    if (group === 'tracker') {
      if (op === 'statistics')
        return {
          days: [
            { day: '2026-11-01', count: 2 },
            { day: '2026-11-02', count: 5 },
          ],
          total: state.total,
          caused: state.caused,
          nnn_enabled: !state.noPledge,
          current: state.pledge,
        };
      if (op === 'form') return { pornlizard: { username: 'Ki' }, friends: [bob], recent_setters: [bob] };
      if (op === 'entry-create') {
        if (!input.rating) throw new HttpError(422, 'Choose a rating.');
        state.total++;
        return { entry: { id: 1 } };
      }
      if (op === 'pledge-fail') {
        if (input.username !== state.viewer.username) throw new HttpError(403, 'Not your pledge.');
        state.pledge = { ...state.pledge, failed_on: '2026-11-02T12:00:00Z', past_link_id: 1 };
        return {};
      }
    }
    if (group === 'accounts' && op === 'api-key') {
      alice.api_key = 'ROTATED-KEY';
      return {};
    }
    if (group === 'wallpaper' && op === 'history') return state.empty ? [] : state.posts;
    throw new Error(`Unexpected ${group}/${op}`);
  };
  const app = createApp(
    { baseUrl: 'http://localhost', secretKeyBase: 'profiles-test', ...config },
    { backend, logger: { error() {} } },
  );
  const server = http.createServer((req, res) => {
    if (/^\/api\/users\/[^/]+\.json$/.test(req.url)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ online: false, set_count: 0, flair: '' }));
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

test('profile projections isolate owner data, sanitize descriptions, preserve frame/editor contracts and rollback, and skip refresh activity', async (t) => {
  const { state, get } = await fixture(t);
  const outer = await (await get('/users/Alice')).text();
  assert.match(outer, /<walltaker-profile-shell data-turbo="false" data-state=/);
  assert.match(outer, /profiles\.[a-f0-9]{20}\.js/);
  assert.doesNotMatch(outer, /OWNER-KEY|OTHER-KEY|PRIVATE-/);
  assert.equal((await get('/users/Alice/profile-document')).headers.get('location'), '/users/Alice');
  const activity = state.calls.filter((c) => c.group === 'activity').length;
  const response = await get('/users/Alice/profile-document', { headers });
  const model = await response.json();
  assert.equal(model.kind, 'profile');
  assert.equal(model.owner.apiKey, 'OWNER-KEY');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('vary'), /X-Walltaker-View/);
  assert.match(model.detailsHtml, /<style>body/);
  assert.match(model.detailsHtml, /<b>profile<\/b>/);
  assert.doesNotMatch(model.detailsHtml, /<script|https:\/\/blocked.invalid/);
  assert.doesNotMatch(JSON.stringify(model), /OTHER-KEY|PRIVATE-|password_digest|"graph"|"email"/);
  assert.equal(model.cards.length, 1);
  assert.equal(model.kennel[0].pet.username, 'Bob');
  assert.equal(state.calls.filter((c) => c.group === 'activity').length, activity);
  const frame = await (await get('/users/Alice/kinks', { headers: { 'turbo-frame': 'kink_tools' } })).text();
  assert.doesNotMatch(frame, /<walltaker-profiles/);
  assert.match(frame, /<turbo-frame id="kink_tools"/);
  const editor = await (await get('/users/Alice/edit')).text();
  assert.doesNotMatch(editor, /<walltaker-profiles/);
  state.viewer = state.bob;
  const other = await (await get('/users/Alice/profile-document', { headers })).json();
  assert.equal(other.owner, null);
  assert.equal(other.own, false);
  assert.doesNotMatch(JSON.stringify(other), /OWNER-KEY|OTHER-KEY|PRIVATE-/);
  state.viewer = null;
  const anonymous = await (await get('/users/Alice/profile-document', { headers })).json();
  assert.equal(anonymous.owner, null);
  const interests = await (await get('/users/Alice/kinks', { headers })).json();
  assert.equal(interests.own, false);
  const received = await (await get('/users/Alice/history', { headers })).json();
  assert.equal(received.groups[0].name, 'Bob');
  assert.equal(received.groups[0].total, 7);
  assert.equal(received.groups[0].thumbnails.length, 6);
  assert.equal(received.groups[1].name, '');
  assert.equal((await (await get('/users/Alice/sets', { headers })).json()).groups.length, 1);
  const fallback = await fixture(t, { angularProfiles: false });
  assert.doesNotMatch(await (await fallback.get('/users/Alice')).text(), /<walltaker-profile-shell/);
  assert.doesNotMatch(await (await fallback.get('/users/Alice/kinks')).text(), /<walltaker-profiles/);
});

test('profile mutations preserve CSRF, actor identity, ownership, validation and surrender checks', async (t) => {
  const { state, get } = await fixture(t);
  assert.equal((await get('/kinks', post({ 'kink[name]': 'new kink' }, 'bad'))).status, 422);
  assert.equal(state.calls.filter((c) => c.op === 'kink-add').length, 0);
  assert.equal((await get('/kinks', post({ 'kink[name]': 'invalid' }))).status, 422);
  let result = await (await get('/kinks', post({ 'kink[name]': 'new kink' }))).json();
  assert.equal(result.kind, 'interests');
  assert.equal(result.interests.length, 2);
  result = await (await get('/kinks/22/star', post())).json();
  assert.equal(result.interests[1].starred, true);
  result = await (await get('/kinks/22', post({ _method: 'delete' }))).json();
  assert.equal(result.interests.length, 1);
  const write = state.calls.find((c) => c.op === 'kink-add');
  assert.equal(write.input.actor_id, 7);
  assert.match(write.input.request_key, /^web:/);
  assert.equal((await get('/users/Bob/key', post())).status, 403);
  assert.equal((await (await get('/users/Alice/key', post())).json()).ok, true);
  assert.equal((await (await get('/users/Alice/profile-document', { headers })).json()).owner.apiKey, 'ROTATED-KEY');
  assert.equal((await get('/nut/orgasms', post({ 'orgasm[caused_by]': 'Bob' }))).status, 422);
  assert.equal(
    (
      await (
        await get('/nut/orgasms', post({ 'orgasm[rating]': '5', 'orgasm[caused_by]': 'Bob', 'orgasm[is_ruined]': '1' }))
      ).json()
    ).ok,
    true,
  );
  assert.equal(state.total, 4);
  assert.equal((await get('/users/8/reports', post({ 'report[reason]': '' }))).status, 422);
  assert.equal((await (await get('/users/8/reports', post({ 'report[reason]': 'Reason' }))).json()).ok, true);
  state.viewer = state.bob;
  assert.equal((await get('/leashes/31', post({ _method: 'delete' }))).status, 403);
  state.viewer = state.alice;
  state.surrendered = true;
  assert.equal((await get('/users/Alice/key', post())).headers.get('location'), '/surrender');
  state.surrendered = false;
  assert.equal((await (await get('/leashes/31', post({ _method: 'delete' }))).json()).ok, true);
  state.viewer = null;
  assert.equal((await get('/kinks', post({ 'kink[name]': 'blocked' }))).headers.get('location'), '/login');
});

async function browserPage(t, f) {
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
    if (
      route.request().resourceType() === 'media' ||
      /\.(?:mp3|wav|ogg|mp4|webm)(?:[?#]|$)/i.test(route.request().url())
    )
      return route.abort();
    if (route.request().resourceType() === 'image')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>',
      });
    return new URL(route.request().url()).origin === f.base ? route.continue() : route.abort();
  });
  return page;
}

test(
  'Angular profile widgets keep drafts, show validation, mutate once, refresh live cards, and keep reporting outside custom CSS',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t),
      { state, base } = f,
      page = await browserPage(t, f),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + '/users/Alice');
    await page.locator('walltaker-profile-shell[data-angular-profiles=ready]').waitFor();
    const frame = page.frameLocator('iframe.profile-shell__document');
    await frame.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    await frame.locator('#chart-1 canvas').waitFor();
    await frame.locator('#kink_21').first().waitFor();
    assert.equal(
      await frame.locator('walltaker-profiles turbo-frame, walltaker-profiles [data-controller]').count(),
      0,
    );
    assert.equal(await frame.locator('#bio').textContent(), 'Hello profile');
    assert.equal(await frame.locator('.details__container > #bio').count(), 1);
    assert.equal(
      await frame.locator('body').evaluate((body) => getComputedStyle(body).getPropertyValue('--profile-test').trim()),
      'preserved',
    );
    const own = frame.locator('h2.one-line walltaker-interests');
    await own.locator('#kink_name').fill('invalid');
    await own.getByRole('button', { name: 'Add interest', exact: true }).click();
    await own.getByText('Interest rejected.', { exact: false }).waitFor();
    assert.equal(await own.locator('#kink_name').inputValue(), 'invalid');
    await own.locator('#kink_name').fill('new kink');
    await own.getByRole('button', { name: 'Add interest', exact: true }).click();
    await own.locator('#kink_22').waitFor();
    await own.getByRole('button', { name: 'Star new_kink', exact: true }).click();
    await own.getByRole('button', { name: 'Unstar new_kink', exact: true }).waitFor();
    await own.getByRole('button', { name: 'Remove new_kink', exact: true }).click();
    await own.locator('#kink_22').waitFor({ state: 'detached' });
    await own.locator('#kink_name').fill('unfinished interest');
    state.unavailable = true;
    await frame
      .locator('body')
      .evaluate(() =>
        window.Turbo.renderStreamMessage(
          '<turbo-stream action="replace" target="link_12"><template><p>Wrong Turbo markup</p></template></turbo-stream>',
        ),
      );
    await frame.getByText('Profile temporarily unavailable.', { exact: false }).waitFor();
    assert.equal(await own.locator('#kink_name').inputValue(), 'unfinished interest');
    state.unavailable = false;
    await frame.getByRole('button', { name: 'Refresh page', exact: true }).click();
    await frame.locator('walltaker-profiles > [role=alert]').waitFor({ state: 'detached' });
    await frame.getByRole('button', { name: 'Give me a new one', exact: true }).click();
    await frame.getByText('ROTATED-KEY', { exact: false }).waitFor();
    assert.equal(await own.locator('#kink_name').inputValue(), 'unfinished interest');
    await frame.locator('#orgasm_caused_by').selectOption('Bob');
    await frame.getByRole('button', { name: 'Log Orgasm', exact: true }).click();
    await frame.getByText('Choose a rating.', { exact: false }).waitFor();
    assert.equal(await frame.locator('#orgasm_caused_by').inputValue(), 'Bob');
    await frame.locator('#orgasm_rating_5').check();
    await frame.getByRole('button', { name: 'Log Orgasm', exact: true }).click();
    await frame.getByText('Had 4 orgasms in the last 7 days').waitFor();
    assert.equal(state.calls.filter((c) => c.op === 'entry-create').length, 2);
    state.links[0].terms = 'Live terms';
    await frame
      .locator('body')
      .evaluate(() =>
        window.Turbo.renderStreamMessage(
          '<turbo-stream action="replace" target="link_12"><template><p>Wrong Turbo markup</p></template></turbo-stream>',
        ),
      );
    await frame.getByText('Live terms', { exact: true }).waitFor();
    assert.equal(await frame.getByText('Wrong Turbo markup').count(), 0);
    page.once('dialog', (dialog) => dialog.dismiss());
    await frame.getByRole('button', { name: 'I Failed', exact: true }).click();
    assert.equal(state.calls.filter((c) => c.op === 'pledge-fail').length, 0);
    page.once('dialog', (dialog) => dialog.accept());
    await frame.getByRole('button', { name: 'I Failed', exact: true }).click();
    await frame.getByText('Failed NNN2026 on day 2', { exact: false }).waitFor();
    await frame.getByRole('button', { name: 'Unleash!', exact: true }).click();
    await frame.locator('.user-kennel').waitFor({ state: 'detached' });
    state.viewer = state.bob;
    await page.goto(base + '/users/Alice');
    await page.locator('walltaker-profile-shell[data-angular-profiles=ready]').waitFor();
    await frame.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    assert.equal(await frame.locator('#api_key_form').count(), 0);
    await page.getByRole('button', { name: 'Report', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    await page.getByRole('button', { name: 'Send Report', exact: true }).click();
    await page.getByText('Please provide a reason.', { exact: false }).waitFor();
    await page.locator('#report_reason').fill('A reason');
    await page.getByRole('button', { name: 'Send Report', exact: true }).click();
    await page.getByText('Report was successfully created.', { exact: true }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  'Angular interest details support tag checks and history preserves grouping and links',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t),
      page = await browserPage(t, f);
    await page.goto(f.base + '/kinks/21');
    await page.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    await page.getByRole('button', { name: 'Test on e621', exact: true }).click();
    await page.getByText('Invalid tag, are you sure it\'s spelt right?', { exact: true }).waitFor();
    f.state.validTag = true;
    await page.reload();
    await page.getByRole('button', { name: 'Test on e621', exact: true }).click();
    await page.getByRole('link', { name: 'e621', exact: true }).waitFor();
    await page.goto(f.base + '/users/Alice/history');
    await page.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    assert.equal(await page.locator('.past-link-posts--grid').count(), 1);
    assert.equal(await page.getByAltText('Wallpaper 7').count(), 0);
    assert.equal(await page.getByAltText('Wallpaper 1').locator('..').getAttribute('target'), '_blank');
    assert.equal(await page.getByRole('link', { name: 'Bob', exact: true }).getAttribute('href'), '/users/Bob');
    await page.getByRole('link', { name: 'Back', exact: true }).click();
    await page.locator('walltaker-profile-shell[data-angular-profiles=ready]').waitFor();
  },
);

test(
  'Angular profiles, interest lists/details and histories match native layouts in both themes at desktop and mobile widths',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const fixtures = [await fixture(t, { angularProfiles: false }), await fixture(t)],
      pages = [await browserPage(t, fixtures[0]), await browserPage(t, fixtures[1])];
    const folder = '/tmp/walltaker-angular-profiles-parity';
    await mkdir(folder, { recursive: true });
    const selectors = [
      '.task-tools',
      '.task-tools .right > a',
      'h2.one-line',
      '.gios-user-grid',
      '.kink_tools',
      '.kink',
      '.kink button',
      '.kink_form',
      '#chart-1',
      '#pledge .accent-block',
      '#pledge button',
      '.details__container',
      '.past-link-posts',
      '.see-all-past-wallpapers',
      '.user-kennel',
      '.user_segment',
      '.user_segment h3',
      '.two-col',
      '#orgasm_form .accent-block',
      '#api_key_form',
      '#api_key_form button',
      '.orgasms__rating',
      '.link',
      '.user_segments',
      '.kink__status',
      '.kink__status button',
      '.task-tools + p',
      'main > h2, walltaker-wallpaper-history > h2, walltaker-interest > h2',
      'footer',
    ];
    const differences = [],
      snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark'])
        for (const scenario of [
          'owner',
          'visitor',
          'report',
          'anonymous',
          'interests',
          'interest',
          'received',
          'sent',
          'empty',
        ]) {
          const pair = [];
          for (let i = 0; i < 2; i++) {
            const f = fixtures[i],
              page = pages[i];
            f.state.viewer =
              scenario === 'anonymous' ? null : ['visitor', 'report'].includes(scenario) ? f.state.bob : f.state.alice;
            f.state.empty = scenario === 'empty';
            const path = ['owner', 'visitor', 'report', 'anonymous'].includes(scenario)
              ? '/users/Alice'
              : scenario === 'interests'
                ? '/users/Alice/kinks'
                : scenario === 'interest'
                  ? '/kinks/21'
                  : scenario === 'sent'
                    ? '/users/Alice/sets'
                    : '/users/Alice/history';
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(f.base + path, { waitUntil: 'domcontentloaded' });
            let scope = page;
            if (['owner', 'visitor', 'report', 'anonymous'].includes(scenario)) {
              if (i) await page.locator('walltaker-profile-shell[data-angular-profiles=ready]').waitFor();
              scope = await page.locator('iframe.profile-shell__document').contentFrame();
            }
            if (i) await scope.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
            await scope.locator('main').waitFor();
            if (['owner', 'visitor', 'report', 'anonymous'].includes(scenario)) {
              await scope.locator('#chart-1 canvas').waitFor();
              await scope.locator('#kink_21').first().waitFor();
              await scope.locator('.user-kennel #kink_21').waitFor();
            }
            if (scenario === 'interest') await scope.locator('.user_segment #kink_21').first().waitFor();
            await scope.locator('body').evaluate(async (body, theme) => {
              document.documentElement.classList.remove('force-light', 'force-dark');
              document.documentElement.classList.add('force-' + theme);
              document.activeElement?.blur();
              await document.fonts.ready;
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            }, theme);
            const snapshot = await scope.locator('body').evaluate((body, selectors) => {
              const origin = document.querySelector('main').getBoundingClientRect();
              return Object.fromEntries(
                selectors.map((s) => [
                  s,
                  [...document.querySelectorAll(s)]
                    .filter((e) => e.getClientRects().length)
                    .map((e) => {
                      const r = e.getBoundingClientRect(),
                        c = getComputedStyle(e);
                      return {
                        x: r.x - origin.x,
                        y: r.y - origin.y,
                        width: r.width,
                        height: r.height,
                        color: c.color,
                        background: c.backgroundColor,
                        padding: c.padding,
                        fontSize: c.fontSize,
                      };
                    }),
                ]),
              );
            }, selectors);
            if (['owner', 'visitor', 'report', 'anonymous'].includes(scenario)) {
              await page.locator('html[data-node-frontend=ready]').waitFor();
              await scope.locator('html[data-node-frontend=ready]').waitFor();
              await page.evaluate((theme) => {
                document.documentElement.classList.remove('force-light', 'force-dark');
                document.documentElement.classList.add('force-' + theme);
              }, theme);
              // Trigger the same documented resize hook after the inner header
              // has settled; the legacy shell can miss an early iframe load.
              await page.evaluate(async () => {
                window.dispatchEvent(new Event('resize'));
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              });
              if (scenario === 'report') {
                await page.getByRole('button', { name: 'Report', exact: true }).click();
                await page.locator('dialog[open]').waitFor();
                await page.locator('dialog[open]').evaluate(async (dialog) => {
                  await Promise.all(
                    dialog
                      .getAnimations()
                      .filter((a) => a.effect.getTiming().iterations !== Infinity)
                      .map((a) => a.finished.catch(() => {})),
                  );
                });
              }
              const outer = await page.evaluate((expanded) => {
                const selectors = [
                  '.profile-shell__report',
                  '.profile-shell__report > a',
                  '.profile-shell__report button.danger-button',
                  ...(expanded
                    ? [
                        'dialog[open]',
                        'dialog[open] h4',
                        'dialog[open] > p',
                        'dialog[open] .inset',
                        'dialog[open] textarea',
                        'dialog[open] .modal__buttons',
                        'dialog[open] .modal__buttons > *',
                        'dialog[open] .modal__close-button',
                      ]
                    : []),
                ];
                return Object.fromEntries(
                  selectors.map((s) => [
                    'outer ' + s,
                    [...document.querySelectorAll(s)]
                      .filter((e) => e.getClientRects().length)
                      .map((e) => {
                        const r = e.getBoundingClientRect(),
                          c = getComputedStyle(e);
                        return {
                          x: r.x,
                          y: r.y,
                          width: r.width,
                          height: r.height,
                          color: c.color,
                          background: c.backgroundColor,
                          padding: c.padding,
                          fontSize: c.fontSize,
                        };
                      }),
                  ]),
                );
              }, scenario === 'report');
              Object.assign(snapshot, outer);
            }
            pair.push(snapshot);
            snapshots.push({ width, theme, scenario, renderer: i ? 'angular' : 'native', snapshot });
            await page.screenshot({
              path: `${folder}/${scenario}-${width}-${theme}-${i ? 'angular' : 'native'}.png`,
              fullPage: true,
            });
            if (i)
              assert.ok(
                await scope.locator('body').evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                `${scenario}/${width} must fit`,
              );
          }
          for (const s of Object.keys(pair[0])) {
            const [expected, actual] = pair.map((p) => p[s]);
            if (expected.length !== actual.length) {
              differences.push(`${scenario}/${width}/${theme} ${s}: count ${expected.length} != ${actual.length}`);
              continue;
            }
            expected.forEach((row, index) => {
              for (const [k, v] of Object.entries(row)) {
                const got = actual[index][k];
                if (typeof v === 'number' ? Math.abs(v - got) > 1 : v !== got)
                  differences.push(`${scenario}/${width}/${theme} ${s}[${index}].${k}: ${v} != ${got}`);
              }
            });
          }
        }
    await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
    await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
    assert.deepEqual(differences.slice(0, 60), [], `All differences: ${folder}/differences.json`);
  },
);

test(
  'expired profile sessions navigate the outer document to login without rotating the key',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t),
      page = await browserPage(t, f);
    await page.goto(f.base + '/users/Alice');
    const frame = page.frameLocator('iframe.profile-shell__document');
    await frame.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    f.state.viewer = null;
    await frame.getByRole('button', { name: 'Give me a new one', exact: true }).click();
    await page.waitForURL(f.base + '/login');
    assert.equal(await page.locator('iframe.profile-shell__document').count(), 0);
    assert.equal(f.state.calls.filter((c) => c.op === 'api-key').length, 0);
  },
);

test(
  'a standalone interest refresh preserves an in-flight addition without duplicate writes',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t),
      page = await browserPage(t, f);
    let release;
    f.state.holdInterest = new Promise((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    await page.goto(f.base + '/users/Alice/kinks');
    await page.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    await page.locator('#kink_name').fill('new kink');
    await page.getByRole('button', { name: 'Add interest', exact: true }).click();
    const refreshed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/users/Alice/kinks' && r.request().headers()['x-walltaker-view'] === 'profiles',
    );
    await page.evaluate(() =>
      window.Turbo.renderStreamMessage(
        '<turbo-stream action="replace" target="kink_list"><template><p>Stale list</p></template></turbo-stream>',
      ),
    );
    await refreshed;
    release();
    await page.locator('#kink_22').waitFor();
    assert.equal(await page.locator('#kink_name').inputValue(), '');
    assert.equal(await page.getByText('Stale list').count(), 0);
    assert.equal(f.state.calls.filter((c) => c.op === 'kink-add').length, 1);
  },
);
