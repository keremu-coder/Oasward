# Platform support database security foundation

Status: design and migration specification only. Not applied to any database.

## Why this boundary is separate

The customer application connects as `oasward_app`. The existing `core.record_support_access` function accepts a free-text staff name and is executable by `oasward_app`. That does not establish an Oasward operator's identity.

Platform support must not reuse customer owner or CEO identities. A customer grant is necessary but not sufficient: every support read must also prove that the operator and their session are active.

The canonical migration source has now been located: `db/core/001_foundation.sql` through `db/core/043_mismatch_resolution.sql`. The live database's 43 migration records align with this ordered migration series. `db/test.sh` applies these SQL files in order to a throwaway PostgreSQL database and runs `db/tests/*.sql`; `db/journey.sh` also creates a throwaway database and applies the same sequence before exercising route handlers. The next implementation must add migration 044 to `db/core/` and matching coverage to `db/tests/`, then run the existing isolated database test harness. Never apply this migration to production without explicit approval.

## Target database boundary

Create a dedicated `platform_support` schema. Keep it separate from customer identities and customer business tables.

Create a dedicated database role named `oasward_support` with these properties:

- No superuser, database creation, role creation, replication or RLS bypass.
- No membership in `oasward_app`, `oasward_auth`, `oasward_core` or `service_role`.
- No direct read access to customer business tables.
- No direct insert, update or delete access to support audit records.
- Initially `NOLOGIN`. Enable login only when a separate support service has been deployed and its credential can be stored only in that service's secret store.
- Never put the support database URL in the customer-facing Oasward application runtime.

The role must not be granted to the existing application roles. The support service must have its own deployment boundary and database credential.

## Proposed tables

The following objects are the migration design. Names and constraints must be reconciled against the canonical migration history before they become an executable migration.

```sql
create schema if not exists platform_support;

create table platform_support.operators (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null,
  status text not null check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table platform_support.credentials (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references platform_support.operators(id),
  credential_id text not null unique,
  public_key bytea not null,
  sign_count bigint not null default 0 check (sign_count >= 0),
  transports text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table platform_support.sessions (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  operator_id uuid not null references platform_support.operators(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  check (expires_at > created_at)
);

create table platform_support.access_events (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid references platform_support.operators(id),
  tenant_id uuid,
  grant_id uuid,
  requested_scope text not null,
  action text not null,
  outcome text not null check (outcome in ('allowed', 'denied')),
  reason_code text not null,
  request_id text,
  occurred_at timestamptz not null default now()
);

create index platform_support_sessions_operator_idx
  on platform_support.sessions(operator_id, expires_at);

create index platform_support_access_events_tenant_idx
  on platform_support.access_events(tenant_id, occurred_at desc);

create index platform_support_access_events_operator_idx
  on platform_support.access_events(operator_id, occurred_at desc);

alter table platform_support.operators enable row level security;
alter table platform_support.credentials enable row level security;
alter table platform_support.sessions enable row level security;
alter table platform_support.access_events enable row level security;

revoke all on schema platform_support from public, anon, authenticated,
  oasward_app, oasward_auth, oasward_core, service_role;
revoke all on all tables in schema platform_support from public, anon,
  authenticated, oasward_app, oasward_auth, oasward_core, service_role;
revoke all on all sequences in schema platform_support from public, anon,
  authenticated, oasward_app, oasward_auth, oasward_core, service_role;

-- This role is a boundary placeholder until the isolated support service is ready.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'oasward_support') then
    create role oasward_support nologin nosuperuser nocreatedb nocreaterole
      noreplication nobypassrls;
  end if;
end
$$;

grant usage on schema platform_support to oasward_support;
```

Do not grant table privileges to `oasward_support`. The eventual service should use narrowly scoped database functions. Those functions must validate operator status, session hash, exact tenant, exact customer grant, allowed scope, grant expiry and revocation on every request, then append an audit event. They must not accept a display name as identity.

## Authorization contract for every support read

A support read is allowed only when all conditions hold:

1. The request arrives at the isolated support service.
2. The opaque session token hashes to a live, unrevoked database session.
3. The session belongs to an active operator.
4. The named customer grant belongs to the exact tenant in the request.
5. The grant has started, has not expired and has not been revoked.
6. The requested scope exactly matches the grant scope.
7. The requested action is on the allowlist for that scope.
8. The database records the decision before any customer data is returned.

Only these initial scopes are in scope:

- `diagnostics`
- `read_summary`

No raw records, customer secrets, credentials, payment actions, owner impersonation, customer mutation, arbitrary SQL or cross-tenant search.

A failed check must deny the read and record a denial event. Revocation must affect the next request, not merely the next login. Audit rows must not be editable or deletable by the support service.

## Existing function containment

The existing `core.record_support_access(uuid,text,text,text,text)` function accepts a caller-supplied staff label. It is not a platform operator authentication mechanism.

Do not simply revoke its `oasward_app` execute grant in isolation: existing support routes may depend on it, and an uncoordinated revoke could break a live customer workflow. Before changing it:

1. Locate every call site in the current branch and deployed application.
2. Replace the old path with the new operator-session authorization path.
3. Add tests proving the customer application cannot invoke the new support authorization functions.
4. Revoke the old execute grants from `PUBLIC`, `oasward_app`, `oasward_auth` and `oasward_core` as appropriate to the final call graph.
5. Confirm the customer owner grant/revoke functions still work through their intended customer application path.

## Migration and release sequence

1. Add migration `db/core/044_platform_support.sql` after reviewing the live role and function grants.
2. Add `db/tests/44_platform_support.sql` and use the existing `db/test.sh` harness against a throwaway PostgreSQL database.
3. Add journey coverage only after a separate support service and its authentication flow exist.
4. Include a rollback plan that disables the support role and functions without deleting audit evidence. Do not drop audit tables as a rollback shortcut.
5. Test denied cross-tenant access, wrong grant ID, wrong scope, expired grant, revoked grant, suspended operator, expired session and session revocation.
6. Verify `oasward_app` cannot read support tables, create an operator, mint a support session or record a fabricated operator access.
7. Only after a separate support service exists, provision the login credential directly into that service's secret store. Do not expose it to the customer-facing app.
8. Production migration and secret provisioning require explicit approval. No production change is authorized by this document.

## Current safety status

- No production SQL has been applied.
- No database role or credential has been created.
- No customer grant or audit record has been changed.
- No production secret or deployment has been changed.
- This document is not an executable migration.
