# Use a pipe instead of passing /dev/null as a filename to Windows curl.
# Only the final status line reaches the caller. Preserve curl errors via pipefail.
status() {
  curl -q --noproxy '*' --max-time 10 -sS -w '\n%{http_code}\n' "$@" |
    tail -n 1 | tr -d '\r'
}
expect() {
  local want=$1 actual rc
  shift
  actual=$(status "$@") || {
    rc=$?
    echo "Local preview HTTP check failed (curl exit $rc). Check Docker Desktop and the local gateway." >&2
    return "$rc"
  }
  [[ "$actual" = "$want" ]] || { echo "Preview check failed: expected $want, got $actual" >&2; return 1; }
}
