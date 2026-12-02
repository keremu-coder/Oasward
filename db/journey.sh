#!/usr/bin/env bash
# Runs the signed-in purchase journey (journey/*.journey.ts) against a throwaway Postgres with every core migration applied.
# It drives the real route handlers with real signed cookies. Nothing here touches production. Needs PGHOST, PGUSER, PGPASSWORD.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
name="oasward_journey_$$"
work="$(mktemp -d)"
cleanup() { dropdb --if-exists "$name" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT
createdb "$name"
export PGDATABASE="$name"
for f in "$here"/db/core/*.sql; do psql -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done
psql -v ON_ERROR_STOP=1 -q -c "alter role oasward_app login password 'journey-app'; alter role oasward_auth login password 'journey-auth';" >/dev/null
export OASWARD_CORE_URL="postgres://oasward_app:journey-app@${PGHOST:-localhost}:${PGPORT:-5432}/$name"
export OASWARD_CORE_AUTH_URL="postgres://oasward_auth:journey-auth@${PGHOST:-localhost}:${PGPORT:-5432}/$name"
export MAVREN_STORE=file
export MAVREN_SESSION_SECRET="journey-session-secret-journey-session-secret"
export MAVREN_ORIGIN="https://journey.test"
export JOURNEY_DIR="$work"
cd "$here"
exec npx tsx --test --test-concurrency=1 journey/*.journey.ts
