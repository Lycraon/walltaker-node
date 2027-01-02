import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import copy from './fixtures/original-copy.json' with { type: 'json' };
import { createApp } from '../src/app.js';
import { createRoutes } from '../src/routes.js';
import { createBackend } from '../src/backend.js';
import { nativeAssets } from '../src/native-assets.js';
import { HttpError } from '../src/errors.js';
import { BOTS, effectiveBot } from '../../wallpaper-api/src/bot-settings.js';
const now = new Date().toISOString();
const post = (fields) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: 'valid', ...fields }),
});
async function fixture(t, { anonymous = false, admin = true, lizard = false } = {}) {
  const current = { id: 7, username: lizard ? 'PornLizardKi' : 'AdminAlice', admin, mascot: 'ki' },
    target = {
      id: 8,
      username: 'Bob',
      email: 'private-bob@example.test',
      advanced: false,
      details: '',
      set_count: 3,
      created_at: now,
    };
  const state = {
    calls: [],
    anonymous,
    admin,
    lizard,
    delegated: false,
    target,
    profile: { id: 31, content: '<!-- walltaker:markdown -->\n# Bio' },
  };
  const list = (records) => ({ records, page: 1, per: 100, count: records.length });
  state.bots = Object.keys(BOTS).map((name) => ({
    ...effectiveBot({ name, revision: '1', enabled: true }),
    account_available: true,
    next_run_at: now,
    jobs: { queued: 0, running: 0, failed: 0 },
  }));
  const reports = [
    {
      id: 21,
      reporter_id: 7,
      reportable_id: 8,
      reportable_type: 'User',
      reason: 'Report <script>reason</script>',
      snapshot: 'PRIVATE-SNAPSHOT <img src=x>',
      created_at: now,
      is_closed: false,
    },
  ];
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context')
        return {
          user: state.anonymous ? null : current,
          surrender: state.delegated ? { id: 11 } : null,
          csrf_token: 'valid',
          graph: { users: [current] },
          flags: {},
        };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') {
        if (state.delegated && ['admin', 'lizard'].includes(input.mode))
          throw new HttpError(403, 'Delegated sessions cannot use administration tools.');
        if ((input.mode === 'admin' && !state.admin) || (input.mode === 'lizard' && !state.admin && !state.lizard))
          throw new HttpError(403, 'Administrator access required.');
        return { allowed: true };
      }
      if (op === 'site-clients')
        return { clients: [{ id: 1, name: 'Client', url: 'https://example.test', platform: 'Desktop' }] };
      if (op === 'hydrate')
        return { graph: { links: [], users: [current, target], abilities: [], memberships: [], kinks: [] } };
      if (op === 'assume')
        return {
          user: target,
          graph: { users: [target] },
          csrf_token: 'rotated',
          clear_legacy: true,
          cookies: [{ name: 'walltaker_session', value: 'assumed-session' }],
        };
    }
    if (group === 'social') return op === 'notifications' ? { notifications: [] } : { count: 0 };
    if (group === 'activity' && op.startsWith('visit')) return { visit: { id: 1 } };
    if (group === 'activity')
      return op === 'system'
        ? {
            captured_at: now,
            machine: { unavailable: true },
            database: { healthy: false },
            redis: { healthy: false },
            queue: { unavailable: true },
          }
        : { activity: {}, hours: [] };
    if (group === 'moderation') {
      if (op === 'csp-reports') return {records:[],count:0,page:1,filter:'security',groups:0,capacity:20000,capacity_dropped:0,rate_dropped_today:0};
      if (op === 'content-source') {
        const source = state.originalSource || '<style>body{display:none}</style><script>window.sourceRan=true</script><iframe hidden src="https://example.test"></iframe>\u{e0061}';
        return { id: '91', kind: input.kind, field: input.field, revision: '10', source, characters: Array.from(source).length, bytes: Buffer.byteLength(source), invisible_count: 1, offset: 0, next_offset: Array.from(source).length, can_quarantine: true };
      }
      if (op === 'content-quarantine') return { evidence_id: '92' };
      if (state.unavailable) throw new HttpError(503, 'Unavailable');
      if (op === 'dashboard') return { open_reports: 1, pending_domains: 1, settings: { nnn_enabled: false } };
      if (op === 'bots') return { worker: { healthy: true, last_seen_at: now }, bots: state.bots };
      if (['bot-start', 'bot-stop', 'bot-update'].includes(op)) {
        const bot = state.bots.find((b) => b.name === input.bot);
        if (!bot) throw new HttpError(404, 'Bot not found.');
        if (input.revision !== bot.revision)
          throw new HttpError(409, 'These bot settings changed. Refresh the page and try again.');
        if (op === 'bot-update') {
          if (input.attributes.interval_seconds === 'invalid')
            throw new HttpError(422, 'Check interval must be a whole number between 60 and 86400.');
          Object.assign(bot, input.attributes);
        } else bot.enabled = op === 'bot-start';
        bot.revision = String(Number(bot.revision) + 1);
        return { bot: bot.name, enabled: bot.enabled, revision: bot.revision };
      }
      if (op === 'invites')
        return {
          invites: list([{ id: 1, code: 'INVITE', created_at: now, generated_by_id: 7 }]),
          users: [current],
          settings: { invite_only: false },
        };
      if (op === 'emoji-links') return { decorations: list([{ id: 1, link_id: 12, emoji: '✨' }]) };
      if (op === 'user-icons') return { icons: list([{ id: 1, user_id: 8, icon_name: 'person' }]), users: [target] };
      if (op === 'clients')
        return {
          clients: list([
            { id: 1, name: 'Client', section: 'clients', url: 'https://example.test', device_type: 'desktop' },
          ]),
        };
      if (op === 'domains')
        return {
          pending: list([{ id: 1, domain: 'pending.invalid', first_seen_at: now, last_seen_at: now, seen_count: 1 }]),
          approved: list([]),
          blocked: list([]),
          users: [],
        };
      if (op === 'user') return { user: input.query === 'missing' ? null : target, profile: state.profile };
      if (op === 'deleted-users') return { users: list([{ ...target, deleted_at: now, deleted_username: 'Bob' }]) };
      if (op === 'quarantine')
        return {
          users: [target],
          stats: { 8: { sets: 0, visits: 1 } },
          visits: [{ id: 1, user_id: 8, ip: '192.0.2.8', user_agent: 'Fake', started_at: now }],
          bans: [],
          moderators: [],
        };
      if (op === 'events')
        return {
          events: [{ id: 1, user_id: 8, visit_id: 1, name: 'nefarious:test', properties: '{"attempted_post_id":123}' }],
          users: [target],
          visits: [{ id: 1, ip: '192.0.2.8' }],
          bans: [],
          moderators: [],
          previews: [],
        };
      if (op === 'reports' || op === 'report') return { reports, users: [current, target], links: [] };
      if (op === 'report-target') return { target: { id: input.reportable_id, username: 'Bob' } };
      if (op === 'lizard-index') return {};
      if (op === 'lizard-browse') return { links: [], users: [], page: 1, has_more: false };
      if (op === 'domain-rules') return { rules: [{ domain: 'blocked.invalid', status: 2 }] };
      if (op === 'user-update') {
        if (input.attributes.username === 'invalid!')
          throw new HttpError(422, 'Username must contain only letters and numbers.');
        Object.assign(target, input.attributes);
        if (input.attributes.details) state.profile.content = input.attributes.details;
        return { user_id: 8 };
      }
      if (op === 'password-reset') {
        if (input.email === 'short') throw new HttpError(422, 'Email does not exist in database.');
        return { username: 'Bob', token: 'PRIVATE-RESET-TOKEN' };
      }
      if (op === 'setting-toggle') return { enabled: true };
      if (op === 'domain-update') return { domain: 'pending.invalid', status: input.status };
      if (op === 'report-create' && input.reason === 'invalid')
        throw new HttpError(422, 'Report could not be created.');
      return { user_id: 8, restored_original: true };
    }
    throw Error('Unexpected ' + group + '/' + op);
  };
  const config = {
    baseUrl: 'http://localhost',
    secretKeyBase: 'moderation-tests',
    backendUrl: 'http://localhost',
    allowedHosts: ['localhost', '127.0.0.1'],
    trustProxyHops: 0,
  };
  const router = createRoutes();
  const server = http.createServer(
    createApp(config, {
      router,
      backend,
      proxy: () => {
        throw Error('Rails unavailable');
      },
      logger: { error() {} },
    }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  config.baseUrl = 'http://localhost:' + server.address().port;
  return { state, get: (path, options = {}) => fetch(config.baseUrl + path, { redirect: 'manual', ...options }) };
}
test('all help, moderation and lizard pages render natively without Rails', async (t) => {
  const { get } = await fixture(t);
  for (const path of [
    '/help',
    '/help/faq',
    '/help/client_guide',
    '/help/deprecated_client_guide',
    '/users/8/reports/new',
    '/links/12/reports/new',
    '/mod_tools',
    '/mod_tools/bots',
    '/mod_tools/invites',
    '/mod_tools/emoji_links',
    '/mod_tools/user_icons',
    '/mod_tools/clients',
    '/mod_tools/profile_domains',
    '/mod_tools/users?query=Bob',
    '/mod_tools/users/deleted',
    '/mod_tools/quarantine',
    '/mod_tools/events',
    '/mod_tools/passwords',
    '/mod_tools/reports',
    '/mod_tools/reports/21',
    '/mod_tools/analytics/system',
    '/mod_tools/analytics/activity',
    '/lizard_tools',
    '/lizard_tools/ki',
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('x-walltaker-renderer'), 'node-native', path);
    assert.doesNotMatch(await response.text(), /undefined|<%/);
  }
});
test('public help stays public; reports require login; staff pages reject ordinary and delegated users', async (t) => {
  const { state, get } = await fixture(t, { anonymous: true, admin: false });
  assert.equal((await get('/help')).status, 200);
  assert.equal((await get('/users/8/reports/new')).headers.get('location'), '/login');
  state.anonymous = false;
  for (const path of [
    '/mod_tools',
    '/mod_tools/bots',
    '/mod_tools/users?query=Bob',
    '/mod_tools/reports/21',
    '/lizard_tools',
  ])
    assert.equal((await get(path)).status, 403, path);
  assert.ok(!state.calls.some((c) => c.group === 'moderation'));
  state.admin = true;
  state.delegated = true;
  assert.equal((await get('/mod_tools')).status, 403);
});
test('named lizard staff can browse tools but cannot enter administration pages', async (t) => {
  const { get } = await fixture(t, { admin: false, lizard: true });
  assert.equal((await get('/lizard_tools/ki')).status, 200);
  assert.equal((await get('/mod_tools')).status, 403);
});
test('bot settings expose four escaped forms and actor-scoped saves/start/stop with CSRF and stale edit protection', async (t) => {
  const { state, get } = await fixture(t);
  state.bots.find((b) => b.name === 'ki').normal_tags = '</textarea><script>alert(1)</script>';
  const response = await get('/mod_tools/bots');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /Worker active/);
  assert.equal((body.match(/class="accent-block bot-tools__bot"/g) || []).length, 4);
  assert.match(body, /&lt;\/textarea&gt;&lt;script&gt;/);
  assert.doesNotMatch(body, /<script>alert/);
  assert.match(
    body,
    /id="bot_ki_cooldown_seconds"[^>]*name="bot\[cooldown_seconds\]"[^>]*value="600"[^>]*min="0"/,
  );
  const save = await get(
    '/mod_tools/bots/ki',
    post({
      _method: 'patch',
      'bot[revision]': '1',
      'bot[normal_tags]': 'forest',
      'bot[perverted_tags]': 'latex',
      'bot[interval_seconds]': '180',
      'bot[cooldown_seconds]': '0',
      'bot[round_limit]': '2',
      'bot[enabled]': '0',
      actor_id: '99',
    }),
  );
  assert.equal(save.status, 303);
  assert.equal(save.headers.get('location'), '/mod_tools/bots');
  const call = state.calls.find((c) => c.op === 'bot-update').input;
  assert.equal(call.actor_id, 7);
  assert.equal(call.attributes.enabled, undefined);
  assert.equal(call.attributes.interval_seconds, '180');
  assert.equal(call.revision, '1');
  await get('/mod_tools/bots/ki/stop', post({ 'bot[revision]': '2' }));
  assert.equal(state.bots.find((b) => b.name === 'ki').enabled, false);
  await get('/mod_tools/bots/ki/start', post({ 'bot[revision]': '3' }));
  assert.equal(state.bots.find((b) => b.name === 'ki').enabled, true);
  const before = state.calls.filter((c) => c.group === 'moderation').length;
  assert.equal(
    (await get('/mod_tools/bots/ki/stop', post({ 'bot[revision]': '4', authenticity_token: 'bad' }))).status,
    422,
  );
  assert.equal(state.calls.filter((c) => c.group === 'moderation').length, before);
  assert.equal((await get('/mod_tools/bots/ki/stop', post({ 'bot[revision]': '1' }))).status, 303);
  assert.equal(state.bots.find((b) => b.name === 'ki').enabled, true);
  assert.equal(
    (
      await get(
        '/mod_tools/bots/ki',
        post({ _method: 'patch', 'bot[revision]': '4', 'bot[interval_seconds]': 'invalid' }),
      )
    ).status,
    303,
  );
  state.delegated = true;
  assert.equal((await get('/mod_tools/bots')).status, 403);
  assert.equal((await get('/mod_tools/bots/ki/stop', post({ 'bot[revision]': '4' }))).status, 403);
  state.delegated = false;
  state.admin = false;
  assert.equal((await get('/mod_tools/bots/ki/start', post({ 'bot[revision]': '4' }))).status, 403);
});
test('report snapshots/reasons are escaped and reports create/close through actor-scoped commands', async (t) => {
  const { state, get } = await fixture(t);
  const response = await get('/users/8/reports', {
    ...post({ 'report[reason]': 'Report reason', 'report[reporter_id]': '99' }),
    headers: { ...post({}).headers, 'turbo-frame': 'report_button' },
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/users/8/reports/new');
  const call = state.calls.find((c) => c.op === 'report-create').input;
  assert.equal(call.actor_id, 7);
  assert.equal(call.reporter_id, undefined);
  assert.equal(call.reportable_type, 'User');
  const body = await (await get('/mod_tools/reports/21')).text();
  assert.match(body, /Report &lt;script&gt;reason&lt;\/script&gt;/);
  assert.match(body, /PRIVATE-SNAPSHOT &lt;img/);
  assert.match(body, /name="email" value="private-bob@example.test"/);
  assert.doesNotMatch(body, /<img src=x/);
  assert.equal(
    (await get('/mod_tools/reports/21', post({ _method: 'delete' }))).headers.get('location'),
    '/mod_tools/reports/21',
  );
});
test('admin editing keeps the current identity, prepares Markdown/domain filtering and rejects privilege injection', async (t) => {
  const { state, get } = await fixture(t);
  const body = await (await get('/mod_tools/users?query=Bob')).text();
  assert.match(body, /class="username" href="\/users\/AdminAlice"/);
  assert.match(body, /name="user\[id\]" value="8"/);
  const result = await get(
    '/mod_tools/users/update',
    post({
      'user[id]': '8',
      'user[username]': 'NewBob',
      'user[details]': '[Blocked](https://blocked.invalid) [OK](https://example.test)',
      'user[admin]': '1',
      'user[password_digest]': 'private',
    }),
  );
  assert.match(result.headers.get('content-type'), /turbo-stream/);
  assert.equal(result.status, 200);
  const call = state.calls.find((c) => c.op === 'user-update').input;
  assert.equal(call.attributes.admin, undefined);
  assert.equal(call.attributes.password_digest, undefined);
  assert.ok(call.attributes.details.startsWith('<!-- walltaker:markdown -->'));
  assert.doesNotMatch(call.attributes.details, /https:\/\/blocked.invalid/);
  assert.ok(state.calls.some((c) => c.op === 'domain-seen'));
  const bad = await get('/mod_tools/users/update', post({ 'user[id]': '8', 'user[username]': 'invalid!' }));
  assert.equal(bad.status, 422);
  assert.match(await bad.text(), /Username must contain only letters/);
});
test('moderation writes preserve command fields, safe return URLs and reset tokens only in authenticated POST output', async (t) => {
  const { state, get } = await fixture(t);
  await get(
    '/mod_tools/clients',
    post({ 'wallpaper_client[name]': 'Test', 'wallpaper_client[section]': 'hidden', 'wallpaper_client[admin]': '1' }),
  );
  assert.equal(state.calls.find((c) => c.op === 'client-create').input.attributes.admin, undefined);
  const r = await get('/mod_tools/quarantine/update/8', post({ return_to: 'https://foreign.invalid/' }));
  assert.equal(r.headers.get('location'), '/mod_tools/quarantine#user_8');
  let body = await (await get('/mod_tools/passwords?link=FORGED-TOKEN')).text();
  assert.doesNotMatch(body.split('<main')[1], /FORGED-TOKEN|PRIVATE-RESET-TOKEN/);
  const reset = await get(
    '/mod_tools/passwords/update',
    post({ email: 'private-bob', commit: 'Try to generate a reset link (case sensitive)' }),
  );
  assert.equal(reset.status, 200);
  body = await reset.text();
  assert.match(body, /PRIVATE-RESET-TOKEN/);
  assert.equal(reset.headers.get('location'), null);
  assert.ok(state.calls.some((c) => c.op === 'password-reset' && c.input.case_sensitive));
  const assume = await get('/mod_tools/users/assume/8', post({}));
  assert.equal(assume.headers.get('location'), '/');
  assert.ok(assume.headers.getSetCookie().some((c) => c.startsWith('walltaker_session=assumed-session')));
});
test('all moderation mutations reject invalid CSRF before business services are touched', async (t) => {
  const { state, get } = await fixture(t);
  for (const [path, extra] of [
    ['/users/8/reports', {}],
    ['/mod_tools/global_toggles/nnn', {}],
    ['/mod_tools/invites', {}],
    ['/mod_tools/users/8/purge', { _method: 'delete' }],
    ['/mod_tools/profile_domains/1', { _method: 'patch' }],
    ['/mod_tools/events/ban/1', {}],
  ])
    assert.equal((await get(path, post({ authenticity_token: 'bad', ...extra }))).status, 422, path);
  assert.ok(!state.calls.some((c) => c.group === 'moderation'));
});
test('native help preserves original static paragraphs, hosts its images natively, and generates origin-specific guide examples', async (t) => {
  const { get } = await fixture(t, { anonymous: true });
  for (const name of ['index', 'faq', 'client_guide', 'deprecated_client_guide']) {
    const response = await get('/help' + (name === 'index' ? '' : '/' + name));
    const output = await response.text(),
      plain = (s) =>
        s
          .replace(/<[^>]*>/g, ' ')
          .replace(/&#39;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();
    for (const paragraph of copy.help[name])
      assert.ok(plain(output).includes(paragraph.replace('Tags are separated by spaces or commas.', 'Tags are separated by spaces.')), name + ': ' + paragraph);
    if (name === 'index') assert.match(output, /\/node-assets\/images\/help\//);
    if (name === 'client_guide') {
      assert.ok(output.includes(new URL(response.url).origin.replace(/^http/, 'ws') + '/cable'));
      assert.match(output, /data-example="reaction-response"/);
      assert.match(output, /class="client-guide"/);
    }
  }
});

test('removed Blazer URLs return 404 even for administrators without backend calls', async (t) => {
  const { state, get } = await fixture(t);
  for (const path of [
    '/blazer',
    '/blazer/',
    '/blazer/queries',
    '/blazer/queries/new',
    '/blazer/queries/41-name',
    '/blazer/queries/41/edit',
    '/blazer/queries/docs',
    '/blazer/queries/schema',
    '/blazer/queries/tables',
    '/blazer/queries/run',
    '/blazer/queries/run.csv',
    '/blazer/queries/cancel',
    '/blazer/queries/41/refresh',
    '/blazer/checks',
    '/blazer/checks/new',
    '/blazer/checks/61/edit',
    '/blazer/checks/61/run',
    '/blazer/dashboards',
    '/blazer/dashboards/new',
    '/blazer/dashboards/51',
    '/blazer/dashboards/51/edit',
    '/blazer/dashboards/51/refresh',
    '/blazer/uploads',
    '/_internal/blazer',
    '/_internal/blazer/run',
  ]) {
    for (const method of ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await get(path, { method, headers: { cookie: 'walltaker_session=administrator' } });
      assert.equal(response.status, 404, method + ' ' + path);
    }
  }
  assert.deepEqual(state.calls, []);
});

test('moderation dashboard retains navigation and activity chart without SQL tools', async (t) => {
  const { get } = await fixture(t);
  const dashboard = await get('/mod_tools');
  assert.equal(dashboard.status, 200);
  const body = await dashboard.text();
  assert.match(body, /href="\/mod_tools"/);
  assert.doesNotMatch(body, /blazer/i);
  const activity = await get('/mod_tools/analytics/activity');
  assert.equal(activity.status, 200);
  assert.match(await activity.text(), /data-controller="activity-chart"/);
});

test('backend cannot issue removed Blazer RPC operations', async () => {
  const backend = createBackend({
    secretKeyBase: 'test',
    baseUrl: 'http://localhost',
    fetchImpl() {
      assert.fail('removed RPC must never make a request');
    },
  });
  for (const operation of [
    'home',
    'query',
    'query-save',
    'query-delete',
    'run',
    'cancel',
    'refresh',
    'schema',
    'checks',
    'check',
    'check-save',
    'check-delete',
    'check-run',
    'dashboard',
    'dashboard-save',
    'dashboard-delete',
  ])
    await assert.rejects(backend('blazer', operation, { actor_id: 7 }), /Unsupported backend operation/);
});

test('frontend manifest excludes retired SQL vendor assets', async () => {
  const { assets } = await nativeAssets();
  assert.ok(assets['application.js']);
  assert.ok(Object.entries(assets).every(([name, file]) => !/blazer/i.test(name + file)));
});

test('moderator source view is plain text, exposes counts and preserves exact export bytes', async (t) => {
  const { state, get } = await fixture(t);
  const response = await get('/mod_tools/content/profiles/91?field=content');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /\[U\+E0061\]/);
  assert.match(body, /&lt;style&gt;body/);
  assert.doesNotMatch(body, /<style>body\{display:none\}|<script>window.sourceRan|<iframe hidden/);
  assert.match(body, /Total UTF-8 bytes/);
  const original = await (await get('/mod_tools/content/profiles/91?field=content&format=json')).json();
  const exported = await get('/mod_tools/content/profiles/91?field=content&format=download');
  assert.equal(exported.headers.get('content-type'), 'application/octet-stream');
  assert.equal(await exported.text(), original.source);
  assert.equal((await get('/mod_tools/content/profiles/91/quarantine', post({ authenticity_token: 'bad', field: 'content' }))).status, 422);
  assert.ok(!state.calls.some(call => call.op === 'content-quarantine'));
  state.admin = false;
  assert.equal((await get('/mod_tools/content/profiles/91?field=content')).status, 403);
});

test('moderator original source cannot hide its viewer in Chromium', { skip: !process.env.WALLTAKER_TEST_BROWSER }, async (t) => {
  const { chromium } = await import('playwright-core');
  const { get } = await fixture(t);
  const base = new URL((await get('/mod_tools/content')).url).origin;
  const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => localStorage.setItem('age', 'true'));
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + '/mod_tools/content/profiles/91?field=content');
  const output = page.locator('[data-content-source-target="output"]');
  assert.ok(await output.isVisible());
  assert.ok(await page.locator('body > header').isVisible());
  assert.equal(await output.locator('script,style,svg,iframe').count(), 0);
  await page.locator('[data-content-source-target="reveal"]').uncheck();
  await page.waitForFunction(() => document.querySelector('[data-content-source-target="output"]').textContent.includes(String.fromCodePoint(0xe0061)));
  assert.equal(await page.evaluate(() => window.sourceRan), undefined);
});

test('CSP report viewer is available only to administrators and advertises no automatic attribution', async (t) => {
  const admin = await fixture(t);
  const response = await admin.get('/mod_tools/csp_reports');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /CSP violations/);
  assert.match(body, /not proof of an attack/);
  assert.match(await (await admin.get('/mod_tools')).text(), /action="\/mod_tools\/csp_reports"/);
  const ordinary = await fixture(t, { admin: false });
  assert.equal((await ordinary.get('/mod_tools/csp_reports')).status, 403);
  const anonymous = await fixture(t, { anonymous: true });
  assert.equal((await anonymous.get('/mod_tools/csp_reports')).headers.get('location'), '/login');
  const lizard = await fixture(t, { admin: false, lizard: true });
  assert.equal((await lizard.get('/mod_tools/csp_reports')).status, 403);
  admin.state.delegated = true;
  assert.equal((await admin.get('/mod_tools/csp_reports')).status, 403);
});
