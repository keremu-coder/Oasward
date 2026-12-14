-- Oasward core, step 66: reconcile what left the store with what arrived. (Phase 2, logistics to stock.)
-- Existing: a trip carrying stock must load exactly what was handed out, and a trip that arrives short is already a finding (stock_short_on_delivery).
-- New questions to a person, never verdicts. They are added to core.insider_flags without changing its columns:
--  * trip_surplus: MORE arrived than was loaded. One of the two records is wrong, or stock came from somewhere unrecorded.
--  * stock_trip_unstarted: stock was handed out and loaded on a trip, sealed, and has not left for more than 24 hours.
--  * stock_trip_overdue: stock left more than 48 hours ago and has not been received.
--  * driver_repeated_short: the same driver delivered short on two or more stock trips in 120 days.
-- Read only. No money or stock moves here. NOT approved for production.
set role oasward_core;
set search_path = core, pg_temp;

create function core.stock_trip_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'trip_surplus'::text, 'medium'::text, 'stock_item'::text, s.item_id, i.name || ': ' || t.loaded_qty || ' left on the trip to ' || t.destination || ' but ' || t.received_qty || ' arrived. One of the two counts is wrong'
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
   where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.received_qty > t.loaded_qty
  union all
  select 'stock_trip_unstarted', 'medium', 'stock_item', s.item_id, i.name || ': ' || t.loaded_qty || ' loaded and sealed for ' || t.destination || ' but the trip has not started'
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
   where t.tenant_id = p_tenant and t.state = 'LOADED' and t.created_at < now() - interval '24 hours'
  union all
  select 'stock_trip_overdue', 'high', 'stock_item', s.item_id, i.name || ': ' || t.loaded_qty || ' left for ' || t.destination || ' on ' || to_char(t.started_at, 'YYYY-MM-DD') || ' and have not been received'
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
   where t.tenant_id = p_tenant and t.state = 'IN_TRANSIT' and t.started_at < now() - interval '48 hours'
  union all
  select 'driver_repeated_short', 'high', 'driver', t.driver, count(*) || ' stock trips in 120 days arrived short with the same driver (' || sum(t.loaded_qty - t.received_qty) || ' units in all)'
    from trips t
   where t.tenant_id = p_tenant and t.stock_issue_id is not null and t.state = 'DELIVERED' and t.received_qty < t.loaded_qty and t.created_at > now() - interval '120 days'
   group by t.driver having count(*) >= 2;
end $$;

-- the public name keeps its columns and now returns the new questions too
create or replace function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  return query select * from core.insider_flags_base(p_tenant, p_actor) union all select * from core.insider_flags_extra(p_tenant, p_actor) union all select * from core.stock_trip_flags(p_tenant, p_actor);
end $$;

reset role;
revoke all on function core.stock_trip_flags(uuid, uuid) from public;
revoke all on function core.stock_trip_flags(uuid, uuid) from oasward_app;
