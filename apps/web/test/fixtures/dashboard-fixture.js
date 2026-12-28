import http from 'node:http';
import { createApp } from '../../src/app.js';
import { createRoutes } from '../../src/routes.js';
import { HttpError } from '../../src/errors.js';

export async function fixture(t, config = {}) {
  const owner = { id: 7, username: 'Alice', mascot: 'ki', api_key: 'PRIVATE-KEY', password_digest: 'PRIVATE-PASSWORD' };
  const bob = { id: 8, username: 'Bob' };
  const state = {
    owner,
    viewer: owner,
    calls: [],
    notifications: [],
    history: [
      {
        id: 1,
        post_url: 'https://example.com/full.png',
        post_thumbnail_url: 'https://example.com/preview.png',
        set_by_username: 'Bob',
      },
    ],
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
    surrenders: state.ownedSurrender ? [state.ownedSurrender] : [],
    surrender_valid: state.validSurrender && state.ownedSurrender ? [state.ownedSurrender.id] : [],
  });
  const backend = async (group, op, input) => {
    state.calls.push({ group, op, input });
    if (group === 'browser') {
      if (op === 'context')
        return {
          user: state.viewer,
          csrf_token: 'valid',
          graph: graph(),
          surrender: state.delegated || null,
          flags: {},
        };
      if (op === 'csrf') return { verified: input.tokens.includes('valid') };
      if (op === 'authorize') return state.surrendered ? { redirect: '/surrender' } : { allowed: true };
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'user') return { user_id: owner.id, graph: graph() };
    }
    if (group === 'activity') return { visit: { id: 1 } };
    if (group === 'discovery' && op === 'dashboard') {
      if (state.unavailable) throw new HttpError(503, 'Dashboard temporarily unavailable.');
      return { ...state.dashboard, recent_scoop: state.scoop, graph: graph() };
    }
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: state.friendRequests || 0 };
      if (op === 'notifications') return { notifications: state.notifications };
      if (op === 'notifications-clear') {
        state.notifications = [];
        return {};
      }
      if (op === 'leaderboard') return { users: state.leaderboard };
      if (op === 'scoop-delete') {
        if (state.scoop?.user_id !== input.actor_id || state.scoop?.was_shown)
          throw new HttpError(403, 'Not your unpublished scoop.');
        state.scoop = null;
        return {};
      }
    }
    if (group === 'accounts') {
      if (op === 'mascot') owner.mascot = { ki: 'warren', warren: 'taylor', taylor: 'ki' }[owner.mascot];
      else if (op === 'pervert') owner.pervert = !owner.pervert;
      else throw new Error(`Unexpected account operation ${op}`);
      return {};
    }
    if (group === 'wallpaper' && op === 'history') return state.history;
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
    { baseUrl: 'http://localhost', secretKeyBase: 'dashboard-test', angularShell: false, ...config },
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
