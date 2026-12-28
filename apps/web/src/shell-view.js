import { createStreamSigner, globalStream } from './stream-names.js';
import { userPath, timeAgo, safeUrl } from './templates/html.js';

export const shellRequest = (ctx) =>
  ctx.config.angularShell !== false &&
  ctx.req.headers['x-walltaker-view'] === 'shell' &&
  /application\/json/.test(ctx.req.headers.accept || '');
const person = (u) => (u ? { id: String(u.id), username: String(u.username || ''), href: userPath(u) } : null);
export function shellModel(v, secret) {
  const u = v.user;
  const mascot = ['ki', 'warren', 'taylor'].includes(u?.mascot) ? u.mascot : 'ki';
  const perverted = !!u?.pervert;
  const name = { ki: 'Ki', warren: 'Warren', taylor: 'Taylor' }[mascot];
  const image = mascot === 'ki' ? `Ki${perverted ? 'NSFW' : ''}` : `${name}${perverted ? 'N' : ''}SFW`;
  const owned = v.ownedSurrender;
  const controller = v.surrender && v.users.get(String(v.surrender.controller_user_id));
  const target = owned && v.users.get(String(owned.controller_user_id));
  const valid = owned && !v.revoked && (v.graph.surrender_valid || []).map(String).includes(String(owned.id));
  const sign = createStreamSigner(secret);
  const streams = [
    { kind: 'chyron', signedStream: sign('chyron') },
    { kind: 'flashes', signedStream: sign((u?.username || 'anon') + '-flashes') },
  ];
  if (u) streams.push({ kind: 'state', signedStream: sign('header_notifications_' + u.id) });
  if (!v.surrender && owned && valid)
    streams.push({ kind: 'state', signedStream: sign(globalStream('Surrender', owned.id)) });
  const icons = [
    'send',
    'boat',
    'heart',
    'chatbubble-ellipses',
    'people',
    'mail-unread',
    'ice-cream',
    'heart',
    'ticket',
    'leash',
  ];
  const types = [
    'friend_request_sent',
    'friend_request_received',
    'friend_request_they_accepted',
    'post_response',
    'added_to_message_thread',
    'new_message',
    'orgasm_credited_to_you',
    'comment_on_your_link',
    'surrender_event',
    'leash',
  ];
  const hash = String(v.env.COMMIT_HASH || '').trim();
  const date = v.env.RELEASE_CREATED_AT ? new Date(v.env.RELEASE_CREATED_AT) : null;
  const dated = date && Number.isFinite(date.getTime());
  return {
    kind: 'shell',
    viewer: person(u),
    csrf: v.csrf,
    friendRequests: Number(v.friendRequests) || 0,
    mascot: {
      key: mascot,
      name,
      perverted,
      image: v.asset(`images/mascot/${image}.png`),
      cover: v.surrender ? v.asset('images/marx.png') : null,
      label: v.surrender
        ? 'Walltaken'
        : String(u?.id) === '2103'
          ? 'HEEHAW'
          : String(u?.id) === '8266'
            ? 'MOOOO!'
            : 'Walltaker',
    },
    controller: person(controller),
    banner:
      !v.surrender && owned
        ? {
            id: String(owned.id),
            valid: !!valid,
            pending: !!owned.pending && !owned.started_at,
            controller: person(target),
            loggedIn: !!owned.logged_in,
            currentPage: String(owned.current_page || ''),
          }
        : null,
    notifications: (v.notifications || []).map((n) => ({
      id: String(n.id),
      href: '/notifications/' + encodeURIComponent(n.id),
      text: String(n.text || ''),
      icon:
        icons[typeof n.notification_type === 'number' ? n.notification_type : types.indexOf(n.notification_type)] ||
        'notifications',
      createdAt: String(n.created_at || ''),
      ago: timeAgo(n.created_at),
    })),
    streams,
    flashes: Object.entries(v.flash || {})
      .filter(([, m]) => typeof m === 'string')
      .map(([type, message]) => ({ id: 'flash-' + type, type: type === 'notice' ? 'success' : 'danger', message })),
    footer: {
      year: Math.max(2026, dated ? date.getUTCFullYear() : 2026),
      hash: hash ? hash.slice(0, 9) : null,
      href: safeUrl(
        v.env.COMMIT_LINK,
        hash
          ? 'https://github.com/Lycraon/walltaker-node/commit/' + encodeURIComponent(hash)
          : 'https://github.com/Lycraon/walltaker-node/tree/main',
      ),
      ago: dated ? timeAgo(date) : null,
      admin: !!u?.admin,
      lizard: !!u && (u.admin || ['PornLizardWarren', 'PornLizardKi', 'PornLizardTaylor'].includes(u.username)),
    },
  };
}
