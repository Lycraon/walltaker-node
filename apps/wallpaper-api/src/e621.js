import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { buildSearch, filterPosts, validPostId } from './e621-policy.js';
import { CommandError } from './updates.js';
import { normalizePost } from './e621-post.js';
import { INVALID_TAG_CATEGORY, MAX_ALIAS_DEPTH, TAG_VALIDATION_VERSION } from './e621-tag-policy.js';
import { blacklistMatcher } from './e621-blacklist.js';

const BATCH_SIZE = 150;
const MAX_BATCHES = 3;
const MAX_POSITION = BATCH_SIZE * 750;

const validTagName = (name) => typeof name === 'string' && name.length > 0 && name.length <= 100 &&
  !/[\s,*?\u0000-\u001f]/.test(name);

export class E621Unavailable extends CommandError {
  constructor() {
    super(503, 'e621 search temporarily unavailable.');
  }
}

export function createE621Service({
  store,
  userAgent,
  fetchImpl = fetch,
  sleep = setTimeout,
  now = Date.now,
  maxWait = 8000,
  timeout = 8000,
  maxBytes = 16 * 1024 * 1024,
  blacklistAliases,
}) {
  if (!userAgent || /[\r\n]/.test(userAgent)) throw new Error('A valid E621_USER_AGENT is required');
  const pending = new Map();
  const keyFor = (value) => 'e621:v2:' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const slot = async () => {
    const started = now();
    for (;;) {
      const wait = await store.takeSlot();
      if (wait <= 0) return;
      if (now() - started + wait > maxWait) throw new E621Unavailable();
      await sleep(wait);
    }
  };
  const request = async (path, missingAllowed = false) => {
    await slot();
    // Callers supply IDs/tags only; the origin and endpoints are fixed here.
    const response = await fetchImpl('https://e621.net' + path, {
      headers: { 'user-agent': userAgent, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && missingAllowed) return null;
      if ([429, 503].includes(response.status)) {
        const header = response.headers.get('retry-after');
        const delay = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now();
        await store.pause(Math.min(300000, Math.max(1000, Number.isFinite(delay) ? delay : 30000)));
      }
      throw new E621Unavailable();
    }
    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new E621Unavailable();
    }
    const chunks = [];
    let size = 0;
    if (!response.body) throw new E621Unavailable();
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new E621Unavailable();
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new E621Unavailable();
    }
  };
  const cached = async (key, load) => {
    const hit = await store.get(key);
    if (hit !== null) return hit;
    if (pending.has(key)) return pending.get(key);
    const work = load();
    pending.set(key, work);
    try {
      return await work;
    } finally {
      pending.delete(key);
    }
  };
  const protect = async (work) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new E621Unavailable();
    }
  };
  const batch = async (query) => {
    // Cache upstream results independently of the recipient's blacklist and
    // media policy. The new key cannot reuse previously filtered search caches.
    const key = keyFor(['raw-search', query.tags, query.page, query.limit]);
    const posts = await cached(key, async () => {
      // Extended mode preserves the tag categories used by wallpaper automation.
      const params = new URLSearchParams({ tags: query.tags, mode: 'extended' });
      if (query.page) params.set('page', query.page);
      params.set('limit', String(query.limit));
      const body = await request('/posts.json?' + params);
      if (!Array.isArray(body)) throw new E621Unavailable();
      const result = body.map(normalizePost);
      await store.set(key, result, !result.length || /order:random/i.test(query.tags) ? 60 : 2700);
      return result;
    });
    if (!Array.isArray(posts)) throw new E621Unavailable();
    return posts;
  };
  const numberedPosts = async (query, page) => {
    // UI pages may cross a batch boundary when their size does not divide 150.
    // Slice before filtering so numbered pages retain their upstream positions.
    const start = (page - 1) * query.limit, end = start + query.limit;
    const posts = [];
    for (let position = start; position < end;) {
      const batchPage = Math.floor(position / BATCH_SIZE) + 1;
      const base = (batchPage - 1) * BATCH_SIZE;
      const items = await batch({ ...query, page: String(batchPage), limit: BATCH_SIZE });
      posts.push(...items.slice(position - base, Math.min(end - base, BATCH_SIZE)));
      if (items.length < BATCH_SIZE) break;
      position = base + BATCH_SIZE;
    }
    return filterPosts(posts, query.videos);
  };
  const scan = async (query, blocked, start = 0, backwards = false) => {
    // Positions count upstream posts, including those hidden by the blacklist.
    // Reusing numbered batches preserves sort order and unused cached results.
    let position = start, end = MAX_POSITION, batches = 0;
    const found = [], seen = new Set();
    while (batches < MAX_BATCHES && position >= 0 && position < end && (!backwards || position > 0)) {
      const page = Math.floor((position - (backwards ? 1 : 0)) / BATCH_SIZE) + 1;
      const base = (page - 1) * BATCH_SIZE;
      const posts = await batch({ ...query, page: String(page), limit: BATCH_SIZE });
      batches++;
      if (posts.length < BATCH_SIZE) end = Math.min(end, base + posts.length);
      let index = backwards ? Math.min(position - base, posts.length) - 1 : position - base;
      for (; index >= 0 && index < posts.length; index += backwards ? -1 : 1) {
        position = base + index + (backwards ? 0 : 1);
        const post = filterPosts([posts[index]], query.videos)[0];
        if (post && !blocked(post) && !seen.has(String(post.id))) {
          seen.add(String(post.id));
          found.push({ post, position: base + index });
          if (found.length === query.limit) break;
        }
      }
      if (found.length === query.limit) break;
      position = backwards ? base : base + posts.length;
    }
    if (backwards) found.reverse();
    const previous = backwards ? position : (found[0]?.position ?? start);
    const next = backwards ? (found.length ? found.at(-1).position + 1 : start) : position;
    return {
      posts: found.map((item) => item.post),
      previous: previous > 0 ? previous : null,
      next: next < end ? next : null,
      limited: found.length < query.limit && (backwards ? previous > 0 : next < end),
    };
  };
  const search = async (input) => {
    const query = buildSearch(input);
    return protect(async () => {
      const blocked = await blacklistMatcher(query.blacklist, blacklistAliases);
      // Selection must check exactly the requested post, without backfilling.
      if (query.blacklist && !query.page && !/^id:\d+(?:\s|$)/.test(query.tags))
        return (await scan(query, blocked)).posts;
      return filterPosts(await batch(query), query.videos).filter((post) => !blocked(post));
    });
  };
  const tagIsValid = async (name) => {
    const seen = new Set();
    for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
      if (seen.has(name)) return false;
      seen.add(name);
      const params = new URLSearchParams({ 'search[antecedent_name]': name, 'search[status]': 'active', limit: '2' });
      const aliases = await request('/tag_aliases.json?' + params);
      if (!Array.isArray(aliases) || aliases.some((alias) => !alias || typeof alias.antecedent_name !== 'string' ||
          typeof alias.status !== 'string' || !validTagName(alias.consequent_name))) throw new E621Unavailable();
      const active = aliases.filter((alias) => alias.status === 'active' && alias.antecedent_name === name);
      if (active.length > 1) throw new E621Unavailable();
      if (active.length) {
        name = active[0].consequent_name;
        continue;
      }
      // Include ordinary zero-post tags, but reject the Invalid category.
      const query = new URLSearchParams({ 'search[name]': name, 'search[hide_empty]': 'false', limit: '1' });
      const tags = await request('/tags.json?' + query);
      if (!Array.isArray(tags) || tags.some((tag) => !tag || typeof tag.name !== 'string' ||
          !Number.isInteger(tag.category) || tag.category < 0 || tag.category > 8)) throw new E621Unavailable();
      return tags.some((tag) => tag.name === name && tag.category !== INVALID_TAG_CATEGORY);
    }
    return false;
  };
  return {
    query: buildSearch,
    search,
    async search_page(input) {
      const query = buildSearch(input);
      return protect(async () => {
        if (query.blacklist) {
          const signature = createHash('sha256').update(JSON.stringify([
            query.tags, query.blacklist, query.videos, query.limit,
          ])).digest('hex');
          let position = 0, backwards = false, page = 1, cursor = null;
          if (input.cursor != null && input.cursor !== '') {
            if (typeof input.cursor !== 'string' || !/^[a-f0-9]{64}:\d{1,6}:[fb]$/.test(input.cursor))
              throw new CommandError(422, 'Invalid search cursor.');
            const [key, offset, direction] = input.cursor.split(':');
            if (Number(offset) >= MAX_POSITION) throw new CommandError(422, 'Invalid search cursor.');
            // Saved searches can move between links or outlive policy edits.
            if (key === signature) {
              position = Number(offset); backwards = direction === 'b';
              page = input.page || 1; cursor = input.cursor;
            }
          }
          const blocked = await blacklistMatcher(query.blacklist, blacklistAliases);
          const result = await scan(query, blocked, position, backwards);
          return { posts: result.posts, page, totalPages: null, cursor,
            nextCursor: result.next != null && page < 750 ? `${signature}:${result.next}:f` : null,
            previousCursor: result.previous != null && page > 1 ? `${signature}:${result.previous}:b` : null,
            scanLimited: result.limited };
        }
        const count = await cached(keyFor(['count', query.tags]), async () => {
          const body = await request('/posts/count.json?' + new URLSearchParams({ tags: query.tags }));
          if (!Number.isSafeInteger(body?.count) || body.count < 0 || typeof body.capped !== 'boolean')
            throw new E621Unavailable();
          // Keep positive counts as long as the result batches they describe.
          // Empty and random searches retain a short lifetime.
          await store.set(keyFor(['count', query.tags]), body.count,
            !body.count || /order:random/i.test(query.tags) ? 60 : 2700);
          return body.count;
        });
        if (!Number.isSafeInteger(count) || count < 0) throw new E621Unavailable();
        // Numbered e621 pages stop at 750; cursor pagination ignores sort order.
        const totalPages = Math.max(1, Math.min(750, Math.ceil(count / query.limit)));
        const page = Math.min(input.cursor ? 1 : input.page || 1, totalPages);
        const posts = count ? await numberedPosts(query, page) : [];
        return { posts, page, totalPages };
      });
    },
    async tag({ name }) {
      if (!validTagName(name))
        throw new CommandError(422, 'Invalid e621 tag name.');
      name = name.toLowerCase();
      return protect(async () => {
        const key = keyFor(['tag', TAG_VALIDATION_VERSION, name]);
        const result = await cached(key, async () => {
          const found = { exists: await tagIsValid(name) };
          await store.set(key, found, found.exists ? 2700 : 60);
          return found;
        });
        if (typeof result?.exists !== 'boolean') throw new E621Unavailable();
        return result;
      });
    },
    async select({ post_id, policy }) {
      if (!validPostId(post_id)) throw new CommandError(422, 'Invalid post ID.');
      const posts = await search({ tags: `id:${post_id}`, limit: 1, policy });
      return (
        posts.find(
          (post) => String(post.id) === String(post_id) && typeof post.file.url === 'string' && post.file.url,
        ) || null
      );
    },
    async post({ post_id }) {
      if (!validPostId(post_id)) throw new CommandError(422, 'Invalid post ID.');
      return protect(async () =>
        cached(keyFor(['post', String(post_id)]), async () => {
          const body = await request(`/posts/${post_id}.json?mode=extended`, true);
          const post = body == null ? null : filterPosts([normalizePost(body)], true)[0];
          if (body != null && (!post || String(post.id) !== String(post_id))) throw new E621Unavailable();
          await store.set(keyFor(['post', String(post_id)]), { post: post || null }, post ? 2700 : 60);
          return { post: post || null };
        }),
      );
    },
  };
}
