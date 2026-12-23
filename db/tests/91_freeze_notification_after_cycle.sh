#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Item: a freeze notification must never be silently dropped after the freeze (071) is reversed and applied again.
# Method, on two throwaway databases that go through the SAME history: 071 applied, two freeze changes, 071 reversed, 071 and 073 applied again, one more freeze change.
#   A (control, no 076):   the first change of the new life repeats an old notification key and the queue drops it.   -> proves the hazard is real
#   B (with 076):          every change of the new life is queued, and no key equals one from the old life.          -> proves the fix
# Also checks 076 on its own: it reverses cleanly (back to the exact 073 function) and can be applied again.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
dbs=()
trap 'for x in "${dbs[@]}"; do dropdb --force --if-exists "$x" >/dev/null 2>&1; done' EXIT
upto() { for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le "$2" ] && { psql -d "$1" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done; }
one() { psql -d "$1" -v ON_ERROR_STOP=1 -q --single-transaction -f "$2" >/dev/null || fail "$2"; }

cycle() {  # $1 = database, $2 = "with076" | "without076"
  local d="$1"; createdb "$d"; dbs+=("$d")
  upto "$d" 71
  psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
  local ids T OWN
  ids=$(psql -d "$d" -At -q -c "select t.company('Cycle91')::text")
  T=$(echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['tenant'])"); OWN=$(echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['owner'])")
  F5() { psql -d "$d" -At -q -v ON_ERROR_STOP=1 -c "select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',$1,'$2',null)" >/dev/null; }
  F5 true old1; F5 false old1                                   # life 1: versions 1 and 2 are queued
  psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$core/rollback/071_payment_freeze.down.sql" >/dev/null 2>&1 || fail "071 reversal"
  one "$d" "$core/071_payment_freeze.sql"
  one "$d" "$core/073_freeze_step_up.sql"
  [ "$2" = "with076" ] && { psql -d "$d" -v ON_ERROR_STOP=1 -q --single-transaction -c "set lock_timeout = '5s'" -f "$core/076_freeze_notification_token.sql" >/dev/null || fail "076"; }
  psql -d "$d" -At -q -v ON_ERROR_STOP=1 -c "select t.freeze('$T','$OWN',true,'new1')" >/dev/null || fail "freeze in the new life"
  psql -d "$d" -At -q -v ON_ERROR_STOP=1 -c "select t.freeze('$T','$OWN',false,'new1')" >/dev/null || fail "lift in the new life"
  psql -d "$d" -At -c "select count(*) from core.outbox_events where tenant_id='$T' and event_type='payment.freeze_changed'" | tr -d ' '
  echo "$T" > "${TESTTMP}/tenant_$d"
}

a="oasward_n91a_$$"; outA=$(cycle "$a" without076); b="oasward_n91b_$$"; outB=$(cycle "$b" with076)
countA=$(echo "$outA" | head -1); countB=$(echo "$outB" | head -1)
echo "control (no 076): $countA notifications for 4 changes; with 076: $countB for 4 changes"
[ "$countA" -lt 4 ] || fail "control: expected the old behaviour to drop a notification, but all $countA arrived (the hazard could not be shown)"
[ "$countB" = "4" ] || fail "with 076 all 4 changes must be queued, got $countB"
T=$(cat "${TESTTMP}/tenant_$b"); rm -f ${TESTTMP}/tenant_oasward_n91*
dup=$(psql -d "$b" -At -c "select count(*) from (select dedupe_key from core.outbox_events where tenant_id='$T' and event_type='payment.freeze_changed' group by 1 having count(*) > 1) x")
[ "$dup" = "0" ] || fail "duplicate keys"

# 076 reverses cleanly: the function text is the 073 function again, the table is gone, and 076 can be applied again.
before=$(psql -d "$b" -At -c "select md5(pg_get_functiondef('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)'::regprocedure))")
psql -d "$b" -v ON_ERROR_STOP=1 -q -f "$core/rollback/076_freeze_notification_token.down.sql" >/dev/null || fail "076 reversal"
[ "$(psql -d "$b" -At -c "select to_regclass('core.freeze_life') is null")" = "t" ] || fail "freeze_life still there"
c=$(createdb "oasward_n91c_$$" && dbs+=("oasward_n91c_$$") && echo ok); upto "oasward_n91c_$$" 73
orig=$(psql -d "oasward_n91c_$$" -At -c "select md5(pg_get_functiondef('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)'::regprocedure))")
now=$(psql -d "$b" -At -c "select md5(pg_get_functiondef('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)'::regprocedure))")
[ "$orig" = "$now" ] || fail "after reversal the function is not the 073 function"
[ "$before" != "$now" ] || fail "076 did not change the function"
psql -d "$b" -v ON_ERROR_STOP=1 -q --single-transaction -f "$core/076_freeze_notification_token.sql" >/dev/null || fail "076 could not be applied again"
psql -d "$b" -v ON_ERROR_STOP=1 -q --single-transaction -f "$core/076_freeze_notification_token.sql" >/dev/null 2>&1 && fail "076 applied twice"
# The app login cannot read or change the token.
denied=$(psql -d "$b" -At -c "set role oasward_app; select token from core.freeze_life" 2>&1)
echo "$denied" | grep -qi "permission denied" || fail "the app login can read the token: $denied"
echo "91 ok: control dropped a notification ($countA/4); with 076 all 4 queued; 076 reverses to the exact 073 function and re-applies; token unreadable by the app login"
