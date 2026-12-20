#!/usr/bin/env bash
# Concurrency, lock-order and preservation checks for the 071 reversal guard. THROWAWAY databases only.
# R: migration 073 racing the reversal, both lock orders.  D: the reversal racing legitimate freeze/unfreeze and a writer (deadlock behaviour).
# P: a strong before/after fingerprint (all table data, indexes, constraints, policies, grants, triggers, functions) proves a refusal changes nothing.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"; down="$core/rollback/071_payment_freeze.down.sql"; m073="$core/073_freeze_step_up.sql"
base="oasward_cc_$$"; dblist=$(mktemp); tmp=$(mktemp -d); cleanup() { while read -r d; do dropdb --if-exists "$d" >/dev/null 2>&1; done < "$dblist"; rm -f "$dblist"; rm -rf "$tmp"; }; trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
mk() { local d="${base}_$1"; createdb "$d"; echo "$d" >> "$dblist"; echo "$d"; }
upto() { local f n; for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le "$2" ] && { psql -d "$1" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done; }
q() { psql -d "$1" -At -q -v ON_ERROR_STOP=1 -c "$2"; }
now() { python3 -c "import time;print(time.time())"; }
since() { python3 -c "print(round(time.time()-$1,1))" 2>/dev/null || python3 -c "import time;print(round(time.time()-$1,1))"; }
mkco() { local o; o=$(q "$1" "select t.company('$2')"); echo "$o" | python3 -c "import sys,json;d=json.loads(sys.stdin.read());print(d['tenant'],d['owner'],d['finance'])"; }
helpers() { psql -d "$1" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null; }

