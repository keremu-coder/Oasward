-- Oasward core, step 2: the mirror of the live book (strangler, decision D4).
-- The live app still decides. After it saves an owner decision, it copies that decision here, so the two can be
-- compared before anything depends on this schema. The mirror cannot approve or release anything the live book did not.
--
-- legacy_orgs maps a live-book company to a core tenant. It sits outside row-level security because it is read
-- before a tenant is known, and it holds only a key and two ids. The app role has no grant on it.

set role oasward_core;
set search_path = core, pg_temp;

create table legacy_orgs (
  legacy_key text primary key check (length(btrim(legacy_key)) > 0),
  tenant_id uuid not null unique references organizations(id),
  owner_identity uuid not null references identities(id),
  created_at timestamptz not null default now()
);

create table legacy_links (
  tenant_id uuid not null references organizations(id),
  kind text not null check (kind in ('hold')),
  legacy_key text not null check (length(btrim(legacy_key)) > 0),
  core_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, kind, legacy_key)
);
alter table legacy_links enable row level security;
alter table legacy_links force row level security;
create policy tenant_isolation on legacy_links using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

-- Finds the core company for a live-book company, creating it the first time. Returns ids only.
create function core.legacy_org(p_key text, p_name text, p_owner_name text, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare lo legacy_orgs; r jsonb;
begin
  select * into lo from legacy_orgs where legacy_key = p_key;
  if not found then
    r := core.establish_organization(p_name, 'NG', 'NGN', p_owner_name, 'Mirrored from the live book. No legal document recorded yet.', p_correlation);
    insert into legacy_orgs (legacy_key, tenant_id, owner_identity) values (p_key, (r->>'tenant_id')::uuid, (r->>'owner_identity_id')::uuid)
    on conflict (legacy_key) do nothing;
    select * into lo from legacy_orgs where legacy_key = p_key;
  end if;
  return jsonb_build_object('tenant_id', lo.tenant_id, 'owner_identity_id', lo.owner_identity);
end $$;

-- Copies one owner decision on one payment. The hold is created the first time the payment is decided.
-- It goes through release_hold, so it still needs the owner authority and a fresh authentication.
create function core.shadow_decide(p_tenant uuid, p_owner uuid, p_payment text, p_amount_minor bigint, p_currency text, p_subject text,
  p_decision text, p_reason text, p_step_up uuid, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h uuid;
begin
  perform core.need_context(p_tenant);
  select core_id into h from legacy_links where tenant_id = p_tenant and kind = 'hold' and legacy_key = p_payment;
  if h is null then
    h := core.create_hold(p_tenant, p_owner, null, 'payment', p_payment, p_amount_minor, p_currency, 'critical',
                          'Mirrored from the live book: ' || coalesce(p_subject, p_payment), '{}', p_correlation);
    insert into legacy_links (tenant_id, kind, legacy_key, core_id) values (p_tenant, 'hold', p_payment, h);
  end if;
  return core.release_hold(p_tenant, h, p_owner, p_decision, p_reason, p_step_up, 'shadow-' || p_payment || '-' || p_decision, false, p_correlation);
end $$;

-- For reconciliation: what the mirror holds for this company, by payment.
create function core.shadow_state(p_tenant uuid) returns table (payment text, amount_minor bigint, state text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  return query select l.legacy_key, h.amount_minor, h.state
               from legacy_links l join critical_holds h on h.id = l.core_id and h.tenant_id = l.tenant_id
               where l.tenant_id = p_tenant and l.kind = 'hold' order by l.legacy_key;
end $$;

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.legacy_org(text, text, text, text), core.shadow_decide(uuid, uuid, text, bigint, text, text, text, text, uuid, text), core.shadow_state(uuid) from public;
grant execute on function core.legacy_org(text, text, text, text), core.shadow_decide(uuid, uuid, text, bigint, text, text, text, text, uuid, text), core.shadow_state(uuid) to oasward_app;
-- Re-grant what 001 granted, because the line above removed table rights from the app role.
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities to oasward_app;
