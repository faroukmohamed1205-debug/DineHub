#!/usr/bin/env bash
set -euo pipefail
set +x
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source scripts/demo-compose.sh --marketplace
read -r -s -p 'New local demo admin password (16-256 characters): ' password
printf '\n'
read -r -s -p 'Confirm password: ' confirmation
printf '\n'
if [[ "$password" != "$confirmation" || ${#password} -lt 16 || ${#password} -gt 256 ]]; then
  echo 'Passwords must match and contain 16-256 characters.' >&2
  exit 1
fi
printf '%s\n' "$password" | demo_compose exec -T api python -m backend.preview
