#!/usr/bin/env bash
# Migration 073 takes an access-exclusive lock on core.step_up_events to wait out a reversal of 071. Without a timeout it would queue behind any
# long reader and block every step-up (and so every payment freeze) behind itself. It must give up in seconds and change nothing. Throwaway database.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
d="oasward_lt_$$"; createdb "$d"; trap 'kill $holder 2>/dev/null; psql -d postgres -qAt -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = \x27$d\x27" >/dev/null 2>&1; dropdb --if-exists "$d" >/dev/null 2>&1' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le 72 ] && { psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done
before=$(psql -d "$d" -At -c "select count(*) from pg_attribute where attrelid='core.step_up_events'::regclass and attname='action' and not attisdropped")
[ "$before" = "0" ] || fail "073 already applied"
# A long reader holds a share lock on step_up_events for 30 seconds.
psql -d "$d" -q -c "begin; lock table core.step_up_events in share mode; select pg_sleep(30); commit;" >/dev/null 2>&1 & holder=$!
sleep 1
start=$(date +%s)
out=$(psql -d "$d" -v ON_ERROR_STOP=1 --single-transaction -q -f "$core/073_freeze_step_up.sql" 2>&1); code=$?
took=$(( $(date +%s) - start ))
[ "$code" != "0" ] || fail "073 was applied while another session held a lock on step_up_events"
echo "$out" | grep -qi "lock timeout" || fail "073 did not stop on the lock timeout: $out"
[ "$took" -le 12 ] || fail "073 waited ${took}s; it must give up in about 5 seconds"
after=$(psql -d "$d" -At -c "select count(*) from pg_attribute where attrelid='core.step_up_events'::regclass and attname='action' and not attisdropped")
[ "$after" = "0" ] || fail "073 left a partial change behind"
psql -d "$d" -At -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$d' and query like '%pg_sleep(30)%' and pid <> pg_backend_pid()" >/dev/null
wait $holder 2>/dev/null; sleep 1
# Once the lock is free it applies normally.
psql -d "$d" -v ON_ERROR_STOP=1 --single-transaction -q -f "$core/073_freeze_step_up.sql" >/dev/null 2>&1 || fail "073 did not apply after the lock was released"
echo "88 ok: gave up after ${took}s with nothing changed, then applied normally"
