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
} > "$output"
# Nginx's config parser validates IPv4/IPv6 CIDRs before accepting connections.
