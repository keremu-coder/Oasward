#!/usr/bin/env bash
# Migration 075. The application login must not be able to hold the lock that orders payment releases against a freeze.
# Attack: take the lock with the old public formula and hold it. Before 075 the owner's freeze waited behind it; after, it does not.
set -euo pipefail
q() { psql -v ON_ERROR_STOP=1 -At -q "$@"; }
ids=$(q -c "select t.company('Lock89')::text")
J() { echo "$ids" | python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
T=$(J tenant); OWN=$(J owner)
trap 'psql -d "$PGDATABASE" -qAt -c "select pg_terminate_backend(pid) from pg_stat_activity where query like '"'"'%pg_sleep(20)%'"'"' and pid <> pg_backend_pid()" >/dev/null 2>&1 || true' EXIT

# The app login can still take advisory locks on the old formula: that is allowed, and it must no longer matter.
psql -At -q -c "set role oasward_app; select pg_advisory_lock(hashtextextended('payment_freeze:' || '$T', 0)); select pg_sleep(20)" >/dev/null 2>&1 &
sleep 2
start=$(date +%s)
out=$(psql -At -q -c "set lock_timeout = '4s'; select core.use_tenant('$T'); select t.freeze('$T','$OWN',true,'incident')" 2>&1) || { echo "the freeze was stalled by a lock the app login holds: $out"; exit 1; }
took=$(( $(date +%s) - start ))
[ "$took" -le 3 ] || { echo "the freeze took ${took}s while the app login held the old lock"; exit 1; }
[ "$(q -c "select frozen from core.payment_freezes where tenant_id = '$T'")" = "t" ] || { echo "the freeze did not take effect"; exit 1; }
# A release is refused at once (not made to wait) while the old-formula lock is held.
rel=$(psql -At -q -c "set lock_timeout = '4s'; select core.use_tenant('$T'); select core.assert_not_frozen('$T', 'a payment')" 2>&1 || true)
echo "$rel" | grep -q "payment_frozen" || { echo "a release step did not get a clear refusal: $rel"; exit 1; }
q -c "select core.use_tenant('$T'); select t.freeze('$T','$OWN',false,'done')" >/dev/null

# The app login can neither read the secret nor call the key function, and nobody can change the secret.
for sql in "select * from core.freeze_lock_secret" "select core.freeze_lock_key('$T')"; do
  r=$(psql -At -q -c "set role oasward_app; $sql" 2>&1 || true)
  echo "$r" | grep -qi "permission denied" || { echo "the app login could run: $sql -> $r"; exit 1; }
done
r=$(psql -At -q -c "update core.freeze_lock_secret set secret = 'x'" 2>&1 || true)
echo "$r" | grep -q . && echo "$r" | grep -qiE "not allowed|cannot|append|refus|immutable|may not" || { echo "the secret could be changed: $r"; exit 1; }
# The key is stable, and different for each company.
a=$(q -c "select core.freeze_lock_key('$T') = core.freeze_lock_key('$T'), core.freeze_lock_key('$T') <> core.freeze_lock_key(gen_random_uuid()), core.freeze_lock_key('$T') <> hashtextextended('payment_freeze:' || '$T', 0)")
[ "$a" = "t|t|t" ] || { echo "key properties wrong: $a"; exit 1; }
echo "89 ok: the app login held the old lock, the freeze went through in ${took}s, and it cannot read or compute the new key"
