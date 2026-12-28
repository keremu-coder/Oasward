#!/usr/bin/env bash
set -e
export PGHOST=/tmp PGUSER=postgres PGPORT=${1:-55433}
repo=/home/claude/pr-adv
dropdb --if-exists lockbase; createdb lockbase; export PGDATABASE=lockbase
for f in $(ls $repo/db/core/*.sql | sort); do n=$(basename $f | cut -c1-3); [ "$n" -le 073 ] && psql -v ON_ERROR_STOP=1 -q -f $f >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -f $repo/db/tests/00_helpers.sql >/dev/null
psql -v ON_ERROR_STOP=1 -q -f $repo/db/adversarial/00_harness.sql >/dev/null
psql -v ON_ERROR_STOP=1 -q -f $repo/db/adversarial/01_fixture.sql >/dev/null
psql -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; i uuid; r jsonb; s uuid := (a->>'supplier')::uuid; bud uuid := (a->>'budget')::uuid;
begin
  perform core.use_tenant(tn);
  i := t.invoice_for(a, s, bud, 'LK1', 10, 580000000, '1012345678'); perform core.use_tenant(tn);
  r := core.request_payment(tn, (a->>'director')::uuid, i, 'c');
  insert into t.fx values ('L', jsonb_build_object('tenant', tn, 'owner', a->>'owner', 'pay', r->>'payment', 'dir', a->>'director'));
end $$;
SQL
echo built; psql -qAt -c "select count(*) from supabase_migrations.schema_migrations" 2>/dev/null || true
