import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { addWallpaperRoutes, linkPolicy, wizardSteps } from '../src/wallpaper-routes.js';
import { createBackend } from '../src/backend.js';
import { HttpError } from '../src/errors.js';
import { normalizeSettings } from '../../wallpaper-api/src/link-settings.js';
import { applyWizard } from '../../wallpaper-api/src/link-wizard.js';
import { createE621Service } from '../../wallpaper-api/src/e621.js';
import { createFlashCodec } from '../src/cookies.js';

const user = { id: 7, username: 'Alice', set_count: 400, mascot: 'ki' },
  other = { id: 8, username: 'Bob' };
const initial = {
  id: 12,
  user_id: 7,
  never_expires: true,
  expires: null,
  friends_only: false,
  blacklist: 'gore',
  theme: null,
  min_score: 0,
  terms: 'Hello <script>attack()</script><b>world</b>',
  post_url: 'https://static1.e621.net/data/aa/bb/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg',
  post_thumbnail_url: 'https://static1.e621.net/data/preview/aa/bb/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg',
  post_description: 'Test',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  wizard_page: null,
};
const post = {
  id: 999,
  file: { url: 'https://static1.e621.net/data/cc/dd/cccccccccccccccccccccccccccccccc.png' },
  preview: { url: 'https://static1.e621.net/data/preview/cc/dd/cccccccccccccccccccccccccccccccc.jpg' },
  sample: { url: 'https://static1.e621.net/data/sample/cc/dd/cccccccccccccccccccccccccccccccc.jpg' },
  tags: { general: ['safe'], species: ['cat'] },
  rating: 's',
  description: 'Verified',
};
const form = (fields) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: 'valid', ...fields }),
});
async function fixture(
  t,
  { anonymous = false, quarantined = false, ban = false, unavailable = false, masterOnly = false } = {},
) {
  const state = {
    link: { ...initial },
    calls: [],
    comments: [],
    memberships: [],
    kinks: [],
    anonymous,
    quarantined,
    ban,
    unavailable,
    masterOnly,
    similarLinkId: 12,
    sentHistory: [],
  };
  const cache = new Map();
  const e621Service = createE621Service({
    userAgent: 'Walltaker-web-test',
    store: {
      get: async (key) => cache.get(key) ?? null,
      set: async (key, value) => cache.set(key, value),
      takeSlot: async () => 0,
      pause: async () => {},
    },
    fetchImpl: async (url) => {
      const request = new URL(url);
      if (request.pathname === '/posts/count.json')
        return Response.json({ count: state.searchCount ?? 1, capped: false });
      assert.equal(request.searchParams.get('mode'), 'extended');
      assert.equal(request.searchParams.has('v1'), false);
      const limit = Number(request.searchParams.get('limit'));
      const offset = (Number(request.searchParams.get('page') || 1) - 1) * limit;
      return Response.json(
        (state.searchStream?.slice(offset, offset + limit) || state.searchPages?.[request.searchParams.get('page') || '1'] || state.searchPosts || [post]).map((result) => ({
          id: result.id,
          files: {
            meta: { ext: 'png' },
            original: result.file,
            preview: { ...result.preview, jpg: result.preview.url, webp: null },
            sample: { jpg: post.sample.url, webp: null },
          },
          tags: result.tags || post.tags,
          rating: post.rating,
          description: post.description,
        })),
      );
    },
  });
  const graph = () => ({
    links: [state.link, ...(state.otherLinks || [])],
    users: [user, other],
    abilities: state.masterOnly ? [{ id: 1, link_id: 12, ability: 'is_master_only' }] : [],
    memberships: state.memberships,
    kinks: state.kinks,
    leashes: [],
    past_links: state.pastLinks || [],
    connected: [],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context')
        return {
          user: state.anonymous ? null : { ...user, quarantined: state.quarantined },
          graph: graph(),
          csrf_token: 'valid',
          flags: {},
        };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') return { allowed: true };
      if (op === 'link') {
        const link =
          input.identifier === 'alias'
            ? state.link
            : graph().links.find((link) => String(link.id) === input.identifier);
        if (!link) throw new HttpError(404, 'Private link');
        return { link_id: link.id, graph: graph() };
      }
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'sent-posts') {
        const recipient = graph().links.find((link) => String(link.id) === String(input.link_id)).user_id;
        return {
          post_ids: input.posts
            .filter(
              (candidate) =>
                !state.anonymous &&
                state.sentHistory.some(
                  (sent) =>
                    sent.set_by_id === user.id &&
                    sent.user_id === recipient &&
                    (String(sent.e621_post_id) === String(candidate.id) ||
                      (candidate.url && sent.post_url === candidate.url)),
                ),
            )
            .map((candidate) => String(candidate.id)),
        };
      }
      if (op === 'user') return { user_id: 7, graph: graph() };
      if (op === 'thread') return { thread_id: 3, graph: graph() };
    }
    if (group === 'activity') return { visit: { id: 1 }, ban: state.ban };
    if (group === 'social') {
      if (op === 'comments') return { comments: state.comments };
      if (op === 'comment-create') {
        state.comments.push({ id: 1, user_id: 7, content: input.content });
        return { comment_id: 1 };
      }
      if (op === 'message-send') return { thread_id: input.thread_id };
      return { count: 0, notifications: [] };
    }
    if (group === 'discovery')
      return {
        links: [state.link],
        new_user_links: [],
        graph: graph(),
        page: 1,
        query: 'test',
        total: 1,
        has_next: false,
        link_id: state.similarLinkId,
      };
    if (group === 'links') {
      if (op === 'list') return { links: [state.link] };
      if (op === 'export') return { text: '[Feed]\nfeed = 12\n' };
      if (op === 'wizard-start') {
        state.link.wizard_page = 'intro';
        return { link: state.link };
      }
      if (op === 'wizard-apply') {
        if (input.step !== state.link.wizard_page) throw new HttpError(409, 'Step changed');
        const result = applyWizard(input.step, input.choices, state.link);
        state.link = {
          ...state.link,
          ...normalizeSettings(result.changes, state.link, 400),
          wizard_page: result.wizardPage,
        };
        return { link: state.link, next_step: result.nextStep };
      }
      if (op === 'create' || op === 'update') {
        try {
          state.link = { ...state.link, ...normalizeSettings(input.attributes, state.link, 400) };
        } catch (error) {
          const e = new HttpError(422, error.message);
          e.errors = error.errors;
          throw e;
        }
        return { link: state.link };
      }
      return {};
    }
    if (group === 'wallpaper') {
      if (op === 'history') return [{ ...post, post_url: post.file.url, id: 1 }];
      if (op === 'update') {
        const link = graph().links.find((link) => link.id === input.link_id);
        Object.assign(link, { e621_post_id: input.post_id, set_by_id: input.set_by_id });
        state.sentHistory.push({ ...input, user_id: link.user_id, e621_post_id: input.post_id });
      }
      return {};
    }
    if (group === 'e621') {
      if (state.unavailable) throw new HttpError(503, 'Unavailable');
      return e621Service[op](input);
    }
    throw Error('Unexpected ' + group + '/' + op);
  };
  const router = new Router();
  addWallpaperRoutes(router);
  const app = createApp(
    { baseUrl: 'http://localhost', secretKeyBase: 'test-native-wallpapers', backendUrl: 'http://localhost' },
    {
      router,
      backend,
      proxy: () => {
        throw Error('Rails must be unreachable');
      },
      logger: { error() {} },
    },
  );
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const get = (path, options = {}) =>
    fetch('http://localhost:' + server.address().port + path, { redirect: 'manual', ...options });
  return { ...state, state, get };
}
test('all wallpaper/search pages and lazy frames render natively without Rails', async (t) => {
  const { get } = await fixture(t);
  for (const path of [
    '/links',
    '/links/new',
    '/links/12',
    '/links/alias',
    '/links/12/edit',
    '/browse',
    '/search',
    '/search/index',
    '/search?q=test',
    '/search/query?q=test',
    '/search/results?q=test',
    '/porn_search/index?link=12',
    '/porn_search/search?link=12',
    '/porn_search/index?message_thread=3',
    '/porn_search/search/kinks_for/12',
    '/links/12/comments',
    '/links/12/comments/new',
    '/users/Alice/history',
    '/users/Alice/sets',
  ]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('x-walltaker-renderer'), 'node-native', path);
    assert.doesNotMatch(await response.text(), /<script>attack\(\)/, path);
  }
  const frame = await get('/links/12/comments', { headers: { 'turbo-frame': 'link_comments' } });
  assert.doesNotMatch(await frame.text(), /<!doctype/);
  const full = await get('/porn_search/search?link=12&full_rerender=1');
  assert.match(full.headers.get('content-type'), /turbo-stream/);
  assert.match(await full.text(), /target="pornsearch_input"/);
});
test('Woogle result cards open the full link page outside the search results frame',
  { skip: !process.env.WALLTAKER_TEST_BROWSER }, async t => {
    const { chromium } = await import('playwright-core');
    const { get } = await fixture(t, { anonymous: true });
    const base = new URL((await get('/search')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { try { localStorage.setItem('age', 'true'); } catch {} });
    await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    for (const directQuery of [false, true]) {
      await page.goto(base + (directQuery ? '/search?q=forest' : '/search'));
      if (!directQuery) {
        await page.getByRole('textbox', { name: 'Search links', exact: true }).fill('forest');
        const searched = page.waitForResponse(response => new URL(response.url()).pathname === '/search/query');
        await page.getByRole('button', { name: 'Search Links', exact: true }).click();
        const response = await searched;
        assert.equal((await response.request().allHeaders())['turbo-frame'], 'link_search_results');
        assert.equal(page.url(), base + '/search');
      }
      const card = page.locator('#link_search_results').getByRole('link', { name: 'Open link', exact: true });
      await card.waitFor();
      const opened = page.waitForResponse(response => new URL(response.url()).pathname === '/links/12');
      await card.click();
      const response = await opened;
      assert.equal(response.status(), 200);
      assert.equal((await response.request().allHeaders())['turbo-frame'], undefined,
        'opening a result must navigate the whole page rather than request another search frame');
      await page.waitForURL(base + '/links/12');
      assert.equal(await page.getByText('Content missing', { exact: true }).count(), 0);
    }
    assert.deepEqual(errors, []);
  });

test('Try another link uses the authenticated identity and leaves HEAD/prefetch requests out of the cycle', async (t) => {
  const { state, get } = await fixture(t);
  for (const options of [{ method: 'HEAD' }, { headers: { purpose: 'prefetch' } }]) {
    const response = await get('/links/12/show_similar', options);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/links/12');
    assert.ok(!state.calls.some(call => call.group === 'discovery' && call.op === 'similar'));
  }
  const response = await get('/links/12/show_similar?viewer_id=8&cycle_id=spoofed');
  assert.equal(response.status, 302);
  assert.deepEqual(state.calls.find(call => call.group === 'discovery' && call.op === 'similar').input,
    { link_id: 12, viewer_id: 7 });
  assert.ok(!response.headers.getSetCookie().some(cookie => cookie.startsWith('walltaker_similar=')));
  state.similarLinkId = null;
  const empty = await get('/links/12/show_similar');
  assert.equal(empty.headers.get('location'), '/links/12');
  assert.ok(empty.headers.getSetCookie().some(cookie => cookie.startsWith('_walltaker_session=')));
});
test('anonymous Try another link choices use a persistent browser cookie with independent cycles', async (t) => {
  const { state, get } = await fixture(t, { anonymous: true });
  const response = await get('/links/12/show_similar');
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('walltaker_similar='));
  assert.match(cookie, /^walltaker_similar=[a-f0-9]{32};/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=86400/);
  const cycleId = state.calls.find(call => call.group === 'discovery' && call.op === 'similar').input.cycle_id;
  await get('/links/12/show_similar', { headers: { cookie: cookie.split(';')[0] } });
  const calls = () => state.calls.filter(call => call.group === 'discovery' && call.op === 'similar');
  assert.deepEqual(calls()[1].input, { link_id: 12, viewer_id: null, cycle_id: cycleId });
  await get('/links/12/show_similar');
  assert.notEqual(calls()[2].input.cycle_id, cycleId);
  await get('/links/12/show_similar', { headers: { cookie: 'walltaker_similar=invalid' } });
  assert.match(calls()[3].input.cycle_id, /^[a-f0-9]{32}$/);
});
test('create/update whitelist settings and preserve submitted validation errors', async (t) => {
  const { state, get } = await fixture(t);
  let response = await get(
    '/links',
    form({
      'link[terms]': 'Changed',
      'link[user_id]': '8',
      'link[post_url]': 'https://evil.invalid',
      'link[min_score]': '30',
    }),
  );
  assert.equal(response.status, 303);
  const call = state.calls.find((c) => c.group === 'links' && c.op === 'create');
  assert.deepEqual(call.input.attributes, { terms: 'Changed', min_score: '30' });
  assert.equal(call.input.actor_id, 7);
  response = await get('/links/12', form({ _method: 'patch', 'link[theme]': 'two tags', 'link[terms]': 'Keep <me>' }));
  assert.equal(response.status, 422);
  assert.match(await response.text(), /Keep &lt;me&gt;/);
  assert.equal(state.link.terms, 'Changed');
  response = await get('/links/12', form({ _method: 'patch', 'link[theme]': 'cat', commit: 'Update and Test' }));
  assert.equal(response.headers.get('location'), '/links/12/edit');
  assert.equal(state.link.theme, 'cat');
});

