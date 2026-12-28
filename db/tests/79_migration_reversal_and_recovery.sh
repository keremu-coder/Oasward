#!/usr/bin/env bash
# Per-run scratch directory, so two suites running at once on one machine cannot overwrite each other's files.
TESTTMP="${TESTTMP:-$(mktemp -d)}"
# Migration 071 reversal and migration 073 forward recovery, tested on THROWAWAY databases only (created and dropped here).
# Nothing here is ever run against a persistent database. The reversal and resume scripts live outside db/core/*.sql on purpose.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
core="$here/../core"
base="oasward_mig_$$"
dblist=$(mktemp)
cleanup() { while read -r d; do dropdb --if-exists "$d" >/dev/null 2>&1; done < "$dblist"; rm -f "$dblist"; }
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

mk() { local d="${base}_$1"; createdb "$d"; echo "$d" >> "$dblist"; echo "$d"; }
upto() { # upto <db> <last migration number>
  for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); if [ "$((10#$n))" -le "$2" ]; then psql -d "$1" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; fi; done
}
only() { psql -d "$1" -v ON_ERROR_STOP=1 -q -f "$core/$2" >/dev/null; } # only <db> <file>
inv() { psql -d "$1" -v ON_ERROR_STOP=1 -At -q <<'SQL'
select 'rel '||c.relname||' '||c.relkind::text||' rls='||c.relrowsecurity||' acl='||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relkind in ('r','v','m','S','i')
union all select 'col '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' nn='||a.attnotnull||' def='||coalesce(pg_get_expr(d.adbin,d.adrelid),'') from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where n.nspname='core' and a.attnum>0 and not a.attisdropped and c.relkind='r'
union all select 'con '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) from pg_constraint where connamespace='core'::regnamespace
union all select 'trg '||tgrelid::regclass::text||' '||tgname||' en='||tgenabled::text from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='core'::regnamespace)
union all select 'fn '||p.oid::regprocedure::text||' secdef='||p.prosecdef||' cfg='||coalesce(p.proconfig::text,'')||' acl='||coalesce(p.proacl::text,'')||' body='||md5(p.prosrc) from pg_proc p where p.pronamespace='core'::regnamespace
union all select 'pol '||polrelid::regclass::text||' '||polname||' '||coalesce(pg_get_expr(polqual,polrelid),'') from pg_policy where polrelid in (select oid from pg_class where relnamespace='core'::regnamespace)
order by 1;
SQL
}
same() { [ "$(inv "$1" | wc -l)" -gt 200 ] || fail "the catalog inventory is empty or too small, so the comparison would prove nothing"; diff <(inv "$1") <(inv "$2") >${TESTTMP}/mig79.diff || { cat ${TESTTMP}/mig79.diff; fail "$3"; }; }
has() { psql -d "$1" -At -q -c "$2" | grep -qx "$3"; }

