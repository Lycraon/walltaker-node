# Trusted client IPs

Nginx is the client IP normalization boundary. All application services use
`apps/shared/client-ip.mjs`; a forwarding header can affect identity only when
the immediate socket peer matches `WALLTAKER_TRUSTED_PROXY_CIDRS`. The default
outside Compose trusts no proxy. Nonzero `NODE_WEB_TRUST_PROXY_HOPS` configuration
is rejected; remove the old setting when upgrading.

## Deployment audit, 2026-12-29

The running `walltaker-compose-cehdog` deployment was inspected read-only using
`docker ps`, selected `docker inspect` fields, Traefik's effective static config,
and `nginx -T`. Its configured route is:

```text
visitor [optionally through Cloudflare]
  -> Dokploy Traefik v3.7.19, public 80/443
  -> Nginx router:8080
     -> node_web:3004 (browser requests and new ahoy visits)
     -> wallpaper_api:3002 (public API)
     -> cable:8080 (WebSocket handshake and private authentication RPC)
```

Traefik's address on `dokploy-network` was `10.240.1.6`; the router's was
`10.240.1.7`. Dokploy routing labels target **router port 8080**, not a Node
service. The router additionally joins the project's frontend network. The
Nginx config at that audit was mounted from Dokploy's **Files** directory rather
than directly from this checkout. Those legacy overrides must be removed when
adopting the packaged router described below; a mount can hide configuration
inside an image. The web/API containers also had local build overrides; inspect
the effective Compose configuration before a rollout.

For `devenv.playctrl.me`, DNS resolved outside Cloudflare's published ranges at
audit time. In 300 sampled router access lines, all socket peers were Traefik;
none of the last forwarded addresses belonged to Cloudflare. Thus the
Traefik -> Nginx -> application path is verified live. A Cloudflare edge hop for
this hostname was **not observed**. Verify the affected production hostname's
orange-cloud/DNS setting separately; no visitor IPs or historical database rows
were used to guess an earlier client address. The Cloudflare path is exercised
with real Nginx and Traefik in the isolated integration tests below.

## Dokploy / Traefik changes required

1. Merge `infrastructure/network/traefik/cloudflare-entrypoints.yml` into
   Dokploy's **static** Traefik configuration (observed container mount:
   `/etc/dokploy/traefik/traefik.yml` -> `/etc/traefik/traefik.yml`). Configure both
   `web` and `websecure`. Preserve the existing providers, TLS resolver, HTTP/3
   and redirects. Static entrypoint changes require a Traefik restart through
   Dokploy; editing a dynamic middleware does not configure trusted peers.
2. Keep `forwardedHeaders.insecure: false` and
   `notAppendXForwardedFor: false`. Trust only Cloudflare's published IPv4/IPv6
   ranges at this public edge. Do not trust all private networks or enable
   insecure forwarding. Do not add a middleware that copies an arbitrary
   `CF-Connecting-IP` or the leftmost XFF value into a trusted header.
3. Inspect Traefik's actual source address on the network shared with Nginx.
   Pin/reserve it in the deployment, then set
   `WALLTAKER_INGRESS_PROXY_CIDRS=10.240.1.6/32` for the inspected instance.
   Recheck that address before applying: it is an observation, not a universal
   Dokploy default. Multiple controlled ingress peers can be comma separated,
   including IPv6 `/128` addresses. Do not trust the entire shared Dokploy
   network. If a bridge/NAT or another proxy is observed instead, establish its
   sanitization and source-address guarantees before adding its exact address.
4. Build the router image from `infrastructure/network/nginx`. Configuration,
   the Cloudflare ranges and the executable startup script are packaged into
   that image and validated at build time. Remove old router configuration
   mounts from Dokploy patches/File Mounts so they cannot shadow those files.
   Nginx must start through the official image entrypoint, which generates its
   trust config using this deployment's environment before startup.
5. Apply the Compose `ingress` network and all three application settings
   together. Nginx has the reserved `WALLTAKER_ROUTER_IP` address; web, API and
   cable trust **only that `/32`**, not the subnet. They share this network with
   Nginx and retain backend connectivity. Keep only Nginx connected to the
   public Dokploy network and keep application ports private. The supplied host
   bindings are loopback-only; traffic entering a direct app/cable port ignores
   forwarded IP headers and uses its socket peer.
6. Reserve an unused subnet for each Compose deployment. Defaults are
   `WALLTAKER_INGRESS_SUBNET=172.30.240.0/28` and
   `WALLTAKER_ROUTER_IP=172.30.240.2`, with automatic service addresses restricted
   to `WALLTAKER_INGRESS_DYNAMIC_RANGE=172.30.240.8/29`. The router address must
   remain outside that dynamic range, so API startup cannot consume it before
   the router starts. A second preview could use `172.30.241.0/28`,
   `172.30.241.8/29` and `172.30.241.2`. Set all three values together and recreate
   the affected containers. Existing networks do not change in place. Direct
   service deployments outside Compose may configure explicit IPv4/IPv6 router
   CIDRs via `WALLTAKER_TRUSTED_PROXY_CIDRS`.
