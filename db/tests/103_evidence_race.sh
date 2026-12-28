#!/usr/bin/env bash
# Migration 081 under real concurrent sessions on committed data.
#  C1  the same file for the same subject from two sessions at once  -> exactly one record
#  C2  the same file for two different subjects at once               -> both recorded, exactly one reuse link (neither session may miss the other)
#  C3  one piece of evidence used for two stock counts at once        -> exactly one count
#  C4  a reviewer moves evidence on while the owner replaces it       -> a replaced record never moves after the replacement
# CONTROL: a scratch database where those four protections are removed; the same test must then see a break in each of them.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
ROUNDS=${ROUNDS:-8}

setup() {
  psql -d "$1" -At -q -v ON_ERROR_STOP=1 <<'SQL'
create temp table out(k text, v text);
do $$
declare a jsonb := t.company('EvRace'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; sto uuid := (a->>'storekeeper')::uuid;
  aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid; i int; item uuid; e uuid; o uuid; nw uuid;
begin
  perform core.use_tenant(tn);
  for i in 1..8 loop
    -- C3: accepted evidence for a fresh stock item
    item := core.create_stock_item(tn, sto, 'Race item ' || i, 'bag', 'c');
    e := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'fixture', 's3://e/c3-' || i, sha256(('c3-' || i)::bytea), now(), null, '', 'c');
    perform core.advance_evidence(tn, e, sysid, 'VALIDATED', 'ok', null); perform core.advance_evidence(tn, e, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null); perform core.advance_evidence(tn, e, own, 'ACCEPTED', null, null);
    insert into out values ('item' || i, item::text), ('c3ev' || i, e::text);
    -- C4: an old record in review and a newer replacement
    o := core.submit_evidence(tn, fin, null, 'stock_item', item::text || '-c4', 'physical_measurement', 'fixture', 's3://e/c4o-' || i, sha256(('c4o-' || i)::bytea), now(), null, '', 'c');
    perform core.advance_evidence(tn, o, sysid, 'VALIDATED', 'ok', null);
    nw := core.submit_evidence(tn, sto, null, 'stock_item', item::text || '-c4', 'physical_measurement', 'fixture', 's3://e/c4n-' || i, sha256(('c4n-' || i)::bytea), now(), null, '', 'c');
    insert into out values ('old' || i, o::text), ('new' || i, nw::text);
  end loop;
  insert into out values ('tn', tn::text), ('own', own::text), ('fin', fin::text), ('sto', sto::text), ('aud', aud::text);
end $$;
select k || '=' || v from out;
SQL
}

