#!/usr/bin/env bash
# After 071 is reversed and applied again (possible only where 073 is absent), the freeze must still be enforced and still audited.
# HAZARD (closed by migration 076, proven by test 91 which uses the same steps; this test stays 071-only): the freeze version counter restarts at 1, and the outbox skips a repeated key
# "payment-freeze-<tenant>-<version>", so the first freeze event of the new life is not queued for notification. Enforcement and the audit trail are unaffected.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; core="$here/../core"
d="oasward_cyc_$$"; createdb "$d"; trap 'dropdb --force --if-exists "$d" >/dev/null 2>&1' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
q() { psql -d "$d" -At -q -v ON_ERROR_STOP=1 "$@"; }
for f in "$core"/*.sql; do n=$(basename "$f" | cut -c1-3); [ "$((10#$n))" -le 71 ] && { psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null || fail "migration $f"; }; done
psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$here/00_helpers.sql" >/dev/null
ids=$(q -c "select t.company('Cycle90')::text"); J() { echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
T=$(J tenant); OWN=$(J owner)
F() { q -c "select core.use_tenant('$T'); select core.set_payment_freeze('$T','$OWN',$1,'$2',null)" >/dev/null; }
F true first; F false first
psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$core/rollback/071_payment_freeze.down.sql" >/dev/null 2>&1 || fail "071 reversal"
psql -d "$d" -v ON_ERROR_STOP=1 -q -f "$core/071_payment_freeze.sql" >/dev/null || fail "071 reapply"
F true second
v=$(q -c "select version from core.payment_freezes where tenant_id='$T'")
r=$(q -c "select core.use_tenant('$T'); select core.assert_not_frozen('$T','a payment')" 2>&1 || true)
echo "$r" | grep -q "payment_frozen" || fail "the freeze is not enforced after the rollback cycle: $r"
a=$(q -c "select count(*) from core.audit_events where tenant_id='$T' and action in ('payment.freeze', 'payment.unfreeze')")
[ "$a" = "3" ] || fail "expected 3 audit rows for 3 freeze changes, got $a"
o=$(q -c "select count(*) from core.outbox_events where tenant_id='$T' and event_type='payment.freeze_changed'")
echo "90 ok: enforced and audited after the cycle (audit rows $a). HAZARD without 076: version restarted at $v; outbox holds $o events for 3 changes"
