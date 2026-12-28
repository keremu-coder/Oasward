#!/usr/bin/env bash
# Adversarial workflow tests. Disposable database only; nothing touches production.
# Usage: PGHOST=/tmp PGPORT=55433 PGUSER=postgres db/adversarial/run.sh
# Each scenario states what is attacked and the refusal it expects (the text must match, so a refusal for a different
# reason counts as a failure). Scenarios starting with "GAP:" are known, documented weaknesses: they are expected to
# be NOT blocked today and the suite reports "GAP CLOSED" if one starts being blocked.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
name="oasward_adv_$$"; export TMPDIR="${TMPDIR:-/tmp}"
trap 'dropdb --if-exists "$name" >/dev/null 2>&1 || true' EXIT
createdb "$name"; export PGDATABASE="$name"
for f in "$here"/../core/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -f "$here/../tests/00_helpers.sql" >/dev/null
for f in 00_harness 01_fixture 02_payments 03_holds 04_procurement 05_stock_fuel 06_payroll_projects 07_concurrency_setup 08_evidence_cases; do
  psql -v ON_ERROR_STOP=1 -q -f "$here/$f.sql" >/dev/null 2>"$TMPDIR/adv-$$.err" || { echo "SETUP FAIL in $f"; cat "$TMPDIR/adv-$$.err"; exit 2; }
done
echo "== concurrency (two sessions at the same moment) =="
conc="$(bash "$here/concurrency.sh")"; echo "$conc"
conc_bad=$(echo "$conc" | grep -vc '|succeeded=1|refused=1|' || true)
echo "== scenarios =="
psql -q -c "select workflow, left(scenario,95) as scenario, left(expect,34) as expect, left(actual,70) as actual, verdict from t.results order by n"
unexpected=$(psql -qAt -c "select count(*) from t.results where verdict like 'FAIL%' and scenario not like 'GAP:%'")
errors=$(psql -qAt -c "select count(*) from t.results where verdict = 'ERROR'")
gaps=$(psql -qAt -c "select count(*) from t.results where scenario like 'GAP:%' and verdict = 'FAIL (not blocked)'")
closed=$(psql -qAt -c "select count(*) from t.results where scenario like 'GAP:%' and verdict = 'PASS'")
passed=$(psql -qAt -c "select count(*) from t.results where verdict = 'PASS' and scenario not like 'GAP:%'")
echo "passed=$passed unexpected_failures=$unexpected script_errors=$errors known_gaps_open=$gaps known_gaps_closed=$closed concurrency_problems=$conc_bad"
[ "$unexpected" = 0 ] && [ "$errors" = 0 ] && [ "$conc_bad" = 0 ]
