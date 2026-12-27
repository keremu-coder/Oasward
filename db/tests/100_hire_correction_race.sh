#!/usr/bin/env bash
# Migration 080 under real concurrent sessions on committed data.
#  R1: two people request a correction for the same day at once -> exactly one open request.
#  R2: the owner applies a downward correction while finance claims all confirmed days at once -> claimed units never exceed confirmed units, whichever goes first.
# CONTROL: the same test on a scratch database where decide_hire_day_correction no longer locks the agreement row; the test must then see a broken invariant.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
ROUNDS=${ROUNDS:-8}

setup() {
  psql -d "$1" -At -q -v ON_ERROR_STOP=1 -v rounds="$ROUNDS" <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('HireCorrRace'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; proc uuid := (a->>'procurement')::uuid;
  sto uuid := (a->>'storekeeper')::uuid; aud uuid := (a->>'auditor')::uuid; dir uuid := (a->>'director')::uuid;
  pr uuid; s1 uuid := gen_random_uuid(); o1 uuid; h1 uuid; l1 bigint; l2 bigint; c uuid; n int := current_setting('server_version_num')::int * 0 + 8;
begin
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'CorrRace Cranes', 'verified', proc);
  set local session_replication_role = origin;
  for i in 0..n loop
    pr := core.propose_project(tn, fin, 'HCR' || i, 'Hire job ' || i, 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
    o1 := gen_random_uuid();
    set local session_replication_role = replica;
    insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 100000000, 'NGN', 'APPROVED', proc);
    set local session_replication_role = origin;
    h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 12, 'c'); perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
    l1 := core.log_hire_days(tn, sto, h1, current_date - 30, 1, 'crane day one', 'c'); perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
    l2 := core.log_hire_days(tn, sto, h1, current_date - 29, 1, 'crane day two', 'c'); perform core.confirm_hire_days(tn, aud, l2, 'confirm', 'c');
    insert into out values ('log' || i, l1::text), ('agr' || i, h1::text);
    if i > 0 then
      c := core.request_hire_day_correction(tn, fin, l1, 0.5, 'site sheet shows half a day only', 'c');
      perform core.verify_hire_day_correction(tn, dir, c, 'verify', 'c');
      insert into out values ('cor' || i, c::text);
    end if;
  end loop;
  insert into out values ('tn', tn::text), ('own', own::text), ('fin', fin::text), ('dir', dir::text), ('aud', aud::text), ('proc', proc::text);
end $$;
select k || '=' || v from out;
SQL
}