test('Update Link saves long Rails descriptions and redirects back to the link', async (t) => {
  const { state, get } = await fixture(t);
  state.link.terms = '<p>' + 'Existing Rails description 🦊. '.repeat(30) + '</p>';
  state.link.blacklist = Array(60).fill('blacklisted_tag').join(' ');
  const terms = state.link.terms + ' More details.';
  const response = await get(
    '/links/12',
    form({
      _method: 'patch',
      commit: 'Update Link',
      'link[terms]': terms,
      'link[blacklist]': state.link.blacklist,
      'link[min_score]': '0',
      'link[never_expires]': '1',
    }),
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/links/12');
  assert.equal(state.link.terms, terms);
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith('_walltaker_session='));
  assert.ok(cookie);
  const codec = createFlashCodec('test-native-wallpapers');
  assert.equal(
    codec.read(decodeURIComponent(cookie.split(';')[0].slice('_walltaker_session='.length))).flash.flashes.notice,
    'Link was successfully updated.',
  );
});

test('failed link settings save shows validation errors without a stale success notice', async (t) => {
  const { state, get } = await fixture(t),
    before = { ...state.link };
  const codec = createFlashCodec('test-native-wallpapers');
  const cookie =
    '_walltaker_session=' +
    encodeURIComponent(
      codec.write({
        session_id: 'existing-session',
        flash: { discard: [], flashes: { notice: 'Link was successfully updated.' } },
      }),
    );
  const request = form({
    _method: 'patch',
    commit: 'Update Link',
    'link[terms]': 'Submitted text',
    'link[theme]': 'two tags',
  });
  request.headers.cookie = cookie;
  const response = await get('/links/12', request);
  assert.equal(response.status, 422);
  const body = await response.text();
  assert.match(body, /theme must be only 1 tag/);
  assert.match(body, /Submitted text/);
  assert.doesNotMatch(body, /Link was successfully updated\./);
  assert.equal(response.headers.get('location'), null);
  assert.deepEqual(state.link, before);
  const updatedCookie = response.headers.getSetCookie().find((c) => c.startsWith('_walltaker_session='));
  assert.ok(updatedCookie);
  const session = codec.read(decodeURIComponent(updatedCookie.split(';')[0].slice('_walltaker_session='.length)));
  assert.equal(session.session_id, 'existing-session');
  assert.equal(session.flash, undefined);
});
test('wallpaper selection uses only verified e621 files and current owner policy', async (t) => {
  const { state, get } = await fixture(t, { anonymous: true });
  const response = await get(
    '/links/alias?link%5Bpost_id%5D=999',
    form({ _method: 'patch', 'link[post_url]': 'https://evil.invalid', 'link[user_id]': '8' }),
  );
  assert.equal(response.status, 303);
  const selected = state.calls.find((c) => c.group === 'e621' && c.op === 'select');
  assert.deepEqual(selected.input.policy, linkPolicy({ link: initial, graph: {} }));
  const update = state.calls.find((c) => c.group === 'wallpaper' && c.op === 'update').input;
  assert.equal(update.post_url, post.file.url);
  assert.equal(update.link_id, 12);
  assert.equal(update.set_by_id, null);
  assert.equal(update.expected_policy.user_id, 7);
  assert.equal(update.tags, 'safe cat rating:s');
  const rejected = await get('/links/12', form({ _method: 'patch', 'link[post_id]': '0' }));
  assert.equal(rejected.status, 303);
  assert.equal(state.calls.filter((c) => c.group === 'wallpaper').length, 1);
});
test('CSRF, private links, quarantine, bans, master-only and anonymous settings remain protected', async (t) => {
  const { state, get } = await fixture(t, { anonymous: true });
  const noCsrf = await get('/links/12', form({ authenticity_token: 'bad', _method: 'patch', 'link[post_id]': '999' }));
  assert.equal(noCsrf.status, 422);
  assert.ok(!state.calls.some((c) => c.group === 'e621'));
  assert.equal((await get('/links/999')).status, 404);
  assert.equal(
    (await get('/links/12', form({ _method: 'patch', 'link[terms]': 'Forbidden' }))).headers.get('location'),
    '/login',
  );
  state.ban = true;
  assert.equal((await get('/links/12', form({ _method: 'patch', 'link[post_id]': '999' }))).status, 403);
  state.ban = false;
  state.masterOnly = true;
  assert.equal((await get('/links/12', form({ _method: 'patch', 'link[post_id]': '999' }))).status, 403);
  state.masterOnly = false;
  state.anonymous = false;
  state.quarantined = true;
  assert.equal((await get('/links/12', form({ _method: 'patch', 'link[post_id]': '999' }))).status, 403);
  assert.ok(!state.calls.some((c) => c.group === 'wallpaper'));
});
test('eight-step wizard persists each choice, resumes, rejects stale steps and finishes', async (t) => {
  const { state, get } = await fixture(t);
  const head = await get('/links/wizard', { method: 'HEAD' });
  assert.equal(head.status, 302);
  assert.equal(state.link.wizard_page, null);
  const foreign = await get('/links/wizard', { headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(foreign.status, 403);
  const start = await get('/links/wizard');
  assert.equal(start.headers.get('location'), '/links/12/wizard/intro');
  for (const step of wizardSteps) {
    const show = await get('/links/12/wizard/' + step);
    assert.equal(show.status, 200, step);
    const body = await show.text();
    assert.match(body, /wizard\.[a-f0-9]+\.css/);
    if (step === 'kinks') assert.match(body, /name="terms" aria-label="Link terms" maxlength="4000"/);
    if (step === 'orgasmic_conclusion') break;
    const choices = {
      intro: { gooner: 'false' },
      summon: { impatient: 'false' },
      control: { protect: '3' },
      kinks: { terms: 'Wizard terms' },
      gender: { 'blacklisted_parts[]': 'cloaca' },
      surprise: { theme: '' },
      no_fun: { friends_only: 'true' },
    }[step];
    const apply = await get('/links/12/wizard/' + step + '/apply', form(choices));
    assert.equal(apply.status, 303, step);
    assert.equal(apply.headers.get('location'), '/links/12/wizard/' + wizardSteps[wizardSteps.indexOf(step) + 1]);
  }
  assert.equal(state.link.wizard_page, null);
  assert.equal(state.link.friends_only, true);
  assert.match(state.link.blacklist, /cloaca/);
  const stale = await get('/links/12/wizard/intro/apply', form({ gooner: 'false' }));
  assert.equal(stale.headers.get('location'), '/links/12/wizard/orgasmic_conclusion');
});
test('e621 outages preserve retry forms, and update-and-test saves before reporting outage', async (t) => {
  const { state, get } = await fixture(t, { unavailable: true });
  const response = await get('/porn_search/search?link=12&tags=cat', {
    headers: { 'turbo-frame': 'pornsearch_results' },
  });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /temporarily unavailable/);
  for (const target of ['link=12', 'message_thread=3']) {
    const failed = await get('/porn_search/search?' + target + '&tags=cat&full_rerender=1', {
      headers: { 'turbo-frame': 'pornsearch_results', accept: 'text/vnd.turbo-stream.html' },
    });
    assert.equal(failed.status, 503);
    assert.match(failed.headers.get('content-type'), /turbo-stream/);
    const body = await failed.text();
    assert.match(body, /target="pornsearch_input"/);
    assert.match(body, /id="tags"[^>]*value="cat"/);
    assert.match(body, /target="pornsearch_results"/);
    assert.match(body, /temporarily unavailable/);
  }
  const updated = await get(
    '/links/12',
    form({ _method: 'patch', 'link[terms]': 'Saved despite outage', commit: 'Update and Test' }),
  );
  assert.equal(updated.status, 303);
  assert.equal(state.link.terms, 'Saved despite outage');
});
test('comments, reactions, abilities, export and embed formats use their own Node services', async (t) => {
  const { state, get } = await fixture(t);
  for (const fields of [{ _method: 'patch', 'link[response_type]': 'horny', 'link[response_text]': 'Great!' }])
    assert.equal((await get('/links/12', form(fields))).status, 303);
  assert.equal((await get('/links/12/comments', form({ 'comment[content]': 'Hello' }))).status, 303);
  assert.equal((await get('/links/12/abilities/can_show_videos', form({}))).status, 303);
  for (const type of ['form', 'short', 'link', 'wallpaper', 'default']) {
    const response = await get('/links/12/embed?type=' + type + '&fit=contain&background=ff0000');
    assert.equal(response.status, 200, type);
    assert.equal(response.headers.get('x-frame-options'), null);
    const policy = response.headers.get('content-security-policy');
    assert.match(policy, /(?:^|; )frame-ancestors \*(?:;|$)/);
    assert.match(policy, /script-src 'nonce-[^']+' 'strict-dynamic'/);
    assert.match(policy, /script-src-attr 'none'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-/);
    assert.doesNotMatch(await response.text(), /<header>/);
  }
  const exported = await get('/links/12/walltaker.toml');
  assert.match(exported.headers.get('content-type'), /application\/toml/);
  assert.match(await exported.text(), /feed = 12/);
  const result = await get('/links/12.json');
  assert.equal((await result.json()).user_id, 7);
  assert.ok(state.calls.some((c) => c.op === 'reaction'));
  assert.ok(state.calls.some((c) => c.op === 'comment-create'));
  state.link.response_type = 2;
  state.link.response_text = 'Hated';
  assert.doesNotMatch(await (await get('/links/12')).text(), /class="link--response"/);
  state.link.response_type = 1;
  assert.match(await (await get('/links/12')).text(), /💦 said while cumming/);
});
test('backend transports wallpaper history arrays and nullable e621 results with signed credentials', async () => {
  const calls = [];
  const call = createBackend({
    secretKeyBase: 'test',
    baseUrl: 'http://backend',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify(String(url).includes('wallpaper-history') ? [] : null), {
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.deepEqual(await call('wallpaper', 'history', { user_id: 7, kind: 'sent', limit: 50 }), []);
  assert.equal(calls[0].options.method, 'GET');
  assert.match(calls[0].url, /user_id=7/);
  assert.equal(calls[0].options.body, undefined);
  assert.equal(await call('e621', 'select', { post_id: 1 }), null);
  assert.match(calls[1].options.headers.authorization, /^Bearer [a-f0-9]{64}$/);
});

test('e621 browser pages carry the link owner’s kinks through the full view model', async (t) => {
  const { state, get } = await fixture(t);
  state.memberships = [
    { id: 1, user_id: '7', kink_id: '21', is_starred: true },
    { id: 2, user_id: 8, kink_id: 22 },
  ];
  state.kinks = [
    { id: 21, name: 'owner_kink', works_on_e621: true },
    { id: 22, name: 'other_users_kink', works_on_e621: true },
  ];
  for (const path of ['/porn_search/index?link=12', '/porn_search/search/kinks_for/12']) {
    const response = await get(path, {
      headers: { 'turbo-frame': path.includes('kinks_for') ? 'kink_tools' : 'pornsearch' },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /id="kink_21" class="kink valid"/);
    assert.match(body, /owner_kink/);
    assert.doesNotMatch(body, /other_users_kink/);
    const href = /href="([^"]+)"\s+target="_self"/.exec(body)?.[1];
    assert.ok(href);
    assert.match(body, /data-action="click->porn-search#add_kink keydown.space->porn-search#add_kink" data-kink="owner_kink"/);
    const selected = await get(href.replaceAll('&amp;', '&'), {
      headers: { 'turbo-frame': 'pornsearch_results', accept: 'text/vnd.turbo-stream.html' },
    });
    assert.equal(selected.status, 200);
    assert.match(selected.headers.get('content-type'), /turbo-stream/);
    const stream = await selected.text();
    assert.match(stream, /target="pornsearch_input"/);
    assert.match(stream, /id="tags"[^>]*value="owner_kink"/);
    assert.match(stream, /target="pornsearch_results"/);
  }
  assert.ok(state.calls.some((c) => c.group === 'e621' && c.op === 'search_page' && c.input.tags === 'owner_kink'));
});

test('e621 results mark only this sender’s previous sends to the current recipient', async (t) => {
  const { state, get } = await fixture(t);
  state.otherLinks = [
    { ...initial, id: 13 },
    { ...initial, id: 14, user_id: 8 },
  ];
  state.searchPosts = [post, { ...post, id: 998, file: { url: post.file.url.replaceAll('c', 'd') } }];
  state.sentHistory = [
    { set_by_id: 7, user_id: 7, link_id: 13, e621_post_id: 999 },
    { set_by_id: 8, user_id: 7, link_id: 12, e621_post_id: 998 },
    { set_by_id: 7, user_id: 8, link_id: 14, e621_post_id: 998 },
  ];
  for (const id of [12, 13, 14]) {
    const response = await get('/porn_search/search?link=' + id);
    assert.equal(response.status, 200);
    const html = await response.text();
    const buttons = [...html.matchAll(/data-post-id="(\d+)"[^>]*>([\s\S]*?)<\/button>/g)];
    assert.deepEqual(
      buttons.filter(([, , body]) => body.includes('e621-sent-badge')).map(([, postId]) => postId),
      [id === 14 ? '998' : '999'],
    );
    assert.match(html, /name="checkmark-circle"/);
    assert.match(html, /Previously sent to (Alice|Bob)/);
  }
  state.anonymous = true;
  const calls = state.calls.filter((call) => call.op === 'sent-posts').length;
  assert.doesNotMatch(await (await get('/porn_search/search?link=12')).text(), /e621-sent-badge/);
  assert.equal(state.calls.filter((call) => call.op === 'sent-posts').length, calls);
});

test('blocked batches keep next/back controls and filter cached posts before rendering', async (t) => {
  const { state, get } = await fixture(t);
  state.searchStream = Array.from({ length: 470 }, (_, i) => ({
    ...post, id: 2000 + i, tags: { general: [i < 450 ? 'gore' : 'forest'] },
  }));
  const first = await (await get('/porn_search/search?link=12&tags=forest')).text();
  assert.match(first, /No allowed posts were found in this batch/);
  assert.doesNotMatch(first, /data-post-id=/);
  const links = [...first.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&'));
  const continuation = links.find((url) => url.includes('page_number=2') && url.includes('search_cursor='));
  assert.ok(continuation);
  const second = await (await get(continuation)).text();
  assert.deepEqual([...second.matchAll(/data-post-id="(\d+)"/g)].map((match) => Number(match[1])),
    Array.from({ length: 15 }, (_, i) => 2450 + i));
  state.link.blacklist = 'forest';
  const changed = await (await get(continuation)).text();
  assert.match(changed, /aria-current="page">1</);
  assert.doesNotMatch(changed, /data-post-id="245/);
});

// Optional real-Turbo regression: WALLTAKER_TEST_BROWSER=/path/to/chromium
test(
  'filtered search cursors survive Turbo pagination and reloads without showing blocked thumbnails',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t, { anonymous: true });
    state.searchStream = Array.from({ length: 470 }, (_, i) => ({
      ...post, id: 2000 + i, tags: { general: [i < 450 ? 'gore' : 'forest'] },
    }));
    const base = new URL((await get('/links/12')).url).origin;
    const browser = await chromium.launch({ executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) => route.request().resourceType() === 'image'
      ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>' })
      : new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base + '/links/12');
    await page.locator('#tags').fill('forest');
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.getByText('No allowed posts were found in this batch.', { exact: false }).waitFor();
    assert.equal(await page.locator('[data-post-id]').count(), 0);
    await page.getByRole('link', { name: 'next', exact: true }).click();
    await page.locator('[data-post-id="2450"]').waitFor();
    assert.equal(await page.locator('[data-post-id]').count(), 15);
    assert.equal(await page.locator('[aria-current="page"]').first().textContent(), '2');
    await page.reload();
    await page.locator('[data-post-id="2450"]').waitFor();
    assert.equal(await page.locator('[aria-current="page"]').first().textContent(), '2');
    await page.getByRole('link', { name: 'back', exact: true }).first().click();
    await page.getByText('No allowed posts were found.', { exact: false }).waitFor();
    assert.equal(await page.locator('[data-post-id]').count(), 0);
    await page.getByRole('link', { name: 'next', exact: true }).click();
    await page.locator('[data-post-id="2450"]').waitFor();
    state.link.blacklist = 'forest';
    await page.reload();
    await page.locator('[data-post-id="2000"]').waitFor();
    assert.equal(await page.locator('[aria-current="page"]').first().textContent(), '1');
    assert.equal(await page.locator('[data-post-id="2450"]').count(), 0);
  },
);

test(
  'sent badges follow theme colors, preserve selection and appear on retained results after sending',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t);
    state.searchPosts = [post, { ...post, id: 998, file: { url: post.file.url.replaceAll('c', 'd') } }];
    state.sentHistory = [{ set_by_id: 7, user_id: 7, link_id: 13, e621_post_id: 999 }];
    const base = new URL((await get('/links/12')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((origin) => {
      if (location.origin === origin) localStorage.setItem('age', 'true');
    }, base);
    await page.route('**/*', (route) => {
      if (route.request().resourceType() === 'image')
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>',
        });
      return new URL(route.request().url()).origin === base ? route.continue() : route.abort();
    });
    await page.goto(base + '/links/12');
    await page.locator('#tags').fill('cat');
    await page.getByRole('button', { name: 'Search E621' }).click();
    const first = page.locator('[data-post-id="999"]'),
      second = page.locator('[data-post-id="998"]');
    const badge = first.locator('.e621-sent-badge');
    await badge.waitFor();
    assert.equal(await second.locator('.e621-sent-badge').count(), 0);
    assert.equal(await badge.locator('ion-icon').getAttribute('name'), 'checkmark-circle');
    assert.equal(await badge.getAttribute('aria-label'), 'Previously sent to Alice');
    for (const [theme, background, color] of [
      ['force-light', 'rgb(13, 71, 161)', 'rgb(255, 255, 255)'],
      ['force-dark', 'rgb(255, 179, 0)', 'rgb(33, 33, 33)'],
    ]) {
      await page.evaluate((theme) => {
        document.documentElement.classList.remove('force-light', 'force-dark');
        document.documentElement.classList.add(theme);
      }, theme);
      assert.deepEqual(
        await badge.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color]),
        [background, color],
      );
    }
    await first.scrollIntoViewIfNeeded();
    const imageBox = await first.locator('img').boundingBox(),
      badgeBox = await badge.boundingBox(),
      iconBox = await badge.locator('ion-icon').boundingBox();
    const rootFontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    assert.ok(Math.abs(badgeBox.width - rootFontSize * 1.75 * 0.9) < 0.1);
    assert.ok(Math.abs(badgeBox.width - badgeBox.height) < 0.1);
    assert.ok(Math.abs(iconBox.x + iconBox.width / 2 - (badgeBox.x + badgeBox.width / 2)) < 0.1);
    assert.ok(Math.abs(iconBox.y + iconBox.height / 2 - (badgeBox.y + badgeBox.height / 2)) < 0.1);
    const rightGap = imageBox.x + imageBox.width - (badgeBox.x + badgeBox.width),
      bottomGap = imageBox.y + imageBox.height - (badgeBox.y + badgeBox.height);
    assert.ok(Math.abs(rightGap - rootFontSize * 0.25) < 0.1);
    assert.ok(Math.abs(rightGap - bottomGap) < 0.1);
    assert.ok(
      badgeBox.x > imageBox.x + imageBox.width / 2 && badgeBox.x + badgeBox.width <= imageBox.x + imageBox.width,
    );
    assert.ok(
      badgeBox.y > imageBox.y + imageBox.height / 2 && badgeBox.y + badgeBox.height <= imageBox.y + imageBox.height,
    );
    await page.mouse.click(badgeBox.x + badgeBox.width / 2, badgeBox.y + badgeBox.height / 2);
    assert.equal(await first.getAttribute('aria-pressed'), 'true');
    await second.click();
    await page.getByRole('button', { name: 'Set Wallpaper', exact: true }).click();
    await second.locator('.e621-sent-badge').waitFor();
    assert.equal(await first.locator('.e621-sent-badge').count(), 1);
    assert.equal(await page.locator('#tags').inputValue(), 'cat');
    await page.reload();
    await second.locator('.e621-sent-badge').waitFor();
    assert.equal(await first.locator('.e621-sent-badge').count(), 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'embedded e621 search supports filters, additive kinks, bounded pages and confirmed selection',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t, { anonymous: true });
    state.link.blacklist = '';
    state.memberships = [
      { id: 1, user_id: 7, kink_id: 21 },
      { id: 2, user_id: 7, kink_id: 22 },
    ];
    state.kinks = [
      { id: 21, name: 'owner_kink', works_on_e621: true },
      { id: 22, name: 'another_kink', works_on_e621: true },
    ];
    state.searchCount = 91;
    state.searchPosts = [post, { ...post, id: 998 }];
    state.pastLinks = [{ id: 1, link_id: 12, created_at: new Date().toISOString() }];
    const base = new URL((await get('/links/12')).url).origin;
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
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/e621-media' || url.hostname === 'static1.e621.net')
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"><rect width="150" height="150" fill="#666"/></svg>',
        });
      return url.origin === base ? route.continue() : route.abort();
    });
    await page.goto(base + '/links/alias');
    const advancedFilters = page.getByRole('button', { name: 'Advanced Filters', exact: true });
    await advancedFilters.waitFor();
    assert.equal(await advancedFilters.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('.e621-filters').isVisible(), false);
    await advancedFilters.click();
    assert.equal(await advancedFilters.getAttribute('aria-expanded'), 'true');
    const search = async (tags, status) => {
      await page.locator('#tags').fill(tags);
      const response = page.waitForResponse(
        (r) => r.url().includes('/porn_search/search?') && new URL(r.url()).searchParams.get('tags') === tags,
      );
      await page.getByRole('button', { name: 'Search E621' }).click();
      assert.equal((await response).status(), status);
    };
    await search('cat', 200);
    const currentPage = page.locator('[aria-current="page"]').first();
    const pageNav = page.getByRole('navigation', { name: 'Search result pages' }).first();
    await page.locator('#pornsearch_results img').first().waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Search result pages' }).count(), 2);
    assert.equal(await page.locator('.results + .pornsearch_results__buttons + .e621-selection-actions').count(), 1);
    const selectors = await page.locator('.pornsearch_results__buttons').evaluateAll((elements) =>
      elements.map((element) => element.innerHTML),
    );
    assert.equal(selectors[0], selectors[1]);
    assert.equal(await currentPage.innerText(), '1');
    assert.equal(await page.locator('.pornsearch_results__buttons > a').first().getAttribute('aria-disabled'), 'true');
    assert.deepEqual(await pageNav.getByRole('link').allTextContents(), ['2', '3']);
    for (const number of [3, 4, 6, 7]) {
      const selector = number === 3 ? page.getByRole('navigation', { name: 'Search result pages' }).last() : pageNav;
      await selector.getByRole('link', { name: String(number), exact: true }).click();
      await page.waitForFunction(
        (number) => document.querySelector('[aria-current="page"]')?.textContent === String(number),
        number,
      );
      assert.deepEqual(await page.locator('[aria-current="page"]').allTextContents(), [String(number), String(number)]);
      if (number === 4) {
        assert.deepEqual(await pageNav.getByRole('link').allTextContents(), ['2', '3', '5', '6']);
        assert.match(await pageNav.innerText(), /….*2.*3.*4.*5.*6.*…/s);
        assert.ok(
          await currentPage.evaluate((element) => {
            const current = element.getBoundingClientRect(),
              container = element.closest('.pornsearch_results__buttons').getBoundingClientRect();
            return Math.abs(current.x + current.width / 2 - container.x - container.width / 2) < 1;
          }),
        );
      }
    }
    assert.equal(await page.locator('.pornsearch_results__buttons > a').last().getAttribute('aria-disabled'), 'true');
    assert.deepEqual(await pageNav.getByRole('link').allTextContents(), ['5', '6']);
    const searchesBeforeKinks = state.calls.filter((call) => call.op === 'search_page').length;
    await page.locator('#kink_21 a').click();
    await page.locator('#kink_22 a').click();
    assert.equal(await page.locator('#tags').inputValue(), 'cat owner_kink another_kink');
    assert.equal(await currentPage.innerText(), '7');
    assert.equal(state.calls.filter((call) => call.op === 'search_page').length, searchesBeforeKinks);

    await page.getByLabel('Sort by').selectOption('oldest');
    await page.getByLabel('Minimum Score:').fill('0');
    await page.getByLabel('Favorited by:').fill('Example_User');
    await page.getByLabel('Filetype').selectOption('video');
    await page.locator('.e621-rating--e').click();
    await page.locator('.e621-rating--q').click();
    await search('cat dog', 200);
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    const expectedTags = 'cat dog order:id_asc score:>=0 fav:Example_User -rating:s animated -type:gif';
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, expectedTags);
    assert.equal(await page.locator('#tags').inputValue(), 'cat dog');
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'oldest');
    assert.equal(await page.getByLabel('Explicit', { exact: true }).isChecked(), true);
    await page.getByRole('link', { name: 'next', exact: true }).last().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '2');
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, expectedTags);
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    assert.equal(await page.locator('#tags').inputValue(), '');
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'latest');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '');
    assert.equal(await page.getByLabel('Favorited by:').inputValue(), '');
    assert.equal(await page.getByLabel('Filetype').inputValue(), 'any');
    assert.equal(await page.getByLabel('Explicit', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Questionable', { exact: true }).isChecked(), false);
    assert.equal(await page.locator('#pornsearch_results').innerText(), '');
    state.unavailable = true;
    await search('retry_cat', 503);
    await page.locator('#pornsearch_results [role="alert"]').waitFor();
    await page.locator('#kink_21 a').click();
    assert.equal(await page.locator('#tags').inputValue(), 'retry_cat owner_kink');
    state.unavailable = false;
    await search('cat', 200);
    await page.locator('#pornsearch_results img').first().waitFor();
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, 'cat');
    const thumbnails = page.locator('[data-porn-search-target="thumbnail"]');
    const setButton = page.getByRole('button', { name: 'Set Wallpaper', exact: true });
    await thumbnails.first().click();
    assert.equal(await thumbnails.first().getAttribute('aria-pressed'), 'true');
    assert.equal(await setButton.isVisible(), true);
    await thumbnails.last().click();
    assert.equal(await thumbnails.first().getAttribute('aria-pressed'), 'false');
    assert.equal(await thumbnails.last().getAttribute('aria-pressed'), 'true');
    assert.equal(
      await page.getByRole('link', { name: 'Show on E621' }).last().getAttribute('href'),
      'https://e621.net/posts/998',
    );
    assert.ok(!state.calls.some((call) => call.group === 'wallpaper' && call.op === 'update'));
    assert.deepEqual(
      await thumbnails.last().evaluate((button) => {
        const style = getComputedStyle(button);
        return [style.outlineWidth, style.outlineOffset, style.outlineColor];
      }),
      ['3px', '4px', 'rgb(13, 71, 161)'],
    );
    await page.screenshot({ path: '/tmp/walltaker-e621-search-desktop.png', fullPage: true });
    for (const width of [320, 390, 600]) {
      await page.setViewportSize({ width, height: 844 });
      const input = await page.locator('#tags').boundingBox();
      const submit = await page.getByRole('button', { name: 'Search E621', exact: true }).boundingBox();
      assert.equal(input.y, submit.y, `Search input and button must share a row at ${width}px`);
      assert.equal(input.height, submit.height);
      assert.equal(submit.width, submit.height);
      assert.ok(input.width > 0 && submit.width >= 44);
      assert.equal(await page.locator('.e621-search-submit__label').isVisible(), false);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.e621-rating--q').click();
    assert.equal(
      await page.locator('.e621-rating--q span').evaluate((element) => getComputedStyle(element).color),
      'rgb(255, 179, 0)',
    );
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(
      await thumbnails.last().evaluate((element) => getComputedStyle(element).outlineColor),
      'rgb(255, 179, 0)',
    );
    await page.emulateMedia({ colorScheme: 'light' });
    state.searchCount = 11250;
    await page
      .locator('#pornsearch_results')
      .evaluate((frame) => (frame.src = '/porn_search/search?link=12&tags=many_results&page_number=748'));
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '748');
    assert.deepEqual(await pageNav.getByRole('link').allTextContents(), ['746', '747', '749', '750']);
    assert.ok(
      await pageNav.evaluate((nav) => {
        const bounds = nav.getBoundingClientRect();
        return [...nav.querySelectorAll('a')].every((link) => {
          const rect = link.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right;
        });
      }),
    );
    assert.equal(await setButton.isVisible(), false);
    await thumbnails.last().click();
    await page.screenshot({ path: '/tmp/walltaker-e621-search-mobile.png', fullPage: true });
    assert.ok(await page.locator('.e621-filters').evaluate((element) => element.scrollWidth <= element.clientWidth));
    await page.locator('#tags').fill('cat dog owner_kink');
    await page.getByLabel('Sort by').selectOption('random');
    await page.getByLabel('Minimum Score:').fill('42');
    await page.getByLabel('Favorited by:').fill('Example_User');
    await page.getByLabel('Filetype').selectOption('image');
    await page.locator('.e621-rating--e').click();
    await page.locator('.e621-rating--q').click();
    await page.locator('.e621-rating--s').click();
    await setButton.click();
    const modal = page.locator('[data-porn-search-target="modal"]');
    await modal.waitFor({ state: 'visible' });
    await modal.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await modal.getAttribute('data-open'), 'false');
    await setButton.click();
    const submitted = page.waitForRequest(
      (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/links/12',
    );
    await modal.getByRole('button', { name: 'Yes, Use This Wallpaper' }).click();
    assert.equal(new URLSearchParams((await submitted).postData()).get('link[post_id]'), '998');
    await page.waitForURL(base + '/links/12');
    assert.equal(await page.locator('#tags').inputValue(), 'cat dog owner_kink');
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'random');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '42');
    assert.equal(await page.getByLabel('Favorited by:').inputValue(), 'Example_User');
    assert.equal(await page.getByLabel('Filetype').inputValue(), 'image');
    assert.equal(await page.getByLabel('Explicit', { exact: true }).isChecked(), true);
    assert.equal(await page.getByLabel('Questionable', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Safe', { exact: true }).isChecked(), true);
    assert.equal(await currentPage.innerText(), '748');
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    assert.equal(await page.locator('#tags').inputValue(), '');
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'latest');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '');
    assert.equal(await page.getByLabel('Favorited by:').inputValue(), '');
    assert.equal(await page.getByLabel('Filetype').inputValue(), 'any');
    assert.equal(await page.getByLabel('Explicit', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Safe', { exact: true }).isChecked(), false);
    assert.equal(await advancedFilters.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(errors, []);
  },
);

test(
  'e621 search preferences follow navigation between links, reloads, tabs and browser sessions',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t, { anonymous: true });
    state.link.blacklist = '';
    state.searchCount = 91;
    state.otherLinks = [{ ...initial, id: 13, blacklist: '' }];
    state.similarLinkId = 13;
    state.pastLinks = [{ id: 1, link_id: 12, created_at: new Date().toISOString() }];
    state.memberships = [{ id: 1, user_id: 7, kink_id: 21 }];
    state.kinks = [{ id: 21, name: 'owner_kink', works_on_e621: true }];
    const base = new URL((await get('/links/12')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const errors = [];
    const newContext = async (options = {}) => {
      const context = await browser.newContext(options);
      context.on('page', (page) => {
        page.setDefaultTimeout(10000);
        page.on('pageerror', (error) => errors.push(error.message));
      });
      await context.addInitScript((origin) => {
        if (location.origin === origin) localStorage.setItem('age', 'true');
      }, base);
      await context.route('**/*', (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (request.resourceType() === 'image')
          return route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>',
          });
        return url.origin === base ? route.continue() : route.abort();
      });
      return context;
    };
    const fields = (page) =>
      page.locator('form.e621-search').evaluate((form) => {
        const names = ['tags', 'sort', 'min_score', 'favorited_by', 'filetype', 'rating_e', 'rating_q', 'rating_s'];
        return Object.fromEntries(
          names.map((name) => {
            const input = form.elements.namedItem(name);
            return [name, input.type === 'checkbox' ? input.checked : input.value];
          }),
        );
      });
    let context = await newContext(),
      page = await context.newPage();
    await page.goto(base + '/links/alias');
    const filtersButton = () => page.getByRole('button', { name: 'Advanced Filters', exact: true });
    await filtersButton().waitFor();
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'false');
    await filtersButton().focus();
    await page.keyboard.press('Enter');
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'true');
    await page.locator('#tags').fill('cat dog');
    await page.getByLabel('Sort by').selectOption('random');
    await page.getByLabel('Minimum Score:').fill('0');
    await page.getByLabel('Favorited by:').fill('Example_User');
    await page.getByLabel('Filetype').selectOption('image');
    await page.locator('.e621-rating--e').click();
    await page.locator('.e621-rating--q').click();
    await page.getByRole('button', { name: 'Search E621' }).click();
    await page
      .getByRole('navigation', { name: 'Search result pages' })
      .first()
      .getByRole('link', { name: '3', exact: true })
      .click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '3');
    const submittedTags = state.calls.findLast((call) => call.op === 'search_page').input.tags;
    assert.match(submittedTags, /order:random randseed:\d+/);
    await page.locator('#tags').fill('cat dog pending');
    await page.getByLabel('Sort by').selectOption('score');
    await page.getByLabel('Minimum Score:').fill('42');
    await page.getByLabel('Favorited by:').fill('Draft_User');
    await page.getByLabel('Filetype').selectOption('video');
    await page.locator('.e621-rating--q').click();
    await page.locator('.e621-rating--s').click();
    await page.locator('#kink_21 a').click();
    const draft = await fields(page);
    assert.equal(draft.tags, 'cat dog pending owner_kink');
    const beforeReload = state.calls.filter((call) => call.op === 'search_page').length;
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '3');
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await fields(page), draft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, submittedTags);
    assert.equal(state.calls.filter((call) => call.op === 'search_page').length, beforeReload + 1);
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '4');
    assert.deepEqual(await fields(page), draft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, submittedTags);

    const otherPage = await context.newPage();
    await otherPage.goto(base + '/links/12');
    await otherPage.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '4');
    assert.equal(await otherPage.getByRole('button', { name: 'Advanced Filters', exact: true }).getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await fields(otherPage), draft);
    await otherPage.close();
    await page.getByRole('link', { name: 'Try another link', exact: true }).click();
    await page.waitForURL(base + '/links/13');
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'true');
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '4');
    assert.deepEqual(await fields(page), draft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, submittedTags);
    await page.locator('#tags').fill('fox');
    await page.getByLabel('Sort by').selectOption('oldest');
    await page.getByRole('button', { name: 'Search E621' }).click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '2');
    const sharedDraft = await fields(page);
    const sharedTags = state.calls.findLast((call) => call.op === 'search_page').input.tags;
    state.link.blacklist = 'updated_blacklist';
    await page.goBack();
    await page.waitForURL(base + '/links/alias');
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    assert.deepEqual(await fields(page), sharedDraft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, sharedTags);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.policy.blacklist, 'updated_blacklist');

    const saved = await context.storageState();
    await context.close();
    context = await newContext({ storageState: saved });
    page = await context.newPage();
    await page.goto(base + '/links/12');
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    assert.deepEqual(await fields(page), sharedDraft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.tags, sharedTags);
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('[data-porn-search-target="thumbnail"][aria-pressed="true"]').count(), 0);
    state.searchCount = 1;
    state.link.theme = 'updated_theme';
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    assert.deepEqual(await fields(page), sharedDraft);
    assert.equal(state.calls.findLast((call) => call.op === 'search_page').input.policy.theme, 'updated_theme');

    let releaseRestore;
    const restoreReleased = new Promise((resolve) => {
      releaseRestore = resolve;
    });
    t.after(() => releaseRestore());
    await page.route('**/porn_search/search?**', async (route) => {
      await restoreReleased;
      await route.continue();
    });
    const restoring = page.waitForRequest((request) => new URL(request.url()).pathname === '/porn_search/search');
    await page.reload();
    await restoring;
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'true');
    releaseRestore();
    await page.waitForFunction(
      () =>
        document.querySelector('#pornsearch_results')?.hasAttribute('complete') &&
        !document.querySelector('#pornsearch_results').hasAttribute('aria-busy'),
    );
    assert.equal(await page.locator('#pornsearch_results').innerText(), '');
    assert.equal(await page.locator('#tags').inputValue(), '');
    await page.unroute('**/porn_search/search?**');
    const afterClear = state.calls.filter((call) => call.op === 'search_page').length;
    await page.reload();
    await page.locator('#tags').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), '');
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'latest');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '');
    assert.equal(await page.getByLabel('Favorited by:').inputValue(), '');
    assert.equal(await page.getByLabel('Filetype').inputValue(), 'any');
    assert.equal(await page.locator('#pornsearch_results').innerText(), '');
    assert.equal(state.calls.filter((call) => call.op === 'search_page').length, afterClear);
    await page.evaluate(() => localStorage.setItem('walltaker:e621-search:v1', 'invalid json'));
    await page.reload();
    await page.locator('#tags').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), '');
    assert.equal(await page.locator('#pornsearch_results').innerText(), '');
    assert.equal(state.calls.filter((call) => call.op === 'search_page').length, afterClear);
    await page.goto(base + '/links/13');
    await page.locator('#tags').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), '');
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'false');
    await filtersButton().click();
    await page.locator('#tags').fill('draft for every link');
    await page.getByLabel('Minimum Score:').fill('17');
    await page.goto(base + '/links/12');
    await page.locator('#tags').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), 'draft for every link');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '17');
    assert.equal(await page.locator('#pornsearch_results').innerText(), '');
    await page.evaluate(() => {
      const key = 'walltaker:e621-search:v1';
      const saved = JSON.parse(localStorage.getItem(key));
      saved.draft.tags = 'latest settings from another link';
      localStorage.setItem(key, JSON.stringify(saved));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    assert.equal(await page.locator('#tags').inputValue(), 'latest settings from another link');
    assert.equal(await page.getByLabel('Minimum Score:').inputValue(), '17');
    await filtersButton().click();
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('.e621-filters').isVisible(), false);
    await page.reload();
    await filtersButton().waitFor();
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    assert.equal(await filtersButton().getAttribute('aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  },
);

test(
  'e621 pagination reserves thumbnail dimensions and keeps space for shorter pages while images load',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t, { anonymous: true });
    state.link.blacklist = '';
    const preview = (id, height) => ({
      ...post,
      id,
      preview: {
        url: `https://static1.e621.net/data/preview/aa/bb/${String(id).padStart(32, '0')}.jpg`,
        width: 150,
        height,
      },
    });
    const shortPost = preview(2000, 50);
    state.searchCount = 16;
    state.searchPages = {
      1: Array.from({ length: 15 }, (_, i) => preview(1000 + i, 200)),
      2: [shortPost],
    };
    const base = new URL((await get('/links/12')).url).origin;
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
    let releaseImages,
      delayImages = false;
    const imagesReleased = new Promise((resolve) => {
      releaseImages = resolve;
    });
    t.after(() => releaseImages());
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (
        request.resourceType() === 'image' &&
        (url.pathname === '/e621-media' || url.hostname === 'static1.e621.net')
      ) {
        const height = url.pathname.endsWith(String(shortPost.id).padStart(32, '0') + '.jpg') ? 50 : 200;
        if (delayImages && height === 50) await imagesReleased;
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="${height}"><rect width="150" height="${height}" fill="#666"/></svg>`,
        });
      }
      return url.origin === base ? route.continue() : route.abort();
    });
    await page.goto(base + '/links/12');
    const tab = page.locator('[data-controller="porn-search"]');
    const images = page.locator('#pornsearch_results img');
    await page.locator('#tags').fill('landscape');
    await page.getByRole('button', { name: 'Search E621' }).click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#pornsearch_results img').length === 15 &&
        [...document.querySelectorAll('#pornsearch_results img')].every((image) => image.complete),
    );
    const firstHeight = (await tab.boundingBox()).height;
    assert.ok(firstHeight > 600);
    assert.equal(await images.first().getAttribute('width'), '150');
    assert.equal(await images.first().getAttribute('height'), '200');
    await tab.evaluate((element) => {
      window.searchHeights = [];
      window.searchHeightObserver = new ResizeObserver(() =>
        window.searchHeights.push(element.getBoundingClientRect().height),
      );
      window.searchHeightObserver.observe(element);
    });
    delayImages = true;
    const imageRequested = page.waitForRequest((request) => request.resourceType() === 'image');
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await imageRequested;
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '2');
    assert.equal(await images.count(), 1);
    assert.equal(await images.first().evaluate((image) => image.complete), false);
    const beforeLoad = await images.first().boundingBox();
    assert.equal(beforeLoad.width, 150);
    assert.equal(beforeLoad.height, 50);
    assert.ok((await tab.boundingBox()).height >= firstHeight - 1, 'The shorter page must keep the previous height');
    releaseImages();
    await page.waitForFunction(() => document.querySelector('#pornsearch_results img')?.complete);
    const afterLoad = await images.first().boundingBox();
    assert.equal(afterLoad.width, beforeLoad.width);
    assert.equal(afterLoad.height, beforeLoad.height);
    assert.ok((await tab.boundingBox()).height >= firstHeight - 1);
    assert.ok(await page.evaluate((height) => window.searchHeights.every((value) => value >= height - 1), firstHeight));
    await tab.evaluate(() => window.searchHeightObserver.disconnect());

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => !document.querySelector('[data-controller="porn-search"]').style.minHeight);
    assert.ok((await tab.boundingBox()).height < firstHeight, 'Viewport resizing must recalculate the reserved space');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('link', { name: 'back', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    state.searchPages[1] = [shortPost];
    await page.locator('#tags').fill('new_landscape');
    await page.getByRole('button', { name: 'Search E621' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#pornsearch_results img').length === 1);
    assert.ok((await tab.boundingBox()).height < firstHeight, 'A new search must start with its own height');
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '2');
    await page.getByRole('button', { name: 'Advanced Filters', exact: true }).click();
    const beforeClear = (await tab.boundingBox()).height;
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    assert.equal(await tab.evaluate((element) => element.style.minHeight), '');
    assert.ok((await tab.boundingBox()).height < beforeClear);
    assert.deepEqual(errors, []);
  },
);

test(
  'wallpaper expansion loads the original, restores the thumbnail and follows live updates',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { createBroadcastRenderer } = await import('../src/broadcasts.js');
    const { state, get } = await fixture(t, { anonymous: true });
    const base = new URL((await get('/links/12')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage(),
      requests = new Set(),
      errors = [];
    let failOriginal = false;
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/e621-media' || url.hostname === 'static1.e621.net') {
        requests.add(url.href);
        if (failOriginal && url.pathname === '/e621-media') return route.fulfill({ status: 502, body: 'Unavailable' });
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>',
        });
      }
      return url.origin === base ? route.continue() : route.abort();
    });
    await page.goto(base + '/links/12');
    const figure = page.locator('#link_details_12 figure'),
      image = figure.locator('img'),
      toggle = figure.locator('button');
    const thumbnail = await figure.getAttribute('data-embiggen-toggle-thumbnail-value');
    const original = await figure.getAttribute('data-embiggen-toggle-original-value');
    assert.equal(await image.getAttribute('src'), thumbnail);
    assert.ok(!requests.has(new URL(original, base).href), 'Collapsed pages must not fetch the original');
    const expectSource = (source) =>
      page.waitForFunction(
        (value) => document.querySelector('#link_details_12 figure img')?.getAttribute('src') === value,
        source,
      );
    await toggle.click();
    await expectSource(original);
    assert.match(await figure.getAttribute('class'), /embiggened/);
    await toggle.click();
    await expectSource(thumbnail);
    await toggle.click();
    await expectSource(original);
    await page.reload();
    await expectSource(original);

    state.link.post_url = 'https://static1.e621.net/data/cc/dd/cccccccccccccccccccccccccccccccc.png';
    state.link.post_thumbnail_url = 'https://static1.e621.net/data/sample/cc/dd/cccccccccccccccccccccccccccccccc.jpg';
    const render = createBroadcastRenderer({ secretKeyBase: 'test-native-wallpapers', baseUrl: base });
    const updated = await render({
      template: 'links/details',
      locals: { link: 12 },
      graph: { links: [state.link], users: [user] },
    });
    await page.evaluate((content) => {
      const stream = document.createElement('turbo-stream');
      stream.setAttribute('action', 'replace');
      stream.setAttribute('target', 'link_details_12');
      const template = document.createElement('template');
      template.innerHTML = content;
      stream.append(template);
      document.body.append(stream);
    }, updated);
    await page.waitForFunction((previous) => {
      const figure = document.querySelector('#link_details_12 figure');
      return (
        figure?.dataset.embiggenToggleOriginalValue !== previous &&
        figure?.classList.contains('embiggened') &&
        figure.querySelector('img').getAttribute('src') === figure.dataset.embiggenToggleOriginalValue
      );
    }, original);
    const nextThumbnail = await figure.getAttribute('data-embiggen-toggle-thumbnail-value');
    await toggle.click();
    await expectSource(nextThumbnail);
    failOriginal = true;
    await figure.evaluate((element) => {
      element.dataset.embiggenToggleOriginalValue = '/e621-media?token=unavailable-test-image';
    });
    await toggle.click();
    await page.waitForFunction(() => {
      const figure = document.querySelector('#link_details_12 figure'),
        image = figure?.querySelector('img');
      return (
        figure?.classList.contains('embiggened') &&
        image?.getAttribute('src') === figure.dataset.embiggenToggleThumbnailValue &&
        image.complete &&
        image.naturalWidth > 0
      );
    });
    assert.deepEqual(errors, []);
  },
);

test(
  'search kink highlights follow toggles, exact typed tags, deletion, restored drafts and Turbo frames',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { state, get } = await fixture(t, { anonymous: true });
    state.link.blacklist = '';
    state.memberships = [
      { id: 1, user_id: 7, kink_id: 21 },
      { id: 2, user_id: 7, kink_id: 22 },
      { id: 3, user_id: 7, kink_id: 23 },
    ];
    state.kinks = [
      { id: 21, name: 'owner_kink', works_on_e621: true },
      { id: 22, name: 'another_kink', works_on_e621: false },
      { id: 23, name: 'owner', works_on_e621: true },
    ];
    state.searchCount = 31;
    const base = new URL((await get('/links/12')).url).origin;
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER, headless: true, args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('age', 'true'));
    await page.route('**/*', (route) => {
      if (route.request().resourceType() === 'image')
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>' });
      return new URL(route.request().url()).origin === base ? route.continue() : route.abort();
    });
    await page.goto(base + '/links/12');
    const input = page.locator('#tags');
    const owner = page.locator('#pornsearch #kink_21 a');
    const another = page.locator('#pornsearch #kink_22 a');
    const short = page.locator('#pornsearch #kink_23 a');
    const pressed = () => page.locator('#pornsearch [data-porn-search-target="kink"]').evaluateAll(
      (links) => links.map((link) => link.getAttribute('aria-pressed')),
    );
    await owner.waitFor();
    assert.deepEqual(await pressed(), ['false', 'false', 'false']);
    const appearance = await owner.evaluate((link) => {
      const measure = () => {
        const css = getComputedStyle(link), box = link.closest('.kink').getBoundingClientRect();
        return { font: css.fontSize, padding: css.padding, margin: css.margin, width: box.width, height: box.height };
      };
      const button = measure();
      link.setAttribute('role', 'link');
      const regular = measure();
      link.setAttribute('role', 'button');
      return { button, regular };
    });
    assert.deepEqual(appearance.button, appearance.regular, 'Search shortcuts must retain their normal chip size');
    await owner.click();
    assert.equal(await input.inputValue(), 'owner_kink');
    assert.deepEqual(await pressed(), ['true', 'false', 'false']);
    await owner.click();
    assert.equal(await input.inputValue(), '', 'Clicking an included tag must remove it');
    assert.deepEqual(await pressed(), ['false', 'false', 'false']);
    await page.reload();
    await owner.waitFor();
    assert.equal(await input.inputValue(), '', 'Removing a tag must update the saved draft');
    assert.deepEqual(await pressed(), ['false', 'false', 'false']);
    await input.fill('unrelated another_kink');
    assert.deepEqual(await pressed(), ['false', 'true', 'false']);
    await input.fill('another_kink_extra -owner_kink');
    assert.deepEqual(await pressed(), ['false', 'false', 'false']);
    await input.fill('OWNER_KINK   another_kink');
    assert.deepEqual(await pressed(), ['true', 'true', 'false']);
    const [firstChip, nextChip] = await Promise.all([owner, another].map((tag) => tag.evaluate((link) => {
      const rect = link.closest('.kink').getBoundingClientRect();
      return { y: rect.y, left: rect.left, right: rect.right };
    })));
    if (firstChip.y === nextChip.y) assert.ok(nextChip.left - firstChip.right >= 14, 'Selected chip outlines must not overlap');
    await owner.click();
    assert.equal(await input.inputValue(), 'another_kink');
    assert.deepEqual(await pressed(), ['false', 'true', 'false']);
    await input.fill('owner owner_kink OWNER_KINK -owner_kink owner_kink_extra another_kink');
    await owner.click();
    assert.equal(await input.inputValue(), 'owner -owner_kink owner_kink_extra another_kink', 'Remove all exact matches while keeping other query terms');
    assert.deepEqual(await pressed(), ['false', 'true', 'true']);
    await input.fill('OWNER_KINK   another_kink');
    await short.focus();
    await page.keyboard.press('Space');
    assert.equal(await input.inputValue(), 'OWNER_KINK   another_kink owner');
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    await short.focus();
    await page.keyboard.press('Enter');
    assert.equal(await input.inputValue(), 'OWNER_KINK another_kink');
    assert.deepEqual(await pressed(), ['true', 'true', 'false']);
    await short.focus();
    await page.keyboard.press('Space');
    assert.equal(await input.inputValue(), 'OWNER_KINK another_kink owner');
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    assert.equal(state.calls.filter((call) => call.op === 'search_page').length, 0, 'Editing tags must not submit a search');
    await page.reload();
    await owner.waitFor();
    assert.equal(await input.inputValue(), 'OWNER_KINK another_kink owner');
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === '/porn_search/search/kinks_for/12');
    await page.locator('#kink_tools').evaluate((frame) => { frame.src = '/porn_search/search/kinks_for/12'; });
    assert.equal((await refreshed).status(), 200);
    await page.waitForFunction(() => document.querySelector('#kink_tools')?.hasAttribute('complete'));
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '1');
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    await page.getByRole('link', { name: 'next', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-current="page"]')?.textContent === '2');
    assert.deepEqual(await pressed(), ['true', 'true', 'true']);
    for (const [theme, color] of [['light', 'rgb(13, 71, 161)'], ['dark', 'rgb(255, 179, 0)']]) {
      await page.emulateMedia({ colorScheme: theme });
      await input.fill('unrelated');
      const normal = await owner.evaluate((link) => getComputedStyle(link.closest('.kink')).backgroundColor);
      await input.fill('owner_kink');
      assert.deepEqual(await owner.evaluate((link) => {
        const style = getComputedStyle(link.closest('.kink'));
        return [style.outlineWidth, style.outlineOffset, style.outlineColor, style.backgroundColor];
      }), ['3px', '4px', color, normal]);
      await input.fill('unrelated');
      assert.equal(await owner.getAttribute('aria-pressed'), 'false');
      assert.equal(await owner.evaluate((link) => getComputedStyle(link.closest('.kink')).outlineStyle), 'none');
    }
    await input.fill('owner_kink another_kink');
    await page.getByRole('button', { name: 'Advanced Filters', exact: true }).click();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    assert.deepEqual(await pressed(), ['false', 'false', 'false']);
    assert.equal(await input.inputValue(), '');
    assert.deepEqual(errors, []);
  },
);
