-- Oasward core, step 17 (Phase 3, slice D): goods on the road that cannot go missing quietly.
-- A trip has four different people: the one who plans it, the one who loads it and seals it, the driver (the holder of the vehicle) who accepts the load
-- by repeating the seal number, and the one who receives it at the destination.
--  * the planner is not the driver; the loader is neither planner nor driver; the receiver is none of the three;
--  * the driver can start the trip only by writing the same seal number the loader wrote;
--  * a delivery that is short, or whose seal was broken, needs a written reason of at least 10 characters;
--  * a vehicle can be on one open trip at a time;
--  * a read-only watch lists trips on the road for more than 48 hours, short deliveries and broken seals.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'trip.plan'), ('procurement', 'trip.plan'), ('finance', 'trip.plan'), ('storekeeper', 'trip.plan'),
  ('owner', 'trip.load'), ('procurement', 'trip.load'), ('storekeeper', 'trip.load'),
  ('owner', 'trip.drive'), ('director', 'trip.drive'), ('finance', 'trip.drive'), ('procurement', 'trip.drive'), ('storekeeper', 'trip.drive'), ('auditor', 'trip.drive'), ('employee', 'trip.drive'),
  ('owner', 'trip.receive'), ('director', 'trip.receive'), ('finance', 'trip.receive'), ('procurement', 'trip.receive'), ('storekeeper', 'trip.receive'),
  ('owner', 'trip.watch'), ('director', 'trip.watch'), ('finance', 'trip.watch'), ('auditor', 'trip.watch');

