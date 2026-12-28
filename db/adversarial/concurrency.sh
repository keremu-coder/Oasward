#!/usr/bin/env bash
# two (or three) sessions run the same action at the same moment; report how many succeeded
: "${PGDATABASE:?set by run.sh}"
q() { psql -qAt -c "select v->>'$1' from t.fx where k='C'"; }
TN=$(q tenant); declare -A V; for k in owner fin dir sto aud proc sysid inv1 p2 p3 p4 item ia ib ic h1 hold su1; do V[$k]=$(q $k); done
run() { # name sessions sql...   (each session: its own transaction, tenant context, app role)
  name=$1; n=$2; shift 2; rm -f ${TMPDIR:-/tmp}/adv-conc.$name.*
  for i in $(seq 1 $n); do
    sql="${@:$i:1}"; [ $# -eq 1 ] && sql="$1"
    ( psql -qAt -v ON_ERROR_STOP=1 -c "begin; set local role oasward_app; select core.use_tenant('$TN'); select pg_sleep(0.0); $sql; commit;" >${TMPDIR:-/tmp}/adv-conc.$name.$i.out 2>&1; echo $? > ${TMPDIR:-/tmp}/adv-conc.$name.$i.rc ) &
  done; wait
  ok=0; fail=0; msgs=""
  for i in $(seq 1 $n); do rc=$(cat ${TMPDIR:-/tmp}/adv-conc.$name.$i.rc); if [ "$rc" = 0 ]; then ok=$((ok+1)); else fail=$((fail+1)); msgs="$msgs | $(grep -o 'ERROR:.*' ${TMPDIR:-/tmp}/adv-conc.$name.$i.out | head -1 | cut -c1-80)"; fi; done
  echo "$name|sessions=$n|succeeded=$ok|refused=$fail|$msgs"
}
run request_same_invoice 2 "select core.request_payment('$TN','${V[dir]}','${V[inv1]}',null)"
run approve_same_payment 2 "select core.approve_payment('$TN','${V[owner]}','${V[p2]}','goods verified and invoice matched',null)"
run instruct_same_payment 2 "select core.instruct_payment('$TN','${V[fin]}','${V[p3]}',null)"
run bank_submit_same_payment 2 "select core.submit_payment_to_bank('$TN','${V[sysid]}','${V[p4]}','BNK-000777',null,'${V[fin]}')"
run issue_same_request 2 "select core.issue_stock('$TN','${V[sto]}','${V[ic]}',null)"
run issue_two_requests_overdraw 2 "select core.issue_stock('$TN','${V[sto]}','${V[ia]}',null)" "select core.issue_stock('$TN','${V[sto]}','${V[ib]}',null)"
run claim_same_confirmed_day 2 "select core.submit_hire_claim('$TN','${V[fin]}','${V[h1]}',1,'INV-CONC-A',null)" "select core.submit_hire_claim('$TN','${V[fin]}','${V[h1]}',1,'INV-CONC-B',null)"