stress() {   # $1 database -> "<violations> <applied_first> <claim_first> <r1_violations>"
  local d="$1" so T OWN FIN DIR PROC; so=$(setup "$d") || { echo "setup failed: $so" >&2; return 1; }
  get() { echo "$so" | grep "^$1=" | cut -d= -f2; }
  T=$(get tn); OWN=$(get own); FIN=$(get fin); DIR=$(get dir); PROC=$(get proc)
  [ -n "$T" ] && [ -n "$(get cor$ROUNDS)" ] || { echo "setup incomplete: $so" >&2; return 1; }
  # R1
  local l0 r1v=0 o1 o2 opened; l0=$(get log0)
  psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); select core.request_hire_day_correction('$T','$FIN',$l0,0.5,'first of two simultaneous requests',null); select pg_sleep(0.4); commit;" >/tmp/o100a.$$ 2>&1 &
  sleep 0.15
  psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); select core.request_hire_day_correction('$T','$PROC',$l0,0.7,'second of two simultaneous requests',null); commit;" >/tmp/o100b.$$ 2>&1 &
  wait
  opened=$(psql -d "$d" -At -q -c "select count(*) from core.hire_log_corrections where log_id=$l0 and state in ('REQUESTED','VERIFIED')")
  [ "$opened" = "1" ] || { echo "R1: $opened open requests for one day" >&2; r1v=1; }
  local viol=0 af=0 cf=0 i cor agr claimed confirmed a b
  for i in $(seq 1 "$ROUNDS"); do
    cor=$(get cor$i); agr=$(get agr$i)
    apply() { psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); select core.decide_hire_day_correction('$T','$OWN','$cor','apply','site sheet and gate log agree',null); select pg_sleep(0.4); commit;" 2>&1 | tr '\n' ' '; }
    claim() { psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); select core.submit_hire_claim('$T','$FIN','$agr',2,'INV-CR-$i',null); commit;" 2>&1 | tr '\n' ' '; }
    if [ $((i % 2)) = 1 ]; then apply > /tmp/o100a.$$ & sleep 0.15; claim > /tmp/o100b.$$ & else claim > /tmp/o100b.$$ & sleep 0.15; apply > /tmp/o100a.$$ & fi
    wait
    a=$(cat /tmp/o100a.$$); b=$(cat /tmp/o100b.$$)
    claimed=$(psql -d "$d" -At -q -c "select coalesce(sum(units),0) from core.hire_claims where agreement_id='$agr' and state<>'REJECTED'")
    confirmed=$(psql -d "$d" -At -q -c "select coalesce(sum(units),0) from core.hire_logs where agreement_id='$agr' and state='CONFIRMED'")
    if [ "$(echo "$claimed > $confirmed" | bc)" = "1" ]; then viol=$((viol+1)); echo "round $i: $claimed units claimed against $confirmed confirmed (apply: $a | claim: $b)" >&2; fi
    if echo "$b" | grep -q "claim_exceeds_confirmed"; then af=$((af+1)); elif echo "$a" | grep -q "claims_exceed_corrected_days"; then cf=$((cf+1)); else echo "round $i: neither side refused (apply: $a | claim: $b)" >&2; viol=$((viol+1)); fi
  done
  rm -f /tmp/o100a.$$ /tmp/o100b.$$
  echo "$viol $af $cf $r1v"
}

read -r viol af cf r1v < <(stress "${PGDATABASE:?run through db/test.sh or set PGDATABASE}")
echo "main: $ROUNDS rounds, correction first $af, claim first $cf, $viol invariant breaks, R1 breaks $r1v"
[ "$viol" = "0" ] && [ "$r1v" = "0" ] || fail "claims exceeded confirmed days, or two corrections were open for one day"
[ "$af" -ge 1 ] && [ "$cf" -ge 1 ] || fail "the rounds did not cover both orders (correction first $af, claim first $cf)"

c="oasward_n100c_$$"; createdb "$c"; trap 'dropdb --force --if-exists "$c" >/dev/null 2>&1' EXIT
for f in "$core"/*.sql; do psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; done
psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
f080=$(psql -d "$c" -At -q -c "select pg_get_functiondef('core.decide_hire_day_correction(uuid,uuid,uuid,text,text,text)'::regprocedure)")
nolock=$(echo "$f080" | sed 's/select \* into a from hire_agreements where id = g.agreement_id and tenant_id = p_tenant for update;/select * into a from hire_agreements where id = g.agreement_id and tenant_id = p_tenant;/; s/from hire_logs where id = c.log_id and tenant_id = p_tenant for update;/from hire_logs where id = c.log_id and tenant_id = p_tenant;/')
[ "$nolock" != "$f080" ] || fail "control: could not remove the locks"
psql -d "$c" -v ON_ERROR_STOP=1 -q -c "$nolock" >/dev/null || fail "control setup"
read -r cviol caf ccf cr1 < <(stress "$c" 2>/dev/null)
echo "control (locks removed): $caf correction first, $ccf claim first, $cviol invariant breaks"
[ "${cviol:-0}" -ge 1 ] || fail "control: with the locks removed the test did not see the gap, so it cannot be trusted"
echo "100 ok: $ROUNDS concurrent rounds with no invariant break; without the locks the same test caught $cviol"
