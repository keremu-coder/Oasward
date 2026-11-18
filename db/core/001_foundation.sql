-- Oasward core: the structured foundation (tenants, authority, holds, evidence, audit, outbox).
--
-- Design rules this file enforces in the database, not in the app:
--  * Every row belongs to one tenant. Row-level security hides other tenants' rows. A request that has not
--    named its tenant sees nothing (deny by default).
--  * Money is whole minor units (bigint) with an explicit currency code. There is no floating point.
--  * Only the functions in this file change business data. The app role has no INSERT/UPDATE/DELETE on tables.
--  * A critical hold is released or rejected only by an active owner authority, with one fresh authentication,
--    one reason, one atomic change, one audit event, one outbox event. A role such as admin can never do it.
--  * The audit trail is append-only and hash-linked per tenant. Evidence content fields cannot be changed.
--
-- Honest limits (see docs/): the database cannot verify a passkey or a signature. The auth service records a
-- step-up event after it verified one. The app resolves the tenant from the session. Neither is proven here.

create schema if not exists core;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'oasward_core') then create role oasward_core nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'oasward_app') then create role oasward_app nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'oasward_auth') then create role oasward_auth nologin; end if;
end $$;

grant usage on schema core to oasward_app, oasward_auth;
alter schema core owner to oasward_core;

set role oasward_core;
set search_path = core, pg_temp;

-- ---------------------------------------------------------------- tenant context

create function core.current_tenant() returns uuid
language sql stable
as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- The server calls this once per transaction, after it resolved the tenant from the signed-in session.
create function core.use_tenant(p_tenant uuid) returns void
language plpgsql
as $$
begin
  if p_tenant is null then raise exception 'tenant_required'; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
end $$;

create function core.money_ok(p_amount bigint, p_currency text) returns boolean
language sql immutable
as $$ select p_amount is not null and p_amount > 0 and p_currency ~ '^[A-Z]{3}$' $$;

-- ---------------------------------------------------------------- organisation and identity

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) >= 2),
  country char(2) not null check (country ~ '^[A-Z]{2}$'),
  base_currency char(3) not null check (base_currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now()
);

create table identities (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) >= 2),
  created_at timestamptz not null default now()
);

create table legal_entities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  registration_no text,
  country char(2) not null check (country ~ '^[A-Z]{2}$'),
  unique (id, tenant_id)
);

create table role_permissions (
  role text not null,
  permission text not null,
  primary key (role, permission)
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  identity_id uuid not null references identities(id),
  role text not null check (role in ('owner', 'director', 'finance', 'procurement', 'storekeeper', 'auditor', 'admin', 'employee', 'system')),
  status text not null default 'active' check (status in ('active', 'suspended', 'removed')),
  created_at timestamptz not null default now(),
  unique (tenant_id, identity_id)
);

-- Who is the owner in law. A role name never makes someone an owner; a record here does.
create table owner_authorities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  identity_id uuid not null references identities(id),
  kind text not null check (kind in ('owner', 'authorised_representative')),
  legal_basis text not null check (length(btrim(legal_basis)) >= 5),
  legal_entity_id uuid,
  granted_by uuid not null references identities(id),
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references identities(id),
  created_at timestamptz not null default now(),
  foreign key (legal_entity_id, tenant_id) references legal_entities (id, tenant_id),
  check (valid_to is null or valid_to > valid_from)
);
create unique index owner_authority_one_active on owner_authorities (tenant_id, identity_id, coalesce(legal_entity_id, '00000000-0000-0000-0000-000000000000'::uuid)) where revoked_at is null;

-- A fresh authentication, recorded by the auth service after it verified the passkey. One decision uses one.
create table step_up_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  identity_id uuid not null references identities(id),
  method text not null check (method in ('passkey', 'totp', 'recovery')),
  verified_at timestamptz not null default now(),
  consumed_at timestamptz
);

-- ---------------------------------------------------------------- holds

