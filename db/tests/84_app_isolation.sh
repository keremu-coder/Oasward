#!/usr/bin/env bash
# The real application code path (lib/core.server.ts withTenant) runs in READ COMMITTED even when the database default is SERIALIZABLE,
# so the freeze guard (which refuses other levels) is satisfied; a plain "begin" under that default is refused. Throwaway database only.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"; root="$here/../.."
d="oasward_iso_$$"; cleanup() { dropdb --if-exists "$d" >/dev/null 2>&1; rm -f "$root/.iso84.ts"; }; trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
createdb "$d"
for f in "$core"/*.sql; do psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; done
psql -d "$d" -q -v ON_ERROR_STOP=1 -f "$here/00_helpers.sql" >/dev/null
tn=$(psql -d "$d" -At -q -c "select t.company('Iso Co')->>'tenant'")
psql -d "$d" -q -c "alter database $d set default_transaction_isolation = 'serializable'" >/dev/null
# mutation: a plain begin under this default is refused by the guard (fails closed)
out=$(psql -d "$d" -At -q -c "begin; select core.use_tenant('$tn'::uuid); select core.assert_not_frozen('$tn'::uuid,'x'); rollback;" 2>&1)
echo "$out" | grep -q payment_freeze_requires_read_committed || fail "plain begin under serializable default was not refused: $out"
cat > "$root/.iso84.ts" <<TS
import { withTenant, withoutTenant } from "./lib/core.server";
const tn = process.argv[2];
(async () => {
  const a = await withTenant(tn, async (db) => {
    const lvl = (await db.query("show transaction_isolation")).rows[0].transaction_isolation;
    await db.query("select core.assert_not_frozen(\$1::uuid,'x')", [tn]);
    return lvl;
  });
  const b = await withoutTenant(async (db) => (await db.query("show transaction_isolation")).rows[0].transaction_isolation);
  console.log(JSON.stringify({ a, b }));
  process.exit(0);
})().catch((e) => { console.error(String(e)); process.exit(1); });
TS
res=$(cd "$root" && OASWARD_CORE_URL="postgresql://${PGUSER:-postgres}@localhost:${PGPORT:-5432}/$d" node_modules/.bin/tsx .iso84.ts "$tn" 2>&1) || fail "app path failed: $res"
echo "$res" | tail -1 | grep -q '"a":"read committed","b":"read committed"' || fail "unexpected: $res"
echo "ok: withTenant and withoutTenant ran read committed under a serializable database default"
