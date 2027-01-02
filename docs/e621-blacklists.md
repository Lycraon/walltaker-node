# Local e621 blacklist filtering

Link blacklists are applied by the wallpaper API after fetching posts from e621.
Blacklist entries are never appended to the upstream query, and explicitly typed
search terms are preserved. Theme, score, media, alignment and search filters
continue to be sent to e621.

Search responses are normalized and cached in Redis before applying the link's
blacklist or media policy. Requests with the same upstream query, page and batch
size share cached data and in-flight requests across recipients. Normal results
are cached for 45 minutes; random and upstream-empty results for one minute.
Results that become empty only after filtering retain the upstream cache's normal
lifetime. The `raw-search` cache key separates these entries from older caches
that stored recipient-filtered results.

## Blacklist entries

The existing space-separated format blocks each entry independently. Matching is
case-insensitive and uses whole tag names across every returned tag category,
including artists. Tag punctuation is preserved. A leading `-` is tolerated for
compatibility with existing lists.

Supported entries are ordinary tags, `*` wildcards within tag names, `rating:`
(`s`, `q`, `e` or their full names), and `type:` / `filetype:`. Compound expressions
and other metatags are rejected when saving settings and when searching, so an
unsupported rule cannot silently allow a post. The blacklist length limit is
10,000 characters, matching the settings validation limit.

Ordinary tag aliases resolve in one query against the active local tag catalog,
including chained aliases. This uses the existing `SOCIAL_DATABASE_URL` connection
and catalog tables; no migration or per-tag upstream requests are needed. If the
catalog has not been imported or cannot be read, searches with ordinary blacklist
tags return unavailable rather than bypassing alias matching.

## Pagination and selection

Blacklisted searches scan batches of 150 upstream posts until they collect the
requested number of allowed posts. Each request scans at most three batches.
Next/back cursors retain the upstream position, including unused posts in a
cached batch, and preserve score, oldest and seeded-random sorting. Cursor state
survives browser reloads and resets when the query or link policy changes.

Filtered searches use sequential next/back navigation rather than an inaccurate
e621 total. A fully blocked scan still offers a continuation when more upstream
posts may exist. Searches without a blacklist retain numbered pagination.

Bot searches use the same bounded scan. Direct post selections, including fork
propagation, apply the blacklist to the requested post without substituting
another post. All checks run again on cache hits. Chat searches and previews have
no recipient link policy and keep their existing behavior.

The external Browse E621 link cannot apply Walltaker's local blacklist; its label
makes that distinction explicit. The former long-blacklist warnings are removed.

Deploy the wallpaper API and web changes together and rebuild the web assets so
saved searches retain their new cursor field.
