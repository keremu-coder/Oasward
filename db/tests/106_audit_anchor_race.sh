#!/usr/bin/env bash
# Migration 082 under real concurrent sessions on committed data.
#  D1  two sessions anchor at the same moment while a third keeps writing   -> one anchor per event and kind, every anchor matches its event, chain still verifies
#  D2  a session is killed in the middle of anchoring                       -> no half anchor; the retry works and is idempotent
#  D3  the owner's receipt and the automatic anchor at the same time        -> both kinds recorded
# CONTROL: a scratch database where the lock and the unique key are removed; the same test must then see duplicate anchors.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
ROUNDS=${ROUNDS:-8}

setup() {
  psql -d "$1" -At -q -v ON_ERROR_STOP=1 <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('AnchorRace'); tn uuid := (a->>'tenant')::uuid;
begin
  perform core.use_tenant(tn);
  for i in 1..5 loop perform core.log(tn, (a->>'owner')::uuid, 'test.event', 'thing', 'seed-' || i, '{}'::jsonb, null); end loop;
  insert into out values ('tn', tn::text), ('own', a->>'owner'), ('aud', a->>'auditor');
end $$;
select k || '=' || v from out;
SQL
}

stress() {  # $1 database -> "d1 d2 d3" = number of broken rounds
  local d="$1" so T OWN AUD d1=0 d2=0 d3=0 i
  so=$(setup "$d") || { echo "setup failed: $so" >&2; return 1; }
  get() { echo "$so" | grep "^$1=" | cut -d= -f2; }
  T=$(get tn); OWN=$(get own); AUD=$(get aud)
  [ -n "$T" ] && [ -n "$AUD" ] || { echo "setup incomplete: $so" >&2; return 1; }
  q() { psql -d "$d" -At -q -c "$1" 2>&1 | tr '\n' ' '; }
  anchor() { q "begin; select core.use_tenant('$T'); select count(*) from core.record_audit_anchor('$T','$1','$2',null,null); select pg_sleep($3); commit;"; }
  writer() { q "begin; select core.use_tenant('$T'); select core.log('$T','$OWN','test.event','thing','w-$1-$2','{}'::jsonb,null); select pg_sleep($3); commit;"; }
  for i in $(seq 1 "$ROUNDS"); do
    # D1
    anchor "$AUD" automatic 0.4 >/dev/null & sleep 0.1; anchor "$AUD" automatic 0 >/dev/null & writer $i a 0 >/dev/null & wait
    local dup bad
    dup=$(q "select count(*) from (select seq from core.audit_anchors where tenant_id='$T' and kind='automatic' group by seq having count(*)>1) x" | tr -d ' ')
    bad=$(q "select count(*) from core.audit_anchors a join core.audit_events e on e.tenant_id=a.tenant_id and e.seq=a.seq where a.tenant_id='$T' and e.hash<>a.hash" | tr -d ' ')
    { [ "$dup" = "0" ] && [ "$bad" = "0" ] && [ "$(q "select core.verify_audit_chain('$T') is null" | tr -d ' ')" = "t" ]; } || d1=$((d1+1))
    # D2: kill the session while it holds the open anchoring transaction
    local before after pid
    writer $i b 0 >/dev/null
    before=$(q "select count(*) from core.audit_anchors where tenant_id='$T'" | tr -d ' ')
    ( psql -d "$d" -At -q -c "set application_name='anchor_kill_$$'; begin; select core.use_tenant('$T'); select count(*) from core.record_audit_anchor('$T','$AUD','automatic',null,null); select pg_sleep(5); commit;" >/dev/null 2>&1 ) & 
    sleep 0.7
    q "select pg_terminate_backend(pid) from pg_stat_activity where application_name='anchor_kill_$$'" >/dev/null; wait
    after=$(q "select count(*) from core.audit_anchors where tenant_id='$T'" | tr -d ' ')
    anchor "$AUD" automatic 0 >/dev/null; anchor "$AUD" automatic 0 >/dev/null
    local final; final=$(q "select count(*) from core.audit_anchors where tenant_id='$T'" | tr -d ' ')
    { [ "$after" = "$before" ] && [ "$final" = "$((before+1))" ]; } || d2=$((d2+1))
    # D3
    writer $i c 0 >/dev/null
    anchor "$AUD" automatic 0.4 >/dev/null & sleep 0.1; anchor "$OWN" owner_receipt 0 >/dev/null & wait
    local head; head=$(q "select max(seq) from core.audit_events where tenant_id='$T'" | tr -d ' ')
    [ "$(q "select count(distinct kind) from core.audit_anchors where tenant_id='$T' and seq=$head" | tr -d ' ')" = "2" ] || d3=$((d3+1))
  done
  echo "$d1 $d2 $d3"
}

read -r d1 d2 d3 < <(stress "${PGDATABASE:?run through db/test.sh or set PGDATABASE}")
echo "main: $ROUNDS rounds; broken rounds D1=$d1 D2=$d2 D3=$d3"
[ "$d1$d2$d3" = "000" ] || fail "a concurrency invariant broke"

c="oasward_n106c_$$"; createdb "$c"; trap 'dropdb --force --if-exists "$c" >/dev/null 2>&1' EXIT
for f in "$core"/*.sql; do psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; done
psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
fn=$(psql -d "$c" -At -q -c "select pg_get_functiondef('core.record_audit_anchor(uuid,uuid,text,text,text)'::regprocedure)")
fn2=$(python3 -c "
import sys
s=sys.stdin.read()
n=s.replace('perform pg_advisory_xact_lock(hashtextextended(p_tenant::text, 42));','')
n=n.replace('  insert into audit_anchors (tenant_id','  perform pg_sleep(0.4);\n  insert into audit_anchors (tenant_id',1)
print(n)" <<<"$fn")
[ "$fn2" != "$fn" ] || fail "control: could not edit the function"
psql -d "$c" -v ON_ERROR_STOP=1 -q -c "$fn2" >/dev/null
psql -d "$c" -v ON_ERROR_STOP=1 -q -c "alter table core.audit_anchors drop constraint audit_anchors_tenant_id_seq_kind_key" >/dev/null
read -r k1 k2 k3 < <(stress "$c" 2>/dev/null)
echo "control (lock and unique key removed): broken rounds D1=$k1 D2=$k2 D3=$k3"
[ "${k1:-0}" -ge 1 ] || fail "control: without the lock and key the test did not see duplicate anchors, so it cannot be trusted"
echo "106 ok: $ROUNDS concurrent rounds with no break; without the protections the same test caught D1=$k1"
