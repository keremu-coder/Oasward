#!/usr/bin/env bash
# The application learns what the database refused from the error the real driver gives it. Deliberate refusals arrive as SQLSTATE P0001,
# so the cause has to come from the coded word in the message. If it does not, the plain wording never shows and refusals are never recorded.
set -euo pipefail
cd "$(dirname "$0")/../.."
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }
ids=$(q -c "select t.company('Codes87')::text")
J() { echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
T=$(J tenant); OWN=$(J owner)
q -c "select core.use_tenant('$T'); select t.freeze('$T','$OWN',true,'refusal code test')" >/dev/null
out=$(npx --no-install tsx db/tests/87_refusal_codes.probe.ts "$T" "$OWN" 2>&1) || { echo "$out"; exit 1; }
echo "$out" | tail -1 | grep -q "87 probe ok" || { echo "$out"; exit 1; }
