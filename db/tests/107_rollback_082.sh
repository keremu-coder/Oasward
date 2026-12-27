#!/usr/bin/env bash
# Rollback of 082 keeps the anchor rows, leaves everything else exactly as before 082, and 082 can be applied again.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
fail() { echo "FAIL: $*" >&2; exit 1; }
d="oasward_n107_$$"; createdb "$d"; trap 'dropdb --force --if-exists "$d" >/dev/null 2>&1' EXIT
P() { psql -d "$d" -v ON_ERROR_STOP=1 -q "$@"; }
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -lt 82 ] && { P -f "$f" >/dev/null || fail "migration $f"; }; done
P -f "$here/00_helpers.sql" >/dev/null
fp() { psql -d "$d" -Atq -c "select md5(string_agg(x,'|' order by x)) from (select 'f:'||p.oid::regprocedure||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='core' union all select 't:'||c.relname||c.relrowsecurity::text||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='core' and c.relkind in ('r','i') and c.relname not like '%archived_082%' union all select 'g:'||tgrelid::regclass||tgname from pg_trigger where not tgisinternal) s"; }
before=$(fp)
P -f "$core/082_audit_anchors.sql" >/dev/null || fail "apply 082"
P <<'SQL' >/dev/null || fail "fixture"
do $$
declare a jsonb := t.company('Rb082'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid;
begin
  perform core.use_tenant(tn);
  perform core.log(tn, own, 'test.event', 'thing', 'x1', '{}'::jsonb, null);
  perform core.record_audit_anchor(tn, aud, 'automatic', null, null);
  perform core.log(tn, own, 'test.event', 'thing', 'x2', '{}'::jsonb, null);
  perform core.record_audit_anchor(tn, own, 'owner_receipt', 'printed', null);
end $$;
SQL
[ "$(psql -d "$d" -Atq -c "select count(*) from core.audit_anchors")" = "2" ] || fail "fixture rows"
P -f "$core/rollback/082_audit_anchors.down.sql" >/dev/null || fail "rollback"
[ "$(psql -d "$d" -Atq -c "select count(*) from core.audit_anchors_archived_082")" = "2" ] || fail "rows were not preserved"
out=$(psql -d "$d" -Atq -c "set role oasward_app" -c "select 1 from core.audit_anchors_archived_082" 2>&1); case "$out" in *"permission denied"*) ;; *) fail "the app role can read the archive";; esac
P -f "$core/rollback/082_audit_anchors.down.sql" >/dev/null || fail "second rollback must be a no-op"
[ "$before" = "$(fp)" ] || fail "schema after rollback differs from before 082 (outside the archive)"
P -f "$core/082_audit_anchors.sql" >/dev/null || fail "082 cannot be applied again after a rollback"
out=$(P -f "$core/rollback/082_audit_anchors.down.sql" 2>&1); case "$out" in *archive_exists*) ;; *) fail "a second archive must be refused, not overwritten";; esac
[ "$(psql -d "$d" -Atq -c "select count(*) from core.audit_anchors_archived_082")" = "2" ] || fail "archive changed"
echo "107 ok: rollback keeps 2 anchor rows, restores the schema, 082 re-applies, a second archive is refused"
