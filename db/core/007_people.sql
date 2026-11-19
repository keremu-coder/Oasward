-- Oasward core, step 7: who the live-book people are in `core` (decision D5, option 1).
-- Each person who signs in to the live book (a seat) gets one identity and one role in `core`, made the first time they are needed.
-- The role comes from the seat's live role by a fixed table. Nobody becomes an owner this way: the owner is the owner authority already recorded.
-- A seat that later changes role is refused and a retired seat loses every permission at once.

set role oasward_core;
set search_path = core, pg_temp;

create table legacy_people (
  tenant_id uuid not null references organizations(id),
  seat text not null check (length(btrim(seat)) > 0),
  identity_id uuid not null references identities(id),
  live_role text not null,
  core_role text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, seat),
  unique (identity_id)
);
alter table legacy_people enable row level security;
alter table legacy_people force row level security;
create policy tenant_isolation on legacy_people using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.role_for_seat(p_live_role text) returns text
language sql immutable
as $$ select case p_live_role
  when 'finance' then 'finance' when 'procurement' then 'procurement' when 'site' then 'storekeeper'
  when 'counter' then 'auditor' when 'witness' then 'auditor' when 'system' then 'system' end $$;

create function core.legacy_person(p_tenant uuid, p_seat text, p_name text, p_live_role text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare lp legacy_people; r text := core.role_for_seat(p_live_role); i uuid; owner_id uuid; st text;
begin
  perform core.need_context(p_tenant);
  if p_live_role = 'chairman' then raise exception 'owner_is_not_mapped_here: the owner is the recorded owner authority'; end if;
  if r is null then raise exception 'unknown_seat_role: % has no role in the database', p_live_role; end if;
  select * into lp from legacy_people where tenant_id = p_tenant and seat = p_seat for update;
  if found then
    if lp.live_role <> p_live_role then raise exception 'role_changed: this seat changed role; the owner must retire it and add a new one'; end if;
    select status into st from memberships where tenant_id = p_tenant and identity_id = lp.identity_id;
    if st <> 'active' then raise exception 'seat_retired: this seat has been retired'; end if;
    return lp.identity_id;
  end if;
  select owner_identity into owner_id from legacy_orgs where tenant_id = p_tenant;
  i := gen_random_uuid();
  insert into identities (id, display_name) values (i, coalesce(nullif(btrim(p_name), ''), 'Seat ' || p_seat));
  insert into memberships (tenant_id, identity_id, role) values (p_tenant, i, r);
  insert into legacy_people (tenant_id, seat, identity_id, live_role, core_role) values (p_tenant, p_seat, i, p_live_role, r);
  perform core.log(p_tenant, owner_id, 'member.added', 'identity', i::text, jsonb_build_object('role', r, 'from_live_role', p_live_role), p_correlation);
  return i;
end $$;

create function core.legacy_retire(p_tenant uuid, p_seat text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare lp legacy_people; owner_id uuid;
begin
  perform core.need_context(p_tenant);
  select * into lp from legacy_people where tenant_id = p_tenant and seat = p_seat;
  if not found then return; end if;
  update memberships set status = 'removed' where tenant_id = p_tenant and identity_id = lp.identity_id and status <> 'removed';
  if found then
    select owner_identity into owner_id from legacy_orgs where tenant_id = p_tenant;
    perform core.log(p_tenant, owner_id, 'member.removed', 'identity', lp.identity_id::text, jsonb_build_object('from_live_role', lp.live_role), p_correlation);
  end if;
end $$;

-- What a person may do, by permission name. Names only.
create function core.my_permissions(p_tenant uuid, p_identity uuid) returns text[]
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  return coalesce((select array_agg(rp.permission order by rp.permission) from memberships m join role_permissions rp on rp.role = m.role
                   where m.tenant_id = p_tenant and m.identity_id = p_identity and m.status = 'active'), '{}');
end $$;

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.role_for_seat(text), core.legacy_person(uuid, text, text, text, text), core.legacy_retire(uuid, text, text), core.my_permissions(uuid, uuid) from public;
grant execute on function core.legacy_person(uuid, text, text, text, text), core.legacy_retire(uuid, text, text), core.my_permissions(uuid, uuid) to oasward_app;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities,
  core.budgets, core.suppliers, core.supplier_bank_accounts, core.requisitions, core.quotations, core.purchase_orders,
  core.deliveries, core.inventory_movements, core.invoices, core.invoice_matches, core.payments, core.legacy_people to oasward_app;