# ---------- 071 reversal ----------
a=$(mk a); upto "$a" 70                       # what main looked like before the freeze
b=$(mk b); upto "$b" 71                       # with the freeze
has "$b" "select to_regclass('core.payment_freezes') is not null" t || fail "071 did not create the table"
[ "$(psql -d "$b" -At -q -c "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "071 should create exactly 5 triggers"
[ "$(psql -d "$b" -At -q -c "select count(*) from pg_proc where pronamespace='core'::regnamespace and proname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','assert_not_frozen','freeze_lock_key','set_payment_freeze','payment_freeze_state')")" = 9 ] || fail "071 should create exactly 9 functions"
# every object 071 added, found by comparing with the 070 database: 1 relation (+ its pk index) , 5 triggers, 9 functions, 1 policy
added=$(diff <(inv "$a") <(inv "$b") | grep -c '^>' || true)
echo "objects/rows 071 added to the catalog inventory: $added"
psql -d "$b" -v ON_ERROR_STOP=1 -q -f "$core/rollback/071_payment_freeze.down.sql" >/dev/null
same "$a" "$b" "after the 071 reversal the database is not identical to one that never had 071"
for obj in payment_freezes; do has "$b" "select to_regclass('core.$obj') is null" t || fail "$obj remains"; done
[ "$(psql -d "$b" -At -q -c "select count(*) from pg_proc where pronamespace='core'::regnamespace and (proname like '%freeze%')")" = 0 ] || fail "a freeze function remains"
[ "$(psql -d "$b" -At -q -c "select count(*) from pg_trigger where tgname like '%freeze%'")" = 0 ] || fail "a freeze trigger remains"
# the reversal can be run twice without error (it is repeatable), and a normal operation still works afterwards
psql -d "$b" -v ON_ERROR_STOP=1 -q -f "$core/rollback/071_payment_freeze.down.sql" >/dev/null
psql -d "$b" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
psql -d "$b" -v ON_ERROR_STOP=1 -q -c "select t.company('After reversal')" >/dev/null
echo "ok 071 reversal: database identical to one without 071; repeatable; company creation still works"

# 071 + 072 (072 is independent): reversing 071 leaves 072 exactly as it was
c=$(mk c); upto "$c" 72; d=$(mk d); upto "$d" 70; only "$d" 072_security_attempts.sql
psql -d "$c" -v ON_ERROR_STOP=1 -q -f "$core/rollback/071_payment_freeze.down.sql" >/dev/null
same "$d" "$c" "reversing 071 on a database with 072 changed 072"
echo "ok 071 reversal leaves 072 untouched"

# ---------- 073 forward recovery ----------
full=$(mk full); upto "$full" 73              # the target: 073 applied normally
res=$(psql -d "$full" -At -q -f "$core/recovery/073_check.sql" | awk -F'|' '{print $3}' | sort -u)
[ "$res" = "t" ] || fail "073 check says incomplete on a fully migrated database"

# (1) recommended way to apply: one transaction. A failure leaves nothing behind.
s1=$(mk s1); upto "$s1" 72; pre=$(mk pre); upto "$pre" 72
sed '$d' "$core/073_freeze_step_up.sql" > ${TESTTMP}/mig79_broken.sql   # drops the final "reset role;" line and then fails on purpose
echo "select 1/0;" >> ${TESTTMP}/mig79_broken.sql
if psql -d "$s1" --single-transaction -v ON_ERROR_STOP=1 -q -f ${TESTTMP}/mig79_broken.sql >/dev/null 2>&1; then fail "the broken migration should have failed"; fi
same "$pre" "$s1" "a failed single-transaction 073 left residue"
echo "ok 073 applied in one transaction: a failure leaves the database exactly as it was"

# (2) applied statement by statement (no transaction) and stopped halfway.
#     Worst point: after the 5-argument setter was dropped and before the 6-argument one exists.
s2=$(mk s2); upto "$s2" 72
psql -d "$s2" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
tenant=$(psql -d "$s2" -At -q -c "select (t.company('Partial 073')->>'tenant')")
psql -d "$s2" -v ON_ERROR_STOP=1 -q -c "insert into core.payment_freezes(tenant_id, frozen, reason) values ('$tenant', true, 'seeded')" >/dev/null
awk '{print} /^drop function core.set_payment_freeze\(uuid, uuid, boolean, text, text\);/{exit}' "$core/073_freeze_step_up.sql" > ${TESTTMP}/mig79_half.sql
psql -d "$s2" -v ON_ERROR_STOP=1 -q -f ${TESTTMP}/mig79_half.sql >/dev/null
check=$(psql -d "$s2" -At -q -f "$core/recovery/073_check.sql")
echo "$check" | grep -q '|f|f$' || fail "the 073 check should report incomplete in the half-applied state"
echo "$check" | grep -q 'set_payment_freeze(6 arguments)|f' || fail "the check should show the 6-argument setter missing"
# the existing enforcement still holds in the half-applied state: the freeze row still blocks, the guards are still there
msg=$(psql -d "$s2" -At -q -c "select core.use_tenant('$tenant'::uuid); select core.assert_not_frozen('$tenant'::uuid, 'a release')" 2>&1 || true)
echo "$msg" | grep -q payment_frozen || fail "the freeze stopped blocking in the half-applied state: $msg"
[ "$(psql -d "$s2" -At -q -c "select count(*) from pg_trigger where tgname like '%_freeze_guard' and not tgisinternal")" = 5 ] || fail "a 071 guard went missing"
has "$s2" "select to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text)') is null" t || fail "expected the old setter to be gone"
# nobody can lift the freeze in this state (no setter at all): it fails closed
if psql -d "$s2" -At -q -c "select core.set_payment_freeze('$tenant'::uuid, gen_random_uuid(), false, 'x', null)" >/dev/null 2>&1; then fail "a setter still exists"; fi
# recovery: the resume script, then the check, then compare with a normal migration
psql -d "$s2" -v ON_ERROR_STOP=1 -q -f "$core/recovery/073_resume.sql" >/dev/null
[ "$(psql -d "$s2" -At -q -f "$core/recovery/073_check.sql" | awk -F'|' '{print $3}' | sort -u)" = t ] || fail "073 still incomplete after the resume script"
psql -d "$s2" -At -q -c "delete from core.payment_freezes where tenant_id='$tenant'" >/dev/null
psql -d "$s2" -At -q -c "drop schema t cascade" >/dev/null 2>&1 || true
same "$full" "$s2" "the resumed database is not identical to a normally migrated one"
# running the resume again changes nothing (repeatable)
psql -d "$s2" -v ON_ERROR_STOP=1 -q -f "$core/recovery/073_resume.sql" >/dev/null
same "$full" "$s2" "running the resume script twice changed something"
echo "ok 073 half-applied: freeze still enforced, setter fails closed, resume script completes it, identical to a normal migration, repeatable"

# (3) stopped earlier: the old setter still exists (weaker: no step-up). The check reports it; the resume script completes it.
s3=$(mk s3); upto "$s3" 72
awk '{print} /^create trigger step_up_action_guard/{exit}' "$core/073_freeze_step_up.sql" > ${TESTTMP}/mig79_early.sql
psql -d "$s3" -v ON_ERROR_STOP=1 -q -f ${TESTTMP}/mig79_early.sql >/dev/null
psql -d "$s3" -At -q -f "$core/recovery/073_check.sql" | grep -q 'old 5-argument set_payment_freeze is gone|f' || fail "the check should flag the old setter"
psql -d "$s3" -v ON_ERROR_STOP=1 -q -f "$core/recovery/073_resume.sql" >/dev/null
same "$full" "$s3" "resume from an early stop is not identical to a normal migration"
echo "ok 073 stopped early: check flags the weaker old setter; resume completes it"

# (4) the resume script on a database that already completed 073 changes nothing
psql -d "$full" -v ON_ERROR_STOP=1 -q -f "$core/recovery/073_resume.sql" >/dev/null
f2=$(mk f2); upto "$f2" 73
same "$f2" "$full" "the resume script changed a completed database"
echo "ok 073 resume on a completed database changes nothing"
