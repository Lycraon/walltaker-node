import { discoveryModel } from './discovery.js';
import { createStreamSigner } from './stream-names.js';
import { kinks } from './templates/wallpaper.js';
import { safeUrl, paragraphs } from './templates/html.js';

export const wallpaperRequest = (ctx) =>
  ctx.config.angularWallpaper !== false &&
  ctx.req.headers['x-walltaker-view'] === 'wallpaper' &&
  /application\/json/.test(ctx.req.headers.accept || '');
export const wallpaperPages = new Set([
  'wallpaper-show',
  'wallpaper-e621',
  'wallpaper-e621-results',
  'wallpaper-comments',
  'wallpaper-comment-form',
]);
const person = (user) =>
  user ? { username: user.username, href: '/users/' + encodeURIComponent(user.username) } : null;
const same = (a, b) => a != null && b != null && String(a) === String(b);

export function wallpaperModel(page, v, secret) {
  const l = v.link;
  if (page === 'wallpaper-comments' || page === 'wallpaper-comment-form') {
    return {
      kind: 'wallpaper-comments',
      error: v.error || '',
      draft: v.comment || '',
      comments: [...(v.comments || [])].reverse().map((c) => {
        const urls = [
          ...String(c.content || '').matchAll(
            /https:\/\/static\d*\.e621\.net\/data\/[a-z0-9]{2}\/[a-z0-9]{2}\/[a-f0-9]{32}\.(?:jpg|png)/gi,
          ),
        ].map((m) => m[0]);
        return {
          id: String(c.id),
          username: v.users.get(String(c.user_id))?.username || 'Deleted user',
          text: urls.reduce((text, url) => text.replace(url, ''), c.content || ''),
          attachments: urls.map((url) => ({
            src: v.media(url),
            href: 'https://e621.net/posts?md5=' + /([a-f0-9]{32})\./i.exec(url)[1],
          })),
        };
      }),
    };
  }
  if (page === 'wallpaper-e621' || page === 'wallpaper-e621-results') {
    return {
      kind: 'wallpaper-search',
      unavailable: !!v.unavailable,
      theme: l.theme || '',
      query: { tags: v.tags || '', ...v.filters, page_number: v.pageNumber, random_seed: v.randomSeed },
      page: v.pageNumber,
      totalPages: v.totalPages,
      posts: (v.posts || []).map((post) => ({
        id: String(post.id),
        thumbnail: post.preview?.url ? v.media(post.preview.url) : null,
        width: Number.isInteger(post.preview?.width) && post.preview.width > 0 ? post.preview.width : null,
        height:
          Number.isInteger(post.preview?.height) && post.preview.height > 0 ? post.preview.height : null,
        sent: (v.sentPostIds || []).map(String).includes(String(post.id)),
      })),
    };
  }
  const owner = v.users.get(String(l.user_id)),
    own = same(v.user?.id, l.user_id);
  const ability = (name) =>
    (v.graph.abilities || []).some((a) => same(a.link_id, l.id) && a.ability === name);
  const edge = (v.graph.leashes || []).find((e) => same(e.pet_id, l.user_id));
  const master = v.users.get(String(edge?.master_id));
  const ownerOnly = ability('is_master_only');
  const canSelect = !ownerOnly || same(edge?.master_id, v.user?.id);
  const latest = [...(v.graph.past_links || []), ...(v.graph.latest || [])]
    .filter((p) => same(p.link_id, l.id))
    .sort((a, b) => Number(b.id) - Number(a.id))[0];
  const md5 = /\/([a-f0-9]{32})\.[a-z0-9]+(?:\?|$)/i.exec(l.post_url || '')?.[1];
  const sign = createStreamSigner(secret);
  const card = discoveryModel('wallpaper-browse', { ...v, links: [l] }, secret).cards[0];
  const client = (v.graph.clients || []).find(
    (c) => c.match_text && (l.last_ping_user_agent || '').includes(c.match_text),
  );
  return {
    kind: 'wallpaper',
    title: `${owner?.username || 'Deleted user'}'s wallpaper`,
    id: String(l.id),
    csrf: v.csrf,
    baseUrl: v.baseUrl,
    own,
    signedIn: !!v.user,
    owner: person(owner),
    canSelect,
    hasFriendship: !!v.has_friendship,
    copyURL: v.baseUrl + '/links/' + encodeURIComponent(l.custom_url || l.id),
    wizardPage: l.wizard_page || '',
    card,
    theme: l.theme || '',
    canShowVideos: ability('can_show_videos'),
    blacklistCount: (l.blacklist || '').split(/\s+/).filter(Boolean).length,
    lastChangedAt: latest?.created_at || null,
    setter: person(v.users.get(String(latest?.set_by_id))),
    descriptionHtml: String(paragraphs(l.post_description)),
    thumbnail: l.post_url && l.post_thumbnail_url ? v.media(l.post_thumbnail_url) : null,
    original:
      l.post_url && /\.(?:png|jpe?g|gif|webp|bmp)(?:[?#]|$)/i.test(l.post_url)
        ? v.media(l.post_url)
        : v.media(l.post_thumbnail_url),
    originalLink: safeUrl(l.post_url),
    e621Link: md5 ? 'https://e621.net/posts?md5=' + md5 : null,
    device: client?.device_type === 'mobile' ? 'mobile' : 'desktop',
    e621Guide: v.asset('images/e621postid.gif'),
    searchSuffix: v.searchSuffix || '',
    sentPostId: v.user && same(l.set_by_id, v.user.id) ? String(l.e621_post_id || '') : '',
    kinks: (canSelect ? kinks(v, l) : []).map((k) => ({
      id: String(k.id),
      name: k.name,
      valid: !!k.works_on_e621,
      starred: (v.graph.memberships || []).some(
        (m) => same(m.user_id, l.user_id) && same(m.kink_id, k.id) && m.is_starred,
      ),
    })),
    streams: ['link_details_', ...(v.user ? ['link_comments_'] : []), 'link_viewing_users_'].map(
      (prefix) => ({
        target: prefix + l.id,
        signedStream: sign(prefix + l.id),
      }),
    ),
    viewers: (v.graph.viewer_users || [])
      .filter((u) => same(u.viewing_link_id, l.id) && !u.deleted_at)
      .map(person),
    master: ownerOnly ? person(master) : null,
    masterFlair: edge?.flair || '',
    canManageOwnerOnly: same(edge?.master_id, v.user?.id),
    ownerOnly,
    forkCount: Number((v.graph.fork_counts || []).find((f) => same(f.link_id, l.id))?.count) || 0,
    forks: (v.graph.links || [])
      .filter((f) => same(f.forked_from_id, l.id))
      .map((f) => ({
        href: '/links/' + f.id,
        label: `${v.users.get(String(f.user_id))?.username || ''}#${f.id}`,
      })),
    notices: Object.entries(v.flash || {})
      .filter(([, value]) => typeof value === 'string')
      .map(([type, message]) => ({ type: type === 'notice' ? 'success' : 'danger', message })),
  };
}