create table critical_holds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  legal_entity_id uuid,
  subject_type text not null check (length(btrim(subject_type)) > 0),
  subject_ref text not null check (length(btrim(subject_ref)) > 0),
  amount_minor bigint not null,
  currency char(3) not null,
  severity text not null default 'critical' check (severity in ('critical', 'standard')),
  state text not null default 'ACTIVE' check (state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED', 'RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED')),
  reason text not null check (length(btrim(reason)) >= 5),
  required_evidence_types text[] not null default '{}',
  raised_by uuid not null references identities(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  foreign key (legal_entity_id, tenant_id) references legal_entities (id, tenant_id),
  check (core.money_ok(amount_minor, currency))
);
create index critical_holds_open on critical_holds (tenant_id, state);

create table hold_decisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  hold_id uuid not null references critical_holds(id),
  decision text not null check (decision in ('release', 'reject')),
  override_policy boolean not null default false,
  decided_by uuid not null references identities(id),
  authority_id uuid not null references owner_authorities(id),
  step_up_id uuid not null references step_up_events(id),
  reason text not null check (length(btrim(reason)) >= 10),
  idempotency_key text not null check (length(idempotency_key) between 8 and 200),
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  unique (hold_id)
);

-- ---------------------------------------------------------------- evidence

create table evidence_objects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  legal_entity_id uuid,
  subject_type text not null check (length(btrim(subject_type)) > 0),
  subject_ref text not null check (length(btrim(subject_ref)) > 0),
  evidence_type text not null check (evidence_type in ('declaration', 'independent_confirmation', 'external_document', 'physical_measurement', 'device_reading', 'bank_confirmation', 'inspection', 'calculation', 'investigator_finding')),
  source_identity text not null check (length(btrim(source_identity)) > 0),
  submitted_by uuid not null references identities(id),
  captured_at timestamptz not null default now(),
  event_at timestamptz,
  device_id text,
  storage_ref text not null check (length(btrim(storage_ref)) > 0),
  sha256 bytea not null check (octet_length(sha256) = 32),
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'VALIDATED', 'INDEPENDENTLY_VERIFIED', 'ACCEPTED', 'REJECTED')),
  known_limitations text not null default '',
  retention_class text not null default 'standard',
  created_at timestamptz not null default now(),
  foreign key (legal_entity_id, tenant_id) references legal_entities (id, tenant_id)
);
create index evidence_subject on evidence_objects (tenant_id, subject_type, subject_ref);

create table evidence_custody (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  evidence_id uuid not null references evidence_objects(id),
  action text not null check (action in ('submitted', 'validated', 'verified', 'accepted', 'rejected', 'accessed')),
  actor uuid not null references identities(id),
  at timestamptz not null default now(),
  detail text not null default ''
);

-- ---------------------------------------------------------------- audit and outbox

create table audit_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  seq bigint not null,
  actor uuid,
  action text not null check (length(btrim(action)) > 0),
  target_type text not null,
  target_id text not null,
  occurred_at timestamptz not null default clock_timestamp(),
  source text not null default 'core',
  correlation_id text,
  evidence_refs uuid[] not null default '{}',
  payload jsonb not null default '{}',
  prev_hash bytea not null,
  hash bytea not null,
  unique (tenant_id, seq)
);

-- A checkpoint is signed outside the database with a key the database never holds.
create table audit_checkpoints (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  seq bigint not null,
  hash bytea not null,
  signed_by text not null,
  signature bytea not null,
  created_at timestamptz not null default now()
);

create table outbox_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  event_type text not null,
  event_version int not null default 1,
  dedupe_key text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  attempts int not null default 0,
  unique (tenant_id, dedupe_key)
);

-- ---------------------------------------------------------------- permissions (deny by default)

