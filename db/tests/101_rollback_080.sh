#!/usr/bin/env bash
# Rollback of 080 keeps the correction and history rows, leaves everything else exactly as before 080, and 080 can be applied again.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
d="oasward_n101_$$"; createdb "$d"; trap 'dropdb --force --if-exists "$d" >/dev/null 2>&1' EXIT
P() { psql -d "$d" -v ON_ERROR_STOP=1 -q "$@"; }
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -lt 80 ] && { P -f "$f" >/dev/null || fail "migration $f"; }; done
P -f "$here/00_helpers.sql" >/dev/null
fp() { psql -d "$d" -Atq -c "select md5(string_agg(x,'|' order by x)) from (select 'f:'||p.oid::regprocedure||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='core' union all select 't:'||c.relname||c.relrowsecurity::text||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relkind in ('r','i') union all select 'g:'||tgrelid::regclass||tgname from pg_trigger where not tgisinternal) s"; }
before=$(fp)
P -f "$core/080_hire_days_immutable.sql" >/dev/null || fail "apply 080"
P <<'SQL' >/dev/null || fail "fixture"
do $$
declare a jsonb := t.company('Rb080'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; proc uuid := (a->>'procurement')::uuid;
  sto uuid := (a->>'storekeeper')::uuid; aud uuid := (a->>'auditor')::uuid; dir uuid := (a->>'director')::uuid; pr uuid; s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); h1 uuid; l1 bigint; c uuid;
begin
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'RB', 'Rollback', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Rb Cranes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 100000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 12, 'c'); perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'crane day', 'c'); perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  c := core.request_hire_day_correction(tn, fin, l1, 0.5, 'site sheet shows half a day', 'c'); perform core.verify_hire_day_correction(tn, dir, c, 'verify', 'c');
  perform core.decide_hire_day_correction(tn, own, c, 'apply', 'site sheet and gate log agree', 'c');
end $$;
SQL
[ "$(psql -d "$d" -Atq -c "select (select count(*) from core.hire_log_history) || ',' || (select count(*) from core.hire_log_corrections)")" = "2,1" ] || fail "fixture rows (expected 2 history rows: confirm and correction)"
P -f "$core/rollback/080_hire_days_immutable.down.sql" >/dev/null || fail "rollback"
[ "$(psql -d "$d" -Atq -c "select (select count(*) from core.hire_log_history_archived_080) || ',' || (select count(*) from core.hire_log_corrections_archived_080)")" = "2,1" ] || fail "rows were not preserved"
psql -d "$d" -Atq -c "update core.hire_logs set units = 1" >/dev/null 2>&1 || fail "after rollback the guard should be gone"
out=$(psql -d "$d" -Atq -c "set role oasward_app" -c "select 1 from core.hire_log_history_archived_080" 2>&1); case "$out" in *"permission denied"*) ;; *) fail "the app role can read the archive";; esac
P -f "$core/rollback/080_hire_days_immutable.down.sql" >/dev/null || fail "second rollback must be a no-op"
# everything outside the archives is as before 080
after_ex=$(psql -d "$d" -Atq -c "select md5(string_agg(x,'|' order by x)) from (select 'f:'||p.oid::regprocedure||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='core' union all select 't:'||c.relname||c.relrowsecurity::text||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relkind in ('r','i') and c.relname not like '%archived_080%' union all select 'g:'||tgrelid::regclass||tgname from pg_trigger where not tgisinternal) s")
[ "$before" = "$after_ex" ] || fail "schema after rollback differs from before 080 (outside the archives)"
P -f "$core/080_hire_days_immutable.sql" >/dev/null || fail "080 cannot be applied again after a rollback"
out=$(P -f "$core/rollback/080_hire_days_immutable.down.sql" 2>&1); case "$out" in *archive_exists*) ;; *) fail "a second archive must be refused, not overwritten";; esac
[ "$(psql -d "$d" -Atq -c "select count(*) from core.hire_log_history_archived_080")" = "2" ] || fail "archive changed"
echo "101 ok: rollback keeps 2 history + 1 correction rows, restores the schema, 080 re-applies, a second archive is refused"
