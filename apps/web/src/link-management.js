import { discoveryModel } from './discovery.js';
import { kinks, lizardDescriptions } from './templates/wallpaper.js';

export const isLinkManagementPage = (page) => ['wallpaper-list', 'wallpaper-form'].includes(page);
// A distinct header leaves the existing /links JSON API and form responses intact.
export const linkManagementRequest = (ctx) =>
  ctx.config.angularLinks !== false &&
  ctx.req.headers['x-walltaker-view'] === 'links' &&
  /application\/json/.test(ctx.req.headers.accept || '');

export function linkManagementModel(page, v, secretKeyBase) {
  const base = {
    kind: page === 'wallpaper-list' ? 'list' : 'form',
    title: page === 'wallpaper-list' ? 'Your Links' : v.creating ? 'New link' : 'Edit link',
    csrf: v.csrf,
    notices: Object.entries(v.flash || {}).filter(([, value]) => typeof value === 'string')
      .map(([type, message]) => ({ type: type === 'notice' ? 'success' : 'danger', message })),
  };
  if (page === 'wallpaper-list')
    return { ...base, cards: discoveryModel('wallpaper-browse', v, secretKeyBase).cards };
  const l = v.link;
  const enabled = (name) =>
    (v.graph.abilities || []).some((a) => String(a.link_id) === String(l.id) && a.ability === name);
  const bool = (value) => value === true || value === 1 || value === '1';
  const mascot = ['ki', 'warren', 'taylor'].includes(v.user?.mascot) ? v.user.mascot : 'ki';
  const name = mascot[0].toUpperCase() + mascot.slice(1);
  const videos = enabled('can_show_videos'),
    bot = enabled('can_be_set_by_porn_bot'),
    lizard = enabled('can_be_set_by_lizard'),
    aligned = enabled('is_kink_aligned'),
    key = enabled('requires_api_key');
  return {
    ...base,
    creating: !!v.creating,
    linkId: v.creating ? null : String(l.id),
    baseUrl: v.baseUrl,
    customURLAllowed: Number(v.user?.set_count || 0) >= 300,
    fields: {
      terms: String(l.terms || ''),
      custom_url: String(l.custom_url || ''),
      expires:
        l.expires && Number.isFinite(Date.parse(l.expires))
          ? new Date(l.expires).toISOString().slice(0, 16)
          : '',
      never_expires: bool(l.never_expires),
      friends_only: bool(l.friends_only),
      blacklist: String(l.blacklist || ''),
      min_score: String(l.min_score || 0),
      theme: String(l.theme || ''),
    },
    errors: Object.entries(v.errors || {}).flatMap(([field, messages]) =>
      (Array.isArray(messages) ? messages : [messages]).map(
        (message) => `${field === 'base' ? '' : field + ' '}${message}`,
      ),
    ),
    kinks: kinks(v, l).map((k) => ({
      id: String(k.id),
      name: k.name,
      valid: !!k.works_on_e621,
      starred: (v.graph.memberships || []).some(
        (m) => String(m.user_id) === String(l.user_id) && String(m.kink_id) === String(k.id) && m.is_starred,
      ),
    })),
    abilities: v.creating
      ? []
      : [
          {
            name: 'can_show_videos',
            enabled: videos,
            icon: videos ? 'videocam' : 'videocam-off',
            title: `${videos ? 'Allowing' : 'Disallowing'} videos`,
            button: videos ? 'Disable videos' : 'Enable videos',
            description: videos
              ? 'Videos and GIFs can be selected, not just images. Currently, only the Wallpaper Engine client supports videos.'
              : 'Videos and GIFs cannot be selected, only images are selectable. (Default)',
          },
          {
            name: 'can_be_set_by_porn_bot',
            enabled: bot,
            icon: bot ? 'thumbs-up' : 'hand-left',
            title: `PornBot™ is ${bot ? 'welcomed' : 'turned away'}`,
            button: bot ? 'Disallow PornBot' : 'Allow PornBot',
            description: bot
              ? 'Your wallpaper will be changed by our resident horny robot: PornBot. They (a gender-defying icon) select a highly-rated post that matches your blacklist rules. PornBot has no preferences unlike the PornLizards.'
              : 'Your wallpaper will not changed by our resident horny robot: PornBot. You will only get wallpapers from fleshy human-beings.',
          },
          {
            name: 'can_be_set_by_lizard',
            enabled: lizard,
            icon: 'hand-left',
            image: lizard ? v.asset('images/mascot/' + name + 'Head.png') : null,
            title: `${v.user?.pervert ? 'Perverted ' : ''}${name} is ${lizard ? 'welcomed' : 'turned away'}`,
            button: (lizard ? 'Disallow ' : 'Allow ') + name,
            description: lizard
              ? `Your wallpaper will be changed by your selected PornLizard ${name} ! ${lizardDescriptions[mascot][v.user?.pervert ? 'true' : 'false']}`
              : `Your wallpaper will not changed by any of the PornLizards. It's kind of their thing, you should let at least one mess with you! I'm sure ${name} is horny. If you'd like to pick another, choose one from the site header.`,
          },
          {
            name: 'is_kink_aligned',
            enabled: aligned,
            icon: aligned ? 'bookmark' : 'flame',
            title: `Profile Kinks are ${aligned ? 'enforced' : 'ignored'}`,
            button: aligned ? 'Be less strict' : 'Be strict',
            description: aligned
              ? 'At least 1 of your user profile kinks will be required to appear on posts sent to this link. Be careful! It\'s easy to make a configuration that no one can change easily! No one wants to skim massive tag lists just to find something for you.'
              : 'Your wallpaper configuration is unaffected by your user profile kinks. All the configuration relative to this link is shown on this page, nothing else affects it.',
          },
          {
            name: 'requires_api_key',
            enabled: key,
            icon: key ? 'key' : 'lock-open-outline',
            title: `API key ${key ? 'required' : 'optional'}`,
            button: key ? 'Make API key optional' : 'Require API key',
            description: key
              ? 'Clients can only connect to this link with an API key.'
              : 'Clients can connect to this link without an API key. (Default)',
          },
        ],
  };
}
