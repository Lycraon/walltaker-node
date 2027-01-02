import { MAX_ALIAS_DEPTH } from './e621-tag-policy.js';
import { CommandError } from './updates.js';
import { normalizeBlacklist, validateBlacklistEntries, blacklistRules, mediaMetadata, matchesBlacklist } from '../../shared/e621-blacklist.mjs';

export function validateBlacklist(blacklist) {
  try { validateBlacklistEntries(blacklist || ''); }
  catch (error) { throw new CommandError(422, error.message); }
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

export async function resolvedBlacklistRules(blacklist, aliases = async () => []) {
  validateBlacklist(blacklist);
  const normalized = normalizeBlacklist(blacklist || '');
  const names = normalized.split(' ').filter(tag => tag && !tag.includes('*') && !tag.includes(':'));
  return blacklistRules(normalized, names.length ? await aliases(names) : []);
}

export async function blacklistMatcher(blacklist, aliases) {
  const rules = await resolvedBlacklistRules(blacklist, aliases);
  return post => matchesBlacklist(rules, mediaMetadata(post));
}
