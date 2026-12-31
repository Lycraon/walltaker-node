# e621 search caching

Wallpaper searches retain numbered pages when there is no recipient blacklist.
The service caches nonempty, nonrandom search counts for 45 minutes, matching
the lifetime of cached post batches. Empty and random counts expire after one
minute. Counts still determine the total pages and clamp requests beyond the
last page; the first uncached search still requests a count before posts.
Totals can remain stale until their cache expires.

Numbered searches fetch raw posts in batches of 150, then slice the requested
page before applying the media policy. This preserves upstream positions and
sort order. Page sizes that do not divide 150 can span two batches. Those same
raw batches serve blacklist searches, which apply the current blacklist locally
and scan forward to fill a page. Policies are reapplied when reading cached
results.

For example, browsing the first ten pages of 15 results uses one count request
and one post request when both caches start empty and remain valid. Previously
it needed one count request and ten post requests. Concurrent requests within
one service process also share a pending batch request.

Direct post selection and before/after searches retain their existing request
behavior. Random post batches still expire after one minute. The shared Redis
request limiter and upstream cooldown handling continue to apply to cache misses.

Verify the service behavior with:

```sh
node --test apps/wallpaper-api/test/e621.test.js
```