stress() {  # $1 database -> "c1 c2 c3 c4" = number of broken rounds in each scenario
  local d="$1" so T OWN FIN STO AUD c1=0 c2=0 c3=0 c4=0 i
  so=$(setup "$d") || { echo "setup failed: $so" >&2; return 1; }
  get() { echo "$so" | grep "^$1=" | cut -d= -f2; }
  T=$(get tn); OWN=$(get own); FIN=$(get fin); STO=$(get sto); AUD=$(get aud)
  [ -n "$T" ] && [ -n "$(get new$ROUNDS)" ] || { echo "setup incomplete: $so" >&2; return 1; }
  q() { psql -d "$d" -At -q -c "$1" 2>&1 | tr '\n' ' '; }
  sub() { # tenant, actor, subject, tag, hold seconds
    q "begin; select core.use_tenant('$T'); select core.submit_evidence('$T','$2',null,'delivery','$3','physical_measurement','race','s3://e/r-$4-$$',sha256('shared-$4-$$'::bytea),now(),null,'',null); select pg_sleep($5); commit;"; }
  for i in $(seq 1 "$ROUNDS"); do
    # C1
    sub x "$FIN" "same-$i" "c1-$i" 0.4 >/dev/null & sleep 0.1; sub x "$STO" "same-$i" "c1-$i" 0 >/dev/null & wait
    [ "$(q "select count(*) from core.evidence_objects where tenant_id='$T' and subject_ref='same-$i' and state<>'REJECTED'" | tr -d ' ')" = "1" ] || c1=$((c1+1))
    # C2
    sub x "$FIN" "two-$i-a" "c2-$i" 0.4 >/dev/null & sleep 0.1; sub x "$STO" "two-$i-b" "c2-$i" 0 >/dev/null & wait
    local made links
    made=$(q "select count(*) from core.evidence_objects where tenant_id='$T' and subject_ref in ('two-$i-a','two-$i-b')" | tr -d ' ')
    links=$(q "select count(*) from core.evidence_reuse r join core.evidence_objects e on e.id=r.evidence_id where r.tenant_id='$T' and e.subject_ref in ('two-$i-a','two-$i-b')" | tr -d ' ')
    { [ "$made" = "2" ] && [ "$links" = "1" ]; } || c2=$((c2+1))
    # C3
    local ev item n1 n2
    ev=$(get c3ev$i); item=$(get item$i)
    q "begin; select core.use_tenant('$T'); select core.record_stock_count('$T','$AUD','$item',5,'$ev',null); select pg_sleep(0.4); commit;" >/dev/null & sleep 0.1
    q "begin; select core.use_tenant('$T'); select core.record_stock_count('$T','$STO','$item',5,'$ev',null); commit;" >/dev/null & wait
    [ "$(q "select count(*) from core.stock_counts where tenant_id='$T' and item_id='$item'" | tr -d ' ')" = "1" ] || c3=$((c3+1))
    # C4 (odd rounds: the reviewer is first; even rounds: the owner is first)
    local old nw
    old=$(get old$i); nw=$(get new$i)
    adv() { q "begin; select core.use_tenant('$T'); select core.advance_evidence('$T','$old','$AUD','INDEPENDENTLY_VERIFIED','race',null); select pg_sleep($1); commit;" >/dev/null; }
    sup() { q "begin; select core.use_tenant('$T'); select core.supersede_evidence('$T','$OWN','$old','$nw','replaced during review round $i',null); select pg_sleep($1); commit;" >/dev/null; }
    if [ $((i % 2)) = 1 ]; then adv 0.4 & sleep 0.1; sup 0 & wait; else sup 0.4 & sleep 0.1; adv 0 & wait; fi
    n1=$(q "select count(*) from core.evidence_supersessions where old_id='$old'" | tr -d ' ')
    n2=$(q "select count(*) from core.evidence_custody c where c.evidence_id='$old' and c.action in ('verified','accepted') and c.id > (select min(id) from core.evidence_custody where evidence_id='$old' and detail like 'superseded by%')" | tr -d ' ')
    { [ "$n1" = "1" ] && [ "${n2:-0}" = "0" ]; } || c4=$((c4+1))
  done
  echo "$c1 $c2 $c3 $c4"
}

read -r c1 c2 c3 c4 < <(stress "${PGDATABASE:?run through db/test.sh or set PGDATABASE}")
echo "main: $ROUNDS rounds; broken rounds C1=$c1 C2=$c2 C3=$c3 C4=$c4"
[ "$c1$c2$c3$c4" = "0000" ] || fail "a concurrency invariant broke"

c="oasward_n103c_$$"; createdb "$c"; trap 'dropdb --force --if-exists "$c" >/dev/null 2>&1' EXIT
for f in "$core"/*.sql; do psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; done
psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
adv=$(psql -d "$c" -At -q -c "select pg_get_functiondef('core.advance_evidence(uuid,uuid,uuid,text,text,text)'::regprocedure)")
adv2=$(python3 -c "
import sys,re
s=sys.stdin.read()
n=s.replace(\"  elsif exists (select 1 from evidence_supersessions where old_id = p_evidence) then\n    raise exception 'evidence_superseded: a newer record replaced this one, review the newer one';\n\",'')
print(n)" <<<"$adv")
[ "$adv2" != "$adv" ] || fail "control: could not remove the supersession check"
psql -d "$c" -v ON_ERROR_STOP=1 -q -c "$adv2" >/dev/null
psql -d "$c" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
drop index core.evidence_one_file_per_subject;
alter table core.stock_counts disable trigger evidence_use_stock_count;
create or replace function core.evidence_intake() returns trigger language plpgsql set search_path = core, pg_temp as $$ begin new.captured_at := clock_timestamp(); return new; end $$;
SQL
read -r k1 k2 k3 k4 < <(stress "$c" 2>/dev/null)
echo "control (protections removed): broken rounds C1=$k1 C2=$k2 C3=$k3 C4=$k4"
{ [ "${k1:-0}" -ge 1 ] && [ "${k2:-0}" -ge 1 ] && [ "${k3:-0}" -ge 1 ] && [ "${k4:-0}" -ge 1 ]; } || fail "control: with the protections removed the test did not see a break in every scenario, so it cannot be trusted"
echo "103 ok: $ROUNDS concurrent rounds with no break; without the protections the same test caught C1=$k1 C2=$k2 C3=$k3 C4=$k4"
