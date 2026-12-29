import http from 'node:http';
import { createApp } from '../../src/app.js';
import { Router } from '../../src/router.js';
import { addWallpaperRoutes } from '../../src/wallpaper-routes.js';
import { createRoutes } from '../../src/routes.js';
import { HttpError } from '../../src/errors.js';
import { renderPage } from '../../src/pages.js';
import { normalizeSettings } from '../../../wallpaper-api/src/link-settings.js';

export const post = {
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
export async function fixture(t, config = {}) {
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
        const link = graph().links.find((link) => String(link.id) === input.identifier.replace(/\.json$/, ''));
        if (!link) throw new HttpError(404, 'Missing link.');
        return { link_id: link.id, graph: graph(), has_friendship: true };
      }
      if (op === 'hydrate') return { graph: graph() };
      if (op === 'user') return { user_id: 8, graph: graph() };
      if (op === 'sent-posts') return { post_ids: state.viewer ? state.sent : [] };
    }
    if (group === 'activity') return { visit: { id: 1 }, ban: !!state.banned };
    if (group === 'discovery') {
      if (state.discoveryDown) throw new HttpError(503, 'Discovery unavailable.');
      const links = state.deleted ? [] : [state.link];
      const page = Number(input.page) || 1;
      return {
        links,
        new_user_links: op === 'browse' ? links : [],
        graph: graph(),
        query: input.query || '',
        only_online: input.only_online === '1',
        page,
        total: links.length ? 6 : 0,
        has_next: page === 1,
        clients: [],
        recent_posts: [],
        viewers: [],
        days: [],
        today: [],
        total_changes: 1,
        your_total: 0,
        online: 1,
      };
    }
    if (group === 'tracker' && op === 'pledge-status') return { nnn_enabled: false };
    if (group === 'social') {
      if (op === 'friend-requests-count') return { count: 0 };
      if (op === 'notifications') return { notifications: [] };
      if (op === 'leaderboard') return { users: [] };
      if (op === 'community-interests')
        return {
          count: 6,
          page: Number(input.page) || 1,
          kinks: state.kinks,
          previews: Object.fromEntries(state.kinks.map((k) => [k.id, { count: 1, users: 1, links: [state.link] }])),
        };
      if (op === 'community-links')
        return { count: 26, page: Number(input.page) || 1, kink: state.kinks[0], links: [state.link] };
      if (op === 'comments') return { comments: state.comments };
      if (op === 'comment-create') {
        if (state.holdComment) await state.holdComment;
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
      if (op === 'search') return [];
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
      if (op === 'list') return { links: state.deleted ? [] : [state.link], graph: graph() };
      if (op === 'create' || op === 'update') {
        if (input.actor_id !== state.owner.id) throw new HttpError(403, 'Not your link.');
        try {
          state.link = { ...state.link, ...normalizeSettings(input.attributes, state.link, state.owner.set_count) };
        } catch (error) {
          const failed = new HttpError(422, error.message);
          failed.errors = error.errors;
          throw failed;
        }
        if (op === 'create') state.link = { ...state.link, id: 14 };
        return { link: state.link };
      }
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
  const router = config.workflow ? createRoutes() : new Router();
  if (!config.workflow) {
    addWallpaperRoutes(router);
    for (const path of ['/', '/login', '/surrender'])
      router.add('GET', path, (ctx) => renderPage(ctx, { template: 'login' }));
  }
  router.add('GET', '/api/users/:username.json', (ctx) =>
    ctx.send(200, JSON.stringify({ set_count: 0, online: false, flair: '' }), {
      'content-type': 'application/json',
    }),
  );
  const server = http.createServer(
    createApp(
      { baseUrl: 'http://localhost', secretKeyBase: 'angular-wallpaper', angularShell: false, ...config },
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
