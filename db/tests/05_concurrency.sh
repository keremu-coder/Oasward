#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Real concurrent sessions against committed data: one hold decided at the same moment twice, and many writers on one audit chain.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }

ids=$(q -c "select t.company('Theta')::text")
T=$(echo "$ids" | python3 -c 'import json,sys; print(json.load(sys.stdin)["tenant"])')
OWN=$(echo "$ids" | python3 -c 'import json,sys; print(json.load(sys.stdin)["owner"])')
FIN=$(echo "$ids" | python3 -c 'import json,sys; print(json.load(sys.stdin)["finance"])')
step() { q -c "select core.use_tenant('$T'); select core.record_step_up('$T','$OWN','passkey')" | tail -1; }
newhold() { q -c "select core.use_tenant('$T'); select core.create_hold('$T','$FIN',null,'invoice','$1',50000000,'NGN','critical','Concurrency test hold',array[]::text[],null)" | tail -1; }
decide() { # hold key decision stepup sleep -> prints result or error text
  psql -At -q -c "begin; select core.use_tenant('$T'); select core.release_hold('$T','$1','$OWN','$3','Concurrent decision test reason','$4','$2',false,null); select pg_sleep($5); commit;" 2>&1 | tail -3 | tr '\n' ' '
}

# A: two different keys decide one hold at the same time. Exactly one may win.
H=$(newhold A1); S1=$(step); S2=$(step)
decide "$H" key-a-0001 release "$S1" 1.5 > ${TESTTMP}/oas-a1.out &
sleep 0.4
decide "$H" key-a-0002 reject "$S2" 0 > ${TESTTMP}/oas-a2.out &
wait
won=$(q -c "select count(*) from core.hold_decisions where hold_id = '$H'")
[ "$won" = "1" ] || { echo "A: expected exactly one decision, got $won"; cat ${TESTTMP}/oas-a1.out ${TESTTMP}/oas-a2.out; exit 1; }
grep -q "hold_not_open" ${TESTTMP}/oas-a2.out || { echo "A: the second decision was not refused as hold_not_open"; cat ${TESTTMP}/oas-a2.out; exit 1; }
state=$(q -c "select state from core.critical_holds where id = '$H'")
[ "$state" = "RELEASED_BY_OWNER" ] || { echo "A: wrong final state $state"; exit 1; }
[ "$(q -c "select count(*) from core.audit_events where target_id = '$H' and action like 'hold.%' and action <> 'hold.created'")" = "1" ] || { echo "A: more than one decision audit event"; exit 1; }
[ "$(q -c "select count(*) from core.step_up_events where consumed_at is not null and tenant_id='$T'")" = "1" ] || { echo "A: the losing request used up its authentication"; exit 1; }
echo "A ok: one winner, loser refused, one audit event"

# B: the same key twice at once. The second is recognised as a retry.
H=$(newhold B1); S1=$(step)
decide "$H" key-b-0001 release "$S1" 1.5 > ${TESTTMP}/oas-b1.out &
sleep 0.4
decide "$H" key-b-0001 release "$S1" 0 > ${TESTTMP}/oas-b2.out &
wait
[ "$(q -c "select count(*) from core.hold_decisions where hold_id = '$H'")" = "1" ] || { echo "B: more than one decision"; exit 1; }
grep -q '"replayed": true' ${TESTTMP}/oas-b2.out || grep -q '"replayed":true' ${TESTTMP}/oas-b2.out || { echo "B: retry not recognised"; cat ${TESTTMP}/oas-b2.out; exit 1; }
echo "B ok: concurrent retry recognised"

# C: eight sessions write to one tenant's audit chain at once. The chain must stay in one unbroken line.
before=$(q -c "select count(*) from core.audit_events where tenant_id = '$T'")
for i in 1 2 3 4 5 6 7 8; do
  ( for j in 1 2 3 4 5; do newhold "C$i-$j" >/dev/null; done ) &
done
wait
after=$(q -c "select count(*) from core.audit_events where tenant_id = '$T'")
[ "$((after - before))" = "40" ] || { echo "C: expected 40 new audit events, got $((after - before))"; exit 1; }
[ "$(q -c "select coalesce(core.verify_audit_chain('$T')::text, 'intact')")" = "intact" ] || { echo "C: audit chain broke under concurrency"; exit 1; }
[ "$(q -c "select max(seq) - min(seq) + 1 - count(*) from core.audit_events where tenant_id = '$T'")" = "0" ] || { echo "C: gaps in the audit sequence"; exit 1; }
echo "C ok: 40 concurrent audit writes, one unbroken chain"
