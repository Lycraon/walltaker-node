# Browser context and online presence

## Browser context

The browser context RPC reuses the identity already resolved by its session
operation. This reuse is confined to that backend request and is never accepted
from JSON input. Login and identity transitions still resolve the newly issued
cookie before loading their context. Subsequent requests validate their own
session, including revocation, account deletion and delegation consent.

`browserContextGraph` loads the actor, their interest memberships and tags, and
unexpired owned surrender records with controller names and validity. Interest
memberships remain available for the hearts on other users' interest chips.
Surrender validity still checks administrator status, consent, controller
deletion and the confirmed friendship's participants.

Authenticated context uses two data queries, or three when it has interest
memberships, inside a read-only transaction. Anonymous context adds no graph
queries and acquires no database connection. These counts exclude session
resolution itself. Profiles, history, client definitions, link details and other
associations come from the route-specific graph. Header notifications and friend
request counts retain their existing calls.

## Online links

Per-connection sorted-set leases remain the source of truth. A shared Redis
sorted set, `node:presence:v1:online`, indexes link IDs by the expiration time of
their newest remaining connection. Lua scripts update leases and the index
atomically on joins, heartbeats, disconnects and presence reads. Removing the
newest connection restores the remaining connections' deadline.

The wallpaper API backfills the index from existing lease keys once at startup,
before accepting requests. The store also initializes lazily for other callers;
concurrent initialization shares one promise, and a failed attempt can be retried.
Ordinary online lookups prune expired index entries, read the index and validate
the corresponding lease sets in batches of 200. They do not scan the keyspace.
Unfiltered discovery searches skip loading the online population entirely.

The initial upgrade should update all wallpaper API replicas: older writers do
not maintain the index. Startup backfill covers leases already present; newly
joined connections require an updated writer. The shared index does not replace
HTTP polling timestamps or the widget's longer online window. Database queries
continue to enforce visibility, expiry and deleted-owner rules.

## Validation

The backend suite includes context query counts, interest memberships, surrender
validity, identity transitions, revocation, startup backfill, concurrent joins,
independent leases, exact expiry, heartbeat renewal and failed-join cleanup.
Run it against disposable PostgreSQL and Redis instances using
`TEST_DATABASE_URL` and `TEST_REDIS_URL`:

```sh
node --test --test-concurrency=1 apps/wallpaper-api/test/*.test.js
npm test --prefix apps/web
```

The presence-index tests reserve Redis database 15 and clear it. Integration
fixtures create databases and roles and require fresh, disposable services.
