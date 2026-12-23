#!/usr/bin/env bash
# Runs the whole check programme on one machine, at no cost. Same steps as .github/workflows/check.yml.
# Prints one line per step and exits non-zero if any step fails. Nothing here touches production.
#   bash scripts/ci-local.sh            fast steps (types, lint, unit tests, build)
#   DB=1 bash scripts/ci-local.sh       also run the database suite on every server listed in PG_PORTS (default 55432 55433)
# The database steps need local PostgreSQL servers with a "postgres" superuser reachable at PGHOST (default /tmp).
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
logs="${CI_LOGS:-/tmp/ci-local-logs}"; mkdir -p "$logs"
step() { local name="$1"; shift; local t=$SECONDS log="$logs/$(echo "$name" | tr -c 'A-Za-z0-9.\n' _).log"; if "$@" >"$log" 2>&1; then echo "PASS ${name} ($((SECONDS - t))s)  log: $log"; else echo "FAIL ${name} ($((SECONDS - t))s)  log: $log"; grep -E "^(not ok|FAIL|# fail)" "$log" | head -10; tail -15 "$log"; fail=1; fi; }
step "types (tsc)" npx tsc --noEmit
step "lint" npm run -s lint
step "unit tests" npm test
step "production build, no session secret" npm run build
if [ "${DB:-0}" = 1 ]; then
  for port in ${PG_PORTS:-55432 55433}; do
    v=$(PGHOST="${PGHOST:-/tmp}" PGPORT=$port PGUSER=postgres psql -d postgres -Atc "show server_version" 2>/dev/null || true)
    if [ -z "$v" ]; then echo "FAIL database suite on port $port (no server reachable)"; fail=1; continue; fi
    step "database suite on PostgreSQL $v" env PGHOST="${PGHOST:-/tmp}" PGPORT=$port PGUSER=postgres bash db/test.sh
  done
fi
[ $fail = 0 ] && echo "ALL STEPS PASSED" || echo "SOME STEPS FAILED"
exit $fail
