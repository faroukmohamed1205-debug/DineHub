#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source scripts/demo-compose.sh

environment=${DINEHUB_ENV:-}
if [[ ${environment,,} == production ]]; then
  echo "Local demo cannot run with DINEHUB_ENV=production." >&2
  exit 1
fi

api="http://localhost:${API_PORT:-8000}"
staff="http://localhost:${DEMO_STAFF_PORT:-3100}"
customer="http://localhost:${DEMO_CUSTOMER_PORT:-8080}"

wait_for_http() {
  local url=$1
  for ((attempt=0; attempt<120; attempt++)); do
    if curl --fail --silent --max-time 5 "$url" >/dev/null; then
      return
    fi
    sleep 2
  done
  echo "Timed out waiting for $url." >&2
  demo_compose logs --tail=30
  exit 1
}

demo_compose up -d --build
wait_for_http "$api/health"
demo_compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U dinehub -d dinehub < db/demo.sql
wait_for_http "$staff"
wait_for_http "$customer"
printf '\nAPI: %s\nStaff web: %s\nExpo web: %s\n' "$api" "$staff" "$customer"
