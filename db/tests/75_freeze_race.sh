#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# The payment freeze under real concurrent sessions on committed data.
# A: a release already in flight when the owner freezes. The freeze waits for it; that payment has passed the point where Oasward can stop it.
# B: a freeze in flight when a release arrives. The release waits for the freeze, then is refused.
# C: eight releases at once during a freeze. All refused, nothing moves.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }

awk '/^create function t.invoice_for/{p=1} p{print} p && /^end \$\$;/{exit}' "$(dirname "$0")/41_bank_callbacks.sql" | sed 's/t\.invoice_for/t.freeze_race_invoice_for/' | q -f - >/dev/null

setup=$(q <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('Freeze race'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; proc uuid := (a->>'procurement')::uuid;
  fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv uuid; r jsonb; pay uuid;
begin
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Freeze Race Ltd', 'RC-8', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345679', 'FREEZE RACE LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/fr.pdf', sha256('fr'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  for i in 1..3 loop
    inv := t.freeze_race_invoice_for(a, s, b, 'Z' || i, 10, 580000000, '1012345679');
    r := core.request_payment(tn, dir, inv, 'c'); pay := (r->>'payment')::uuid;
    insert into out values ('pay' || i, pay::text);
  end loop;
  insert into out values ('tn', tn::text), ('own', own::text);
end $$;
select k || '=' || v from out;
SQL
)
get() { echo "$setup" | grep "^$1=" | cut -d= -f2; }
T=$(get tn); OWN=$(get own); P1=$(get pay1); P2=$(get pay2); P3=$(get pay3)
[ -n "$T" ] && [ -n "$P1" ] && [ -n "$P3" ] || { echo "setup failed: $setup"; exit 1; }
run() { psql -At -q -c "begin; select core.use_tenant('$T'); $1 select pg_sleep($2); commit;" 2>&1 | tail -8 | tr '\n' ' '; }
approve() { echo "select core.approve_payment('$T','$OWN','$1','goods verified and invoice matched','race');"; }
freeze() { act=$([ "$1" = true ] && echo freeze || echo unfreeze); echo "select core.set_payment_freeze('$T','$OWN',$1,'race test','race', core.record_step_up_for('$T','$OWN','totp','payment.$act'));"; }
state() { q -c "select state from core.payments where id = '$1'"; }
frozen() { q -c "select frozen from core.payment_freezes where tenant_id = '$T'"; }

# A: an approval is in flight (holds its work 1.5 s), the freeze arrives 0.4 s later and must wait for it.
run "$(approve "$P1")" 1.5 > ${TESTTMP}/oas-fa1.out &
sleep 0.4
run "$(freeze true)" 0 > ${TESTTMP}/oas-fa2.out &
wait
[ "$(state "$P1")" = "APPROVED" ] || { echo "A: the in-flight approval should have committed first"; cat ${TESTTMP}/oas-fa1.out ${TESTTMP}/oas-fa2.out; exit 1; }
[ "$(frozen)" = "t" ] || { echo "A: the freeze did not apply after the approval"; cat ${TESTTMP}/oas-fa2.out; exit 1; }
echo "A ok: the release already in flight completed; the freeze then applied"

# B: the freeze is in flight (holds the company lock 1.5 s) when a release arrives 0.4 s later. It waits, then is refused.
q -c "select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',false,'race test','race', core.record_step_up_for('$T','$OWN','totp','payment.unfreeze'));" >/dev/null
run "$(freeze true)" 1.5 > ${TESTTMP}/oas-fb1.out &
sleep 0.4
run "$(approve "$P2")" 0 > ${TESTTMP}/oas-fb2.out &
wait
grep -q "payment_frozen" ${TESTTMP}/oas-fb2.out || { echo "B: the release was not refused after the freeze"; cat ${TESTTMP}/oas-fb2.out; exit 1; }
[ "$(state "$P2")" = "PENDING_APPROVAL" ] || { echo "B: the payment moved while frozen"; exit 1; }
echo "B ok: the release waited for the freeze and was refused"

# C: eight releases at the same time while frozen. Every one is refused and nothing moves.
for i in 1 2 3 4 5 6 7 8; do run "$(approve "$P3")" 0 > ${TESTTMP}/oas-fc$i.out & done
wait
for i in 1 2 3 4 5 6 7 8; do grep -q "payment_frozen" ${TESTTMP}/oas-fc$i.out || { echo "C: attempt $i was not refused"; cat ${TESTTMP}/oas-fc$i.out; exit 1; }; done
[ "$(state "$P3")" = "PENDING_APPROVAL" ] || { echo "C: the payment moved while frozen"; exit 1; }
echo "C ok: eight concurrent releases refused, nothing moved"
