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
if [ "${UPDATE_BASELINE:-}" = "1" ]; then echo "$now" > "$here/fraud_baseline.txt"; echo "baseline written"; fi
base="$(tr -d '\n' < "$here/fraud_baseline.txt")"
g() { echo "$1" | tr ',' '\n' | sed -n "s/^$2=//p"; }
bd="$(g "$base" detected)"; nd="$(g "$now" detected)"; bf="$(g "$base" legit_flagged)"; nf="$(g "$now" legit_flagged)"; bb="$(g "$base" background_mid_flagged)"; nb="$(g "$now" background_mid_flagged)"; bs="$(g "$base" background_small_flagged)"; ns="$(g "$now" background_small_flagged)"
[ "$nd" -ge "$bd" ] || { echo "FAIL detection fell from $bd to $nd"; exit 1; }
[ "$nf" -le "$bf" ] || { echo "FAIL look-alike false alarms rose from $bf to $nf"; exit 1; }
[ "$nb" -le "$bb" ] || { echo "FAIL mid-size background false alarms rose from $bb to $nb"; exit 1; }
[ "$ns" -le "$bs" ] || { echo "FAIL small background false alarms rose from $bs to $ns"; exit 1; }
echo "ok   measurement: detected $nd (baseline $bd), look-alikes flagged $nf (baseline $bf), mid-size background flagged $nb (baseline $bb), small background flagged $ns (baseline $bs)"

# Wider set: insider and procurement fraud types (db/measure/fraud_eval_wide.sql), with a holdout that must not be tuned against.
wout="$(psql -v ON_ERROR_STOP=1 -q -f "$here/fraud_eval_wide.sql" 2>&1)"; echo "$wout"
wnow="$(echo "$wout" | grep -E '^ wide_fraud=' | sed 's/^ *//; s/ *$//; s/ /,/g')"
[ -n "$wnow" ] || { echo "FAIL no wide summary produced"; exit 1; }
if [ "${UPDATE_BASELINE:-}" = "1" ]; then echo "$wnow" > "$here/wide_baseline.txt"; echo "wide baseline written"; exit 0; fi
wbase="$(tr -d '\n' < "$here/wide_baseline.txt")"
wd() { echo "$wnow" | tr ',' '\n' | sed -n "s/^$1=//p"; }; wb() { echo "$wbase" | tr ',' '\n' | sed -n "s/^$1=//p"; }
[ "$(wd detected)" -ge "$(wb detected)" ] || { echo "FAIL wide detection fell"; exit 1; }
[ "$(wd prevented_refused)" -ge "$(wb prevented_refused)" ] || { echo "FAIL a prevented case is no longer refused"; exit 1; }
[ "$(wd legit_flagged)" -le "$(wb legit_flagged)" ] || { echo "FAIL wide look-alike false alarms rose"; exit 1; }
[ "$(wd background_flagged)" -le "$(wb background_flagged)" ] || { echo "FAIL wide background false alarms rose"; exit 1; }
[ "$(wd holdout_detected)" -ge "$(wb holdout_detected)" ] || { echo "FAIL holdout detection fell"; exit 1; }
echo "ok   wide measurement: $(wd detected) of $(wd wide_fraud) detected, $(wd prevented_refused) of $(wd prevented) refused by the database, look-alikes flagged $(wd legit_flagged), background flagged $(wd background_flagged), holdout $(wd holdout_detected) of $(wd holdout)"
