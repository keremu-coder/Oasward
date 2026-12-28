#!/usr/bin/env bash
export PGHOST=/tmp PGUSER=postgres PGPORT=${1:-55433}
G=/home/claude/pr-grants/db/core; S=/home/claude/pr-spend/db/core
TN=$(psql -d lockbase -qAt -c "select v->>'tenant' from t.fx where k='L'"); OWN=$(psql -d lockbase -qAt -c "select v->>'owner' from t.fx where k='L'"); PAY=$(psql -d lockbase -qAt -c "select v->>'pay' from t.fx where k='L'")
now() { date +%s.%N; }
one() { # name  A_sql  A_delay_s  B_file  B_start_delay  [B_slow_s]
  name=$1; asql=$2; bfile=$3; bdelay=$4; bslow=${5:-0}
  db=lk_$name; dropdb --if-exists $db 2>/dev/null; createdb -T lockbase $db
  t0=$(now)
  ( psql -d $db -qAt -v ON_ERROR_STOP=1 -c "begin; select core.use_tenant('$TN'); $asql; commit;" >/tmp/lock/$name.A.out 2>&1; echo "$(now) $?" > /tmp/lock/$name.A.end ) &
  sleep $bdelay
  tb=$(now)
  printf "begin;\nset local lock_timeout='5s';\n\\i %s\nselect pg_sleep(%s);\ncommit;\n" "$bfile" "$bslow" > /tmp/lock/$name.B.sql
  psql -d $db -qAt -v ON_ERROR_STOP=1 -f /tmp/lock/$name.B.sql >/tmp/lock/$name.B.out 2>&1; rcb=$?
  te=$(now); wait
  read ae arc < /tmp/lock/$name.A.end
  printf "%s | A %s (rc=%s) in %.2fs | B %s in %.2fs | %s\n" "$name" "$(echo $(cat /tmp/lock/$name.A.out | grep -o 'ERROR:.*' | head -1 | cut -c1-70) )" "$arc" "$(echo "$ae - $t0" | bc)" "$([ $(grep -c 'ERROR' /tmp/lock/$name.B.out) = 0 ] && echo OK || echo "REFUSED: $(grep -o 'ERROR:.*' /tmp/lock/$name.B.out | head -1 | cut -c1-70)")" "$(echo "$te - $tb" | bc)" ""
  echo "   after: rls=$(psql -d $db -qAt -c "select relrowsecurity from pg_class where oid='core.step_up_spend_ctx'::regclass") public_exec_definer=$(psql -d $db -qAt -c "select count(*) from pg_proc p where p.pronamespace='core'::regnamespace and p.prosecdef and has_function_privilege('public',p.oid,'execute')")"
  dropdb $db
}
FREEZE="select t.freeze('$TN','$OWN',true,'Lock test freeze'); select pg_sleep(%s)"
APPROVE="select core.approve_payment('$TN','$OWN','$PAY','goods verified and invoice matched',null); select pg_sleep(%s)"
f() { printf "$FREEZE" $1; }; ap() { printf "$APPROVE" $1; }
one L1_freeze4s_then_078   "$(f 4)" $S/078_step_up_spend_ctx_rls.sql 1
one L2_freeze9s_then_078   "$(f 9)" $S/078_step_up_spend_ctx_rls.sql 1
one L3_approve9s_then_078  "$(ap 9)" $S/078_step_up_spend_ctx_rls.sql 1
one L4_approve4s_then_077  "$(ap 4)" $G/077_revoke_public_execute.sql 1
one L5_freeze4s_then_077   "$(f 4)" $G/077_revoke_public_execute.sql 1
# reverse: a slow migration transaction (held open 4 s after the change) while the owner freezes / approves
rev() { # name A_sql B_file B_open_s : migration transaction held open; the owner acts 1 s later
  name=$1; asql=$2; bfile=$3; bslow=$4
  db=lk_$name; dropdb --if-exists $db 2>/dev/null; createdb -T lockbase $db
  printf "begin;\nset local lock_timeout='5s';\n\\i %s\nselect pg_sleep(%s);\ncommit;\n" "$bfile" "$bslow" > /tmp/lock/$name.B.sql
  ( psql -d $db -qAt -v ON_ERROR_STOP=1 -f /tmp/lock/$name.B.sql >/tmp/lock/$name.B.out 2>&1 ) &
  sleep 1; ta=$(now)
  psql -d $db -qAt -v ON_ERROR_STOP=1 -c "begin; set local lock_timeout='20s'; select core.use_tenant('$TN'); $asql; commit;" >/tmp/lock/$name.A.out 2>&1; rca=$?; te=$(now); wait
  printf "%s | owner action %s after waiting %.2fs (migration txn held open %ss)\n" "$name" "$([ $rca = 0 ] && echo SUCCEEDED || echo "REFUSED: $(grep -o 'ERROR:.*' /tmp/lock/$name.A.out | head -1 | cut -c1-60)")" "$(echo "$te - $ta" | bc)" "$bslow"
  dropdb $db
}
rev L6_078_open4s_owner_freeze "select t.freeze('$TN','$OWN',true,'Lock test freeze')" $S/078_step_up_spend_ctx_rls.sql 4
rev L7_078_open4s_owner_approve "$(printf "$APPROVE" 0)" $S/078_step_up_spend_ctx_rls.sql 4
rev L8_077_open4s_owner_freeze "select t.freeze('$TN','$OWN',true,'Lock test freeze')" $G/077_revoke_public_execute.sql 4
rev L9_077_open4s_owner_approve "$(printf "$APPROVE" 0)" $G/077_revoke_public_execute.sql 4
