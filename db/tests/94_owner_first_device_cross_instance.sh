#!/usr/bin/env bash
# The owner's FIRST device, registered from several application instances at the same moment.
# "Instance" here is a separate operating-system process with its own memory and its own working folder, so lib/exclusive.ts (in-memory, per process)
# cannot order them. They share only the persistence layer: the real db/mavren.sql functions (mavren_acquire, mavren_put) in a real Postgres, reached
# by the unchanged SupabaseStore. Needs a Postgres through the PG* variables. Throwaway database; nothing else is touched.
#   S1  six instances, lease ON,  all use the SAME spare code               -> exactly one registers
#   S2  six instances, lease OFF (it expires at once), a DIFFERENT spare each -> exactly one registers; only the winner's spare is used up
#   S3  after S2: a late instance holding a stale "register first device" pass and a valid spare code is refused (no silent replacement)
#   C   CONTROL: version check and lease removed from the shared layer       -> several register (so the test can see the failure)
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$here/../.."
fail() { echo "FAIL: $*" >&2; exit 1; }
N=${INSTANCES:-6}
work=$(mktemp -d); pids=()
cleanup() { for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null; done; rm -rf "$work"; for d in $dbs; do dropdb --force --if-exists "$d" >/dev/null 2>&1; done; }
dbs=""; trap cleanup EXIT
psql -d postgres -At -q -c "do \$\$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if; end \$\$;" >/dev/null || fail "roles"
port_base=$((20000 + RANDOM % 20000)); scen=0

env_for() {  # $1 = instance folder
  echo "MAVREN_STORE=supabase MAVREN_DB_URL=http://127.0.0.1:$port MAVREN_DB_KEY=test-key MAVREN_SESSION_SECRET=$(printf 'z%.0s' $(seq 1 40)) MAVREN_ORIGIN=https://door.example NODE_ENV=test MAVREN_DEVICE_CHECK=strict MAVREN_DATA_KEY=$(printf 'k%.0s' $(seq 1 32) | base64 | tr '+/' '-_' | tr -d '=')"
}
run() {  # $1 folder, rest = probe args ; prints the RESULT json
  local folder="$1"; shift
  ( cd "$folder" && env $(env_for "$folder") "$root/node_modules/.bin/tsx" --tsconfig "$root/tsconfig.json" "$here/94_owner_first_device.probe.ts" "$@" 2>&1 | grep '^RESULT ' | tail -1 | sed 's/^RESULT //' )
}
field() { python3 -c "import json,sys; d=json.loads(sys.stdin.read() or '{}'); print(d.get('$1',''))"; }

scenario() {  # $1 name, $2 mode lease|nolease, $3 same|distinct, $4 blind(0|1)
  scen=$((scen+1)); port=$((port_base + scen)); local db="oasward_n94_${scen}_$$"; dbs="$dbs $db"
  createdb "$db" || fail "createdb"
  psql -d "$db" -v ON_ERROR_STOP=1 -q -f "$root/db/mavren.sql" >/dev/null || fail "db/mavren.sql"
  SHIM_DB="postgresql://${PGUSER:-postgres}@/$db?host=${PGHOST:-/tmp}&port=${PGPORT:-5432}" SHIM_PORT=$port SHIM_BLIND=$4 "$root/node_modules/.bin/tsx" --tsconfig "$root/tsconfig.json" "$here/94_owner_first_device.probe.ts" shim > "$work/shim$scen.log" 2>&1 &
  pids+=($!); for i in $(seq 1 50); do grep -q READY "$work/shim$scen.log" 2>/dev/null && break; sleep 0.3; done; grep -q READY "$work/shim$scen.log" || { cat "$work/shim$scen.log"; fail "shim did not start"; }
  mkdir -p "$work/s$scen/prep"; local state="$work/s$scen/state.json"
  prep=$(run "$work/s$scen/prep" prepare "$state"); [ "$(echo "$prep" | field ok)" = "True" ] || fail "$1: could not prepare the owner: $prep"
  local goat=$(( $(date +%s%3N) + 14000 ))   # every instance starts its attempt at the same wall-clock moment
  local wp=()
  for i in $(seq 1 "$N"); do
    mkdir -p "$work/s$scen/i$i"; local pi=0; [ "$3" = distinct ] && pi=$((i-1))
    ( run "$work/s$scen/i$i" worker "$state" "$i" "$pi" "$goat" "$work/s$scen/key$i.json" "$2" > "$work/s$scen/r$i.json" ) &
    wp+=($!)
  done
  wait "${wp[@]}"
  ok=0; winner=0
  for i in $(seq 1 "$N"); do
    r=$(cat "$work/s$scen/r$i.json" 2>/dev/null); [ -n "$r" ] || fail "$1: instance $i gave no answer"
    echo "$r" | grep -q crashed && fail "$1: instance $i crashed: $r"
    if [ "$(echo "$r" | field ok)" = "True" ]; then ok=$((ok+1)); winner=$i; fi
  done
}

# ---- S1
scenario "S1 same spare, lease on" lease same 0
echo "S1: $ok of $N instances registered a first device"
[ "$ok" = "1" ] || fail "S1: expected exactly one registration, got $ok"
v=$(run "$work/s$scen/prep" verify "$work/s$scen/state.json" "$work/s$scen/key$winner.json" 0 - 1); [ "$(echo "$v" | field ok)" = "True" ] || fail "S1 verify: $v"
echo "S1 ok: one registration, the door holds one device, it is the winner's and opens the door"

# ---- S2
scenario "S2 distinct spares, lease off" nolease distinct 0
echo "S2: $ok of $N instances registered a first device (the lease was given up on purpose)"
[ "$ok" = "1" ] || fail "S2: expected exactly one registration, got $ok"
loser=$([ "$winner" = 1 ] && echo 1 || echo 0)   # spare index of some other instance (instance i uses spare i-1)
v=$(run "$work/s$scen/prep" verify "$work/s$scen/state.json" "$work/s$scen/key$winner.json" $((winner-1)) "$loser" 1); [ "$(echo "$v" | field ok)" = "True" ] || fail "S2 verify: $v"
echo "S2 ok: one registration with no lease; the winner's spare code is used up, a losing request's spare code is not"

# ---- S3: a stale first-device pass and a valid spare code, after the owner already has a device (same database as S2 is gone; rebuild quickly)
scenario "S3 late registration" lease same 0
[ "$ok" = "1" ] || fail "S3 setup: expected one registration, got $ok"
late="$work/s$scen/late"; mkdir -p "$late"
r=$(run "$late" worker "$work/s$scen/state.json" 99 1 0 "$late/key.json" lease)
[ "$(echo "$r" | field ok)" = "False" ] || fail "S3: a late registration with a stale pass and a valid spare code succeeded: $r"
echo "$r" | grep -qi "already registered" || fail "S3: unexpected refusal text: $r"
v=$(run "$work/s$scen/prep" verify "$work/s$scen/state.json" "$work/s$scen/key$winner.json" - - 1); [ "$(echo "$v" | field ok)" = "True" ] || fail "S3 verify (still exactly one device, still the first): $v"
echo "S3 ok: the first device was not replaced or added to"

# ---- CONTROL
scenario "C no version check, no lease" nolease same 1
echo "control: $ok of $N instances registered a first device when the shared layer had no version check and no lease"
[ "$ok" -ge 2 ] || fail "control: the test did not see a failure with the protections removed, so it cannot be trusted"
echo "94 ok: exactly one first device with $N separate instances (lease on, lease off, late stale pass); control without the database protections: $ok registered"
