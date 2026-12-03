#!/usr/bin/env bash
# Two staff administrators must not suspend each other at the same time and leave nobody active.
# One connection holds an active operator's row. The status function locks every active operator
# before it changes anyone, so the other suspension must wait, stop, and change nothing.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -q <<'SQL'
insert into core.support_operators(email, display_name, status)
values ('race-a@example.invalid', 'Race A', 'active'), ('race-b@example.invalid', 'Race B', 'active');
insert into core.support_operator_sessions(operator_id, token_hash, authenticated_at, expires_at)
select id, decode(repeat(case email when 'race-a@example.invalid' then 'a1' else 'b1' end, 32), 'hex'), now(), now() + interval '1 hour'
from core.support_operators where email like 'race-%@example.invalid';
SQL
psql -v ON_ERROR_STOP=1 -q >/dev/null <<'SQL' &
begin;
select id from core.support_operators where email = 'race-a@example.invalid' for update;
select pg_sleep(8);
rollback;
SQL
holder=$!
ready=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if psql -tA -c "select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep%'" | grep -qx 1; then
    ready=1
    break
  fi
  sleep 0.2
done
if [[ "$ready" != 1 ]]; then
  echo "the row lock was not held in time"
  wait "$holder" || true
  exit 1
fi
set +e
out=$(psql -v ON_ERROR_STOP=1 -c "set lock_timeout = '1s'; select core.staff_set_status((select s.id from core.support_operator_sessions s join core.support_operators o on o.id = s.operator_id where o.email = 'race-b@example.invalid'), decode(repeat('b1', 32), 'hex'), (select id from core.support_operators where email = 'race-a@example.invalid'), 'suspended');" 2>&1)
code=$?
set -e
wait "$holder" || true
active=$(psql -tA -c "select count(*) from core.support_operators where email like 'race-%@example.invalid' and status = 'active'")
if [[ "$code" -eq 0 ]]; then
  echo "expected the suspension to wait on the active-operator lock, but it completed: $out"
  exit 1
fi
if ! grep -Eq 'lock timeout|canceling statement due to lock timeout' <<<"$out"; then
  echo "expected a lock timeout, got: $out"
  exit 1
fi
if [[ "$active" != "2" ]]; then
  echo "expected both operators still active, got $active"
  exit 1
fi
echo "cross-suspension waited on the lock and changed nothing"
