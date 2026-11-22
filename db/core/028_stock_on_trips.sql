-- Oasward core, step 28: trips that carry stock. (Pitch track, the decision to let a trip carry stock.)
-- A trip can be planned for stock that has already been handed out of the store. Then:
--  * the cargo and the quantity come from the stock request, one trip per request;
--  * the planner is not the person who handed the stock out (one more pair of eyes on the way from store to truck);
--  * the loader must load exactly the quantity that was handed out;
--  * a trip carrying stock that arrives short is a finding that names the item, the numbers and the project.

set role oasward_core;
set search_path = core, pg_temp;

alter table trips add column stock_issue_id uuid references stock_issues(id);
create unique index one_trip_per_stock_issue on trips (stock_issue_id) where stock_issue_id is not null;

create function core.plan_stock_trip(p_tenant uuid, p_actor uuid, p_asset uuid, p_origin text, p_destination text, p_issue uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; nm text; t uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.plan') then raise exception 'permission_denied: trip.plan'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'ISSUED' then raise exception 'issue_not_issued: only stock that was handed out can go on a trip'; end if;
  if s.issued_by = p_actor then raise exception 'separation_of_duties: the person who handed out the stock cannot plan its trip'; end if;
  if exists (select 1 from trips where stock_issue_id = p_issue) then raise exception 'already_on_trip: this stock is already on a trip'; end if;
  select name into nm from stock_items where id = s.item_id and tenant_id = p_tenant;
  t := core.plan_trip(p_tenant, p_actor, p_asset, p_origin, p_destination, nm || ' (stock request)', s.quantity, p_correlation);
  update trips set stock_issue_id = p_issue where id = t;
  perform core.log(p_tenant, p_actor, 'trip.stock_linked', 'trip', t::text, jsonb_build_object('issue', p_issue, 'quantity', s.quantity), p_correlation);
  return t;
end $$;

create or replace function core.load_trip(p_tenant uuid, p_actor uuid, p_trip uuid, p_qty int, p_seal text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare t trips; si stock_issues;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'trip.load') then raise exception 'permission_denied: trip.load'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  if length(btrim(coalesce(p_seal, ''))) < 3 then raise exception 'seal_required: write the seal number, at least 3 characters'; end if;
  select * into t from trips where id = p_trip and tenant_id = p_tenant for update;
  if not found then raise exception 'trip_not_found'; end if;
  if t.state <> 'PLANNED' then raise exception 'trip_out_of_order: this trip is %', t.state; end if;
  if p_actor in (t.planned_by, t.driver) then raise exception 'separation_of_duties: the loader is not the planner or the driver'; end if;
  if t.stock_issue_id is not null then
    select * into si from stock_issues where id = t.stock_issue_id and tenant_id = p_tenant;
    if p_qty <> si.quantity then raise exception 'load_differs_from_issue: this trip carries stock handed out for % units; load exactly that', si.quantity; end if;
  end if;
  update trips set state = 'LOADED', loaded_by = p_actor, loaded_qty = p_qty, seal = btrim(p_seal) where id = p_trip;
  perform core.log(p_tenant, p_actor, 'trip.loaded', 'trip', p_trip::text, jsonb_build_object('qty', p_qty, 'seal', btrim(p_seal)), p_correlation);
end $$;

create or replace function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'worker_paid_to_supplier_account'::text, 'high'::text, 'worker'::text, w.id, w.name || ' is paid into the same bank account (ending ' || right(w.account_number, 4) || ') as supplier ' || s.name
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status <> 'superseded'
    join suppliers s on s.id = a.supplier_id where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  select 'paid_after_leaving', 'high', 'worker', w.id, w.name || ' left on ' || to_char(w.left_at, 'YYYY-MM-DD') || ' but is in the ' || r.month || ' payroll'
    from workers w join payroll_lines l on l.worker_id = w.id and l.tenant_id = w.tenant_id
    join payroll_runs r on r.id = l.run_id and r.tenant_id = l.tenant_id and r.state <> 'REJECTED'
   where w.tenant_id = p_tenant and w.state = 'LEFT' and w.left_at is not null and r.month > to_char(w.left_at, 'YYYY-MM')
  union all
  select 'leaver_account_reused', 'medium', 'worker', n.id, n.name || ' is paid into the account (ending ' || right(n.account_number, 4) || ') of ' || o.name || ', who left'
    from workers n join workers o on o.tenant_id = n.tenant_id and o.account_number = n.account_number and o.id <> n.id and o.state = 'LEFT'
   where n.tenant_id = p_tenant and n.state <> 'LEFT'
  union all
  select 'declared_link_paid', 'high', 'supplier', s.id, s.name || ' has a declared ' || d.relationship || ' link to staff and was paid NGN ' || (sum(p.amount_minor) / 100) || ' in the last 90 days'
    from suppliers s join interest_declarations d on d.supplier_id = s.id and d.relationship <> 'none'
    join payments p on p.supplier_id = s.id and p.tenant_id = s.tenant_id and p.state in ('CONFIRMED', 'RECONCILED') and p.currency = 'NGN' and p.created_at > now() - interval '90 days'
   where s.tenant_id = p_tenant group by s.id, s.name, d.relationship
  union all
  select 'paid_to_new_account', 'medium', 'payment', p.id, p.currency || ' ' || (p.amount_minor / 100) || ' was sent to an account verified only ' || greatest(0, extract(day from p.created_at - a.verified_at)::int) || ' days before'
    from payments p join supplier_bank_accounts a on a.id = p.bank_account_id
   where p.tenant_id = p_tenant and p.state in ('CONFIRMED', 'RECONCILED', 'APPROVED') and a.verified_at is not null
     and p.created_at >= a.verified_at and p.created_at < a.verified_at + interval '14 days' and core.naira_value(p_tenant, p.amount_minor, p.currency) >= 50000000
  union all
  select 'count_came_up_short', 'medium', 'stock_item', i.id, i.name || ': counted ' || c.counted_qty || ' but the books said ' || c.system_qty
    from stock_counts c join stock_items i on i.id = c.item_id
   where c.tenant_id = p_tenant and c.state <> 'MATCHED' and c.system_qty > 0 and c.counted_qty < c.system_qty
     and (c.system_qty - c.counted_qty) * 10 >= c.system_qty and c.created_at > now() - interval '90 days'
  union all
  select 'asset_without_invoice', 'medium', 'asset', x.id, x.tag || ' (' || x.description || ') of NGN ' || (x.cost_minor / 100) || ' was registered with no invoice behind it'
    from assets x
   where x.tenant_id = p_tenant and x.invoice_id is null and x.state <> 'DISPOSED' and x.cost_minor >= 100000000
  union all
  select 'heat_number_reused', 'high', 'stock_item', min(c.item_id::text)::uuid, 'Heat number ' || min(c.heat_no) || ' appears on certificates for deliveries from ' || count(distinct po.supplier_id) || ' different suppliers'
    from material_certificates c join deliveries d on d.id = c.delivery_id and d.tenant_id = c.tenant_id
    join purchase_orders po on po.id = d.order_id and po.tenant_id = d.tenant_id
   where c.tenant_id = p_tenant group by lower(btrim(c.heat_no)) having count(distinct po.supplier_id) > 1
  union all
  select 'stock_short_on_delivery', 'high', 'stock_item', s.item_id, i.name || ': ' || t.loaded_qty || ' left on trip to ' || t.destination || ' but ' || t.received_qty || ' arrived' || coalesce(' (project ' || pr.code || ')', '')
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
    left join projects pr on pr.id = s.project_id
   where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.received_qty < t.loaded_qty;
end $$;

reset role;
revoke all on function core.plan_stock_trip(uuid, uuid, uuid, text, text, uuid, text) from public;
grant execute on function core.plan_stock_trip(uuid, uuid, uuid, text, text, uuid, text) to oasward_app;
