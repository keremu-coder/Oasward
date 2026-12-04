#!/usr/bin/env bash
# Fraud detection measurement. Builds a throwaway database from the migrations, runs db/measure/fraud_eval.sql, prints the report,
# and compares the summary line with db/measure/fraud_baseline.txt: it fails if detection got worse or false alarms got more.
# Needs PGHOST/PGUSER (a superuser, like db/test.sh). Touches only a throwaway database. Set UPDATE_BASELINE=1 to write the baseline.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; name="oasward_measure_$$"
trap 'dropdb --if-exists "$name" >/dev/null 2>&1 || true' EXIT
createdb "$name"; export PGDATABASE="$name"
for f in "$here"/../core/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -f "$here/../tests/00_helpers.sql" >/dev/null
out="$(psql -v ON_ERROR_STOP=1 -q -f "$here/fraud_eval.sql" 2>&1)"; echo "$out"
now="$(echo "$out" | grep -E '^ fraud_scenarios=' | sed 's/^ *//; s/ *$//; s/ /,/g')"
[ -n "$now" ] || { echo "FAIL no summary produced"; exit 1; }
if [ "${UPDATE_BASELINE:-}" = "1" ]; then echo "$now" > "$here/fraud_baseline.txt"; echo "baseline written"; exit 0; fi
base="$(tr -d '\n' < "$here/fraud_baseline.txt")"
g() { echo "$1" | tr ',' '\n' | sed -n "s/^$2=//p"; }
bd="$(g "$base" detected)"; nd="$(g "$now" detected)"; bf="$(g "$base" legit_flagged)"; nf="$(g "$now" legit_flagged)"; bb="$(g "$base" background_mid_flagged)"; nb="$(g "$now" background_mid_flagged)"; bs="$(g "$base" background_small_flagged)"; ns="$(g "$now" background_small_flagged)"
[ "$nd" -ge "$bd" ] || { echo "FAIL detection fell from $bd to $nd"; exit 1; }
[ "$nf" -le "$bf" ] || { echo "FAIL look-alike false alarms rose from $bf to $nf"; exit 1; }
[ "$nb" -le "$bb" ] || { echo "FAIL mid-size background false alarms rose from $bb to $nb"; exit 1; }
[ "$ns" -le "$bs" ] || { echo "FAIL small background false alarms rose from $bs to $ns"; exit 1; }
echo "ok   measurement: detected $nd (baseline $bd), look-alikes flagged $nf (baseline $bf), mid-size background flagged $nb (baseline $bb), small background flagged $ns (baseline $bs)"
