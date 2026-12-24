#!/usr/bin/env bash
set -euo pipefail
source scripts/preview-http.sh
curl() {
  [[ " $* " != *" /dev/null "* ]] || return 23
  printf 'private body\r\n401\r\n'
  return "${failure:-0}"
}
expect 401 http://127.0.0.1/
if expect 200 http://127.0.0.1/ 2>/dev/null; then exit 1; fi
failure=7
if result=$(expect 401 -u guest:private http://127.0.0.1/ 2>&1); then exit 1; fi
[[ "$result" == *"curl exit 7"* && "$result" != *private* ]]
