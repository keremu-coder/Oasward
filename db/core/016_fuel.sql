-- Oasward core, step 16 (Phase 3, slice C): fuel that is accounted for.
-- Fuel leaves the store only through a stock issue (asked, approved and handed out by three different people, step 14). This step closes the loop:
--  * the person who HOLDS the vehicle or generator confirms receipt against that issue with the meter reading (hours or kilometres), and is not the one who handed it out;
--  * the reading must go up from the last one for that asset, and each issue can be confirmed once;
--  * a read-only watch lists fuel that was handed out but never confirmed after 24 hours, and use per meter unit far above the asset's own earlier average.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'fuel.log'), ('director', 'fuel.log'), ('finance', 'fuel.log'), ('procurement', 'fuel.log'), ('storekeeper', 'fuel.log'), ('auditor', 'fuel.log'), ('employee', 'fuel.log'),
  ('owner', 'fuel.watch'), ('director', 'fuel.watch'), ('finance', 'fuel.watch'), ('auditor', 'fuel.watch');

create table fuel_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  issue_id uuid not null references stock_issues(id),
  asset_id uuid not null,
  reading numeric(12, 1) not null check (reading >= 0),
  previous_reading numeric(12, 1),
  litres int not null check (litres > 0),
  logged_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id),
  unique (issue_id)
);
create trigger fuel_logs_no_change before update or delete on fuel_logs for each row execute function core.refuse_change();
alter table fuel_logs enable row level security; alter table fuel_logs force row level security;
create policy tenant_isolation on fuel_logs using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.log_fuel(p_tenant uuid, p_actor uuid, p_issue uuid, p_asset uuid, p_reading numeric, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; it stock_items; a assets; prev numeric; f uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'fuel.log') then raise exception 'permission_denied: fuel.log'; end if;
  if p_reading is null or p_reading < 0 then raise exception 'reading_invalid: write the meter reading'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'ISSUED' then raise exception 'issue_out_of_order: this request is %', s.state; end if;
  if exists (select 1 from fuel_logs where issue_id = p_issue) then raise exception 'already_confirmed: this fuel was already confirmed'; end if;
  select * into it from stock_items where id = s.item_id and tenant_id = p_tenant;
  if lower(btrim(it.unit)) not in ('litre', 'litres', 'l') then raise exception 'not_fuel: only items counted in litres are fuel'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant for update;
  if not found then raise exception 'asset_not_found'; end if;
  if a.state <> 'IN_USE' then raise exception 'asset_not_in_use: this asset is %', a.state; end if;
  if a.custodian <> p_actor then raise exception 'not_custodian: only the person holding the asset confirms the fuel it received'; end if;
  if p_actor = s.issued_by then raise exception 'separation_of_duties: the person who handed out the fuel cannot confirm it was received'; end if;
  select max(reading) into prev from fuel_logs where asset_id = p_asset and tenant_id = p_tenant;
  if prev is not null and p_reading <= prev then raise exception 'reading_not_higher: the meter reading must be higher than the last one (%)', prev; end if;
  begin
    insert into fuel_logs (tenant_id, issue_id, asset_id, reading, previous_reading, litres, logged_by)
    values (p_tenant, p_issue, p_asset, p_reading, prev, s.quantity, p_actor) returning id into f;
  exception when unique_violation then
    raise exception 'already_confirmed: this fuel was already confirmed';
  end;
  perform core.log(p_tenant, p_actor, 'fuel.confirmed', 'asset', p_asset::text, jsonb_build_object('issue', p_issue, 'litres', s.quantity, 'reading', p_reading), p_correlation);
  return f;
end $$;

-- Read-only watch. It never blocks anything; it tells the owner and auditors where to look.
create function core.fuel_flags(p_tenant uuid, p_actor uuid) returns table (kind text, asset_id uuid, issue_id uuid, litres int, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'fuel.watch') then raise exception 'permission_denied: fuel.watch'; end if;
  return query
    select 'unconfirmed'::text, null::uuid, s.id, s.quantity, 'handed out more than 24 hours ago and never confirmed by a holder'::text
      from stock_issues s join stock_items i on i.id = s.item_id
      join stock_moves m on m.tenant_id = s.tenant_id and m.ref = 'issue:' || s.id::text
     where s.tenant_id = p_tenant and s.state = 'ISSUED' and lower(btrim(i.unit)) in ('litre', 'litres', 'l')
       and m.posted_at < now() - interval '24 hours'
       and not exists (select 1 from fuel_logs f where f.issue_id = s.id)
    union all
    select 'heavy_use'::text, r.asset_id, r.issue_id, r.litres, 'used ' || round(r.rate, 2) || ' litres per unit, against an earlier average of ' || round(r.avg_rate, 2)
      from (
        select f.asset_id, f.issue_id, f.litres, f.litres / nullif(f.reading - f.previous_reading, 0) as rate,
               avg(f.litres / nullif(f.reading - f.previous_reading, 0)) over w as avg_rate,
               count(f.previous_reading) over w as earlier
          from fuel_logs f where f.tenant_id = p_tenant
        window w as (partition by f.asset_id order by f.created_at rows between unbounded preceding and 1 preceding)
      ) r
     where r.earlier >= 2 and r.rate > 1.5 * r.avg_rate;
end $$;

reset role;
revoke all on function core.log_fuel(uuid, uuid, uuid, uuid, numeric, text), core.fuel_flags(uuid, uuid) from public;
grant execute on function core.log_fuel(uuid, uuid, uuid, uuid, numeric, text), core.fuel_flags(uuid, uuid) to oasward_app;
grant select on core.fuel_logs to oasward_app;