7. For a Cloudflare-proxied hostname, retain normal visitor XFF headers, disable
   the **Remove visitor IP headers** transform, and use **Pseudo IPv4 Off** or
   **Add Header**, rather than **Overwrite Headers**, to preserve real IPv6
   visitors. Use Full (strict) TLS to Traefik. Any additional proxy or Worker
   that rewrites this chain must be audited before being trusted.

The repository does not restart or reconfigure the shared live Traefik service
as part of applying code changes. Perform the configuration rollout with the
application upgrade, after reviewing the effective deployment settings.

## Router configuration survives Dokploy deployments

The router no longer bind-mounts its configuration from the Git checkout.
Dokploy can replace that checkout while keeping an unchanged container running,
leaving the container's old directory mount empty. This can produce
`open() "/etc/nginx/walltaker/proxy-headers.conf" failed` on `nginx -t` even
though Nginx is still serving its previous in-memory configuration. Restarting
without restoring the files can take the router offline.

The router image contains `default.conf`, `proxy-headers.conf`, the reviewed
Cloudflare ranges and an executable `15-trusted-proxies.sh`. A build validates
the Nginx configuration without depending on backend services. Each container
start regenerates the trust file from `WALLTAKER_INGRESS_PROXY_CIDRS`. It is not
baked with another deployment's trusted peer. Runtime needs no source checkout,
configuration bind mount or external download. Configuration edits rebuild the
image; the local preview watcher also rebuilds before recreating the router.

For production using the repository's `docker-compose.yml`, deploy the updated
commit normally. Compose builds the router image and replaces the old container.
If production has a Dokploy Compose patch, update only its router service to use:

```yaml
services:
  router:
    build:
      context: ./infrastructure/network/nginx
    environment:
      WALLTAKER_INGRESS_PROXY_CIDRS: ${WALLTAKER_INGRESS_PROXY_CIDRS:-}
```

Preserve the router's existing ports, networks and dependencies. Remove a stale
`image: nginx:stable-alpine` override and all router mounts targeting
`/etc/nginx/conf.d/default.conf`, `/etc/nginx/walltaker` (including individual
files below it), `/docker-entrypoint.d/15-trusted-proxies.sh`, or the generated
`/etc/nginx/walltaker-trusted-proxies.conf`. Also remove custom startup overrides
that bypass the official entrypoint. The snippet assumes the Compose file is at
the Git repository root; adjust its build context if the patch relocates it.
Dokploy patches and File Mounts are outside Git and must be reviewed separately.

Keep the verified Traefik CIDR on the deployment running `router`. Separate
database/Redis infrastructure deployments do not need it. No new environment
variables or database migrations are introduced. Database/Redis services,
volumes, historical visit IPs, and forensic records are unaffected by this fix.

After deployment, open `/bin/sh` in `router` and run `nginx -t`, then verify
`/etc/nginx/walltaker-trusted-proxies.conf` includes the configured Traefik peer.
Keep the domain pointed at `router:8080`, and retain the Cloudflare trusted
forwarding settings in Traefik. Test a fresh login and compare only the newly
created visit with the testing browser's public address. Image packaging fixes
missing configuration files; a different production proxy topology can still
require separate forwarding diagnosis.

## How identity is established

Cloudflare sets/appends the connecting visitor to XFF. Traefik preserves XFF only
for a trusted Cloudflare socket and appends its immediate peer. For an untrusted
connection it removes supplied XFF and starts the chain with the socket peer.
For example:

```text
XFF reaching Nginx: forged-prefix, visitor, cloudflare-edge
socket peer:       explicitly trusted Traefik IP
```

Nginx uses `real_ip_header X-Forwarded-For`, `real_ip_recursive on`, Cloudflare's
published ranges, and the explicitly configured ingress peers. It walks from
right to left and selects the nearest untrusted address: `visitor`. A forged
prefix cannot override that address. With a shorter direct path it uses the
same peer validation, without counting hops. Untrusted connections' headers
are ignored. Missing/malformed tails fall back to a verified proxy/socket
address rather than accepting an unverifiable visitor claim.

If an explicitly trusted ingress has reduced XFF to one Cloudflare edge IP,
Nginx can recover the visitor from Cloudflare's canonical `CF-Connecting-IP`
header. All four conditions must hold: the socket peer is in
`WALLTAKER_INGRESS_PROXY_CIDRS`; XFF is exactly one IP in the reviewed Cloudflare
ranges; normal real-IP processing still resolves to a Cloudflare address; and
the canonical header parses as one valid IP. Missing, repeated, malformed,
port-qualified and zone-qualified canonical values do not activate recovery.
Nginx's `geo` parser uses `255.255.255.255` for invalid IP strings, so the adjacent
reserved `/31` is explicitly rejected. A normal chain resolving to a visitor
always takes precedence, even if a conflicting canonical header is present.

