-- Oasward core, step 15 (Phase 3, slice B): assets that cannot quietly walk away.
--  * an asset has one custodian; custody changes only when the new person accepts it (nobody can be handed an asset silently);
--  * a physical check needs accepted evidence from someone other than the checker, and the checker is not the custodian;
--  * disposal (sold, scrapped, written off) is requested with accepted inspection evidence and decided by a different person
--    who is not the custodian or the evidence supplier; assets worth the senior amount or more need an owner or a director.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'asset.register'), ('finance', 'asset.register'), ('storekeeper', 'asset.register'), ('procurement', 'asset.register'),
  ('owner', 'asset.handover'), ('director', 'asset.handover'), ('finance', 'asset.handover'), ('procurement', 'asset.handover'), ('storekeeper', 'asset.handover'), ('auditor', 'asset.handover'), ('employee', 'asset.handover'),
  ('auditor', 'asset.verify'), ('storekeeper', 'asset.verify'),
  ('owner', 'asset.dispose_request'), ('director', 'asset.dispose_request'), ('finance', 'asset.dispose_request'), ('storekeeper', 'asset.dispose_request'), ('procurement', 'asset.dispose_request'), ('employee', 'asset.dispose_request'),
  ('owner', 'asset.dispose_decide'), ('director', 'asset.dispose_decide'), ('finance', 'asset.dispose_decide');

create table assets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  tag text not null check (length(btrim(tag)) >= 2),
  description text not null check (length(btrim(description)) >= 3),
  category text not null default 'general',
  cost_minor bigint not null default 0 check (cost_minor >= 0),
  location text not null check (length(btrim(location)) >= 2),
  custodian uuid not null references identities(id),
  state text not null default 'IN_USE' check (state in ('IN_USE', 'DISPOSAL_PENDING', 'DISPOSED')),
  last_verified_at timestamptz,
  created_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index assets_tag on assets (tenant_id, lower(btrim(tag)));

create table asset_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  asset_id uuid not null,
  kind text not null check (kind in ('registered', 'handover_accepted', 'verified', 'disposal_requested', 'disposal_approved', 'disposal_rejected')),
  actor uuid not null references identities(id),
  note text not null default '',
  at timestamptz not null default now(),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id)
);
create trigger asset_events_no_change before update or delete on asset_events for each row execute function core.refuse_change();

create table asset_handovers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  asset_id uuid not null,
  from_id uuid not null references identities(id),
  to_id uuid not null references identities(id),
  state text not null default 'OFFERED' check (state in ('OFFERED', 'ACCEPTED', 'DECLINED')),
  created_at timestamptz not null default now(),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id),
  check (from_id <> to_id)
);
create unique index one_open_handover on asset_handovers (asset_id) where state = 'OFFERED';

create table asset_disposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  asset_id uuid not null,
  reason text not null,
  requested_by uuid not null references identities(id),
  evidence_id uuid not null,
  state text not null default 'REQUESTED' check (state in ('REQUESTED', 'APPROVED', 'REJECTED')),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id)
);
create unique index one_open_disposal on asset_disposals (asset_id) where state = 'REQUESTED';

alter table assets enable row level security; alter table assets force row level security;
create policy tenant_isolation on assets using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table asset_events enable row level security; alter table asset_events force row level security;
create policy tenant_isolation on asset_events using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table asset_handovers enable row level security; alter table asset_handovers force row level security;
create policy tenant_isolation on asset_handovers using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table asset_disposals enable row level security; alter table asset_disposals force row level security;
create policy tenant_isolation on asset_disposals using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.register_asset(p_tenant uuid, p_actor uuid, p_tag text, p_description text, p_category text, p_cost_minor bigint, p_location text, p_custodian uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.register') then raise exception 'permission_denied: asset.register'; end if;
  if core.role_of(p_tenant, p_custodian) is null then raise exception 'custodian_invalid: the custodian must be an active person in this company'; end if;
  insert into assets (tenant_id, tag, description, category, cost_minor, location, custodian, created_by)
  values (p_tenant, btrim(p_tag), btrim(p_description), coalesce(nullif(btrim(p_category), ''), 'general'), coalesce(p_cost_minor, 0), btrim(p_location), p_custodian, p_actor) returning id into a;
  insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, a, 'registered', p_actor, 'custodian ' || p_custodian::text);
  perform core.log(p_tenant, p_actor, 'asset.registered', 'asset', a::text, jsonb_build_object('tag', btrim(p_tag), 'custodian', p_custodian), p_correlation);
  return a;