insert into role_permissions (role, permission) values
  ('system', 'hold.create'), ('system', 'evidence.submit'), ('system', 'evidence.verify'),
  ('finance', 'hold.create'), ('finance', 'evidence.submit'),
  ('procurement', 'hold.create'), ('procurement', 'evidence.submit'),
  ('storekeeper', 'evidence.submit'),
  ('employee', 'evidence.submit'),
  ('director', 'evidence.submit'), ('director', 'evidence.verify'),
  ('auditor', 'evidence.verify'), ('auditor', 'evidence.accept'), ('auditor', 'audit.read'),
  ('owner', 'evidence.submit'), ('owner', 'evidence.verify'), ('owner', 'evidence.accept'), ('owner', 'audit.read'), ('owner', 'hold.create'),
  ('admin', 'member.manage');
-- Nobody holds 'hold.release' or 'authority.grant' by role. Those come only from an owner authority record.

create function core.has_permission(p_tenant uuid, p_identity uuid, p_permission text) returns boolean
language sql stable security definer set search_path = core, pg_temp
as $$
  select exists (
    select 1 from memberships m join role_permissions rp on rp.role = m.role
    where m.tenant_id = p_tenant and m.identity_id = p_identity and m.status = 'active' and rp.permission = p_permission
  )
$$;

create function core.active_authority(p_tenant uuid, p_identity uuid, p_entity uuid) returns uuid
language sql stable security definer set search_path = core, pg_temp
as $$
  select a.id from owner_authorities a
  where a.tenant_id = p_tenant and a.identity_id = p_identity and a.revoked_at is null
    and a.valid_from <= now() and (a.valid_to is null or a.valid_to > now())
    and (a.legal_entity_id is null or a.legal_entity_id is not distinct from p_entity)
    and exists (select 1 from memberships m where m.tenant_id = p_tenant and m.identity_id = p_identity and m.status = 'active')
  order by (a.legal_entity_id is null) desc
  limit 1
$$;

-- ---------------------------------------------------------------- audit chain (trigger: server cannot skip it)

create function core.audit_hash(e audit_events) returns bytea
language sql immutable
as $$
  select sha256(convert_to(concat_ws('|', e.tenant_id::text, e.seq::text, coalesce(e.actor::text, ''), e.action, e.target_type, e.target_id,
    to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), e.source, coalesce(e.correlation_id, ''),
    coalesce(array_to_string(e.evidence_refs, ','), ''), e.payload::text), 'UTF8') || e.prev_hash)
$$;

create function core.audit_before_insert() returns trigger
language plpgsql
as $$
declare last_seq bigint; last_hash bytea;
begin
  -- One writer per tenant at a time keeps the chain in one line even when many requests commit together.
  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text, 42));
  select seq, hash into last_seq, last_hash from audit_events where tenant_id = new.tenant_id order by seq desc limit 1;
  new.seq := coalesce(last_seq, 0) + 1;
  new.prev_hash := coalesce(last_hash, decode(repeat('00', 32), 'hex'));
  new.hash := core.audit_hash(new);
  return new;
end $$;
create trigger audit_events_chain before insert on audit_events for each row execute function core.audit_before_insert();

create function core.refuse_change() returns trigger
language plpgsql
as $$
begin
  raise exception 'append_only: % on % is not allowed', tg_op, tg_table_name;
end $$;
create trigger audit_no_change before update or delete on audit_events for each row execute function core.refuse_change();
create trigger audit_no_truncate before truncate on audit_events for each statement execute function core.refuse_change();
create trigger checkpoint_no_change before update or delete on audit_checkpoints for each row execute function core.refuse_change();
create trigger custody_no_change before update or delete on evidence_custody for each row execute function core.refuse_change();
create trigger decision_no_change before update or delete on hold_decisions for each row execute function core.refuse_change();
create trigger evidence_no_delete before delete on evidence_objects for each row execute function core.refuse_change();
create trigger hold_no_delete before delete on critical_holds for each row execute function core.refuse_change();
create trigger authority_no_delete before delete on owner_authorities for each row execute function core.refuse_change();

