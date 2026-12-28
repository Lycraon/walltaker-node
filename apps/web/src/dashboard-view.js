import { createStreamSigner } from './stream-names.js';
import { safeUrl, timeAgo, userPath } from './templates/html.js';

export const dashboardRequest = (ctx) =>
  ctx.config.angularDashboard !== false &&
  ctx.req.headers['x-walltaker-view'] === 'dashboard' &&
  /application\/json/.test(ctx.req.headers.accept || '');
const person = (user) => (user ? { username: String(user.username || 'Deleted account'), href: userPath(user) } : null);
const count = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function dashboardModel(view, secret) {
  const data = view.dashboard || {};
  const model = {
    kind: 'dashboard',
    title: view.user ? 'Walltaker Dashboard' : 'Walltaker',
    signedIn: !!view.user,
    viewer: person(view.user),
    csrf: view.user ? view.csrf : '',
    clients: (data.clients || [])
      .filter((client) => ['clients', 'companion_apps'].includes(client.section))
      .map((client) => ({
        name: String(client.name || ''),
        href: safeUrl(client.url),
        platform: String(client.platform || ''),
        deprecated: !!client.deprecated,
        section: client.section === 'clients' ? 'clients' : 'companion_apps',
      })),
    assets: { explainer: view.asset('images/wt.svg'), mascot: view.asset('images/mascot/TaylorNSFW.png') },
    widgets: null,
    pledge: null,
    streams: [],
    notices: Object.entries(view.flash || {})
      .filter(([, value]) => typeof value === 'string')
      .map(([type, message]) => ({ type: type === 'notice' ? 'success' : 'danger', message })),
  };
  if (!view.user) return model;
  const sign = createStreamSigner(secret);
  model.streams = [
    ['dashboard_recent_posts', 'recent_posts'],
    ['dashboard_users_viewing_links', 'users_viewing_links'],
  ].map(([name, target]) => ({ target, signedStream: sign(name) }));
  const scoop = data.recent_scoop;
  model.widgets = {
    recent: (data.recent_posts || []).map((post) => {
      const owner = view.users.get(String(post.user_id));
      return {
        id: String(post.id),
        href: userPath(owner),
        thumbnail: view.media(post.post_thumbnail_url),
        alt: 'Recent wallpaper for ' + (owner?.username || 'a user'),
      };
    }),
    viewers: (data.viewers || [])
      .filter((user) => !user.deleted_at && user.viewing_link_id)
      .map((user) => ({
        username: String(user.username || ''),
        href: '/links/' + encodeURIComponent(user.viewing_link_id),
      })),
    online: count(data.online),
    total: count(data.total),
    yourTotal: count(data.your_total),
    days: (data.days || []).map((row) => [String(row.day), count(row.count)]),
    today: (data.today || []).map((row) => ({ ...person(row), total: count(row.total) })),
    newestUser: person(data.newest_user),
    leaderboard: (view.leaderboard || []).map((user) => ({ ...person(user), total: count(user.set_count) })),
    scoop: scoop
      ? {
          id: String(scoop.id),
          author: person(view.users.get(String(scoop.user_id))) || {
            username: 'Deleted account',
            href: '/users/',
          },
          details: String(scoop.details || ''),
          createdAgo: timeAgo(scoop.created_at),
          updatedAgo: timeAgo(scoop.updated_at),
          shown: !!scoop.was_shown,
          own: String(view.user.id) === String(scoop.user_id),
        }
      : null,
  };
  if (view.tracker?.nnn_enabled) {
    const current = view.tracker.current;
    const failed = current?.failed_on ? new Date(current.failed_on) : null;
    const past = current?.past_link_id ? view.pastLinks.get(String(current.past_link_id)) : null;
    model.pledge = {
      path: userPath(view.user) + '/nut_pledge',
      signed: !!current,
      year: count(current?.year),
      failed: !!failed,
      failedYear: failed?.getUTCFullYear() || 0,
      failedDay: failed?.getUTCDate() || 0,
      signedDate: current
        ? new Date(current.created_at).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
          })
        : '',
      mascot: (view.user.mascot || 'ki').replace(/^./, (c) => c.toUpperCase()),
      thumbnail: failed && past ? view.media(past.post_thumbnail_url || past.post_url) : null,
    };
  }
  return model;
}