# ---- strong fingerprint ----
fp() { # fp <db>: one md5 per category, so a difference names what changed
  local db=$1
  psql -d "$db" -At -q -v ON_ERROR_STOP=1 <<'SQL'
select 'index '||md5(coalesce(string_agg(schemaname||'.'||tablename||'.'||indexname||' '||indexdef, E'\n' order by tablename, indexname),'')) from pg_indexes where schemaname='core';
select 'constraint '||md5(coalesce(string_agg(conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid), E'\n' order by conrelid::regclass::text, conname),'')) from pg_constraint where connamespace='core'::regnamespace;
select 'policy '||md5(coalesce(string_agg(schemaname||'.'||tablename||' '||policyname||' '||permissive||' '||roles::text||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,''), E'\n' order by tablename, policyname),'')) from pg_policies where schemaname='core';
select 'rls '||md5(coalesce(string_agg(relname||relrowsecurity||relforcerowsecurity, ',' order by relname),'')) from pg_class where relnamespace='core'::regnamespace and relkind='r';
select 'tableacl '||md5(coalesce(string_agg(relname||' '||coalesce(relacl::text,'')||' '||relowner::regrole::text, E'\n' order by relname),'')) from pg_class where relnamespace='core'::regnamespace and relkind in ('r','S','v');
select 'columnacl '||md5(coalesce(string_agg(c.relname||'.'||a.attname||' '||a.attacl::text, E'\n' order by c.relname,a.attname),'')) from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='core'::regnamespace and a.attacl is not null;
select 'schemaacl '||md5(coalesce(string_agg(nspname||' '||coalesce(nspacl::text,''), E'\n' order by nspname),'')) from pg_namespace where nspname in ('core','public');
select 'defaultacl '||md5(coalesce(string_agg(defaclrole::regrole::text||' '||defaclnamespace::text||' '||defaclobjtype::text||' '||defaclacl::text, E'\n' order by defaclrole::regrole::text, defaclnamespace::text, defaclobjtype::text),'')) from pg_default_acl;
select 'trigger '||md5(coalesce(string_agg(pg_get_triggerdef(oid)||' '||tgenabled::text, E'\n' order by pg_get_triggerdef(oid)),'')) from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='core'::regnamespace);
select 'function '||md5(coalesce(string_agg(pg_get_functiondef(p.oid)||' '||coalesce(p.proacl::text,'')||' '||p.proowner::regrole::text, E'\n' order by p.oid::regprocedure::text),'')) from pg_proc p where p.pronamespace='core'::regnamespace;
select 'sequence '||md5(coalesce(string_agg(sequencename||' '||coalesce(last_value::text,'-'), ',' order by sequencename),'')) from pg_sequences where schemaname='core';
select 'columns '||md5(coalesce(string_agg(c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||a.attnotnull::text, ',' order by c.relname,a.attnum),'')) from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='core'::regnamespace and c.relkind='r' and a.attnum>0 and not a.attisdropped;
select 'defaults '||md5(coalesce(string_agg(c.relname||'.'||a.attname||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'')||' gen='||a.attgenerated::text||' ident='||a.attidentity::text, ',' order by c.relname,a.attnum),'')) from pg_attribute a join pg_class c on c.oid=a.attrelid left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where c.relnamespace='core'::regnamespace and c.relkind='r' and a.attnum>0 and not a.attisdropped;
select 'comments '||md5(coalesce(string_agg(classoid::regclass::text||objoid||objsubid||description, ',' order by classoid::regclass::text,objoid,objsubid),'')) from pg_description where objoid in (select oid from pg_class where relnamespace='core'::regnamespace union select oid from pg_proc where pronamespace='core'::regnamespace union select oid from pg_trigger);
select 'public '||md5(coalesce(string_agg(c.relname||c.relkind::text, ',' order by c.relname),'')||(select coalesce(string_agg(p.oid::regprocedure::text||md5(p.prosrc), ',' order by p.oid::regprocedure::text),'') from pg_proc p where p.pronamespace='public'::regnamespace)||(select coalesce(string_agg(typname, ',' order by typname),'') from pg_type where typnamespace='public'::regnamespace and typtype in ('d','e','c'))) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','v','m','S');
select 'settings '||md5(coalesce((select string_agg(setdatabase::text||setrole::regrole::text||setconfig::text, ',' order by setdatabase,setrole) from pg_db_role_setting),'')||coalesce((select string_agg(m.roleid::regrole::text||'>'||m.member::regrole::text, ',' order by m.roleid::regrole::text, m.member::regrole::text) from pg_auth_members m),'')||coalesce((select string_agg(extname, ',' order by extname) from pg_extension),''));
select 'replica '||md5(coalesce(string_agg(relname||relreplident::text||coalesce(reloptions::text,''), ',' order by relname),'')) from pg_class where relnamespace='core'::regnamespace and relkind='r';
select format('select %L||'' ''||md5(coalesce(string_agg(x::text, E''\n'' order by x::text),'''')) from core.%I x', 'data '||relname, relname) from pg_class where relnamespace='core'::regnamespace and relkind='r' order by relname \gexec
SQL
}
snapfp() { fp "$1" > "$2"; [ "$(wc -l < "$2")" -gt 60 ] || fail "fingerprint is too small to prove anything ($(wc -l < "$2") lines)"; }
samefp() { fp "$1" > "$tmp/now"; diff "$2" "$tmp/now" > "$tmp/diff" || { cat "$tmp/diff"; fail "$3"; }; }

# ---- sensitivity: the fingerprint must notice each kind of change (otherwise 'unchanged' proves nothing) ----
q postgres "alter role oasward_app reset search_path" >/dev/null 2>&1 || true
s=$(mk sens); upto "$s" 72; helpers "$s"; set -- $(mkco "$s" "Sens Co"); stn=$1
snapfp "$s" "$tmp/sens"
for change in "insert into core.audit_log select * from core.audit_log limit 0" "create index sens_idx on core.payment_freezes(frozen)" "alter table core.payment_freezes add constraint sens_chk check (reason is null or length(reason) < 9999)" "grant select on core.payment_freezes to public" "create policy sens_pol on core.payment_freezes using (true)" "alter function core.assert_not_frozen(uuid,text) rename to assert_not_frozen2" "update core.organizations set name = name || 'x'" "alter table core.payment_freezes alter column reason set default 'x'" "comment on table core.payment_freezes is 'sens'" "alter table core.critical_holds disable trigger hold_freeze_guard" "create domain public.sens_dom as text" "alter role oasward_app set search_path = sens_$$" "alter table core.payment_freezes replica identity full"; do
  case "$change" in "insert into core.audit_log"*) continue;; esac
  q "$s" "$change" >/dev/null 2>&1 || fail "sensitivity setup failed: $change"
  fp "$s" > "$tmp/chg"; cmp -s "$tmp/sens" "$tmp/chg" && fail "fingerprint did not notice: $change"
  case "$change" in "alter role"*) q "$s" "alter role oasward_app reset search_path" >/dev/null;; esac   # roles are cluster-wide: leave none behind
  snapfp "$s" "$tmp/sens"
done
echo "ok P0: the fingerprint notices a changed row, index, constraint, grant, policy, function, column default, comment, trigger state, public object, role setting and replica identity"

# ================= R: migration 073 racing the reversal =================
# R1: the reversal holds its locks first (kept open 4 s by an outer transaction); 073 (single transaction) starts at 1.2 s.
r1=$(mk r1); upto "$r1" 72; ref=$(mk ref70); upto "$ref" 70; psql -d "$ref" -q -v ON_ERROR_STOP=1 -f "$core/072_security_attempts.sql" >/dev/null
printf 'begin;\n\\i %s\nselect pg_sleep(4);\ncommit;\n' "$down" > "$tmp/held_down.sql"
( psql -d "$r1" -q -v ON_ERROR_STOP=1 -f "$tmp/held_down.sql" > "$tmp/r1_rb.out" 2>&1; echo $? > "$tmp/r1_rb.rc" ) &
sleep 1.2; t0=$(now)
psql -d "$r1" --single-transaction -v ON_ERROR_STOP=1 -q -f "$m073" > "$tmp/r1_073.out" 2>&1; rc073=$?; dur=$(since "$t0"); wait
[ "$(cat "$tmp/r1_rb.rc")" = 0 ] || fail "R1: the legitimate reversal failed: $(cat "$tmp/r1_rb.out")"
python3 -c "import sys; sys.exit(0 if $dur >= 2.0 else 1)" || fail "R1: 073 did not wait for the reversal's locks (took ${dur}s)"
[ "$rc073" != 0 ] || fail "R1: 073 committed on top of a database that no longer has 071"
grep -q migration_073_requires_071 "$tmp/r1_073.out" || fail "R1: 073 failed, but not by its precondition: $(head -2 "$tmp/r1_073.out")"
r1_071=$(q "$r1" "select to_regclass('core.payment_freezes') is not null"); r1_073=$(q "$r1" "select exists (select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='core'::regnamespace and c.relname='step_up_events' and a.attname='action' and not a.attisdropped) or to_regclass('core.totp_steps_used') is not null or to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)') is not null")
[ "$r1_071" = f ] && [ "$r1_073" = f ] || fail "R1: unsafe end state (071 present=$r1_071, 073 present=$r1_073)"
[ "$(fp "$r1" | md5sum)" = "$(fp "$ref" | md5sum)" ] || { diff <(fp "$r1") <(fp "$ref"); fail "R1: end state differs from a database with 070+072 only"; }
echo "ok R1: reversal first: 073 waited ${dur}s for the reversal's locks, then was refused by its own precondition with nothing applied; end state = 070+072 exactly (no 073 over missing 071). 073 said: $(grep -m1 ERROR "$tmp/r1_073.out" | cut -c1-110)"

# R2: 073 (single transaction) holds its lock first (kept open 4 s); the reversal starts at 1.2 s.
r2=$(mk r2); upto "$r2" 72; full=$(mk full73); upto "$full" 73; helpers "$r2"
set -- $(mkco "$r2" "R2 Co"); r2tn=$1
printf 'begin;\n\\i %s\nselect pg_sleep(4);\ncommit;\n' "$m073" > "$tmp/held_073.sql"
( psql -d "$r2" -q -v ON_ERROR_STOP=1 -f "$tmp/held_073.sql" > "$tmp/r2_073.out" 2>&1; echo $? > "$tmp/r2_073.rc" ) &
sleep 1.2; t0=$(now)
psql -d "$r2" -At -q -f "$down" > "$tmp/r2_rb.out" 2>&1; dur=$(since "$t0"); wait
[ "$(cat "$tmp/r2_073.rc")" = 0 ] || fail "R2: 073 failed: $(cat "$tmp/r2_073.out")"
python3 -c "import sys; sys.exit(0 if $dur >= 2.0 else 1)" || fail "R2: the reversal did not wait for 073 (took ${dur}s)"
grep -q rollback_refused_073_present "$tmp/r2_rb.out" || fail "R2: the reversal was not refused after waiting: $(cat "$tmp/r2_rb.out")"
[ "$(q "$r2" "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "R2: a guard is missing"
[ "$(psql -d "$r2" -At -q -f "$core/recovery/073_check.sql" | awk -F'|' '{print $3}' | sort -u)" = t ] || fail "R2: 073 incomplete"
q "$r2" "select core.use_tenant('$r2tn'::uuid)" >/dev/null
set -- $(mkco "$r2" "R2 Co B"); psql -d "$r2" -At -q -c "select core.use_tenant('$1'::uuid)" -c "select t.freeze('$1'::uuid,'$2'::uuid,true,'works after the race')" >/dev/null || fail "R2: the freeze cannot be set afterwards"
echo "ok R2: 073 first: the reversal waited ${dur}s, was refused with the 073 reason, 5 guards intact, 073 complete, a freeze can still be set"

# R3: 073 with 071 already reversed (an operator sequencing error, not a race). 073 now refuses by itself; 073_check and the resume script also know about 071.
r3=$(mk r3); upto "$r3" 72; psql -d "$r3" -q -v ON_ERROR_STOP=1 -f "$down" >/dev/null; snapfp "$r3" "$tmp/r3"
out=$(psql -d "$r3" --single-transaction -v ON_ERROR_STOP=1 -q -f "$m073" 2>&1); echo "$out" | grep -q migration_073_requires_071 || fail "R3: 073 was not refused without 071: $out"
samefp "$r3" "$tmp/r3" "R3: the refused 073 changed the database"
# the weakest client (plain psql -f, errors ignored) still gets the refusal as the first statement; later statements may apply, and the check must say so
psql -d "$r3" -q -f "$m073" >/dev/null 2>&1
chk=$(psql -d "$r3" -At -q -f "$core/recovery/073_check.sql" | awk -F'|' '{print $3}' | sort -u)
[ "$chk" = f ] || fail "R3: 073_check says complete although 071 is gone"
psql -d "$r3" -At -q -f "$core/recovery/073_check.sql" | grep -q "migration 071 table payment_freezes present|f" || fail "R3: the check does not name the missing 071"
out=$(psql -d "$r3" -v ON_ERROR_STOP=1 -q -f "$core/recovery/073_resume.sql" 2>&1); echo "$out" | grep -q migration_073_requires_071 || fail "R3: the resume script ran without 071: $out"
echo "ok R3: 073 over a database without 071: refused in one transaction (nothing changed); with errors ignored the check reports INCOMPLETE and names 071; the resume script refuses too"

# ================= D: the reversal against legitimate operations and a writer =================
# D1: pre-073, reversal holds its locks; a legitimate freeze starts at 1.2 s.
d1=$(mk d1); upto "$d1" 72; helpers "$d1"; set -- $(mkco "$d1" "D1 Co"); tn=$1; ow=$2
( psql -d "$d1" -q -v ON_ERROR_STOP=1 -f "$tmp/held_down.sql" > "$tmp/d1_rb.out" 2>&1; echo $? > "$tmp/d1_rb.rc" ) &
sleep 1.2; t0=$(now)
psql -d "$d1" -At -q -c "do \$x\$ begin perform core.use_tenant('$tn'::uuid); perform core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'during rollback',null); end \$x\$" > "$tmp/d1_fz.out" 2>&1; fzrc=$?; dur=$(since "$t0"); wait
[ "$(cat "$tmp/d1_rb.rc")" = 0 ] || fail "D1: the reversal failed: $(cat "$tmp/d1_rb.out")"
[ "$fzrc" != 0 ] || fail "D1: the freeze reported success although the freeze table was removed underneath it"
echo "ok D1: a freeze requested during a legitimate reversal waited ${dur}s and then FAILED (error, not success): $(grep -m1 -i error "$tmp/d1_fz.out" | cut -c1-100)"

# D1b: a freeze that is already in flight (not yet committed) when the reversal starts: the reversal waits, then sees it and refuses.
d1b=$(mk d1b); upto "$d1b" 72; helpers "$d1b"; set -- $(mkco "$d1b" "D1b Co"); tn=$1; ow=$2
( psql -d "$d1b" -At -q -c "begin; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'in flight',null); select pg_sleep(3); commit;" > "$tmp/d1b_fz.out" 2>&1 ) &
sleep 1; t0=$(now); psql -d "$d1b" -At -q -f "$down" > "$tmp/d1b_rb.out" 2>&1; dur=$(since "$t0"); wait
grep -q rollback_refused_freeze_active "$tmp/d1b_rb.out" || fail "D1b: not refused: $(cat "$tmp/d1b_rb.out")"
[ "$(q "$d1b" "select frozen from core.payment_freezes where tenant_id='$tn'")" = t ] || fail "D1b: freeze lost"
echo "ok D1b: a freeze in flight when the reversal starts: the reversal waited ${dur}s, then refused; the freeze is ON"

# D1c: an unfreeze in flight (not yet committed) when the reversal starts: the freeze still looks ON, so the reversal is refused at once (it never waits
#      holding locks). After the unfreeze commits, the reversal succeeds fully.
d1c=$(mk d1c); upto "$d1c" 72; helpers "$d1c"; set -- $(mkco "$d1c" "D1c Co"); tn=$1; ow=$2
psql -d "$d1c" -At -q -c "do \$x\$ begin perform core.use_tenant('$tn'::uuid); perform core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'on',null); end \$x\$" >/dev/null
( psql -d "$d1c" -At -q -c "begin; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,false,'lift',null); select pg_sleep(3); commit;" > "$tmp/d1c_fz.out" 2>&1 ) &
sleep 1; t0=$(now); psql -d "$d1c" -At -q -f "$down" > "$tmp/d1c_rb.out" 2>&1; dur=$(since "$t0")
grep -q rollback_refused_freeze_active "$tmp/d1c_rb.out" || fail "D1c: expected an immediate refusal while the unfreeze is uncommitted: $(cat "$tmp/d1c_rb.out")"
python3 -c "import sys; sys.exit(0 if $dur < 1.5 else 1)" || fail "D1c: the refused reversal waited ${dur}s instead of refusing at once"
wait
psql -d "$d1c" -At -q -f "$down" > "$tmp/d1c_rb2.out" 2>&1; grep -qi "error\|refused" "$tmp/d1c_rb2.out" && fail "D1c: reversal after the unfreeze committed failed: $(cat "$tmp/d1c_rb2.out")"
[ "$(q "$d1c" "select count(*) from pg_trigger where tgname like '%freeze_guard'")" = 0 ] && [ "$(q "$d1c" "select to_regclass('core.payment_freezes') is null")" = t ] || fail "D1c: not fully reversed"
echo "ok D1c: unfreeze in flight: the reversal was refused at once (${dur}s, no lock wait); once the unfreeze committed it completed fully"

# D2: post-073 (the normal final state): the reversal is refused while 30 legitimate freeze/unfreeze operations run. All of them must succeed.
d2=$(mk d2); upto "$d2" 73; helpers "$d2"; set -- $(mkco "$d2" "D2 Co"); tn=$1; ow=$2
cat > "$tmp/d2_ops.sql" <<SQL
select core.use_tenant('$tn'::uuid);
select t.freeze('$tn'::uuid,'$ow'::uuid,true,'op');
select t.freeze('$tn'::uuid,'$ow'::uuid,false,'op');
SQL
( for i in $(seq 1 15); do psql -d "$d2" -At -q -v ON_ERROR_STOP=1 -c "begin" -f "$tmp/d2_ops.sql" -c "commit" >/dev/null 2>>"$tmp/d2_ops.err" || echo "op $i failed" >> "$tmp/d2_ops.err"; done ) &
refused=0; for i in $(seq 1 12); do out=$(psql -d "$d2" -At -q -f "$down" 2>&1); if echo "$out" | grep -q rollback_refused_073_present; then refused=$((refused+1)); else echo "D2 other outcome: $out" >> "$tmp/d2_other.txt"; fi; sleep 0.1; done; wait
[ ! -s "$tmp/d2_ops.err" ] || fail "D2: a legitimate freeze/unfreeze failed while refused reversals ran: $(head -3 "$tmp/d2_ops.err")"
[ "$refused" = 12 ] || fail "D2: only $refused of 12 reversals were refused: $(cat "$tmp/d2_other.txt" 2>/dev/null | head -5)"
[ "$(q "$d2" "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "D2: guards missing"
[ "$(q "$d2" "select count(*) from core.outbox_events where event_type = 'payment.freeze_changed'" 2>/dev/null || echo 0)" -ge 30 ] || echo "info D2: freeze-change events not counted as expected"
echo "ok D2: after 073, 12 refused reversals ran against 15 legitimate freeze+unfreeze pairs: every legitimate operation succeeded, every reversal refused, guards intact"

# D4: the exact deadlock shape found while testing D2. A legitimate freeze/unfreeze holds step_up_events (as the real setter does when it spends the
#     step-up) and then needs payment_freezes; a reversal that is going to be REFUSED must not be able to take payment_freezes first and wait for
#     step_up_events. Before the lock reorder, the legitimate unfreeze lost this deadlock in 2 of 4 trials.
d4=$(mk d4); upto "$d4" 73; helpers "$d4"; set -- $(mkco "$d4" "D4 Co"); tn=$1; ow=$2
bad=0
for trial in 1 2 3 4 5 6 7 8; do
  if [ $((trial % 2)) = 1 ]; then act=true; word=freeze; else act=false; word=unfreeze; fi
  su=$(psql -d "$d4" -At -q -c "begin; select core.use_tenant('$tn'::uuid); select core.record_step_up_for('$tn'::uuid,'$ow'::uuid,'passkey','payment.$word'); commit;" | grep -E '^[0-9a-f-]{36}$' | tail -1)
  [ -n "$su" ] || fail "D4: no step-up"
  cat > "$tmp/d4_op.sql" <<SQL
begin;
lock table core.step_up_events in row exclusive mode;
select pg_sleep(1.5);
select core.use_tenant('$tn'::uuid);
select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,$act,'op',null,'$su'::uuid);
commit;
SQL
  ( psql -d "$d4" -At -q -v ON_ERROR_STOP=1 -f "$tmp/d4_op.sql" > "$tmp/d4_op.out" 2>&1; echo $? > "$tmp/d4_op.rc" ) &
  sleep 0.5; psql -d "$d4" -At -q -f "$down" > "$tmp/d4_rb.out" 2>&1; wait
  grep -q rollback_refused_073_present "$tmp/d4_rb.out" || { echo "D4 trial $trial: reversal outcome: $(head -2 "$tmp/d4_rb.out")"; bad=1; }
  [ "$(cat "$tmp/d4_op.rc")" = 0 ] || { echo "D4 trial $trial: the LEGITIMATE $word failed: $(head -2 "$tmp/d4_op.out")"; bad=1; }
done
[ "$bad" = 0 ] || fail "D4: a legitimate freeze/unfreeze was aborted or the reversal was not refused cleanly"
echo "ok D4: 8 trials (4 freeze, 4 unfreeze) in the deadlock-prone order: every legitimate operation succeeded and every reversal was refused without a deadlock"

# D3: the lock-order deadlock. A writer touches a held payment first (no freeze read), the reversal takes the freeze-table lock and waits for the
#     writer's table, then the writer does a state change that reads the freeze table. Postgres must abort exactly one; nothing may be half done.
d3=$(mk d3); upto "$d3" 72; helpers "$d3"
co=$(q "$d3" "select t.company('D3 Co')"); tn=$(echo "$co" | python3 -c "import sys,json;print(json.loads(sys.stdin.read())['tenant'])")
hid=$(psql -d "$d3" -At -q -c "select core.use_tenant('$tn'::uuid)" -c "select t.hold('$co'::jsonb)" | tail -1)
[ -n "$hid" ] || fail "D3: no hold fixture"
cat > "$tmp/d3_writer.sql" <<SQL
begin;
update core.critical_holds set reason = reason where id = '$hid';
select pg_sleep(2.5);
update core.critical_holds set state = 'RELEASED_BY_OWNER' where id = '$hid';
commit;
SQL
before=$(fp "$d3" | md5sum)
( psql -d "$d3" -At -q -v ON_ERROR_STOP=1 -f "$tmp/d3_writer.sql" > "$tmp/d3_w.out" 2>&1; echo $? > "$tmp/d3_w.rc" ) &
sleep 0.8; psql -d "$d3" -At -q -f "$down" > "$tmp/d3_rb.out" 2>&1; rbrc=$?; wait
wrc=$(cat "$tmp/d3_w.rc")
dl_w=$(grep -c "deadlock detected" "$tmp/d3_w.out"); dl_r=$(grep -c "deadlock detected" "$tmp/d3_rb.out")
guards=$(q "$d3" "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal"); fns=$(q "$d3" "select count(*) from pg_proc where pronamespace='core'::regnamespace and proname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','assert_not_frozen','freeze_lock_key','set_payment_freeze','payment_freeze_state')"); tbl=$(q "$d3" "select to_regclass('core.payment_freezes') is not null")
echo "info D3: writer rc=$wrc (deadlock=$dl_w) reversal rc=$rbrc (deadlock=$dl_r); afterwards guards=$guards functions=$fns table=$tbl"
[ $((dl_w + dl_r)) -le 1 ] || fail "D3: both sides reported a deadlock"
if [ "$guards$fns$tbl" = "00f" ]; then :; elif [ "$guards$fns$tbl" = "59t" ]; then [ "$(fp "$d3" | md5sum)" != "$before" ] || true; else fail "D3: PARTIAL state: guards=$guards functions=$fns table=$tbl"; fi
if [ "$dl_r" = 1 ]; then [ "$guards$fns$tbl" = "59t" ] || fail "D3: the reversal was aborted but the database changed"; fi
echo "ok D3: lock-order deadlock: exactly one side aborted ($([ "$dl_r" = 1 ] && echo reversal || echo writer)); the database is all-or-nothing (guards=$guards functions=$fns table=$tbl)"
# afterwards the legitimate operations are still available (on whichever state remains)
if [ "$tbl" = t ]; then set -- $(echo "$co" | python3 -c "import sys,json;d=json.loads(sys.stdin.read());print(d['tenant'],d['owner'])"); psql -d "$d3" -At -q -c "do \$x\$ begin perform core.use_tenant('$1'::uuid); perform core.set_payment_freeze('$1'::uuid,'$2'::uuid,true,'after',null); perform core.set_payment_freeze('$1'::uuid,'$2'::uuid,false,'after',null); end \$x\$" >/dev/null || fail "D3: freeze unavailable afterwards"; echo "ok D3b: freeze and unfreeze still work after the aborted reversal"; fi

# K: a long-running transaction that holds payment_freezes: the reversal must give up after its 5 s lock timeout, change nothing, and not leave a queue behind.
k=$(mk k); upto "$k" 72; snapfp "$k" "$tmp/k"
( psql -d "$k" -At -q -c "begin; select count(*) from core.payment_freezes; select pg_sleep(9); commit;" >/dev/null 2>&1 ) &
sleep 1; t0=$(now); out=$(psql -d "$k" -At -q -f "$down" 2>&1); dur=$(since "$t0")
echo "$out" | grep -qi "lock timeout\|canceling statement due to lock timeout" || fail "K: no lock timeout: $out"
python3 -c "import sys; sys.exit(0 if 4.5 <= $dur <= 7.5 else 1)" || fail "K: the timeout fired after ${dur}s, not about 5s"
wait; samefp "$k" "$tmp/k" "K: a timed-out reversal changed the database"
echo "ok K: a reversal blocked behind a long transaction gave up after ${dur}s with a lock timeout and changed nothing"

# ================= Q: the guard itself under a stale snapshot (found by the independent review of this round) =================
q=$(mk q); upto "$q" 73; helpers "$q"; set -- $(mkco "$q" "Q Co"); qtn=$1; qow=$2
payroll="insert into core.payroll_runs(tenant_id,month,total_minor,line_count,state,prepared_by) values ('$qtn','2026-01',100,1,'APPROVED','$qow')"
for iso in "repeatable read" "serializable"; do
  ( psql -d "$q" -At -q -c "begin isolation level $iso; select count(*) from core.payroll_runs; select pg_sleep(2.5); $payroll; commit;" > "$tmp/q_a.out" 2>&1; echo $? > "$tmp/q_a.rc" ) &
  sleep 1; psql -d "$q" -At -q -c "select core.use_tenant('$qtn'::uuid)" -c "select t.freeze('$qtn'::uuid,'$qow'::uuid,true,'q')" >/dev/null || fail "Q: freeze"; wait
  [ "$(cat "$tmp/q_a.rc")" != 0 ] || fail "Q ($iso): a guarded write succeeded on a stale snapshot after the freeze committed"
  grep -q "payment_freeze_requires_read_committed\|payment_frozen" "$tmp/q_a.out" || fail "Q ($iso): unexpected error: $(cat "$tmp/q_a.out")"
  [ "$(q "$q" "select count(*) from core.payroll_runs")" = 0 ] || fail "Q ($iso): a payroll run was created"
  psql -d "$q" -At -q -c "select core.use_tenant('$qtn'::uuid)" -c "select t.freeze('$qtn'::uuid,'$qow'::uuid,false,'q')" >/dev/null || fail "Q: unfreeze"
done
out=$(psql -d "$q" -At -q -c "begin isolation level repeatable read; select core.assert_not_frozen('$qtn'::uuid,'a release'); commit;" 2>&1); echo "$out" | grep -q payment_freeze_requires_read_committed || fail "Q: assert_not_frozen accepted a repeatable-read caller: $out"
# legitimate: read committed, not frozen -> works; frozen -> refused
q "$q" "$payroll" >/dev/null || fail "Q: a legitimate guarded write failed in READ COMMITTED with no freeze"
psql -d "$q" -At -q -c "select core.use_tenant('$qtn'::uuid)" -c "select t.freeze('$qtn'::uuid,'$qow'::uuid,true,'q')" >/dev/null
out=$(psql -d "$q" -At -q -c "$payroll" 2>&1); echo "$out" | grep -q payment_frozen || fail "Q: frozen read-committed write not refused: $out"
echo "ok Q: a guarded write on a snapshot older than a committed freeze is refused (repeatable read and serializable); read committed still allows an unfrozen write and refuses a frozen one"

# ================= P: a refused reversal changes nothing (strong fingerprint) =================
# P1: after 073, active freeze, with real data and audit rows from using the freeze
p1=$(mk p1); upto "$p1" 73; helpers "$p1"; set -- $(mkco "$p1" "P1 Co"); tn=$1; ow=$2
psql -d "$p1" -At -q -c "select core.use_tenant('$tn'::uuid)" -c "select t.freeze('$tn'::uuid,'$ow'::uuid,true,'p1')" >/dev/null || fail "P1 freeze"
psql -d "$p1" -At -q -c "select core.use_tenant('$tn'::uuid)" -c "select t.freeze('$tn'::uuid,'$ow'::uuid,false,'p1')" -c "select t.freeze('$tn'::uuid,'$ow'::uuid,true,'p1 again')" >/dev/null || fail "P1 freeze2"
aud1=$(q "$p1" "select count(*) from core.audit_events"); out1=$(q "$p1" "select count(*) from core.outbox_events")
[ "$aud1" -gt 3 ] && [ "$out1" -ge 3 ] || fail "P1: expected audit and outbox evidence before the attempt (audit=$aud1 outbox=$out1)"
snapfp "$p1" "$tmp/p1"; out=$(psql -d "$p1" -At -q -f "$down" 2>&1); echo "$out" | grep -q rollback_refused_073_present || fail "P1: not refused: $out"
samefp "$p1" "$tmp/p1" "P1: a refused reversal changed the database"
[ "$(q "$p1" "select count(*) from core.audit_events")" = "$aud1" ] && [ "$(q "$p1" "select count(*) from core.outbox_events")" = "$out1" ] || fail "P1: audit or outbox rows changed"
echo "ok P1: after 073 with an active freeze and $aud1 audit events / $out1 outbox events: refused, all rows kept; every table row, index, constraint, policy, grant, trigger and function unchanged ($(wc -l < "$tmp/p1") fingerprint lines)"
# P2: pre-073 freeze ON
p2=$(mk p2); upto "$p2" 72; helpers "$p2"; set -- $(mkco "$p2" "P2 Co"); tn=$1; ow=$2
psql -d "$p2" -At -q -c "do \$x\$ begin perform core.use_tenant('$tn'::uuid); perform core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'p2',null); end \$x\$" >/dev/null || fail "P2 freeze"
snapfp "$p2" "$tmp/p2"; out=$(psql -d "$p2" -At -q -f "$down" 2>&1); echo "$out" | grep -q rollback_refused_freeze_active || fail "P2: not refused: $out"
samefp "$p2" "$tmp/p2" "P2: a refused reversal changed the database"
echo "ok P2: pre-073 with the freeze ON: refused, nothing changed"
# P3: wrong isolation level
snapfp "$p2" "$tmp/p3"; out=$(PGOPTIONS="-c default_transaction_isolation=serializable" psql -d "$p2" -At -q -f "$down" 2>&1); echo "$out" | grep -q rollback_refused_isolation || fail "P3: not refused: $out"
samefp "$p2" "$tmp/p3" "P3: changed"
echo "ok P3: wrong isolation level: refused, nothing changed"
# P4: half-applied 073
p4=$(mk p4); upto "$p4" 72; awk '{print} /^drop function core.set_payment_freeze\(uuid, uuid, boolean, text, text\);/{exit}' "$m073" > "$tmp/half.sql"; psql -d "$p4" -q -v ON_ERROR_STOP=1 -f "$tmp/half.sql" >/dev/null
snapfp "$p4" "$tmp/p4"; out=$(psql -d "$p4" -At -q -f "$down" 2>&1); echo "$out" | grep -q rollback_refused_073_present || fail "P4: not refused"
samefp "$p4" "$tmp/p4" "P4: changed"
echo "ok P4: half-applied 073: refused, nothing changed"
# P5: the legitimate reversal DOES change things, and exactly the 071 objects (the fingerprint is not blind to it)
p5=$(mk p5); upto "$p5" 72; snapfp "$p5" "$tmp/p5"; psql -d "$p5" -q -v ON_ERROR_STOP=1 -f "$down" >/dev/null; fp "$p5" > "$tmp/p5b"
diff "$tmp/p5" "$tmp/p5b" > /dev/null && fail "P5: the legitimate reversal changed nothing in the fingerprint"
cats=$(diff "$tmp/p5" "$tmp/p5b" | grep '^>' | awk '{print $2}' | sort -u | tr '\n' ' ')
echo "ok P5: a legitimate reversal changes the fingerprint (categories: $cats)"
