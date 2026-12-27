import { createStreamSigner, globalStream } from './stream-names.js';
import { linkTerms, safeUrl, timeAgo } from './templates/html.js';

const pages = {
  'wallpaper-search': ['search', 'Search Walltaker Links'],
  'wallpaper-search-results': ['search', 'Search Walltaker Links'],
  'wallpaper-browse': ['browse', 'Browse Walltaker Links'],
  'profile-community': ['interests', 'Browse by Kink'],
  'profile-community-links': ['interest', 'Browse by Kink'],
};

export const isDiscoveryPage = (page) => Object.hasOwn(pages, page);

// A browser contract, deliberately projected from the private service graphs.
// Never serialize session/account records or send private RPC credentials to Angular.
export function discoveryModel(page, v, secretKeyBase) {
  const [kind, title] = pages[page];
  const sign = createStreamSigner(secretKeyBase);
  const graph = v.graph;
  const cards = (links = []) =>
    links.map((l) => {
      const owner = v.users.get(String(l.user_id));
      const client = (graph.clients || []).find(
        (c) => c.match_text && (l.last_ping_user_agent || '').includes(c.match_text),
      );
      const connected = (graph.connected || []).map(String).includes(String(l.id));
      const online =
        connected ||
        !!(
          l.last_ping &&
          Date.now() - new Date(l.last_ping).getTime() <
            ((l.last_ping_user_agent || '').includes('widgetExtension') ? 1200000 : 60000)
        );
      const abilities = (graph.abilities || []).filter((a) => String(a.link_id) === String(l.id));
      const parent = [...(graph.links || []), ...(graph.parents || [])].find(
        (p) => String(p.id) === String(l.forked_from_id),
      );
      const type =
        typeof l.response_type === 'number'
          ? ['horny', 'came', 'disgust', 'ok'][l.response_type]
          : l.response_type;
      const memberships = graph.memberships || [];
      return {
        id: String(l.id),
        href: '/links/' + l.id,
        username: owner?.username || 'Deleted user',
        signedStream: sign(globalStream('Link', l.id)),
        thumbnail: l.post_thumbnail_url ? safeUrl(v.media(l.post_thumbnail_url)) : null,
        online,
        connected,
        status: online ? 'Online' : l.last_ping || l.live_client_started_at ? 'Offline' : 'New',
        neverExpires: !!l.never_expires,
        expired: !l.never_expires && new Date(l.expires).getTime() <= Date.now(),
        expiredMessage: "Only you " + ((graph.leashes || []).some((edge) => String(edge.pet_id) === String(l.user_id)) ? 'and your owner ' : '') + "see this because it's expired",
        expires: l.expires ? new Date(l.expires).toUTCString() : '',
        expiryDistance: timeAgo(l.expires, Date.now() + 2 * (new Date(l.expires).getTime() - Date.now())),
        theme: l.theme || '',
        minScore: Number(l.min_score) || 0,
        abilities: abilities.map((a) => ({
          name: a.ability,
          icon:
            {
              can_show_videos: 'videocam-outline',
              can_be_set_by_porn_bot: 'dice-outline',
              is_kink_aligned: 'bookmark',
              is_master_only: 'lock-closed-outline',
              requires_api_key: 'key',
            }[a.ability] || 'sparkles',
          mascot:
            a.ability === 'can_be_set_by_lizard'
              ? v.asset(
                  'images/mascot/' +
                    ({ ki: 'Ki', warren: 'Warren', taylor: 'Taylor' }[owner?.mascot] || 'Ki') +
                    'Head.png',
                )
              : null,
        })),
        blacklist: (l.blacklist || '')
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((t) => t.replace(/^-/, ''))
          .filter((t) => t.length > 1),
        termsHtml: String(linkTerms(l.terms)),
        friendsOnly: !!l.friends_only,
        interests: abilities.some((a) => a.ability === 'is_kink_aligned')
          ? (graph.kinks || [])
              .filter((k) =>
                memberships.some(
                  (m) => String(m.user_id) === String(l.user_id) && String(m.kink_id) === String(k.id),
                ),
              )
              .map((k) => ({
                id: String(k.id),
                name: k.name,
                valid: !!k.works_on_e621,
                starred: memberships.some(
                  (m) =>
                    String(m.user_id) === String(l.user_id) &&
                    String(m.kink_id) === String(k.id) &&
                    m.is_starred,
                ),
                matching:
                  String(v.user?.id) !== String(l.user_id) &&
                  memberships.some(
                    (m) => String(m.user_id) === String(v.user?.id) && String(m.kink_id) === String(k.id),
                  ),
              }))
          : [],
        parent: parent
          ? {
              href: '/links/' + parent.id,
              label: (v.users.get(String(parent.user_id))?.username || '') + '#' + parent.id,
            }
          : null,
        feedNumber: String(
          (graph.decorations || []).find((d) => String(d.link_id) === String(l.id))?.emoji || l.id,
        ),
        clientName: client?.link_name || '',
        clientIcon: client?.icon_name || 'help-circle-outline',
        response:
          l.response_text != null && type !== 'disgust'
            ? {
                text: l.response_text,
                label:
                  (owner?.username || 'Deleted user') +
                  (type === 'horny'
                    ? ' 😍:'
                    : type === 'came'
                      ? ' 💦 said while cumming:'
                      : !l.response_text
                        ? ' says thanks'
                        : ' :'),
              }
            : null,
      };
    });
  const group = (k, links, count, users) => ({
    id: String(k.id),
    name: k.name,
    cards: cards(links),
    total: count,
    users,
  });
  return {
    kind,
    title,
    signedIn: !!v.user,
    query: v.query || '',
    onlyOnline: !!v.only_online,
    mine: !!v.mine,
    searched: page === 'wallpaper-search-results' || !!v.query,
    page: Number(v.page) || 1,
    total: Number(kind === 'search' ? v.total : v.count) || 0,
    hasNext: !!v.has_next,
    cards: kind === 'search' || kind === 'browse' ? cards(v.links) : [],
    newUserCards: kind === 'browse' ? cards(v.new_user_links) : [],
    groups:
      kind === 'interests'
        ? (v.kinks || []).map((k) => {
            const p = v.previews[k.id] || {};
            return group(k, p.links || [], Number(p.count) || 0, Number(p.users) || 0);
          })
        : kind === 'interest'
          ? [group(v.kink, v.links, v.links.length, new Set(v.links.map((l) => String(l.user_id))).size)]
          : [],
  };
}
