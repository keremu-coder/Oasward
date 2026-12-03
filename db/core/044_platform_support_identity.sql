-- Oasward core, step 44: give platform support a verifiable identity boundary.
--
-- Customer consent remains in support_grants. This migration adds a separate operator
-- identity and short-lived authenticated session. The ordinary customer application
-- role cannot assert a staff name or write a support-access audit event.
--
-- This is the database foundation only. It deliberately creates no login credential,
-- no operator, and no active session. A separately deployed support-auth service must
-- establish verified sessions before any operator can use the restricted role.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'oasward_support') then
    create role oasward_support nologin;
  end if;
end $$;

grant usage on schema core to oasward_support;

set role oasward_core;
set search_path = core, pg_temp;

create table support_operators (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  created_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now()
);

create table support_operator_sessions (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references support_operators(id),
  token_hash bytea not null check (octet_length(token_hash) = 32),
  authenticated_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > authenticated_at and expires_at <= authenticated_at + interval '12 hours')
);
create index support_operator_sessions_live
  on support_operator_sessions (operator_id, expires_at)
  where revoked_at is null;

-- The support runtime receives no direct table access. These records are maintained
-- only by the trusted authentication/bootstrap service under a separately provisioned
-- database identity, which is intentionally not created by this migration.
revoke all on support_operators, support_operator_sessions from public, oasward_app, oasward_auth, oasward_support;
grant all on support_operators, support_operator_sessions to oasward_core;

create function core.support_operator_session_guard() returns trigger
language plpgsql
set search_path = core, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: support sessions cannot be deleted';
  end if;
  if (new.id, new.operator_id, new.token_hash, new.authenticated_at, new.expires_at, new.created_at)
     is distinct from
     (old.id, old.operator_id, old.token_hash, old.authenticated_at, old.expires_at, old.created_at) then
    raise exception 'session_immutable: a support session can only be revoked';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'session_closed: a revoked support session stays revoked';
  end if;
  return new;
end $$;

create trigger support_operator_sessions_guard
before update or delete on support_operator_sessions
for each row execute function core.support_operator_session_guard();

create function core.support_operator_guard() returns trigger
language plpgsql
set search_path = core, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'append_only: support operators cannot be deleted';
  end if;
  if (new.id, new.email, new.display_name, new.created_at)
     is distinct from
     (old.id, old.email, old.display_name, old.created_at) then
    raise exception 'operator_immutable: operator identity details cannot be rewritten';
  end if;
  if old.status <> new.status then
    if old.status <> 'active' or new.status not in ('suspended', 'revoked') then
      raise exception 'operator_status_transition_refused';
    end if;
    new.status_changed_at := now();
  elsif new.status_changed_at is distinct from old.status_changed_at then
    raise exception 'operator_status_immutable';
  end if;
  return new;
end $$;

create trigger support_operators_guard
before update or delete on support_operators
for each row execute function core.support_operator_guard();

-- Replace the old "staff name" audit entry point with a session-bound authorization
-- check. It returns false for denied access so the caller can commit the denial audit.
-- The caller MUST stop before reading customer data unless this returns true.
create function core.authorize_support_access(
  p_tenant uuid,
  p_operator uuid,
  p_session uuid,
  p_token_hash bytea,
  p_grant uuid,
  p_scope text,
  p_purpose text,
  p_correlation text
) returns boolean
language plpgsql
security definer
set search_path = core, pg_temp
as $$
declare
  operator_ok boolean := false;
  session_ok boolean := false;
  grant_ok boolean := false;
  allowed boolean := false;
  scope_value text := left(coalesce(p_scope, ''), 40);
  purpose_value text := left(btrim(coalesce(p_purpose, '')), 300);
begin
  perform core.need_context(p_tenant);

  select exists (
    select 1 from support_operators o
    where o.id = p_operator and o.status = 'active'
  ) into operator_ok;

  select exists (
    select 1 from support_operator_sessions s
    where s.id = p_session
      and s.operator_id = p_operator
      and s.token_hash = p_token_hash
      and s.revoked_at is null
      and s.authenticated_at <= now()
      and s.authenticated_at >= now() - interval '10 minutes'
      and s.expires_at > now()
  ) into session_ok;

  if scope_value in ('diagnostics', 'read_summary') then
    select exists (
      select 1 from support_grants g
      where g.id = p_grant
        and g.tenant_id = p_tenant
        and g.scope = scope_value
        and g.revoked_at is null
        and g.starts_at <= now()
        and g.expires_at > now()
    ) into grant_ok;
  end if;

  allowed := operator_ok and session_ok and grant_ok and length(purpose_value) between 5 and 300;

  perform core.log(
    p_tenant,
    null,
    case when allowed then 'support.access_authorized' else 'support.access_denied' end,
    'support_grant',
    coalesce(p_grant::text, scope_value),
    jsonb_build_object(
      'operator_id', p_operator,
      'session_id', p_session,
      'scope', scope_value,
      'purpose', purpose_value,
      'operator_active', operator_ok,
      'session_valid', session_ok,
      'customer_grant_active', grant_ok
    ),
    left(coalesce(p_correlation, 'support-access'), 120)
  );

  return allowed;
end $$;

-- Remove the legacy endpoint which trusted a caller-supplied employee name.
revoke all on function core.record_support_access(uuid, text, text, text, text)
  from public, oasward_app, oasward_auth, oasward_support;
revoke all on function core.authorize_support_access(uuid, uuid, uuid, bytea, uuid, text, text, text)
  from public, oasward_app, oasward_auth;
grant execute on function core.authorize_support_access(uuid, uuid, uuid, bytea, uuid, text, text, text)
  to oasward_support;

reset role;
