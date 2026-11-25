#!/usr/bin/env bash
# Restore drill. Builds a source database from the migrations, fills it through the real functions (the demo yard),
# takes a custom-format dump, restores it into a second, empty database, and proves the copy is the same:
# row counts of every core table match, every tenant's audit chain verifies, and the append-only guards still work.
# Needs PGHOST/PGPORT/PGUSER. Touches only two throwaway databases. It restores a dump made here, not a production backup:
# run the same restore steps with a real production dump in an isolated project to prove production is recoverable.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="oasward_drill_src_$$"; dst="oasward_drill_dst_$$"; dump="$(mktemp)"
cleanup() { dropdb --if-exists "$src" >/dev/null 2>&1 || true; dropdb --if-exists "$dst" >/dev/null 2>&1 || true; rm -f "$dump"; }
trap cleanup EXIT
createdb "$src"
for f in "$here"/core/*.sql; do psql -v ON_ERROR_STOP=1 -q -d "$src" -f "$f" >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -d "$src" >/dev/null <<SQL
\ir $here/demo/yard_seed.sql
do \$\$
declare o jsonb := core.legacy_org('drill', 'Drill Yard', 'The owner', 'c'); tn uuid := (o->>'tenant_id')::uuid;
begin perform core.use_tenant(tn); perform pg_temp.seed_yard(tn); end \$\$;
SQL
pg_dump -Fc -d "$src" -f "$dump"
createdb "$dst"
# A newer pg_dump than the server writes settings an older server rejects (transaction_timeout). Drop only that line.
pg_restore --no-owner -f - "$dump" | grep -v "transaction_timeout" | psql -v ON_ERROR_STOP=1 -q -d "$dst" >/dev/null
count() { psql -At -d "$1" -c "select string_agg(relname || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from core.%I', relname), false, true, '')))[1]::text, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'core' and c.relkind = 'r'"; }
a="$(count "$src")"; b="$(count "$dst")"
[ -n "$a" ] && [ "$a" = "$b" ] || { echo "FAIL row counts differ"; echo "$a"; echo "$b"; exit 1; }
rows=$(psql -At -d "$dst" -c "select sum(split_part(x, '=', 2)::int) from unnest(string_to_array('$b', ',')) x")
bad=$(psql -At -d "$dst" -c "select count(*) from (select core.verify_audit_chain(id) r from core.organizations) s where r is not null")
tenants=$(psql -At -d "$dst" -c "select count(*) from core.organizations")
[ "$bad" = "0" ] || { echo "FAIL audit chain broken in the restored copy"; exit 1; }
if psql -q -d "$dst" -c "update core.audit_events set action = 'x'" >/dev/null 2>&1; then echo "FAIL audit log can be edited in the restored copy"; exit 1; fi
echo "ok   restore drill: $rows rows in $(echo "$b" | tr ',' '\n' | wc -l) core tables restored identically; $tenants tenant audit chains verify; audit log still append-only"
