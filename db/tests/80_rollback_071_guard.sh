#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Regression test for the HIGH finding: the 071 reversal must refuse once 073 is present (or a freeze is ON), before dropping anything,
# and must leave payment-freeze enforcement intact. Throwaway databases only.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"; down="$core/rollback/071_payment_freeze.down.sql"
base="oasward_rb_$$"; dblist=$(mktemp); cleanup() { while read -r d; do dropdb --if-exists "$d" >/dev/null 2>&1; done < "$dblist"; rm -f "$dblist"; }; trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
mk() { local d="${base}_$1"; createdb "$d"; echo "$d" >> "$dblist"; echo "$d"; }
upto() { local f n; for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le "$2" ] && { psql -d "$1" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done; }
q() { psql -d "$1" -At -q -v ON_ERROR_STOP=1 -c "$2"; }
inv() { psql -d "$1" -At -q -v ON_ERROR_STOP=1 <<'SQL'
select 'rel '||c.relname||' '||c.relkind::text||' rls='||c.relrowsecurity from pg_class c where c.relnamespace='core'::regnamespace and c.relkind in ('r','S','i')
union all select 'trg '||tgrelid::regclass::text||' '||tgname||' '||tgenabled::text from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='core'::regnamespace)
union all select 'fn '||p.oid::regprocedure::text||' '||md5(p.prosrc)||' '||coalesce(p.proacl::text,'') from pg_proc p where p.pronamespace='core'::regnamespace
union all select 'col '||c.relname||'.'||a.attname from pg_attribute a join pg_class c on c.oid=a.attrelid where c.relnamespace='core'::regnamespace and a.attnum>0 and not a.attisdropped and c.relkind='r'
order by 1;
SQL
}
unchanged() { [ "$(inv "$1" | wc -l)" -gt 200 ] || fail "inventory too small to prove anything"; [ "$(inv "$1" | md5sum)" = "$(cat "$2")" ] || fail "$3"; }
snap() { inv "$1" | md5sum > "$2"; }
run_down() { psql -d "$1" -At -q -f "$down" 2>&1; }       # NOTE: no ON_ERROR_STOP and no explicit transaction: the worst-case client
enforced() { # enforced <db> <tenant>: the freeze still blocks, and all guards remain
  local out; out=$(psql -d "$1" -At -q -c "select core.use_tenant('$2'::uuid)" -c "select core.assert_not_frozen('$2'::uuid,'a release')" 2>&1)
  echo "$out" | grep -q payment_frozen || fail "freeze no longer enforced: $out"
  [ "$(q "$1" "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "a freeze guard trigger is missing"
  [ "$(q "$1" "select frozen from core.payment_freezes where tenant_id='$2'")" = t ] || fail "the freeze row changed"
}
mkco() { local o; o=$(q "$1" "select t.company('$2')"); echo "$o" | python3 -c "import sys,json;d=json.loads(sys.stdin.read());print(d['tenant'],d['owner'])"; }

# A. after 073, with an ACTIVE freeze: refused, nothing dropped, enforcement intact
a=$(mk a); upto "$a" 73; psql -d "$a" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null
set -- $(mkco "$a" "Rollback Co"); tn=$1; ow=$2
q "$a" "select core.use_tenant('$tn'::uuid)" >/dev/null; psql -d "$a" -At -q -c "select core.use_tenant('$tn'::uuid)" -c "select t.freeze('$tn'::uuid,'$ow'::uuid,true,'active freeze')" >/dev/null || fail "could not freeze"
enforced "$a" "$tn"; snap "$a" ${TESTTMP}/rb_a
out=$(run_down "$a"); echo "$out" | grep -q rollback_refused_073_present || fail "A: not refused with the 073 reason: $out"
unchanged "$a" ${TESTTMP}/rb_a "A: the refused rollback changed the database"; enforced "$a" "$tn"
echo "ok A: after 073 with an active freeze the rollback is refused, nothing dropped, freeze still enforced"

# B. after 073, no freeze on: still refused (the 073 guard does not depend on a freeze being on)
b=$(mk b); upto "$b" 73; snap "$b" ${TESTTMP}/rb_b
out=$(run_down "$b"); echo "$out" | grep -q rollback_refused_073_present || fail "B: not refused: $out"
unchanged "$b" ${TESTTMP}/rb_b "B: database changed"
echo "ok B: after 073 without a freeze it is also refused"

# C. each single 073 object on its own is enough to refuse (partial 073)
objs=( "alter table core.step_up_events add column action text" "create table core.totp_steps_used(x int)" "create function core.claim_totp_step(text,bigint) returns boolean language sql as 'select true'" "create function core.record_step_up_for(uuid,uuid,text,text) returns uuid language sql as 'select null::uuid'" "create function core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid) returns jsonb language sql as 'select null::jsonb'" "create function core.step_up_action_guard() returns trigger language plpgsql as 'begin return new; end'" )
i=0; for sql in "${objs[@]}"; do i=$((i+1)); c=$(mk c$i); upto "$c" 71; q "$c" "$sql" >/dev/null || fail "setup C$i"; snap "$c" ${TESTTMP}/rb_c
  out=$(run_down "$c"); echo "$out" | grep -q rollback_refused_073_present || fail "C$i not refused for: $sql -> $out"; unchanged "$c" ${TESTTMP}/rb_c "C$i changed the database"; done
c=$(mk ctrg); upto "$c" 72; q "$c" "create function core.step_up_action_guard() returns trigger language plpgsql as 'begin return new; end'" >/dev/null; q "$c" "create trigger step_up_action_guard before update on core.step_up_events for each row execute function core.step_up_action_guard()" >/dev/null; snap "$c" ${TESTTMP}/rb_c
out=$(run_down "$c"); echo "$out" | grep -q rollback_refused_073_present || fail "C trigger-only not refused: $out"; unchanged "$c" ${TESTTMP}/rb_c "C trigger-only changed"
echo "ok C: any single 073 object (6 alone, plus the trigger) refuses the rollback with nothing dropped"

# D. a manipulated or missing migration-history record cannot get round it (the guard reads the catalogs)
d=$(mk d); upto "$d" 73; q "$d" "create table public.schema_migrations(version text); insert into public.schema_migrations values ('071_payment_freeze')" >/dev/null; snap "$d" ${TESTTMP}/rb_d
out=$(run_down "$d"); echo "$out" | grep -q rollback_refused_073_present || fail "D: a history table with no 073 row got round the guard"; unchanged "$d" ${TESTTMP}/rb_d "D changed"
echo "ok D: a history record that omits 073 does not get round the guard"

# E. the half-applied worst point (old setter dropped, new one missing) is still refused
e=$(mk e); upto "$e" 72; awk '{print} /^drop function core.set_payment_freeze\(uuid, uuid, boolean, text, text\);/{exit}' "$core/073_freeze_step_up.sql" > ${TESTTMP}/rb_half.sql
psql -d "$e" -q -v ON_ERROR_STOP=1 -f ${TESTTMP}/rb_half.sql >/dev/null; snap "$e" ${TESTTMP}/rb_e
out=$(run_down "$e"); echo "$out" | grep -q rollback_refused_073_present || fail "E: half-applied 073 not refused: $out"; unchanged "$e" ${TESTTMP}/rb_e "E changed"
echo "ok E: a half-applied 073 is refused"

# F. before 073 but with a freeze ON: refused, enforcement intact (dropping the table would unfreeze the company)
f=$(mk f); upto "$f" 72; psql -d "$f" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null
set -- $(mkco "$f" "Pre073 Co"); tn=$1; ow=$2
psql -d "$f" -At -q -c "do \$x\$ begin perform core.use_tenant('$tn'::uuid); perform core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'on',null); end \$x\$" >/dev/null || fail "F: could not freeze with the 071 setter"
snap "$f" ${TESTTMP}/rb_f; out=$(run_down "$f"); echo "$out" | grep -q rollback_refused_freeze_active || fail "F: not refused: $out"; unchanged "$f" ${TESTTMP}/rb_f "F changed"; enforced "$f" "$tn"
echo "ok F: with a freeze ON and no 073 the rollback is refused and the freeze still holds"
# F2. after lifting it, the rollback goes through
psql -d "$f" -At -q -c "do \$x\$ begin perform core.use_tenant('$tn'::uuid); perform core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,false,'lift',null); end \$x\$" >/dev/null || fail "F2: could not lift"
out=$(run_down "$f"); echo "$out" | grep -q "rollback_refused" && fail "F2: refused after the freeze was lifted: $out"
[ "$(q "$f" "select count(*) from pg_trigger where tgname like '%freeze%'")" = 0 ] && [ "$(q "$f" "select to_regclass('core.payment_freezes') is null")" = t ] && [ "$(q "$f" "select count(*) from pg_proc where pronamespace='core'::regnamespace and proname like '%freeze%'")" = 0 ] || fail "F2: freeze objects remain"
echo "ok F2: after lifting the freeze (no 073) the rollback succeeds"

# G. legitimate rollback before 073 (071 and 072 only, no freeze row or an unfrozen one)
g=$(mk g); upto "$g" 72; h=$(mk h); upto "$h" 70; psql -d "$h" -q -v ON_ERROR_STOP=1 -f "$core/072_security_attempts.sql" >/dev/null
out=$(run_down "$g"); echo "$out" | grep -qi "rollback_refused\|error" && fail "G: legitimate rollback refused or failed: $out"
[ "$(inv "$g" | md5sum)" = "$(inv "$h" | md5sum)" ] || fail "G: not identical to a database that never had 071"
out=$(run_down "$g"); echo "$out" | grep -qi "rollback_refused\|error" && fail "G: second run failed: $out"
echo "ok G: before 073 the rollback works, equals a database without 071, and can be repeated"

# H. two rollbacks at the same time on a legitimate database: no error, same end state
k=$(mk k); upto "$k" 72
( run_down "$k" > ${TESTTMP}/rb_h1 ) & ( run_down "$k" > ${TESTTMP}/rb_h2 ) & wait
grep -qi "rollback_refused\|error" ${TESTTMP}/rb_h1 ${TESTTMP}/rb_h2 && fail "H: concurrent rollbacks errored: $(cat ${TESTTMP}/rb_h1 ${TESTTMP}/rb_h2)"
[ "$(inv "$k" | md5sum)" = "$(inv "$h" | md5sum)" ] || fail "H: end state differs"
echo "ok H: two simultaneous rollbacks end in the same correct state"

# I. REVIEW FINDING: a freeze committed while the rollback waits for its lock must not be missed (stale snapshot under REPEATABLE READ).
for iso in "repeatable read" "serializable" "read committed"; do
  i=$(mk "i${iso// /}"); upto "$i" 72; psql -d "$i" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null
  set -- $(mkco "$i" "Race Co"); tn=$1; ow=$2
  ( psql -d "$i" -At -q -c "begin; select core.use_tenant('$tn'::uuid); select core.set_payment_freeze('$tn'::uuid,'$ow'::uuid,true,'race',null); select pg_sleep(4); commit;" >/dev/null ) &
  sleep 1.5
  out=$(PGOPTIONS="-c default_transaction_isolation=${iso// /\\ }" run_down "$i"); wait
  if [ "$iso" = "read committed" ]; then echo "$out" | grep -q rollback_refused_freeze_active || fail "I ($iso): not refused after waiting for the freeze: $out"
  else echo "$out" | grep -q rollback_refused_isolation || fail "I ($iso): not refused for isolation: $out"; fi
  [ "$(q "$i" "select frozen from core.payment_freezes where tenant_id='$tn'")" = t ] || fail "I ($iso): the freeze row is gone or changed"
  [ "$(q "$i" "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "I ($iso): a guard was dropped"
done
echo "ok I: a freeze committed while the rollback waits is never missed (read committed waits and refuses; repeatable read and serializable are refused up front)"

# J. a migration-073-like change cannot start while the rollback holds its locks, and the reverse order is refused: covered by C and the share lock;
#    the narrow window where 073 commits between the check and the drops is closed by the share lock on step_up_events (not separately raced here).

# K. 073 applied while a rollback is waiting is not tested (migrations are applied one at a time by a person); documented as a limitation.

# J. a hostile search_path in the operator's session must not blind the 073 detection (unqualified uuid/text would otherwise resolve to look-alike types)
j=$(mk j); upto "$j" 71; q "$j" "create domain public.uuid as text; create domain public.text as text" >/dev/null
q "$j" "create function core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid) returns jsonb language sql as 'select null::jsonb'" >/dev/null
snap "$j" ${TESTTMP}/rb_j; out=$(PGOPTIONS="-c search_path=public,pg_catalog" psql -d "$j" -At -q -f "$down" 2>&1)
echo "$out" | grep -q rollback_refused_073_present || fail "J: a hostile search_path hid the 073 function: $out"
unchanged "$j" ${TESTTMP}/rb_j "J: changed"
echo "ok J: a hostile search_path does not hide the 073 function from the guard"
