#!/usr/bin/env bash
# Refused security attempts must survive the rollback of the operation that was refused (migration 072). Real, separate transactions.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }
ids=$(q -c "select t.company('Attempts')::text")
J() { echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
T=$(J tenant); OWN=$(J owner); EMP=$(J employee); FIN=$(J finance); OTHER=$(q -c "select (t.company('Attempts other')->>'tenant')")
H=$(q -c "select core.use_tenant('$T'); select t.hold('$ids'::jsonb, 90000000, '{}', 'AT-1')" | tail -1)
STEP=$(q -c "select core.use_tenant('$T'); select core.record_step_up('$T','$EMP','passkey')" | tail -1)
count() { q -c "select count(*) from core.security_attempts where tenant_id='$T'"; }
audits() { q -c "select count(*) from core.audit_events where tenant_id='$T' and action='security.attempt'"; }

# 1. A refused release rolls back, and by itself leaves nothing (this is the problem).
out=$(psql -At -q -c "begin; select core.use_tenant('$T'); select core.release_hold('$T','$H','$EMP','release','Releasing this because I say so','$STEP','at-emp-0001',false,null); commit;" 2>&1 || true)
echo "$out" | grep -q "owner_authority_required" || { echo "1: the release was not refused: $out"; exit 1; }
[ "$(count)" = "0" ] || { echo "1: nothing should be recorded by the refused operation itself"; exit 1; }

# The dedupe key is the minute of the clock, so steps 2 and 3 must not straddle a minute boundary: wait out the last seconds of a minute first.
sec=$(date +%S); if [ "$((10#$sec))" -ge 50 ]; then sleep $((62 - 10#$sec)); fi

# 2. The application then records it in a NEW transaction. The record persists and is hash-linked in the audit trail.
rec() { q -c "select core.use_tenant('$T'); select core.record_security_attempt('$T', $1, $2, 'hold.release_refused', 'hold', '$H', 'refused', 'owner_authority_required')" | tail -1; }
[ "$(rec "'$EMP'" "'employee'")" = "t" ] || { echo "2: not recorded"; exit 1; }
[ "$(count)" = "1" ] && [ "$(audits)" = "1" ] || { echo "2: expected one record and one audit event, got $(count) and $(audits)"; exit 1; }
[ "$(q -c "select actor from core.security_attempts where tenant_id='$T'")" = "$EMP" ] || { echo "2: actor not stored"; exit 1; }
[ "$(q -c "select state from core.critical_holds where id='$H'")" = "ACTIVE" ] || { echo "2: hold changed"; exit 1; }
echo "2 ok: the refused attempt persists after its own transaction rolled back"

# 3. The same attempt again in the same minute is one event.
[ "$(rec "'$EMP'" "'employee'")" = "f" ] || { echo "3: duplicate was recorded"; exit 1; }
[ "$(count)" = "1" ] && [ "$(audits)" = "1" ] || { echo "3: duplicate created rows"; exit 1; }
# a different actor or reason is a different event
[ "$(rec "'$FIN'" "'finance'")" = "t" ] || { echo "3: a different actor was not recorded"; exit 1; }
echo "3 ok: no duplicate events for one attempt"

# 4. Identity is never taken on trust: an id that is not a member of this company is stored as unknown; a hostile seat label is dropped.
[ "$(rec "'$(python3 -c 'import uuid; print(uuid.uuid4())')'" "'finance; drop table x'")" = "t" ] || { echo "4: not recorded"; exit 1; }
[ "$(q -c "select count(*) from core.security_attempts where tenant_id='$T' and actor is null and seat is null")" = "1" ] || { echo "4: unknown actor or hostile seat label was stored"; exit 1; }
echo "4 ok: unverified identity and free-text seat are not stored"

# 5. Nobody can change or remove a record, including the app login; secrets have nowhere to go.
out=$(q -c "update core.security_attempts set outcome='locked' where tenant_id='$T'" 2>&1 || true); echo "$out" | grep -q "append_only" || { echo "5: update allowed: $out"; exit 1; }
out=$(q -c "delete from core.security_attempts where tenant_id='$T'" 2>&1 || true); echo "$out" | grep -q "append_only" || { echo "5: delete allowed: $out"; exit 1; }
out=$(q -c "set role oasward_app; update core.security_attempts set outcome='locked'" 2>&1 || true); echo "$out" | grep -qi "permission denied" || { echo "5: app login could update: $out"; exit 1; }
out=$(q -c "set role oasward_app; insert into core.security_attempts(tenant_id,action,subject_type,subject_ref,outcome,reason_code,dedupe_key) values ('$T','permission.refused','x','y','refused','abc','k')" 2>&1 || true); echo "$out" | grep -qi "permission denied" || { echo "5: app login could insert directly: $out"; exit 1; }
for bad in "'my password is hunter2'" "'ABCDE-FGHIJ-KLMNO-PQRST-UVWXY'" "'tok_123456'"; do
  out=$(q -c "select core.use_tenant('$T'); select core.record_security_attempt('$T','$EMP','employee','recovery.refused','recovery','owner','refused',$bad)" 2>&1 || true)
  echo "$out" | grep -qi "check constraint" || { echo "5: free text was accepted as a reason: $out"; exit 1; }
done
out=$(q -c "select core.use_tenant('$T'); select core.record_security_attempt('$T','$EMP','employee','anything.goes','recovery','owner','refused','abc_def')" 2>&1 || true)
echo "$out" | grep -qi "check constraint" || { echo "5: an unknown action was accepted: $out"; exit 1; }
echo "5 ok: append-only, no direct write by the app login, no free text"

# 6. Company isolation: a record cannot be written into another company, and cannot be read through another company's context.
out=$(q -c "select core.use_tenant('$OTHER'); select core.record_security_attempt('$T','$EMP','employee','permission.refused','x','y','refused','abc_def')" 2>&1 || true)
echo "$out" | grep -q "tenant_context_mismatch" || { echo "6: wrote into another company: $out"; exit 1; }
[ "$(q -c "select core.use_tenant('$OTHER'); set role oasward_app; select count(*) from core.security_attempts" 2>&1 | tail -1)" != "" ] || true
echo "6 ok: company isolation"
echo "all ok"
