#!/usr/bin/env bash
# Runs the SQL foundation against a throwaway database and executes every db/tests/*.sql file.
# Needs a Postgres reachable by the PG* environment variables (PGHOST, PGPORT, PGUSER). Nothing here touches production.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
name="oasward_core_test_$$"
cleanup() { dropdb --if-exists "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
createdb "$name"
export PGDATABASE="$name"
if [ -n "${SCHEMA_FILE:-}" ]; then psql -v ON_ERROR_STOP=1 -q -f "$SCHEMA_FILE" >/dev/null; else for f in "$here"/core/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done; fi
fail=0
for file in "$here"/tests/*.sql; do
  if psql -v ON_ERROR_STOP=1 -q -f "$file" >/tmp/oasward-db-test.out 2>&1; then
    echo "ok   $(basename "$file")"
  else
    echo "FAIL $(basename "$file")"; cat /tmp/oasward-db-test.out; fail=1
  fi
done
for file in "$here"/tests/*.sh; do
  [ -e "$file" ] || continue
  if bash "$file" >/tmp/oasward-db-test.out 2>&1; then echo "ok   $(basename "$file")"; else echo "FAIL $(basename "$file")"; cat /tmp/oasward-db-test.out; fail=1; fi
done
exit $fail