-- Evidence content never changes after submission. Only its review state moves.
create function core.evidence_guard() returns trigger
language plpgsql
as $$
begin
  if (new.id, new.tenant_id, new.legal_entity_id, new.subject_type, new.subject_ref, new.evidence_type, new.source_identity, new.submitted_by,
      new.captured_at, new.event_at, new.device_id, new.storage_ref, new.sha256, new.known_limitations, new.retention_class)
     is distinct from
     (old.id, old.tenant_id, old.legal_entity_id, old.subject_type, old.subject_ref, old.evidence_type, old.source_identity, old.submitted_by,
      old.captured_at, old.event_at, old.device_id, old.storage_ref, old.sha256, old.known_limitations, old.retention_class) then
    raise exception 'evidence_immutable: the content of an evidence object cannot be changed';
  end if;
  return new;
end $$;
create trigger evidence_content_guard before update on evidence_objects for each row execute function core.evidence_guard();

-- A hold's facts cannot be edited. Only its state moves, and a critical hold only leaves "open" through the owner function.
create function core.hold_guard() returns trigger
language plpgsql
as $$
begin
  if (new.id, new.tenant_id, new.legal_entity_id, new.subject_type, new.subject_ref, new.amount_minor, new.currency, new.severity, new.reason, new.required_evidence_types, new.raised_by, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.legal_entity_id, old.subject_type, old.subject_ref, old.amount_minor, old.currency, old.severity, old.reason, old.required_evidence_types, old.raised_by, old.created_at) then
    raise exception 'hold_immutable: the facts of a hold cannot be changed';
  end if;
  if old.state in ('RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED') and new.state is distinct from old.state then
    raise exception 'hold_closed: a closed hold does not reopen';
  end if;
  if old.severity = 'critical' and new.state in ('RELEASED_BY_OWNER', 'REJECTED_BY_OWNER', 'CANCELLED')
     and coalesce(current_setting('core.owner_decision', true), '') <> 'on' then
    raise exception 'owner_authority_required: a critical hold is closed only by the owner decision function';
  end if;
  return new;
end $$;
create trigger hold_state_guard before update on critical_holds for each row execute function core.hold_guard();

create function core.verify_audit_chain(p_tenant uuid) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare r audit_events; expected_prev bytea := decode(repeat('00', 32), 'hex'); expected_seq bigint := 1;
begin
  for r in select * from audit_events where tenant_id = p_tenant order by seq loop
    if r.seq <> expected_seq or r.prev_hash <> expected_prev or r.hash <> core.audit_hash(r) then return r.seq; end if;
    expected_prev := r.hash; expected_seq := expected_seq + 1;
  end loop;
  return null;
end $$;

-- A checkpoint must agree with the chain it claims to cover.
create function core.chain_matches_checkpoint(p_tenant uuid, p_checkpoint bigint) returns boolean
language sql stable security definer set search_path = core, pg_temp
as $$
  select exists (select 1 from audit_checkpoints c join audit_events e on e.tenant_id = c.tenant_id and e.seq = c.seq
                 where c.id = p_checkpoint and c.tenant_id = p_tenant and e.hash = c.hash)
$$;

create function core.log(p_tenant uuid, p_actor uuid, p_action text, p_type text, p_target text, p_payload jsonb, p_correlation text, p_evidence uuid[] default '{}') returns void
language plpgsql
as $$
begin
  insert into audit_events (tenant_id, actor, action, target_type, target_id, payload, correlation_id, evidence_refs)
  values (p_tenant, p_actor, p_action, p_type, p_target, coalesce(p_payload, '{}'), p_correlation, coalesce(p_evidence, '{}'));
end $$;

create function core.emit(p_tenant uuid, p_type text, p_dedupe text, p_payload jsonb) returns void
language plpgsql
as $$
begin
  insert into outbox_events (tenant_id, event_type, dedupe_key, payload) values (p_tenant, p_type, p_dedupe, p_payload)
  on conflict (tenant_id, dedupe_key) do nothing;
