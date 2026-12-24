#!/usr/bin/env bash
set -euo pipefail
password=$(openssl rand -hex 16)
hash=$(docker run --rm dinehub-preview-test caddy hash-password --plaintext "$password")
id=$(docker run -d -p 127.0.0.1:18123:8088 -e PREVIEW_HOST=http://:8088 -e PREVIEW_HASH="$hash" dinehub-preview-test)
trap 'docker stop "$id" >/dev/null' EXIT
origin=http://127.0.0.1:18123
for i in {1..30}; do
  if curl -s -o /dev/null "$origin/"; then break; fi
  sleep 1
done
status() { curl -sS -o /dev/null -w '%{http_code}' "$@"; }
[[ $(status "$origin/") == 401 ]]
[[ $(status -u "guest:$password" "$origin/") == 200 ]]
for path in /platform /staff /v1/dev/sessions /r/test/v1/auth/login /v1/platform/onboarding /v1/payments /v1/reservations; do
  for method in GET POST; do
    [[ $(status -u "guest:$password" -X "$method" "$origin$path") == 404 ]]
  done
done
