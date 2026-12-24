#!/usr/bin/env bash
# Explicit --share only. --check never creates a public tunnel.
set -euo pipefail
set +x
cd "$(dirname "${BASH_SOURCE[0]}")/.."
case "${1:-}" in
  --share) project=dinehub-marketplace ;;
  --check) project=dinehub-demo ;;
  *) echo "Use --check for CI, or --share to start a temporary link for synthetic testing." >&2; exit 2 ;;
esac
export MSYS_NO_PATHCONV=1
api=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=api)
[[ -n "$api" ]] || { echo 'Start the marketplace first: bash scripts/demo.sh --marketplace' >&2; exit 1; }
network=${project}_default
docker network inspect "$network" >/dev/null
docker build --build-arg PREVIEW_HOST=same-origin -t dinehub-friends-local -f mobile/Preview.Dockerfile mobile
password=$(openssl rand -hex 16)
hash=$(docker run --rm dinehub-friends-local caddy hash-password --plaintext "$password" | tr -d '\r')
gate=$(docker run --rm -d --network "$network" -p 127.0.0.1::8088 -e PREVIEW_HOST=http://:8088 -e PREVIEW_HASH="$hash" dinehub-friends-local)
tunnel="dinehub-quick-${gate:0:12}"
cleanup() {
  docker stop -t 2 "$tunnel" >/dev/null 2>&1 || true
  docker stop -t 2 "$gate" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
origin="http://$(docker port "$gate" 8088/tcp | head -1 | tr -d '\r')"
status() { curl --max-time 10 -sS -o /dev/null -w '%{http_code}' "$@"; }
for i in {1..30}; do
  if curl -s -o /dev/null "$origin/"; then break; fi
  sleep 1
done
expect() {
  local want=$1 actual
  shift
  actual=$(status "$@")
  [[ "$actual" = "$want" ]] || { echo "Preview check failed: expected $want, got $actual" >&2; exit 1; }
}
expect 401 "$origin/"
expect 401 "$origin/v1/restaurants"
expect 200 -u "guest:$password" "$origin/"
expect 200 -u "guest:$password" "$origin/v1/restaurants"
for path in /staff /platform /v1/dev/sessions /v1/sessions /v1/auth/login /v1/reservations /v1/payments /r/golden-jewel/v1/dev/sessions; do
  expect 404 -u "guest:$password" -X POST "$origin$path"
done
if [[ "$1" = --check ]]; then
  expect 201 -u "guest:$password" -H 'Content-Type: application/json' -d "{\"email\":\"trial-$RANDOM@example.invalid\",\"password\":\"$(openssl rand -hex 16)\"}" "$origin/v1/member/signup"
  echo 'Private preview checks passed. No tunnel opened.'
  exit 0
fi
expect 200 -u "guest:$password" "$origin/v1/directory/restaurants"
printf '\nSynthetic test accounts only. Guest login: guest\nTemporary password: %s\nStop with Ctrl+C or: docker stop %s\n' "$password" "$tunnel"
docker run --rm --name "$tunnel" --network "container:$gate" cloudflare/cloudflared:latest tunnel --no-autoupdate --url http://127.0.0.1:8088
