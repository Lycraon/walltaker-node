export const normalizeBlacklist = (value = '') =>
  [
    ...new Set(
      value
        .toLowerCase()
        .split(/\s+/)
        .map((tag) => tag.replace(/^-+/, ''))
        .filter(Boolean),
    ),
  ].join(' ');

// Keep the link's own rules intact. Changing a global list never rewrites links.
export const effectiveBlacklist = (local, global) => (global ? normalizeBlacklist(`${local || ''} ${global}`) : local);

export function validateBlacklistEntries(value) {
  for (const entry of normalizeBlacklist(value).split(' ').filter(Boolean)) {
    if (
      entry.includes(':') &&
      !/^(?:rating:(?:s|q|e|safe|questionable|explicit)|(?:type|filetype):(?:jpg|png|gif|webp|bmp|mp4|webm|swf))$/.test(
        entry,
      )
    )
      throw new Error(
        'Blacklist supports tags, wildcards, rating: and type: entries. Other metatags cannot be filtered locally.',
      );
    if (entry.startsWith('~') || entry === '(' || entry === ')')
      throw new Error('Blacklist entries must be individual tags separated by spaces.');
  }
}

function wildcardMatches(pattern, value) {
  let p = 0,
    v = 0,
    star = -1,
    retry = 0;
  while (v < value.length) {
    if (pattern[p] === '*') {
      star = p++;
      retry = v;
    } else if (pattern[p] === value[v]) {
      p++;
      v++;
    } else if (star >= 0) {
      p = star + 1;
      v = ++retry;
    } else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

export function blacklistRules(value, aliases = []) {
  const entries = normalizeBlacklist(value).split(' ').filter(Boolean);
  return {
    exact: [
      ...new Set([
        ...entries.filter((tag) => !tag.includes('*') && !tag.includes(':')),
        ...aliases,
      ]),
    ],
    patterns: entries.filter((tag) => tag.includes('*') && !tag.includes(':')),
    ratings: entries
      .filter((tag) => tag.startsWith('rating:'))
      .map((tag) => ({ safe: 's', questionable: 'q', explicit: 'e' })[tag.slice(7)] || tag.slice(7)),
    types: entries.filter((tag) => /^(?:type|filetype):/.test(tag)).map((tag) => tag.split(':')[1]),
  };
}

// History already stores all e621 tag categories plus rating. No upstream
// requests are needed to protect a page or process a live replacement.
export function mediaMetadata(record = {}) {
  const tags =
    typeof record.tags === 'string'
      ? record.tags.split(/\s+/).filter(Boolean)
      : Object.values(record.tags || {}).flat();
  const rating = record.rating || tags.find((tag) => tag.startsWith('rating:'))?.slice(7) || '';
  const type = record.file?.ext || /\.([a-z0-9]+)(?:[?#]|$)/i.exec(record.post_url || '')?.[1] || '';
  return {
    tags: tags.map((tag) => tag.toLowerCase()),
    rating,
    type: type.toLowerCase(),
    known: tags.length > 0,
    key: String(record.e621_post_id || record.post_url || record.id || ''),
  };
}

const exactRules = new WeakMap();
export function matchesBlacklist(rules, media) {
  if (!rules) return false;
  if (rules.ratings.includes(media.rating) || rules.types.includes(media.type)) return true;
  let exact = exactRules.get(rules);
  if (!exact) {
    exact = new Set(rules.exact);
    exactRules.set(rules, exact);
  }
  return media.tags.some((tag) => exact.has(tag) || rules.patterns.some((pattern) => wildcardMatches(pattern, tag)));
}

export function hideGlobalMedia(rules, media) {
  if (rules?.unavailable) return true;
  if (!rules || !(rules.exact.length || rules.patterns.length || rules.ratings.length || rules.types.length))
    return false;
  return !media.known || matchesBlacklist(rules, media);
}

export const globalMediaMessage = (rules, media) =>
  !media.known || rules?.unavailable
    ? 'This media could not be checked against your global blacklist'
    : 'This media contains one or more of your global blacklist tags';
