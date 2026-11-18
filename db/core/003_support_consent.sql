-- Oasward core, step 3: support access only with the owner's consent (roadmap C5).
-- Support can see a company's support report by default. Anything more needs an owner decision with a fresh
-- authentication, lasts at most 24 hours, names its reason, can be revoked at once, and every use is written to
-- the company's audit trail. There is deliberately no scope that reads raw records.

set role oasward_core;
set search_path = core, pg_temp;

create table support_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  granted_by uuid not null references identities(id),
  authority_id uuid not null references owner_authorities(id),
  step_up_id uuid not null references step_up_events(id),
  scope text not null check (scope in ('diagnostics', 'read_summary')),
  reason text not null check (length(btrim(reason)) >= 10),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references identities(id),
  created_at timestamptz not null default now(),
  check (expires_at > starts_at and expires_at <= starts_at + interval '24 hours')
);
create index support_grants_open on support_grants (tenant_id, scope) where revoked_at is null;
alter table support_grants enable row level security;
alter table support_grants force row level security;
create policy tenant_isolation on support_grants using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create trigger support_grants_no_delete before delete on support_grants for each row execute function core.refuse_change();

create function core.support_grant_guard() returns trigger
language plpgsql
as $$
begin
  if (new.id, new.tenant_id, new.granted_by, new.authority_id, new.step_up_id, new.scope, new.reason, new.starts_at, new.expires_at, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.granted_by, old.authority_id, old.step_up_id, old.scope, old.reason, old.starts_at, old.expires_at, old.created_at) then
    raise exception 'grant_immutable: a support grant can only be revoked';
  end if;
  if old.revoked_at is not null and (new.revoked_at is distinct from old.revoked_at or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'grant_closed: a revoked grant stays revoked';
  end if;
  return new;
end $$;
create trigger support_grants_guard before update on support_grants for each row execute function core.support_grant_guard();

create function core.grant_support_access(p_tenant uuid, p_actor uuid, p_scope text, p_reason text, p_hours int, p_step_up uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare auth uuid; su step_up_events; g uuid;
begin
  perform core.need_context(p_tenant);
  if p_hours is null or p_hours < 1 or p_hours > 24 then raise exception 'duration_refused: choose 1 to 24 hours'; end if;
  auth := core.active_authority(p_tenant, p_actor, null);
  if auth is null then raise exception 'owner_authority_required: only an active owner can allow support access'; end if;
  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then allow';
  end if;
  insert into support_grants (tenant_id, granted_by, authority_id, step_up_id, scope, reason, expires_at)
  values (p_tenant, p_actor, auth, p_step_up, p_scope, p_reason, now() + make_interval(hours => p_hours)) returning id into g;
  update step_up_events set consumed_at = now() where id = p_step_up;
  perform core.log(p_tenant, p_actor, 'support.granted', 'support_grant', g::text, jsonb_build_object('scope', p_scope, 'hours', p_hours, 'reason', p_reason), p_correlation);
  perform core.emit(p_tenant, 'support.granted', 'support-granted-' || g::text, jsonb_build_object('grant_id', g, 'scope', p_scope, 'hours', p_hours));
  return g;
end $$;

create function core.revoke_support_access(p_tenant uuid, p_actor uuid, p_grant uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r support_grants;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_actor, null) is null then raise exception 'owner_authority_required: only an active owner can end support access'; end if;
  select * into r from support_grants where id = p_grant and tenant_id = p_tenant for update;
  if not found then raise exception 'grant_not_found'; end if;
  if r.revoked_at is not null then return; end if;
  update support_grants set revoked_at = now(), revoked_by = p_actor where id = p_grant;
  perform core.log(p_tenant, p_actor, 'support.revoked', 'support_grant', p_grant::text, jsonb_build_object('scope', r.scope), p_correlation);
end $$;

create function core.support_access_active(p_tenant uuid, p_scope text) returns boolean
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  return exists (select 1 from support_grants where tenant_id = p_tenant and scope = p_scope and revoked_at is null and starts_at <= now() and expires_at > now());
end $$;

-- Every time support staff use a grant, this writes it to the company's audit trail. It refuses when no grant is open.
create function core.record_support_access(p_tenant uuid, p_scope text, p_staff text, p_what text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if length(btrim(coalesce(p_staff, ''))) < 2 then raise exception 'staff_required: name the person at Oasward'; end if;
  if not core.support_access_active(p_tenant, p_scope) then raise exception 'no_open_grant: the owner has not allowed this, or it has ended'; end if;
  perform core.log(p_tenant, null, 'support.accessed', 'support_grant', p_scope, jsonb_build_object('staff', p_staff, 'what', coalesce(p_what, ''), 'scope', p_scope), p_correlation);
end $$;

create function core.list_support_grants(p_tenant uuid) returns table (id uuid, scope text, reason text, starts_at timestamptz, expires_at timestamptz, revoked_at timestamptz, state text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  return query select g.id, g.scope, g.reason, g.starts_at, g.expires_at, g.revoked_at,
    case when g.revoked_at is not null then 'revoked' when g.expires_at <= now() then 'expired' else 'open' end
    from support_grants g where g.tenant_id = p_tenant order by g.created_at desc;
end $$;

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.grant_support_access(uuid, uuid, text, text, int, uuid, text), core.revoke_support_access(uuid, uuid, uuid, text),
  core.support_access_active(uuid, text), core.record_support_access(uuid, text, text, text, text), core.list_support_grants(uuid) from public;
grant execute on function core.grant_support_access(uuid, uuid, text, text, int, uuid, text), core.revoke_support_access(uuid, uuid, uuid, text),
  core.support_access_active(uuid, text), core.record_support_access(uuid, text, text, text, text), core.list_support_grants(uuid) to oasward_app;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities to oasward_app;
