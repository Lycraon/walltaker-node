import { MAX_ALIAS_DEPTH } from './e621-tag-policy.js';
import { CommandError } from './updates.js';

export function validateBlacklist(blacklist) {
  for (const entry of (blacklist || '').toLowerCase().split(/\s+/).filter(Boolean)) {
    const tag = entry.replace(/^-+/, '');
    if (
      tag.includes(':') &&
      !/^(?:rating:(?:s|q|e|safe|questionable|explicit)|(?:type|filetype):(?:jpg|png|gif|webp|bmp|mp4|webm|swf))$/.test(
        tag,
      )
    )
      throw new CommandError(
        422,
        'Blacklist supports tags, wildcards, rating: and type: entries. Other metatags cannot be filtered locally.',
      );
    if (tag.startsWith('~') || tag === '(' || tag === ')')
      throw new CommandError(422, 'Blacklist entries must be individual tags separated by spaces.');
  }
}

// Resolve all blacklist aliases in one local query, without making one upstream
// request per entry. Include intermediate names so stale post tags also match.
export function createBlacklistAliases(pool) {
  return async (names) => {
    const { rows } = await pool.query(
      `WITH RECURSIVE catalog AS (
      SELECT generation FROM node_e621_tag_catalog WHERE id=true AND fingerprint IS NOT NULL LIMIT 1
    ), chain AS (
      SELECT t.name,t.alias_target,ARRAY[t.name] AS path
      FROM node_e621_tags t JOIN catalog c USING(generation) WHERE t.name=ANY($1::text[])
      UNION ALL
      SELECT t.name,t.alias_target,p.path||t.name FROM chain p
      JOIN catalog c ON true JOIN LATERAL (
        SELECT name,alias_target FROM node_e621_tags
        WHERE generation=c.generation AND name=p.alias_target OFFSET 0
      ) t ON true
      WHERE cardinality(p.path)<$2 AND NOT t.name=ANY(p.path)
    ) SELECT name FROM chain
      UNION SELECT alias_target FROM chain
      UNION SELECT NULL::text FROM catalog`,
      [
        names,
        MAX_ALIAS_DEPTH,
      ],
    );
    if (!rows.length) throw new CommandError(503, 'e621 tag catalog temporarily unavailable.');
    return rows.map((row) => row.name).filter(Boolean);
  };
}

// Avoid regex backtracking for user-supplied patterns with many wildcards.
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

export async function blacklistMatcher(blacklist, aliases = async () => []) {
  validateBlacklist(blacklist);
  const entries = blacklist.split(/\s+/).filter(Boolean);
  const exact = new Set(entries.filter((tag) => !tag.includes('*') && !tag.includes(':')));
  if (exact.size) for (const tag of await aliases([...exact])) exact.add(tag);
  const patterns = entries.filter((tag) => tag.includes('*') && !tag.includes(':'));
  const ratings = new Set(
    entries
      .filter((tag) => tag.startsWith('rating:'))
      .map((tag) => ({ safe: 's', questionable: 'q', explicit: 'e' })[tag.slice(7)] || tag.slice(7)),
  );
  const types = new Set(entries.filter((tag) => /^(?:type|filetype):/.test(tag)).map((tag) => tag.split(':')[1]));
  return (post) => {
    if (ratings.has(post.rating) || types.has(post.file.ext)) return true;
    return Object.values(post.tags).some((tags) =>
      tags.some((tag) => {
        const name = tag.toLowerCase();
        return exact.has(name) || patterns.some((pattern) => wildcardMatches(pattern, name));
      }),
    );
  };
}