end $$;

create function core.offer_handover(p_tenant uuid, p_actor uuid, p_asset uuid, p_to uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a assets; h uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.handover') then raise exception 'permission_denied: asset.handover'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant for update;
  if not found then raise exception 'asset_not_found'; end if;
  if a.state <> 'IN_USE' then raise exception 'asset_not_in_use: this asset is %', a.state; end if;
  if a.custodian <> p_actor then raise exception 'not_custodian: only the person holding the asset can hand it over'; end if;
  if p_to = p_actor then raise exception 'separation_of_duties: choose someone else'; end if;
  if core.role_of(p_tenant, p_to) is null then raise exception 'custodian_invalid: the new custodian must be an active person in this company'; end if;
  begin
    insert into asset_handovers (tenant_id, asset_id, from_id, to_id) values (p_tenant, p_asset, p_actor, p_to) returning id into h;
  exception when unique_violation then
    raise exception 'handover_open: a handover for this asset is already waiting for an answer';
  end;
  perform core.log(p_tenant, p_actor, 'asset.handover_offered', 'asset', p_asset::text, jsonb_build_object('to', p_to), p_correlation);
  return h;
end $$;

create function core.respond_handover(p_tenant uuid, p_actor uuid, p_handover uuid, p_accept boolean, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h asset_handovers; a assets;
begin
  perform core.need_context(p_tenant);
  select * into h from asset_handovers where id = p_handover and tenant_id = p_tenant for update;
  if not found then raise exception 'handover_not_found'; end if;
  if h.state <> 'OFFERED' then raise exception 'handover_out_of_order: this handover is %', h.state; end if;
  if h.to_id <> p_actor then raise exception 'not_receiver: only the person receiving the asset can answer'; end if;
  select * into a from assets where id = h.asset_id and tenant_id = p_tenant for update;
  if a.state <> 'IN_USE' or a.custodian <> h.from_id then raise exception 'handover_stale: the asset changed since the offer'; end if;
  if p_accept then
    update asset_handovers set state = 'ACCEPTED' where id = p_handover;
    update assets set custodian = p_actor where id = h.asset_id;
    insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, h.asset_id, 'handover_accepted', p_actor, 'from ' || h.from_id::text);
  else
    update asset_handovers set state = 'DECLINED' where id = p_handover;
  end if;
  perform core.log(p_tenant, p_actor, case when p_accept then 'asset.handover_accepted' else 'asset.handover_declined' end, 'asset', h.asset_id::text, jsonb_build_object('from', h.from_id), p_correlation);
end $$;

create function core.verify_asset(p_tenant uuid, p_actor uuid, p_asset uuid, p_location text, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a assets; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.verify') then raise exception 'permission_denied: asset.verify'; end if;
  if length(btrim(coalesce(p_location, ''))) < 2 then raise exception 'location_required: write where the asset was found'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant for update;
  if not found then raise exception 'asset_not_found'; end if;
  if a.state = 'DISPOSED' then raise exception 'asset_not_in_use: this asset is DISPOSED'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('physical_measurement', 'inspection')
     or e.subject_type <> 'asset' or e.subject_ref <> p_asset::text then
    raise exception 'asset_evidence_required: attach accepted physical evidence for this asset';
  end if;
  if e.submitted_by = p_actor then raise exception 'separation_of_duties: the checker cannot also be the one who supplied the evidence'; end if;
  if a.custodian = p_actor then raise exception 'separation_of_duties: the custodian cannot check their own asset'; end if;
  update assets set location = btrim(p_location), last_verified_at = now() where id = p_asset;
  insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, p_asset, 'verified', p_actor, btrim(p_location));
  perform core.log(p_tenant, p_actor, 'asset.verified', 'asset', p_asset::text, jsonb_build_object('location', btrim(p_location)), p_correlation, array[p_evidence]);
end $$;

create function core.request_disposal(p_tenant uuid, p_actor uuid, p_asset uuid, p_reason text, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a assets; e evidence_objects; d uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.dispose_request') then raise exception 'permission_denied: asset.dispose_request'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant for update;
  if not found then raise exception 'asset_not_found'; end if;
  if a.state <> 'IN_USE' then raise exception 'asset_not_in_use: this asset is %', a.state; end if;
  if exists (select 1 from asset_handovers where asset_id = p_asset and state = 'OFFERED') then raise exception 'handover_open: finish the waiting handover first'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('inspection', 'physical_measurement')
     or e.subject_type <> 'asset' or e.subject_ref <> p_asset::text then
    raise exception 'asset_evidence_required: attach accepted inspection evidence for this asset';
  end if;
  insert into asset_disposals (tenant_id, asset_id, reason, requested_by, evidence_id) values (p_tenant, p_asset, btrim(p_reason), p_actor, p_evidence) returning id into d;
  update assets set state = 'DISPOSAL_PENDING' where id = p_asset;
  insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, p_asset, 'disposal_requested', p_actor, btrim(p_reason));
  perform core.log(p_tenant, p_actor, 'asset.disposal_requested', 'asset', p_asset::text, jsonb_build_object('reason', btrim(p_reason)), p_correlation, array[p_evidence]);
  return d;
end $$;

create function core.decide_disposal(p_tenant uuid, p_actor uuid, p_disposal uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d asset_disposals; a assets; e evidence_objects; pol procurement_policy;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.dispose_decide') then raise exception 'permission_denied: asset.dispose_decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into d from asset_disposals where id = p_disposal and tenant_id = p_tenant for update;
  if not found then raise exception 'disposal_not_found'; end if;
  if d.state <> 'REQUESTED' then raise exception 'disposal_out_of_order: this request is %', d.state; end if;
  select * into a from assets where id = d.asset_id and tenant_id = p_tenant for update;
  select * into e from evidence_objects where id = d.evidence_id and tenant_id = p_tenant;
  if p_actor in (d.requested_by, a.custodian, e.submitted_by) then
    raise exception 'separation_of_duties: the requester, the custodian and the evidence supplier cannot decide the disposal';
  end if;
  if p_decision = 'approve' then
    pol := core.policy_of(p_tenant);
    if a.cost_minor >= pol.senior_approval_minor and core.role_of(p_tenant, p_actor) not in ('owner', 'director') then
      raise exception 'senior_approval_required: assets of this value need the owner or a director';
    end if;
  end if;
  update asset_disposals set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_disposal;
  update assets set state = case p_decision when 'approve' then 'DISPOSED' else 'IN_USE' end where id = d.asset_id;
  insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, d.asset_id, case p_decision when 'approve' then 'disposal_approved' else 'disposal_rejected' end, p_actor, btrim(p_reason));
  perform core.log(p_tenant, p_actor, 'asset.disposal_' || p_decision || 'd', 'asset', d.asset_id::text, jsonb_build_object('reason', btrim(p_reason)), p_correlation);
end $$;

reset role;
revoke all on function core.register_asset(uuid, uuid, text, text, text, bigint, text, uuid, text), core.offer_handover(uuid, uuid, uuid, uuid, text),
  core.respond_handover(uuid, uuid, uuid, boolean, text), core.verify_asset(uuid, uuid, uuid, text, uuid, text),
  core.request_disposal(uuid, uuid, uuid, text, uuid, text), core.decide_disposal(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.register_asset(uuid, uuid, text, text, text, bigint, text, uuid, text), core.offer_handover(uuid, uuid, uuid, uuid, text),
  core.respond_handover(uuid, uuid, uuid, boolean, text), core.verify_asset(uuid, uuid, uuid, text, uuid, text),
  core.request_disposal(uuid, uuid, uuid, text, uuid, text), core.decide_disposal(uuid, uuid, uuid, text, text, text) to oasward_app;
grant select on core.assets, core.asset_events, core.asset_handovers, core.asset_disposals to oasward_app;
