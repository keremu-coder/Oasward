#!/usr/bin/env bash
# Migration 074 at the database level, under real concurrent sessions on committed data.
# A hire claim approval raises the payable room for hire payments, so it must never complete while payments are frozen, and a freeze must never
# slip in between the approval's check and its commit.
# Method: each round starts an approval and a freeze at nearly the same moment (the approval keeps its transaction open 0.4 s after approving, so a
# freeze that is NOT ordered against it would commit inside that window). Inside the approval's own transaction, after the approval, a fresh statement
# reads the freeze flag. A correct guard makes the freeze wait for the approval's lock, so the flag is still off when the approval commits.
#   MAIN : the database under test (074 applied)  -> no round may break the rule
#   CONTROL: a scratch database where the lock in assert_not_frozen is removed -> the same test must catch the gap (proves the test can see it)
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
ROUNDS=${ROUNDS:-10}

setup() {   # $1 = database -> prints T, OWN, DIR and the claim ids
  psql -d "$1" -At -q -v ON_ERROR_STOP=1 <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('HireRace'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; proc uuid := (a->>'procurement')::uuid;
  sto uuid := (a->>'storekeeper')::uuid; aud uuid := (a->>'auditor')::uuid; dir uuid := (a->>'director')::uuid;
  pr uuid; s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); h1 uuid; l bigint; cl uuid;
begin
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'HRR', 'Hire job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Race Cranes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 100000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 12, 'c');
  perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  for i in 1..12 loop
    l := core.log_hire_days(tn, sto, h1, current_date - 30 + i, 1, 'crane on the jetty day ' || i, 'c');
    perform core.confirm_hire_days(tn, aud, l, 'confirm', 'c');
    cl := core.submit_hire_claim(tn, fin, h1, 1, 'INV-RR-' || i, 'c');
    insert into out values ('cl' || i, cl::text);
  end loop;
  insert into out values ('tn', tn::text), ('own', own::text), ('dir', dir::text), ('o1', o1::text);
end $$;
select k || '=' || v from out;
SQL
}

stress() {   # $1 = database, $2 = "function" (decide_hire_claim) or "direct" (an UPDATE of the claim row); prints "<violations> <approved> <refused>"
  local d="$1" mode="$2" setupout T OWN DIR; setupout=$(setup "$d") || { echo "setup failed: $setupout" >&2; return 1; }
  get() { echo "$setupout" | grep "^$1=" | cut -d= -f2; }
  T=$(get tn); OWN=$(get own); DIR=$(get dir)
  [ -n "$T" ] && [ -n "$(get cl$ROUNDS)" ] || { echo "setup incomplete: $setupout" >&2; return 1; }
  local viol=0 appr=0 refd=0 i first claim a f state
  for i in $(seq 1 "$ROUNDS"); do
    claim=$(get cl$i)
    psql -d "$d" -At -q -c "select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',false,'round','r', core.record_step_up_for('$T','$OWN','totp','payment.unfreeze'))" >/dev/null 2>&1
    # odd rounds: the approval starts first; even rounds: the freeze starts first
    if [ "$mode" = "direct" ]; then step="update core.hire_claims set state = 'APPROVED' where id = '$claim';"; else step="select core.decide_hire_claim('$T','$DIR','$claim','approve','days match the site log',null);"; fi
    approve() { psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); $step select pg_sleep(0.4); select 'frozen_after=' || frozen from core.payment_freezes where tenant_id='$T'; commit;" 2>&1 | tr '\n' ' '; }
    freeze() { psql -d "$d" -At -q -c "begin; select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',true,'round','r', core.record_step_up_for('$T','$OWN','totp','payment.freeze')); commit;" 2>&1 | tr '\n' ' '; }
    if [ $((i % 2)) = 1 ]; then approve > /tmp/o92a.$$ & sleep 0.15; freeze > /tmp/o92f.$$ & else freeze > /tmp/o92f.$$ & sleep 0.15; approve > /tmp/o92a.$$ & fi
    wait
    a=$(cat /tmp/o92a.$$); state=$(psql -d "$d" -At -q -c "select state from core.hire_claims where id='$claim'")
    frozen=$(psql -d "$d" -At -q -c "select frozen from core.payment_freezes where tenant_id='$T'")
    if echo "$a" | grep -q "payment_frozen"; then
      refd=$((refd+1)); [ "$state" = "SUBMITTED" ] || { echo "round $i: refused but the claim is $state" >&2; viol=$((viol+1)); }
    elif echo "$a" | grep -q "frozen_after=f"; then
      appr=$((appr+1)); [ "$state" = "APPROVED" ] || { echo "round $i: approval reported but the claim is $state" >&2; viol=$((viol+1)); }
    elif echo "$a" | grep -q "frozen_after=t"; then
      viol=$((viol+1)); echo "round $i: the claim was approved in a transaction during which the freeze took effect ($state)" >&2
    else
      echo "round $i: unexpected output: $a" >&2; viol=$((viol+1))
    fi
    [ "$frozen" = "t" ] || { echo "round $i: the freeze did not end up on" >&2; viol=$((viol+1)); }
  done
  rm -f /tmp/o92a.$$ /tmp/o92f.$$
  echo "$viol $appr $refd"
}

# ---- MAIN
for mode in function direct; do
  read -r viol appr refd < <(stress "${PGDATABASE:?run through db/test.sh or set PGDATABASE}" "$mode")
  echo "main ($mode): $ROUNDS rounds, $appr approved before the freeze, $refd refused by the freeze, $viol rule breaks"
  [ "$viol" = "0" ] || fail "the freeze and a hire claim approval were not ordered ($mode)"
  [ "$appr" -ge 1 ] && [ "$refd" -ge 1 ] || fail "the rounds did not cover both orders ($mode: approved first $appr, freeze first $refd)"
done

# ---- CONTROL: same test, lock removed
c="oasward_n92c_$$"; createdb "$c"; trap 'dropdb --force --if-exists "$c" >/dev/null 2>&1' EXIT
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le 74 ] && { psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done
psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
psql -d "$c" -v ON_ERROR_STOP=1 -q <<'SQL' || fail "control setup"
create or replace function core.assert_not_frozen(p_tenant uuid, p_what text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$ begin
  if exists (select 1 from core.payment_freezes where tenant_id = p_tenant and frozen) then raise exception 'payment_frozen: % cannot go ahead', p_what; end if;
end $$;
SQL
# (Through decide_hire_claim the audit chain also orders the two sessions, so the gap only shows on the direct write; the control therefore uses it.)
read -r cviol cappr crefd < <(stress "$c" direct 2>/dev/null)
echo "control (direct): $ROUNDS rounds with the lock removed: $cappr approved, $crefd refused, $cviol rule breaks"
[ "${cviol:-0}" -ge 1 ] || fail "control: with the lock removed the test did not see the gap, so it cannot be trusted"
echo "92 ok: with 074 and the lock, $ROUNDS concurrent freeze/approval rounds, no rule break; without the lock the same test caught $cviol"
