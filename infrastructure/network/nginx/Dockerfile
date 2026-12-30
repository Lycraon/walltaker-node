FROM nginx:stable-alpine

# Keep production configuration in the image. Dokploy replaces the Git checkout
# on deployment, so running containers must not bind-mount these source files.
COPY default.conf /etc/nginx/conf.d/default.conf
COPY proxy-headers.conf cloudflare-ranges.txt /etc/nginx/walltaker/
COPY 15-trusted-proxies.sh /docker-entrypoint.d/15-trusted-proxies.sh

# Validate without backend services. Runtime startup regenerates the trust file
# using this deployment's exact ingress peers rather than a build-time value.
RUN chmod 755 /docker-entrypoint.d/15-trusted-proxies.sh \
    && /docker-entrypoint.d/15-trusted-proxies.sh \
    && nginx -t \
    && rm /etc/nginx/walltaker-trusted-proxies.conf