end $$;

-- ---------------------------------------------------------------- the functions the app calls

create function core.need_context(p_tenant uuid) returns void
language plpgsql stable
as $$
begin
  if p_tenant is null or core.current_tenant() is distinct from p_tenant then
    raise exception 'tenant_context_mismatch: the request did not resolve this tenant';
  end if;
end $$;

-- A new organisation and its first owner authority. The legal basis is a document reference, not a claim.
create function core.establish_organization(p_name text, p_country text, p_currency text, p_owner_name text, p_legal_basis text, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare t uuid := gen_random_uuid(); i uuid; a uuid;
begin
  -- The new tenant is named before its first row, so row-level security applies to the very first insert too.
  perform set_config('app.tenant_id', t::text, true);
  insert into organizations (id, name, country, base_currency) values (t, p_name, p_country, p_currency);
  i := gen_random_uuid();
  insert into identities (id, display_name) values (i, p_owner_name);
  insert into memberships (tenant_id, identity_id, role) values (t, i, 'owner');
  insert into owner_authorities (tenant_id, identity_id, kind, legal_basis, granted_by) values (t, i, 'owner', p_legal_basis, i) returning id into a;
  perform core.log(t, i, 'organization.established', 'organization', t::text, jsonb_build_object('authority', a, 'legal_basis', p_legal_basis), p_correlation);
  return jsonb_build_object('tenant_id', t, 'owner_identity_id', i, 'authority_id', a);
end $$;

create function core.add_member(p_tenant uuid, p_actor uuid, p_name text, p_role text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'member.manage') and core.active_authority(p_tenant, p_actor, null) is null then
    raise exception 'permission_denied: member.manage';
  end if;
  if p_role = 'owner' then raise exception 'owner_role_is_not_granted_here: owner authority is granted only by an existing owner'; end if;
  i := gen_random_uuid();
  insert into identities (id, display_name) values (i, p_name);
  insert into memberships (tenant_id, identity_id, role) values (p_tenant, i, p_role);
  perform core.log(p_tenant, p_actor, 'member.added', 'identity', i::text, jsonb_build_object('role', p_role), p_correlation);
  return i;
end $$;

-- Only an active owner authority can grant owner authority. An administrator cannot grant it to themselves or anyone.
create function core.grant_owner_authority(p_tenant uuid, p_grantor uuid, p_identity uuid, p_kind text, p_legal_basis text, p_entity uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a uuid;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_grantor, null) is null then raise exception 'owner_authority_required: only an active owner can grant authority'; end if;
  if p_grantor = p_identity then raise exception 'self_grant_refused: authority is not granted to oneself'; end if;
  if not exists (select 1 from memberships where tenant_id = p_tenant and identity_id = p_identity and status = 'active') then raise exception 'not_a_member'; end if;
  insert into owner_authorities (tenant_id, identity_id, kind, legal_basis, legal_entity_id, granted_by) values (p_tenant, p_identity, p_kind, p_legal_basis, p_entity, p_grantor) returning id into a;
  perform core.log(p_tenant, p_grantor, 'authority.granted', 'identity', p_identity::text, jsonb_build_object('authority', a, 'kind', p_kind, 'legal_basis', p_legal_basis), p_correlation);
  return a;
end $$;

create function core.revoke_owner_authority(p_tenant uuid, p_actor uuid, p_authority uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare target owner_authorities; remaining int;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_actor, null) is null then raise exception 'owner_authority_required'; end if;
  select * into target from owner_authorities where id = p_authority and tenant_id = p_tenant and revoked_at is null for update;
  if not found then raise exception 'authority_not_found'; end if;
  select count(*) into remaining from owner_authorities where tenant_id = p_tenant and revoked_at is null and id <> p_authority and legal_entity_id is null and (valid_to is null or valid_to > now());
  if remaining = 0 and target.legal_entity_id is null then raise exception 'last_authority_refused: a company is never left without an owner authority'; end if;
  update owner_authorities set revoked_at = now(), revoked_by = p_actor where id = p_authority;
  perform core.log(p_tenant, p_actor, 'authority.revoked', 'identity', target.identity_id::text, jsonb_build_object('authority', p_authority), p_correlation);
end $$;

-- Recorded by the auth service after it verified the passkey (or six numbers). The app role cannot call this.
create function core.record_step_up(p_tenant uuid, p_identity uuid, p_method text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s uuid;
begin
  perform core.need_context(p_tenant);
  insert into step_up_events (tenant_id, identity_id, method) values (p_tenant, p_identity, p_method) returning id into s;
  perform core.log(p_tenant, p_identity, 'auth.step_up', 'identity', p_identity::text, jsonb_build_object('method', p_method), null);
  return s;
end $$;

create function core.create_hold(p_tenant uuid, p_actor uuid, p_entity uuid, p_subject_type text, p_subject_ref text, p_amount bigint, p_currency text,
  p_severity text, p_reason text, p_required text[], p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hold.create') then raise exception 'permission_denied: hold.create'; end if;
  insert into critical_holds (tenant_id, legal_entity_id, subject_type, subject_ref, amount_minor, currency, severity, reason, required_evidence_types, raised_by)
  values (p_tenant, p_entity, p_subject_type, p_subject_ref, p_amount, p_currency, p_severity, p_reason, coalesce(p_required, '{}'), p_actor) returning id into h;
  perform core.log(p_tenant, p_actor, 'hold.created', 'hold', h::text, jsonb_build_object('amount_minor', p_amount, 'currency', p_currency, 'severity', p_severity, 'reason', p_reason), p_correlation);
  perform core.emit(p_tenant, 'hold.created', 'hold-created-' || h::text, jsonb_build_object('hold_id', h, 'amount_minor', p_amount, 'currency', p_currency));
  return h;
end $$;

create function core.release_hold(p_tenant uuid, p_hold uuid, p_actor uuid, p_decision text, p_reason text, p_step_up uuid, p_idempotency_key text, p_override boolean, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h critical_holds; d hold_decisions; auth uuid; su step_up_events; missing text[] := '{}'; kind text; new_state text; overridden boolean := false;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('release', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, in at least 10 characters'; end if;
  if length(coalesce(p_idempotency_key, '')) < 8 then raise exception 'idempotency_key_required'; end if;

  -- The hold row is locked first, so two decisions on one hold run one after the other.
  select * into h from critical_holds where id = p_hold and tenant_id = p_tenant for update;
  if not found then raise exception 'hold_not_found'; end if;

  -- A repeat of a decision already taken returns the same answer and changes nothing.
  select * into d from hold_decisions where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then
    if d.hold_id = p_hold and d.decided_by = p_actor and d.decision = p_decision then
      return jsonb_build_object('replayed', true, 'hold_id', p_hold, 'state', h.state);
    end if;
    raise exception 'idempotency_key_reused: this key belongs to a different decision';
  end if;

  auth := core.active_authority(p_tenant, p_actor, h.legal_entity_id);
  if auth is null then raise exception 'owner_authority_required: only an active owner authority can decide a critical hold'; end if;

  if h.state not in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED') then raise exception 'hold_not_open: this hold is already %', h.state; end if;

  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then decide';
  end if;

  if p_decision = 'release' then
    select coalesce(array_agg(t), '{}') into missing from unnest(h.required_evidence_types) as t
      where not exists (select 1 from evidence_objects e where e.tenant_id = p_tenant and e.subject_type = h.subject_type and e.subject_ref = h.subject_ref
                        and e.evidence_type = t and e.state = 'ACCEPTED');
    if coalesce(array_length(missing, 1), 0) > 0 then
      if not coalesce(p_override, false) then
        raise exception 'policy_conditions_unmet: accepted evidence is missing: %', array_to_string(missing, ', ');
      end if;
      overridden := true;
    end if;
  end if;

  new_state := case p_decision when 'release' then 'RELEASED_BY_OWNER' else 'REJECTED_BY_OWNER' end;
  perform set_config('core.owner_decision', 'on', true);
  update critical_holds set state = new_state, version = version + 1, decided_at = now() where id = p_hold;
  perform set_config('core.owner_decision', 'off', true);
  insert into hold_decisions (tenant_id, hold_id, decision, override_policy, decided_by, authority_id, step_up_id, reason, idempotency_key)
  values (p_tenant, p_hold, p_decision, overridden, p_actor, auth, p_step_up, p_reason, p_idempotency_key);
  update step_up_events set consumed_at = now() where id = p_step_up;

  kind := case when overridden then 'hold.release.override' else 'hold.' || p_decision end;
  perform core.log(p_tenant, p_actor, kind, 'hold', p_hold::text,
    jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'currency', h.currency, 'authority', auth, 'missing_evidence', missing, 'override', overridden), p_correlation);
  perform core.emit(p_tenant, 'hold.decided', 'hold-decided-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'decision', p_decision, 'state', new_state));
  return jsonb_build_object('replayed', false, 'hold_id', p_hold, 'state', new_state);
end $$;

create function core.submit_evidence(p_tenant uuid, p_actor uuid, p_entity uuid, p_subject_type text, p_subject_ref text, p_type text, p_source text,
  p_storage_ref text, p_sha256 bytea, p_event_at timestamptz, p_device text, p_limits text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'evidence.submit') then raise exception 'permission_denied: evidence.submit'; end if;
  insert into evidence_objects (tenant_id, legal_entity_id, subject_type, subject_ref, evidence_type, source_identity, submitted_by, storage_ref, sha256, event_at, device_id, known_limitations)
  values (p_tenant, p_entity, p_subject_type, p_subject_ref, p_type, p_source, p_actor, p_storage_ref, p_sha256, p_event_at, p_device, coalesce(p_limits, '')) returning id into e;
  insert into evidence_custody (tenant_id, evidence_id, action, actor) values (p_tenant, e, 'submitted', p_actor);
  perform core.log(p_tenant, p_actor, 'evidence.submitted', 'evidence', e::text, jsonb_build_object('type', p_type, 'sha256', encode(p_sha256, 'hex')), p_correlation, array[e]);
  return e;
end $$;

create function core.advance_evidence(p_tenant uuid, p_evidence uuid, p_actor uuid, p_to text, p_note text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e evidence_objects; need text; act text;
begin
  perform core.need_context(p_tenant);
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant for update;
  if not found then raise exception 'evidence_not_found'; end if;
  if p_to = 'REJECTED' then
    if e.state = 'ACCEPTED' then raise exception 'accepted_evidence_is_not_rejected: record a new finding instead'; end if;
    need := 'evidence.verify'; act := 'rejected';
  elsif e.state = 'SUBMITTED' and p_to = 'VALIDATED' then need := 'evidence.verify'; act := 'validated';
  elsif e.state = 'VALIDATED' and p_to = 'INDEPENDENTLY_VERIFIED' then need := 'evidence.verify'; act := 'verified';
  elsif e.state = 'INDEPENDENTLY_VERIFIED' and p_to = 'ACCEPTED' then need := 'evidence.accept'; act := 'accepted';
  else raise exception 'bad_transition: % to %', e.state, p_to;
  end if;
  if not core.has_permission(p_tenant, p_actor, need) then raise exception 'permission_denied: %', need; end if;
  if p_to in ('INDEPENDENTLY_VERIFIED', 'ACCEPTED') then
    if p_actor = e.submitted_by then raise exception 'independence_required: the person who submitted it cannot verify or accept it'; end if;
    if e.evidence_type = 'declaration' then raise exception 'declaration_is_not_independent: record an independent confirmation as its own evidence'; end if;
  end if;
  update evidence_objects set state = p_to where id = p_evidence;
  insert into evidence_custody (tenant_id, evidence_id, action, actor, detail) values (p_tenant, p_evidence, act, p_actor, coalesce(p_note, ''));
  perform core.log(p_tenant, p_actor, 'evidence.' || act, 'evidence', p_evidence::text, jsonb_build_object('from', e.state, 'to', p_to), p_correlation, array[p_evidence]);
  return p_to;
end $$;

create function core.record_evidence_access(p_tenant uuid, p_evidence uuid, p_actor uuid, p_purpose text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') and not core.has_permission(p_tenant, p_actor, 'evidence.verify') then raise exception 'permission_denied: audit.read'; end if;
  if not exists (select 1 from evidence_objects where id = p_evidence and tenant_id = p_tenant) then raise exception 'evidence_not_found'; end if;
  insert into evidence_custody (tenant_id, evidence_id, action, actor, detail) values (p_tenant, p_evidence, 'accessed', p_actor, coalesce(p_purpose, ''));
  perform core.log(p_tenant, p_actor, 'evidence.accessed', 'evidence', p_evidence::text, jsonb_build_object('purpose', p_purpose), p_correlation, array[p_evidence]);
end $$;

-- ---------------------------------------------------------------- row-level security (defence in depth)

do $$
declare t text;
begin
  foreach t in array array['legal_entities', 'memberships', 'owner_authorities', 'step_up_events', 'critical_holds', 'hold_decisions', 'evidence_objects',
                           'evidence_custody', 'audit_events', 'audit_checkpoints', 'outbox_events']
  loop
    execute format('alter table core.%I enable row level security', t);
    execute format('alter table core.%I force row level security', t);
    execute format('create policy tenant_isolation on core.%I using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant())', t);
  end loop;
  alter table core.organizations enable row level security;
  alter table core.organizations force row level security;
  create policy tenant_isolation on core.organizations using (id = core.current_tenant()) with check (id = core.current_tenant());
end $$;
-- identities and role_permissions carry no tenant data worth hiding beyond a display name; the app reads them only through functions.
alter table core.identities enable row level security;
alter table core.identities force row level security;
create policy member_of_tenant on core.identities for select using (exists (select 1 from core.memberships m where m.identity_id = identities.id and m.tenant_id = core.current_tenant()));
-- Identities are created only inside the functions above (the app role has no INSERT grant), so a new row is allowed.
create policy created_by_functions on core.identities for insert with check (true);

-- The app role may read its own tenant (RLS filters) and call functions. It can change nothing directly.
reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on all functions in schema core from public, oasward_app, oasward_auth;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities to oasward_app;
grant execute on function core.use_tenant(uuid), core.current_tenant(), core.establish_organization(text, text, text, text, text, text), core.add_member(uuid, uuid, text, text, text),
  core.grant_owner_authority(uuid, uuid, uuid, text, text, uuid, text), core.revoke_owner_authority(uuid, uuid, uuid, text),
  core.create_hold(uuid, uuid, uuid, text, text, bigint, text, text, text, text[], text),
  core.release_hold(uuid, uuid, uuid, text, text, uuid, text, boolean, text),
  core.submit_evidence(uuid, uuid, uuid, text, text, text, text, text, bytea, timestamptz, text, text, text),
  core.advance_evidence(uuid, uuid, uuid, text, text, text), core.record_evidence_access(uuid, uuid, uuid, text, text),
  core.verify_audit_chain(uuid), core.chain_matches_checkpoint(uuid, bigint), core.has_permission(uuid, uuid, text) to oasward_app;
grant execute on function core.use_tenant(uuid), core.current_tenant(), core.record_step_up(uuid, uuid, text) to oasward_auth;
