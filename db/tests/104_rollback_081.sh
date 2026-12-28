#!/usr/bin/env bash
# Rollback of 081 keeps every ruling, use, replacement and case mark, restores the schema and behaviour of 080, and 081 can be applied again.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
d="oasward_n104_$$"; createdb "$d"; trap 'dropdb --force --if-exists "$d" >/dev/null 2>&1' EXIT
P() { psql -d "$d" -v ON_ERROR_STOP=1 -q "$@"; }
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -lt 81 ] && { P -f "$f" >/dev/null || fail "migration $f"; }; done
P -f "$here/00_helpers.sql" >/dev/null
fp() { psql -d "$d" -Atq -c "select md5(string_agg(x,'|' order by x)) from (select 'f:'||p.oid::regprocedure||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='core' union all select 't:'||c.relname||c.relrowsecurity::text||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relkind in ('r','i') and c.relname !~ 'archived_081|_a081\$' union all select 'g:'||tgrelid::regclass||tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text !~ 'archived_081') s"; }
before=$(fp)
P -f "$core/081_evidence_integrity.sql" >/dev/null || fail "apply 081"
P <<'SQL' >/dev/null || fail "fixture"
do $$
declare a jsonb := t.company('Rb081'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; sto uuid := (a->>'storekeeper')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid;
  item uuid; e1 uuid; e2 uuid; e3 uuid; cs uuid; r uuid;
begin
  perform core.use_tenant(tn);
  item := core.create_stock_item(tn, sto, 'Rb item', 'bag', 'c');
  e1 := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'f', 's3://e/rb1', sha256('rb1'::bytea), now(), null, '', 'c');
  e2 := core.submit_evidence(tn, fin, null, 'delivery', 'rb-other', 'physical_measurement', 'f', 's3://e/rb2', sha256('rb1'::bytea), now(), null, '', 'c');   -- same file, other subject: a reuse link
  select id into r from core.evidence_reuse where evidence_id = e2;
  perform core.rule_evidence_reuse(tn, own, r, 'legitimate', 'the same photo covers both records here', 'c');
  perform core.advance_evidence(tn, e1, sysid, 'VALIDATED', 'ok', null); perform core.advance_evidence(tn, e1, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null); perform core.advance_evidence(tn, e1, own, 'ACCEPTED', null, null);
  perform core.record_stock_count(tn, aud, item, 0, e1, 'c');                                                                                                        -- a use record
  e3 := core.submit_evidence(tn, sto, null, 'stock_item', item::text, 'physical_measurement', 'f', 's3://e/rb3', sha256('rb3'::bytea), now(), null, '', 'c');
  perform core.supersede_evidence(tn, own, e1, e3, 'the first count photo was unreadable', 'c');                                                                       -- a supersession
  cs := core.open_case(tn, aud, 'manual', 'stock_item', item, 'Rb case', 'checking this item again', 'c');
  perform core.submit_evidence(tn, sto, null, 'stock_item', item::text, 'physical_measurement', 'f', 's3://e/rb4', sha256('rb4'::bytea), now(), null, '', 'c');       -- a case mark
end $$;
SQL
cnt() { psql -d "$d" -Atq -c "select (select count(*) from core.$1_reuse$2)||','||(select count(*) from core.$1_uses$2)||','||(select count(*) from core.$1_supersessions$2)||','||(select count(*) from core.$1_case_marks$2)" ; }
live=$(cnt evidence ""); [ "$live" = "1,1,1,1" ] || fail "fixture rows (reuse,uses,supersessions,case marks) = $live"
P -f "$core/rollback/081_evidence_integrity.down.sql" >/dev/null || fail "rollback"
arch=$(cnt evidence _archived_081); [ "$arch" = "1,1,1,1" ] || fail "rows were not preserved: $arch"
out=$(psql -d "$d" -Atq -c "set role oasward_app" -c "select 1 from core.evidence_uses_archived_081" 2>&1); case "$out" in *"permission denied"*) ;; *) fail "the app role can read an archive";; esac
psql -d "$d" -Atq -c "delete from core.evidence_uses_archived_081" >/dev/null 2>&1 || fail "archives must be purgeable by an administrator"
psql -d "$d" -Atq -c "insert into core.evidence_uses_archived_081 select * from (select 1) x where false" >/dev/null 2>&1
P -f "$core/rollback/081_evidence_integrity.down.sql" >/dev/null || fail "second rollback must be a no-op"
[ "$before" = "$(fp)" ] || fail "schema after rollback differs from before 081 (outside the archives)"
# behaviour of 080 is back: the same auditor may check and accept
P <<'SQL' >/dev/null || fail "pre-081 behaviour not restored"
do $$
declare a jsonb := t.company('Rb081b'); tn uuid := (a->>'tenant')::uuid; fin uuid := (a->>'finance')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid; e uuid;
begin
  perform core.use_tenant(tn);
  e := core.submit_evidence(tn, fin, null, 'delivery', 'x', 'physical_measurement', 'f', 's3://e/x', sha256('x'::bytea), now() + interval '1 day', null, '', 'c');
  perform core.advance_evidence(tn, e, sysid, 'VALIDATED', 'ok', null); perform core.advance_evidence(tn, e, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null); perform core.advance_evidence(tn, e, aud, 'ACCEPTED', null, null);
end $$;
SQL
P -f "$core/081_evidence_integrity.sql" >/dev/null || fail "081 cannot be applied again after a rollback"
P -f "$core/rollback/081_evidence_integrity.down.sql" >/dev/null 2>/tmp/n104.err && fail "a rollback over an existing archive must be refused" ; grep -q archive_exists /tmp/n104.err || fail "wrong refusal for a second archive"
echo "104 ok: rollback keeps 1 reuse + 1 use + 1 replacement + 1 case mark, restores the schema and the earlier behaviour, 081 re-applies, an existing archive is never overwritten"
