import { discoveryModel } from './discovery.js';
import { kinks } from './templates/wallpaper.js';
import { safeUrl, timeAgo, userPath } from './templates/html.js';

const same = (a, b) => a != null && b != null && String(a) === String(b);
const person = (u) => ({ id: String(u.id), username: String(u.username || ''), href: userPath(u) });
const short = (s, n) => (String(s || '').length > n ? String(s).slice(0, n - 3) + '...' : String(s || ''));
const number = (n) => Number(n) || 0;
export const profileRequest = (ctx) =>
  ctx.config.angularProfiles !== false &&
  ctx.req.headers['x-walltaker-view'] === 'profiles' &&
  /application\/json/.test(ctx.req.headers.accept || '');
export const isProfilePage = (page, v) =>
  ['profile-shell', 'profile-interests', 'profile-interest', 'wallpaper-history'].includes(page) ||
  (page === 'profile-user' && v.profileDocument && !v.editing && !v.preview);
export const profileResult = (ctx, data = { ok: true }, status = 200) =>
  ctx.send(status, JSON.stringify(data), {
    'content-type': 'application/json; charset=utf-8',
    vary: 'Accept, Turbo-Frame, X-Walltaker-View',
  });

export function profileModel(page, v, secret) {
  const u = v.targetUser;
  const base = {
    kind: '',
    title: u ? 'Walltaker ' + u.username : 'Profile Styles',
    signedIn: !!v.user,
    viewer: v.user ? person(v.user) : null,
    csrf: v.csrf,
    subject: u ? person(u) : null,
  };
  const interests = (user) =>
    (v.interestRows || kinks(v, { user_id: user.id })).map((k) => ({
      id: String(k.id),
      name: String(k.name),
      valid: !!k.works_on_e621,
      starred: Object.hasOwn(k, 'is_starred')
        ? !!k.is_starred
        : (v.graph.memberships || []).some((m) => same(m.user_id, user.id) && same(m.kink_id, k.id) && m.is_starred),
      matching:
        !same(v.user?.id, user.id) &&
        (v.graph.memberships || []).some((m) => same(m.user_id, v.user?.id) && same(m.kink_id, k.id)),
    }));
  const thumbnail = (p) => ({ id: String(p.id), href: safeUrl(p.post_url), thumbnail: v.media(p.post_thumbnail_url) });
  const segment = (user) => {
    const p =
      (v.graph.profiles || []).find((p) => same(p.id, user.profile_id)) ||
      (v.graph.profiles || []).filter((p) => same(p.user_id, user.id)).sort((a, b) => Number(a.id) - Number(b.id))[0];
    return {
      ...person(user),
      description: short(String(p?.content || user.details || '').replace(/<[^>]*>/g, ''), 80),
      thumbnails: (v.graph.recent_sets || [])
        .filter((p) => same(p.set_by_id, user.id) && p.post_thumbnail_url)
        .slice(0, 12)
        .map(thumbnail),
    };
  };
  if (page === 'profile-shell')
    return {
      ...base,
      kind: 'shell',
      documentPath: userPath(u) + '/profile-document',
      own: same(v.user?.id, u.id),
      reportPath: '/users/' + encodeURIComponent(u.id) + '/reports',
    };
  if (page === 'profile-interests')
    return { ...base, kind: 'interests', own: same(v.user?.id, u.id), interests: interests(u) };
  if (page === 'profile-interest')
    return {
      ...base,
      kind: 'interest',
      kink: {
        id: String(v.kink.id),
        name: String(v.kink.name),
        valid: !!v.kink.works_on_e621,
        title: v.kink.name.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      },
      users: v.usersList.map(segment),
    };
  if (page === 'wallpaper-history') {
    const groups = new Map();
    for (const p of v.posts) {
      const name = v.kind === 'sent' ? 'sent' : p.set_by_username || '';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(p);
    }
    return {
      ...base,
      kind: 'history',
      direction: v.kind,
      groups: [...groups].map(([name, posts]) => ({
        name,
        href: name ? userPath({ username: name }) : null,
        total: posts.length,
        thumbnails: posts.filter((p) => p.post_thumbnail_url).map(thumbnail),
      })),
    };
  }
  const links = (v.link_ids || []).map((id) => v.graph.links?.find((l) => same(l.id, id))).filter(Boolean);
  const recent = (v.past_link_ids || []).map((id) => v.pastLinks.get(String(id))).filter(Boolean);
  const last = links.find((l) => same(l.id, v.most_recent_pinged_link_id));
  const edge = (v.graph.leashes || []).find((l) => same(l.pet_id, u.id)),
    master = v.users.get(String(edge?.master_id));
  const origin = v.graph.profiles?.find((p) => same(p.id, v.profile?.origin_id));
  const originUser = v.users.get(String(origin?.user_id));
  const viewing = v.graph.links?.find((l) => same(l.id, u.viewing_link_id));
  const self = same(v.user?.id, u.id);
  const s = v.statistics || {};
  const p = s.nnn_enabled && s.current;
  const failed = p?.failed_on && new Date(p.failed_on);
  const past = p?.past_link_id && v.pastLinks.get(String(p.past_link_id));
  const failureImage =
    past && (/\.(?:mp4|webm)(?:\?|$)/i.test(past.post_url || '') ? past.post_thumbnail_url : past.post_url);
  const md5 = past && /\/([a-f0-9]{32})\.(?:png|jpe?g|bmp|webm|mp4|gif|webp)(?:\?|$)/i.exec(past.post_url || '')?.[1];
  return {
    ...base,
    kind: 'profile',
    own: self,
    documentPath: userPath(u) + '/profile-document',
    assumePath: v.user?.admin ? '/mod_tools/users/assume/' + encodeURIComponent(u.id) : null,
    icon:
      v.user?.admin && u.flagged
        ? 'warning-outline'
        : v.graph.icons?.find((i) => same(i.user_id, u.id))?.icon_name || 'person',
    online: !!v.any_links_online,
    setCount: number(u.set_count),
    stats: {
      days: (s.days || []).map((d) => [String(d.day), number(d.count)]),
      total: number(s.total),
      caused: number(s.caused),
    },
    lastOnline: last?.last_ping ? { iso: String(last.last_ping), ago: timeAgo(last.last_ping) } : null,
    viewing: viewing
      ? {
          href: '/links/' + encodeURIComponent(viewing.id),
          label: `${v.users.get(String(viewing.user_id))?.username || ''}'s link`,
        }
      : null,
    master: master ? { ...person(master), flair: String(edge.flair || '') } : null,
    origin: origin
      ? {
          href: '/profiles/' + encodeURIComponent(origin.id),
          name: short(origin.name, 20),
          author: { username: short(originUser?.username, 20), href: userPath(originUser) },
        }
      : null,
    detailsHtml: String(v.renderedDetails || ''),
    recent: { total: recent.length, thumbnails: recent.filter((p) => p.post_thumbnail_url).map(thumbnail) },
    kennel: (v.graph.leashes || [])
      .filter((l) => same(l.master_id, u.id))
      .map((l) => ({
        id: String(l.id),
        ago: timeAgo(l.created_at),
        pet: segment(v.users.get(String(l.pet_id)) || { id: l.pet_id, username: '' }),
      })),
    cards: discoveryModel('wallpaper-browse', { ...v, links }, secret).cards,
    friendPath: v.has_friendship
      ? '/messages/resolve_thread_with/' + encodeURIComponent(u.id)
      : '/friendships/new?with=' + encodeURIComponent(u.username),
    friendLabel: v.has_friendship ? 'Send Message' : 'Send Friend Request',
    friendIcon: v.has_friendship ? 'mail' : 'person-add',
    // The existing owner-only key panel is confined to this document, never the outer shell or another viewer.
    owner: self
      ? {
          apiKey: u.api_key ? String(u.api_key) : null,
          tracker: v.orgasmForm
            ? [
                ['Your Pornlizard', v.orgasmForm.pornlizard ? [v.orgasmForm.pornlizard] : []],
                ['Friends', v.orgasmForm.friends || []],
                ['Recent Interactions', v.orgasmForm.recent_setters || []],
              ].map(([label, users]) => ({ label, users: users.map((u) => String(u.username)) }))
            : null,
        }
      : null,
    pledge: p
      ? {
          path: userPath(u) + '/nut_pledge',
          year: number(p.year),
          failed: !!failed,
          failedYear: failed ? failed.getUTCFullYear() : 0,
          failedDay: failed ? failed.getUTCDate() : 0,
          special: same(p.id, 253),
          image: failureImage ? v.media(failureImage) : null,
          imageHref: past?.e621_post_id
            ? 'https://e621.net/posts/' + encodeURIComponent(past.e621_post_id)
            : md5
              ? 'https://e621.net/posts?md5=' + md5
              : null,
          mascot: String(u.mascot || 'ki').replace(/^./, (c) => c.toUpperCase()),
          signedDate: new Date(p.created_at).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
          }),
        }
      : null,
  };
}
