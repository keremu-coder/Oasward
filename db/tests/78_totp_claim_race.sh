#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Migration 073: forty simultaneous claims of the same six-number time-step, from forty separate database connections (standing in for
# separate application instances), produce exactly one winner. Also: forty simultaneous uses of one freeze step-up change the freeze once.
set -euo pipefail
q() { psql -At -q -v ON_ERROR_STOP=1 "$@"; }
ref=$(python3 -c "import secrets;print(secrets.token_hex(16))")
rm -f ${TESTTMP}/oas-claim.*
for i in $(seq 1 40); do ( q -c "select core.claim_totp_step('$ref', 5000000)" > ${TESTTMP}/oas-claim.$i 2>&1 ) & done
wait
wins=$(cat ${TESTTMP}/oas-claim.* | grep -c '^t$' || true)
[ "$wins" = "1" ] || { echo "expected exactly one winner, got $wins"; cat ${TESTTMP}/oas-claim.* | sort | uniq -c; exit 1; }
echo "claim race ok: one winner among 40 connections"

# one step-up, forty simultaneous freezes: one succeeds, the others are refused
c=$(q -c "select t.company('Claimrace2')")
T=$(echo "$c" | python3 -c "import sys,json;print(json.loads(sys.stdin.read())['tenant'])")
OWN=$(echo "$c" | python3 -c "import sys,json;print(json.loads(sys.stdin.read())['owner'])")
S=$(q -c "select core.use_tenant('$T'); select core.record_step_up_for('$T','$OWN','totp','payment.freeze');" | tail -1)
rm -f ${TESTTMP}/oas-su.*
for i in $(seq 1 40); do ( q -c "select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',true,'race','r','$S')" > ${TESTTMP}/oas-su.$i 2>&1 || true ) & done
wait
okc=$(cat ${TESTTMP}/oas-su.* | grep -c 'frozen' || true)
[ "$okc" = "1" ] || { echo "expected one success, got $okc"; cat ${TESTTMP}/oas-su.* | sort | uniq -c | head; exit 1; }
n=$(q -c "select count(*) from core.audit_events where tenant_id = '$T' and action = 'payment.freeze'")
[ "$n" = "1" ] || { echo "expected one audit row, got $n"; exit 1; }
echo "step-up race ok: one step-up changed the freeze once"