For example, an incoming request from the configured Traefik peer with
`X-Forwarded-For: 173.245.48.7` and
`CF-Connecting-IP: 198.51.100.78` is forwarded as visitor `198.51.100.78`.
An ordinary origin client forging those same headers cannot establish the
Cloudflare hop: Traefik must still sanitize incoming XFF from untrusted clients.
The recovery therefore requires the same trusted ingress boundary as the normal
forwarded chain, rather than blindly trusting the canonical header on every
request from Traefik. It introduces no new environment variables.

`$walltaker_client_ip` is the final selected address for access logs and outgoing
headers; `$remote_addr` remains the result of normal real-IP processing. When
investigating with a temporary Nginx probe, include the final variable as well as
the original peer and incoming headers. Remove temporary probes after use.

Nginx overwrites XFF and `X-Real-IP` with the single final address, strips
`CF-Connecting-IP`, `CF-Connecting-IPv6`, `True-Client-IP`, `Forwarded` and
`X-Forwarded-Host`, and forwards only a validated external scheme. This includes
API, browser, media and WebSocket routes. No application reads raw Cloudflare
headers. Cloudflare documents both real-IP header choices in its
[visitor IP restoration guidance](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/#nginx-1).
Cloudflare ranges identify a network, not a particular customer zone. Authenticating
the zone-to-origin path with a dedicated origin-pull client certificate or Tunnel
is a separate deployment control; neither header nor an IP address authenticates
a user. The linked guidance explains these origin-trust requirements.

Applications ignore forwarding headers from an untrusted peer. For a trusted
router, a present XFF must contain exactly one IP; malformed, repeated or list
values fail with HTTP 400 (including WebSocket upgrades, before authentication).
Without XFF the socket peer is used. IPv4-mapped IPv6 becomes IPv4; other IPv6
is canonicalized. Ports, brackets and zone identifiers are rejected at the
application boundary.

The resulting web `ctx.ip` feeds new `ahoy_visits`, activity events,
authentication, browser rate limits, current-address IP bans and delegated
security checks through authenticated internal RPCs. The API uses the same
resolver for IP bans and rate-limit keys. The gateway sends only its verified
IP to the authenticated realtime RPC, which uses it for bans, connection rate
limits and `node_client_ip` connection state. Later WebSocket messages cannot
replace that identity. Nginx access logs use the selected visitor address plus the original
socket peer; application error logs use the verified address. Sensitive API
query and WebSocket handshake access logs remain disabled.

No migration, backfill, overwrite or inference of historical visit IPs is
performed. Existing visits retain their recorded IP; fresh visits use the new
boundary. Existing visit-based ban behavior remains available alongside the
verified current-address checks.

## Cloudflare range maintenance

`infrastructure/network/nginx/cloudflare-ranges.txt` and the Traefik example
contain the ranges verified on 2026-12-29 against Cloudflare's published
[IPv4 list](https://www.cloudflare.com/ips-v4/) and
[IPv6 list](https://www.cloudflare.com/ips-v6/). Review changes to those sources,
update both configurations and the integration fixture, run the checks below,
then restart/recreate the proxies. Do not download and blindly activate a new
trust list on every application request or container start. Until refreshed,
a new unrecognized edge falls back to its proxy IP rather than trusting it.

Relevant upstream behavior:
[Traefik entrypoint forwarded headers](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/#forwarded-headers),
[Nginx real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html),
[Cloudflare request headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/).

## Verification

```sh
node --test test/network/client-ip.test.js apps/wallpaper-api/test/app.test.js \
  apps/wallpaper-api/test/realtime.test.js apps/cable/test/gateway.test.js
npx tsx --tsconfig apps/web/tsconfig.test.json --test apps/web/test/web.test.js
scripts/test-proxies
WALLTAKER_TEST_DOCKER_ROUTER=1 python3 -m unittest discover -s test/network -p '*_test.py'
```

The proxy test uses disposable internal Docker networks, no host ports, an echo
backend, actual Nginx, and Traefik v3.7.19. It binds test sockets to both trusted
Cloudflare IPv4/IPv6 source addresses and untrusted private addresses. It checks
short/direct paths, the complete proxy chain, spoofed prefixes and alternative
headers, malformed/missing chains, every routed service and WebSocket upgrades.
Its backend starts first with an automatic address, checking that the reserved
router IP remains available. Its isolated IP ranges must not already be allocated to another local Docker
network. The script removes only its own test project on exit.

After deployment, check `nginx -T`, the generated
`/etc/nginx/walltaker-trusted-proxies.conf`, and the applications' trusted-router
settings. From a controlled client, create a fresh visit (use fresh ahoy cookies)
and compare its IP, login/security activity, API rate-limit identity and gateway
RPC IP against the known client address. Repeat through IPv6 and through a
direct origin request with forged XFF/CF headers. Direct requests must retain
their real socket address. No public IP-debug endpoint is added.