create table trips (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  asset_id uuid not null,
  driver uuid not null references identities(id),
  origin text not null check (length(btrim(origin)) >= 2),
  destination text not null check (length(btrim(destination)) >= 2),
  cargo text not null check (length(btrim(cargo)) >= 3),
  planned_qty int not null check (planned_qty > 0),
  state text not null default 'PLANNED' check (state in ('PLANNED', 'LOADED', 'IN_TRANSIT', 'DELIVERED')),
  planned_by uuid not null references identities(id),
  loaded_by uuid references identities(id),
  loaded_qty int check (loaded_qty > 0),
  seal text,
  started_at timestamptz,
  received_by uuid references identities(id),
  received_qty int check (received_qty >= 0),
  seal_intact boolean,
  discrepancy_reason text,
  created_at timestamptz not null default now(),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id)
);
create unique index one_open_trip_per_vehicle on trips (asset_id) where state <> 'DELIVERED';
alter table trips enable row level security; alter table trips force row level security;
create policy tenant_isolation on trips using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.plan_trip(p_tenant uuid, p_actor uuid, p_asset uuid, p_origin text, p_destination text, p_cargo text, p_qty int, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a assets; t uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.plan') then raise exception 'permission_denied: trip.plan'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant for update;
  if not found then raise exception 'asset_not_found'; end if;
  if a.state <> 'IN_USE' then raise exception 'asset_not_in_use: this asset is %', a.state; end if;
  if a.custodian = p_actor then raise exception 'separation_of_duties: the person who plans a trip is not the driver'; end if;
  begin
    insert into trips (tenant_id, asset_id, driver, origin, destination, cargo, planned_qty, planned_by)
    values (p_tenant, p_asset, a.custodian, btrim(p_origin), btrim(p_destination), btrim(p_cargo), p_qty, p_actor) returning id into t;
  exception when unique_violation then
    raise exception 'vehicle_busy: this vehicle is already on an open trip';
  end;
  perform core.log(p_tenant, p_actor, 'trip.planned', 'trip', t::text, jsonb_build_object('asset', p_asset, 'driver', a.custodian, 'qty', p_qty), p_correlation);
  return t;
end $$;

create function core.load_trip(p_tenant uuid, p_actor uuid, p_trip uuid, p_qty int, p_seal text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare t trips;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.load') then raise exception 'permission_denied: trip.load'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  if length(btrim(coalesce(p_seal, ''))) < 3 then raise exception 'seal_required: write the seal number, at least 3 characters'; end if;
  select * into t from trips where id = p_trip and tenant_id = p_tenant for update;
  if not found then raise exception 'trip_not_found'; end if;
  if t.state <> 'PLANNED' then raise exception 'trip_out_of_order: this trip is %', t.state; end if;
  if p_actor in (t.planned_by, t.driver) then raise exception 'separation_of_duties: the loader is not the planner or the driver'; end if;
  update trips set state = 'LOADED', loaded_by = p_actor, loaded_qty = p_qty, seal = btrim(p_seal) where id = p_trip;
  perform core.log(p_tenant, p_actor, 'trip.loaded', 'trip', p_trip::text, jsonb_build_object('qty', p_qty, 'seal', btrim(p_seal)), p_correlation);
end $$;

create function core.start_trip(p_tenant uuid, p_actor uuid, p_trip uuid, p_seal text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare t trips;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.drive') then raise exception 'permission_denied: trip.drive'; end if;
  select * into t from trips where id = p_trip and tenant_id = p_tenant for update;
  if not found then raise exception 'trip_not_found'; end if;
  if t.state <> 'LOADED' then raise exception 'trip_out_of_order: this trip is %', t.state; end if;
  if t.driver <> p_actor then raise exception 'not_driver: only the driver accepts the load'; end if;
  if lower(btrim(coalesce(p_seal, ''))) <> lower(t.seal) then raise exception 'seal_mismatch: the seal number you wrote is not the one on the load'; end if;
  update trips set state = 'IN_TRANSIT', started_at = now() where id = p_trip;
  perform core.log(p_tenant, p_actor, 'trip.started', 'trip', p_trip::text, jsonb_build_object('seal', t.seal), p_correlation);
end $$;

create function core.deliver_trip(p_tenant uuid, p_actor uuid, p_trip uuid, p_qty int, p_seal_intact boolean, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare t trips; differs boolean;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.receive') then raise exception 'permission_denied: trip.receive'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'quantity_invalid'; end if;
  if p_seal_intact is null then raise exception 'seal_answer_required: say whether the seal was intact'; end if;
  select * into t from trips where id = p_trip and tenant_id = p_tenant for update;
  if not found then raise exception 'trip_not_found'; end if;
  if t.state <> 'IN_TRANSIT' then raise exception 'trip_out_of_order: this trip is %', t.state; end if;
  if p_actor in (t.planned_by, t.loaded_by, t.driver) then raise exception 'separation_of_duties: the receiver is not the planner, the loader or the driver'; end if;
  differs := p_qty <> t.loaded_qty or not p_seal_intact;
  if differs and length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'discrepancy_reason_required: the quantity or the seal is not as loaded, write why (10 characters or more)'; end if;
  update trips set state = 'DELIVERED', received_by = p_actor, received_qty = p_qty, seal_intact = p_seal_intact, discrepancy_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_trip;
  perform core.log(p_tenant, p_actor, 'trip.delivered', 'trip', p_trip::text, jsonb_build_object('loaded', t.loaded_qty, 'received', p_qty, 'seal_intact', p_seal_intact), p_correlation);
end $$;

create function core.trip_flags(p_tenant uuid, p_actor uuid) returns table (kind text, trip_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.watch') then raise exception 'permission_denied: trip.watch'; end if;
  return query
    select 'overdue'::text, t.id, 'on the road since ' || to_char(t.started_at, 'YYYY-MM-DD HH24:MI') || ', more than 48 hours'
      from trips t where t.tenant_id = p_tenant and t.state = 'IN_TRANSIT' and t.started_at < now() - interval '48 hours'
    union all
    select 'short'::text, t.id, 'loaded ' || t.loaded_qty || ', received ' || t.received_qty
      from trips t where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.received_qty < t.loaded_qty
    union all
    select 'seal_broken'::text, t.id, 'the seal was not intact on arrival'
      from trips t where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.seal_intact = false;
end $$;

reset role;
revoke all on function core.plan_trip(uuid, uuid, uuid, text, text, text, int, text), core.load_trip(uuid, uuid, uuid, int, text, text),
  core.start_trip(uuid, uuid, uuid, text, text), core.deliver_trip(uuid, uuid, uuid, int, boolean, text, text), core.trip_flags(uuid, uuid) from public;
grant execute on function core.plan_trip(uuid, uuid, uuid, text, text, text, int, text), core.load_trip(uuid, uuid, uuid, int, text, text),
  core.start_trip(uuid, uuid, uuid, text, text), core.deliver_trip(uuid, uuid, uuid, int, boolean, text, text), core.trip_flags(uuid, uuid) to oasward_app;
grant select on core.trips to oasward_app;
