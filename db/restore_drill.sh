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
t_dump=$(date +%s.%N); pg_dump -Fc -d "$src" -f "$dump"; t_dumped=$(date +%s.%N)
createdb "$dst"; t_restore=$(date +%s.%N)
# A newer pg_dump than the server writes settings an older server rejects (transaction_timeout). Drop only that line.
pg_restore --no-owner -f - "$dump" | grep -v "transaction_timeout" | psql -v ON_ERROR_STOP=1 -q -d "$dst" >/dev/null
count() { psql -At -d "$1" -c "select string_agg(relname || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from core.%I', relname), false, true, '')))[1]::text, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'core' and c.relkind = 'r'"; }
t_restored=$(date +%s.%N)
a="$(count "$src")"; b="$(count "$dst")"
[ -n "$a" ] && [ "$a" = "$b" ] || { echo "FAIL row counts differ"; echo "$a"; echo "$b"; exit 1; }
# Same count is not the same data. Every core table's rows are hashed in both databases and compared one by one.
hashes() { psql -At -d "$1" -c "select relname || ':' || (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(x::text, %L order by x::text), %L)) as h from core.%I x', '', '', relname), false, true, '')))[1]::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'core' and c.relkind = 'r' order by relname"; }
# DRILL_TAMPER=1 changes one restored row on purpose, to prove this check can fail.
[ "${DRILL_TAMPER:-}" = "1" ] && psql -q -d "$dst" -c "update core.suppliers set name = name || 'x' where id = (select id from core.suppliers limit 1)" >/dev/null
ha="$(hashes "$src")"; hb="$(hashes "$dst")"
[ -n "$ha" ] && [ "$ha" = "$hb" ] || { echo "FAIL row contents differ between source and restored copy"; diff <(echo "$ha") <(echo "$hb") | head; exit 1; }
# A damaged backup must be refused, not half-restored in silence.
size=$(stat -c %s "$dump"); head -c $((size - 300)) "$dump" > "$dump.cut"
if pg_restore -l "$dump.cut" >/dev/null 2>&1 && pg_restore --no-owner -f /dev/null "$dump.cut" >/dev/null 2>&1; then echo "FAIL a truncated backup was accepted"; rm -f "$dump.cut"; exit 1; fi
rm -f "$dump.cut"
rows=$(psql -At -d "$dst" -c "select sum(split_part(x, '=', 2)::int) from unnest(string_to_array('$b', ',')) x")
bad=$(psql -At -d "$dst" -c "select count(*) from (select core.verify_audit_chain(id) r from core.organizations) s where r is not null")
tenants=$(psql -At -d "$dst" -c "select count(*) from core.organizations")
[ "$bad" = "0" ] || { echo "FAIL audit chain broken in the restored copy"; exit 1; }
if psql -q -d "$dst" -c "update core.audit_events set action = 'x'" >/dev/null 2>&1; then echo "FAIL audit log can be edited in the restored copy"; exit 1; fi
echo "ok   restore drill: dump took $(echo "$t_dumped - $t_dump" | bc) s, restore took $(echo "$t_restored - $t_restore" | bc) s; $rows rows in $(echo "$b" | tr ',' '\n' | wc -l) core tables restored identically (row counts AND a content hash per table); a truncated backup is refused; $tenants tenant audit chains verify; audit log still append-only"
