#!/bin/sh
set -eu

# This file runs inside the official nginx image. No runtime downloads or DNS
# trust: deployment supplies exact ingress peer IPs/CIDRs (comma separated).
output=/etc/nginx/walltaker-trusted-proxies.conf
ranges=$(cat /etc/nginx/walltaker/cloudflare-ranges.txt)
ingress=$(printf '%s' "${WALLTAKER_INGRESS_PROXY_CIDRS:-}" | tr ',' ' ')
for cidr in $ranges $ingress; do
    case "$cidr" in
        *[!0-9a-fA-F:./]*|0.0.0.0/0|::/0)
            echo 'Invalid WALLTAKER_INGRESS_PROXY_CIDRS' >&2
            exit 1
            ;;
    esac
done
for cidr in $ranges $ingress; do
    case "$cidr" in
        */*)
            prefix=${cidr##*/}
            if ! [ "$prefix" -gt 0 ] 2>/dev/null; then
                echo 'Trusted proxy CIDRs must have a positive prefix length' >&2
                exit 1
            fi
            ;;
    esac
done
{
    for cidr in $ranges $ingress; do
        printf 'set_real_ip_from %s;\n' "$cidr"
    done
    printf 'geo $realip_remote_addr $walltaker_trusted_peer {\n    default 0;\n'
    for cidr in $ranges $ingress; do
        printf '    %s 1;\n' "$cidr"
    done
    printf '}\n'
    # Recovery is restricted to an explicitly configured ingress peer, not to
    # arbitrary direct clients or every private address on the Docker network.
    printf 'geo $realip_remote_addr $walltaker_ingress_peer {\n    default 0;\n'
    for cidr in $ingress; do
        printf '    %s 1;\n' "$cidr"
    done
    printf '}\n'
    # geo accepts one IP, so a list, missing value or malformed XFF cannot
    # establish the Cloudflare upstream required by the recovery path.
    printf 'geo $http_x_forwarded_for $walltaker_single_cf_edge {\n    default 0;\n'
    for cidr in $ranges; do
        printf '    %s 1;\n' "$cidr"
    done
    printf '}\n'
    printf 'geo $remote_addr $walltaker_resolved_cf_edge {\n    default 0;\n'
    for cidr in $ranges; do
        printf '    %s 1;\n' "$cidr"
    done
    printf '}\n'
    # Nginx geo maps invalid IP strings to 255.255.255.255. Reject that sentinel
    # and its adjacent reserved address, including empty/list header values.
    printf 'geo $http_cf_connecting_ip $walltaker_valid_cf_client {\n    default 1;\n    255.255.255.254/31 0;\n}\n'
} > "$output"
# Nginx's config parser validates IPv4/IPv6 CIDRs before accepting connections.
