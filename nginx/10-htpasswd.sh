#!/bin/sh
set -eu

HTPASSWD_FILE="/etc/nginx/.htpasswd"

if [ -f "$HTPASSWD_FILE" ] && [ -s "$HTPASSWD_FILE" ]; then
  exit 0
fi

if [ -n "${NGINX_HTPASSWD:-}" ]; then
  printf '%s\n' "$NGINX_HTPASSWD" > "$HTPASSWD_FILE"
  chmod 644 "$HTPASSWD_FILE"
  exit 0
fi

echo "[shellf-nginx] WARNING: /etc/nginx/.htpasswd is missing or empty." >&2
echo "[shellf-nginx] Mount ./nginx/.htpasswd:/etc/nginx/.htpasswd:ro or set NGINX_HTPASSWD." >&2
touch "$HTPASSWD_FILE"
chmod 644 "$HTPASSWD_FILE"
