#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Payments under real concurrent sessions on committed data. Money must move exactly once however many requests arrive.
# A: two submissions with different bank references at once. B: two confirmations at once. C: two payment requests for one invoice at once.
# D: one bank callback delivered eight times at once, then applied eight times at once.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }

# The order-to-invoice helper from test 41, kept under another name and committed so separate sessions can use it.
awk '/^create function t.invoice_for/{p=1} p{print} p && /^end \$\$;/{exit}' "$(dirname "$0")/41_bank_callbacks.sql" | sed 's/t\.invoice_for/t.race_invoice_for/' | q -f - >/dev/null

setup=$(q <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('Payment race'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; proc uuid := (a->>'procurement')::uuid;
  fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv uuid; r jsonb; pay uuid;
begin
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Race Supplies Ltd', 'RC-9', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'RACE SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/rb.pdf', sha256('rb'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  for i in 1..4 loop
    inv := t.race_invoice_for(a, s, b, 'R' || i, 10, 580000000, '1012345678');
    if i = 4 then insert into out values ('inv', inv::text); continue; end if;
    r := core.request_payment(tn, dir, inv, 'c'); pay := (r->>'payment')::uuid;
    perform core.approve_payment(tn, own, pay, 'goods verified and invoice matched', 'c');
    perform core.instruct_payment(tn, fin, pay, 'c');
    if i = 3 then perform core.submit_payment_to_bank(tn, sysid, pay, 'RACE-REF-0004', 'c'); end if;
    insert into out values ('pay' || i, pay::text);
  end loop;
  insert into out values ('tn', tn::text), ('sys', sysid::text), ('dir', dir::text), ('aud', aud::text);
  perform core.use_tenant(tn);
end $$;
select k || '=' || v from out;
SQL
)
get() { echo "$setup" | grep "^$1=" | cut -d= -f2; }
T=$(get tn); SYS=$(get sys); DIR=$(get dir); P1=$(get pay1); P2=$(get pay2); P3=$(get pay3); INV=$(get inv)
[ -n "$T" ] && [ -n "$P1" ] && [ -n "$P3" ] || { echo "setup failed: $setup"; exit 1; }
run() { # sql sleep -> output (errors included), inside one transaction so the row lock is held while it sleeps
  psql -At -q -c "begin; select core.use_tenant('$T'); $1 select pg_sleep($2); commit;" 2>&1 | tail -3 | tr '\n' ' '
}

# A: two different bank references for one instructed payment, at the same time. One wins.
run "select core.submit_payment_to_bank('$T','$SYS','$P1','RACE-REF-0001','a');" 1.5 > ${TESTTMP}/oas-pa1.out &
sleep 0.4
run "select core.submit_payment_to_bank('$T','$SYS','$P1','RACE-REF-0002','a');" 0 > ${TESTTMP}/oas-pa2.out &
wait
[ "$(q -c "select state || '|' || bank_reference from core.payments where id = '$P1'")" = "SUBMITTED|RACE-REF-0001" ] || { echo "A: wrong final state"; cat ${TESTTMP}/oas-pa1.out ${TESTTMP}/oas-pa2.out; exit 1; }
grep -q "payment_out_of_order" ${TESTTMP}/oas-pa2.out || { echo "A: the second submission was not refused"; cat ${TESTTMP}/oas-pa2.out; exit 1; }
[ "$(q -c "select count(*) from core.audit_events where tenant_id = '$T' and action = 'payment.submitted' and target_id = '$P1'")" = "1" ] || { echo "A: more than one submission in the audit trail"; exit 1; }
echo "A ok: one submission, one bank reference, loser refused"

# B: submit P2, then two confirmations at once. One wins.
q -c "select core.use_tenant('$T'); select core.submit_payment_to_bank('$T','$SYS','$P2','RACE-REF-0003','b')" >/dev/null
run "select core.confirm_payment('$T','$SYS','$P2',580000000,'1012345678','b');" 1.5 > ${TESTTMP}/oas-pb1.out &
sleep 0.4
run "select core.confirm_payment('$T','$SYS','$P2',580000000,'1012345678','b');" 0 > ${TESTTMP}/oas-pb2.out &
wait
[ "$(q -c "select state from core.payments where id = '$P2'")" = "CONFIRMED" ] || { echo "B: wrong final state"; cat ${TESTTMP}/oas-pb1.out ${TESTTMP}/oas-pb2.out; exit 1; }
grep -q "payment_out_of_order" ${TESTTMP}/oas-pb2.out || { echo "B: the second confirmation was not refused"; cat ${TESTTMP}/oas-pb2.out; exit 1; }
[ "$(q -c "select count(*) from core.audit_events where tenant_id = '$T' and action = 'payment.confirmed' and target_id = '$P2'")" = "1" ] || { echo "B: confirmed more than once"; exit 1; }
echo "B ok: one confirmation, loser refused"

# C: two payment requests for one matched invoice at once. Only one payment may exist.
run "select core.request_payment('$T','$DIR','$INV','c');" 1.5 > ${TESTTMP}/oas-pc1.out &
sleep 0.4
run "select core.request_payment('$T','$DIR','$INV','c');" 0 > ${TESTTMP}/oas-pc2.out &
wait
[ "$(q -c "select count(*) from core.payments where invoice_id = '$INV'")" = "1" ] || { echo "C: expected one payment for the invoice"; cat ${TESTTMP}/oas-pc1.out ${TESTTMP}/oas-pc2.out; exit 1; }
grep -Eqi "error|duplicate|already" ${TESTTMP}/oas-pc2.out || { echo "C: the second request was not refused"; cat ${TESTTMP}/oas-pc2.out; exit 1; }
echo "C ok: one payment for one invoice, second request refused"

# D: the same bank callback arrives eight times at once, then is applied eight times at once.
for i in 1 2 3 4 5 6 7 8; do
  ( q -c "select core.record_bank_callback('race-bank','evt-race-0001','$(printf 'a%.0s' $(seq 1 64))','RACE-REF-0004','completed',580000000)" >/dev/null ) &
done
wait
[ "$(q -c "select count(*) from core.bank_callbacks where provider = 'race-bank' and event_id = 'evt-race-0001'")" = "1" ] || { echo "D: the callback was recorded more than once"; exit 1; }
[ "$(q -c "select duplicate_count from core.bank_callbacks where event_id = 'evt-race-0001'")" = "7" ] || { echo "D: duplicates not counted"; exit 1; }
CB=$(q -c "select id from core.bank_callbacks where event_id = 'evt-race-0001'")
for i in 1 2 3 4 5 6 7 8; do
  ( q -c "select core.use_tenant('$T'); select core.apply_bank_callback('$T','$CB','1012345678')" >/dev/null 2>&1 ) &
done
wait
[ "$(q -c "select state from core.payments where id = '$P3'")" = "CONFIRMED" ] || { echo "D: the payment was not confirmed"; exit 1; }
[ "$(q -c "select count(*) from core.audit_events where tenant_id = '$T' and action = 'payment.confirmed' and target_id = '$P3'")" = "1" ] || { echo "D: confirmed more than once"; exit 1; }
echo "D ok: one record, one confirmation from eight simultaneous deliveries"
