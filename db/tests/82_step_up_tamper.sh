#!/usr/bin/env bash
# The actual application login (oasward_app, via SET ROLE) cannot read, change, delete or forge the protection of step-up events, and cannot spend an
# action-bound (freeze) step-up on any other action by setting a database setting. Throwaway database only.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
base="oasward_su_$$"; dblist=$(mktemp); cleanup() { while read -r d; do dropdb --if-exists "$d" >/dev/null 2>&1; done < "$dblist"; rm -f "$dblist"; }; trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
d="${base}_a"; createdb "$d"; echo "$d" >> "$dblist"
for f in "$core"/*.sql; do psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; done
psql -d "$d" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null
su() { psql -d "$d" -At -q -c "$1" 2>&1; }
co=$(su "select t.company('Tamper Co')"); tn=$(echo "$co" | python3 -c "import sys,json;print(json.loads(sys.stdin.read())['tenant'])"); ow=$(echo "$co" | python3 -c "import sys,json;print(json.loads(sys.stdin.read())['owner'])")
hold=$(psql -d "$d" -At -q -c "select core.use_tenant('$tn'::uuid)" -c "select t.hold('$co'::jsonb)" | tail -1)
mint() { psql -d "$d" -At -q -c "begin; set local role oasward_auth; select core.use_tenant('$tn'::uuid); select core.record_step_up_for('$tn'::uuid,'$ow'::uuid,'totp','$1'); commit;" 2>&1 | grep -E '^[0-9a-f-]{36}$' | tail -1; }
asapp() { psql -d "$d" -At -q -c "begin; set local role oasward_app; select core.use_tenant('$tn'::uuid); $1; rollback;" 2>&1; }
state() { su "select consumed_at is not null, action from core.step_up_events where id='$1'"; }

# A. grants, read from the catalogs for the actual login
for obj in core.step_up_events core.step_up_spend_ctx core.totp_steps_used; do
  for p in SELECT INSERT UPDATE DELETE TRUNCATE REFERENCES TRIGGER; do
    [ "$(su "select has_table_privilege('oasward_app','$obj','$p')")" = f ] || fail "A: oasward_app has $p on $obj"
    [ "$(su "select has_table_privilege('oasward_auth','$obj','$p')")" = f ] || [ "$obj" = core.step_up_events ] && true || fail "A: oasward_auth has $p on $obj"
  done
  [ "$(su "select count(*) from information_schema.column_privileges where table_schema='core' and table_name='${obj#core.}' and grantee in ('oasward_app','PUBLIC')")" = 0 ] || fail "A: column privileges on $obj"
done
for f in "core.record_step_up(uuid,uuid,text)" "core.record_step_up_for(uuid,uuid,text,text)" "core.claim_totp_step(text,bigint)" "core.step_up_action_guard()"; do
  [ "$(su "select has_function_privilege('oasward_app','$f','execute')")" = f ] || fail "A: oasward_app can execute $f"
done
echo "ok A: oasward_app has no privilege of any kind (table or column) on step_up_events, step_up_spend_ctx or totp_steps_used, and cannot execute the step-up minting, claiming or guard functions"

# B. direct tampering as the application login: every attempt is refused and nothing changes
su1=$(mint payment.freeze); [ -n "$su1" ] || fail "B: no step-up"; before=$(state "$su1")
for sql in "select count(*) from core.step_up_events" "update core.step_up_events set consumed_at = now() where id = '$su1'" "update core.step_up_events set action = null where id = '$su1'" "update core.step_up_events set verified_at = now() where id = '$su1'" "delete from core.step_up_events where id = '$su1'" "insert into core.step_up_events(tenant_id,identity_id,method) values ('$tn','$ow','totp')" "truncate core.step_up_events" "alter table core.step_up_events disable trigger step_up_action_guard" "drop trigger step_up_action_guard on core.step_up_events" "insert into core.step_up_spend_ctx(txid, action) values (pg_current_xact_id(), 'payment.freeze')" "delete from core.step_up_spend_ctx" "set session_replication_role = replica" "create or replace function core.step_up_action_guard() returns trigger language plpgsql as 'begin return new; end'"; do
  out=$(asapp "$sql"); echo "$out" | grep -qi "permission denied\|must be owner\|must be superuser" || fail "B: not refused: $sql -> $out"
done
[ "$(state "$su1")" = "$before" ] || fail "B: the step-up changed"
echo "ok B: 13 direct tampering attempts as oasward_app (read, update, delete, insert, truncate, disable or drop the guard, write the spend table, replace the guard, replica mode) are all refused; the step-up is unchanged"

# C. forging the old setting must not let a freeze step-up be spent elsewhere (the defect found in this round)
for forge in "select set_config('core.step_up_action','payment.freeze',true)" "select set_config('core.step_up_action','payment.freeze',false)" "set core.step_up_action = 'payment.freeze'" "set local core.step_up_action = 'payment.freeze'"; do
  s=$(mint payment.freeze)
  out=$(asapp "$forge; select core.release_hold('$tn'::uuid,'$hold'::uuid,'$ow'::uuid,'release','checked the supplier bank details today','$s'::uuid,'idempotency-key-$RANDOM$RANDOM',false,'corr-forge')")
  echo "$out" | grep -q "RELEASED_BY_OWNER" && fail "C: a freeze step-up released a hold after: $forge"
  echo "$out" | grep -q "step_up_action_mismatch" || fail "C: not refused for the expected reason after '$forge': $out"
  [ "$(su "select state from core.critical_holds where id='$hold'")" != RELEASED_BY_OWNER ] || fail "C: the hold was released"
  [ "$(state "$s" | cut -d'|' -f1)" = f ] || fail "C: the step-up was spent"
done
echo "ok C: forging the 'core.step_up_action' setting four ways (session, local, set_config, SET) does not let a freeze step-up release a hold; the hold and the step-up are unchanged"

# D. the legitimate path still works with the real login, once, and leaves nothing behind
s=$(mint payment.freeze)
out=$(psql -d "$d" -At -q -c "begin; set local role oasward_app; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'tamper test',null,'$s'::uuid); commit;" 2>&1); echo "$out" | grep -q '"frozen": true' || fail "D: the freeze did not work: $out"
[ "$(su "select count(*) from core.step_up_spend_ctx")" = 0 ] || fail "D: the spend table was not emptied"
[ "$(state "$s" | cut -d'|' -f1)" = t ] || fail "D: the step-up was not spent"
out=$(psql -d "$d" -At -q -c "begin; set local role oasward_app; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'again',null,'$s'::uuid); commit;" 2>&1); echo "$out" | grep -q fresh_authentication_required || fail "D: a spent step-up was accepted again: $out"
s2=$(mint payment.unfreeze); out=$(psql -d "$d" -At -q -c "begin; set local role oasward_app; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'wrong action',null,'$s2'::uuid); commit;" 2>&1); echo "$out" | grep -q fresh_authentication_required || fail "D: an unfreeze step-up froze: $out"
out=$(psql -d "$d" -At -q -c "begin; set local role oasward_app; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,false,'right action',null,'$s2'::uuid); commit;" 2>&1); echo "$out" | grep -q '"frozen": false' || fail "D: the unfreeze did not work: $out"
echo "ok D: with the real application login a matching step-up freezes once, is spent, cannot be reused, an unfreeze step-up cannot freeze, and the spend table is left empty"
