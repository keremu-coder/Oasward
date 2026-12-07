-- Oasward core, step 60: a written litres-per-unit baseline per machine.
-- The owner (or director/finance/auditor with fuel.watch) records how many litres the asset should burn
-- for each meter unit (hour or kilometre). A fill that burns more than 10 percent above that figure is red.
-- The earlier heavy_use flag (1.5x the machine's own average) stays; this is the fixed yard stick the owner sets.
-- Applied to production only with the founder's approval.

set role oasward_core;
set search_path = core, pg_temp;

create table fuel_baselines (
  tenant_id uuid not null references organizations(id),
  asset_id uuid not null,
  litres_per_unit numeric(12, 4) not null check (litres_per_unit > 0),
  unit_label text not null default 'hour' check (length(btrim(unit_label)) >= 1),
  set_by uuid not null references identities(id),
  set_at timestamptz not null default now(),
  primary key (tenant_id, asset_id),
  foreign key (asset_id, tenant_id) references assets (id, tenant_id)
);
alter table fuel_baselines enable row level security; alter table fuel_baselines force row level security;
create policy tenant_isolation on fuel_baselines using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.set_fuel_baseline(p_tenant uuid, p_actor uuid, p_asset uuid, p_litres_per_unit numeric, p_unit_label text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a assets;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'fuel.watch') then raise exception 'permission_denied: fuel.watch'; end if;
  if p_litres_per_unit is null or p_litres_per_unit <= 0 then raise exception 'baseline_invalid: write litres per meter unit greater than zero'; end if;
  select * into a from assets where id = p_asset and tenant_id = p_tenant;
  if not found then raise exception 'asset_not_found'; end if;
  insert into fuel_baselines (tenant_id, asset_id, litres_per_unit, unit_label, set_by)
  values (p_tenant, p_asset, p_litres_per_unit, coalesce(nullif(btrim(p_unit_label), ''), 'hour'), p_actor)
  on conflict (tenant_id, asset_id) do update
    set litres_per_unit = excluded.litres_per_unit,
        unit_label = excluded.unit_label,
        set_by = excluded.set_by,
        set_at = now();
  perform core.log(p_tenant, p_actor, 'fuel.baseline_set', 'asset', p_asset::text,
    jsonb_build_object('litres_per_unit', p_litres_per_unit, 'unit', coalesce(nullif(btrim(p_unit_label), ''), 'hour')), p_correlation);
end $$;

create or replace function core.fuel_flags(p_tenant uuid, p_actor uuid) returns table (kind text, asset_id uuid, issue_id uuid, litres int, detail text)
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
     where r.earlier >= 2 and r.rate > 1.5 * r.avg_rate
    union all
    select 'above_baseline'::text, f.asset_id, f.issue_id, f.litres,
           'used ' || round(f.litres / nullif(f.reading - f.previous_reading, 0), 2) || ' litres per ' || b.unit_label
           || ', baseline is ' || trim(to_char(b.litres_per_unit, 'FM999999990.9999')) || ' (more than 10 percent above)'
      from fuel_logs f
      join fuel_baselines b on b.tenant_id = f.tenant_id and b.asset_id = f.asset_id
     where f.tenant_id = p_tenant
       and f.previous_reading is not null
       and f.reading > f.previous_reading
       and (f.litres / (f.reading - f.previous_reading)) > b.litres_per_unit * 1.10;
end $$;

revoke all on function core.set_fuel_baseline(uuid, uuid, uuid, numeric, text, text) from public;
grant execute on function core.set_fuel_baseline(uuid, uuid, uuid, numeric, text, text) to oasward_app;
grant select on core.fuel_baselines to oasward_app;

reset role;
