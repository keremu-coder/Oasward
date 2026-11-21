-- Oasward core, step 24: stock has a cost, and stock can be charged to a project.
--  * `stock_valuations`: when a delivery's invoice has matched, someone other than the storekeeper and the invoice submitter puts a unit cost on the
--    receipt (matched invoice total divided by invoiced quantity). One valuation per delivery. Append only.
--  * `stock_unit_cost`: the weighted average cost of every valued receipt of the item so far (not reduced by issues; a simplification, said plainly).
--  * `charge_issue`: an ISSUED request is charged to the project it names, at quantity x average cost, within the budget, once, by someone who is neither
--    the requester nor the storekeeper who handed it out.
--  * No double counting: a payment whose goods went on the shelf record can no longer be charged to a project directly; the cost reaches projects
--    through stock requests. Direct-to-job purchases (never put in stock) are still charged by payment.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'stock.value'), ('finance', 'stock.value');

create table stock_valuations (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  delivery_id uuid not null,
  item_id uuid not null,
  quantity int not null check (quantity > 0),
  unit_cost_minor bigint not null check (unit_cost_minor > 0),
  valued_by uuid not null references identities(id),
  valued_at timestamptz not null default now(),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id)
);
create unique index one_valuation_per_delivery on stock_valuations (tenant_id, delivery_id);
create trigger stock_valuations_no_change before update or delete on stock_valuations for each row execute function core.refuse_change();
alter table stock_valuations enable row level security; alter table stock_valuations force row level security;
create policy tenant_isolation on stock_valuations using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on stock_valuations to oasward_app;

alter table project_costs drop constraint project_costs_source_check;
alter table project_costs add constraint project_costs_source_check check (source in ('payment', 'payroll', 'stock'));
create unique index one_project_per_stock_issue on project_costs (tenant_id, source_id) where source = 'stock';

create function core.payment_went_to_stock(p_tenant uuid, p_payment uuid) returns boolean
language sql stable security definer set search_path = core, pg_temp
as $$ select exists (
  select 1 from payments y join inventory_movements m on m.order_id = y.order_id and m.tenant_id = y.tenant_id
    join stock_moves s on s.tenant_id = m.tenant_id and s.kind = 'receipt' and s.ref = 'delivery:' || m.delivery_id::text
   where y.id = p_payment and y.tenant_id = p_tenant) $$;

create function core.stock_unit_cost(p_tenant uuid, p_item uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$ select round(sum(quantity::numeric * unit_cost_minor) / sum(quantity))::bigint from stock_valuations where tenant_id = p_tenant and item_id = p_item $$;

create function core.value_receipt(p_tenant uuid, p_actor uuid, p_delivery uuid, p_correlation text) returns bigint
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r stock_moves; o uuid; total numeric; qty numeric; unit bigint; n int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.value') then raise exception 'permission_denied: stock.value'; end if;
  select * into r from stock_moves where tenant_id = p_tenant and kind = 'receipt' and ref = 'delivery:' || p_delivery::text;
  if not found then raise exception 'not_in_stock: this delivery is not on the shelf record yet'; end if;
  select order_id into o from inventory_movements where delivery_id = p_delivery and tenant_id = p_tenant;
  select count(*), sum(amount_minor), sum(quantity) into n, total, qty from invoices where tenant_id = p_tenant and order_id = o and state = 'MATCHED' and currency = 'NGN';
  if n = 0 then raise exception 'no_matched_invoice: the goods can be valued once a naira invoice for the order has matched'; end if;
  if p_actor = r.posted_by then raise exception 'separation_of_duties: the person who put the goods on the shelf record cannot value them'; end if;
  if exists (select 1 from invoices where tenant_id = p_tenant and order_id = o and state = 'MATCHED' and submitted_by = p_actor) then raise exception 'separation_of_duties: the person who submitted the invoice cannot value the goods'; end if;
  unit := round(total / qty)::bigint;
  if unit <= 0 then raise exception 'amount_invalid: the unit cost works out to nothing'; end if;
  begin
    insert into stock_valuations (tenant_id, delivery_id, item_id, quantity, unit_cost_minor, valued_by) values (p_tenant, p_delivery, r.item_id, r.quantity, unit, p_actor);
  exception when unique_violation then
    raise exception 'already_valued: this delivery already has a cost';
  end;
  perform core.log(p_tenant, p_actor, 'stock.valued', 'stock_item', r.item_id::text, jsonb_build_object('delivery', p_delivery, 'unit_cost', unit), p_correlation);
  return unit;
end $$;

create function core.charge_issue(p_tenant uuid, p_actor uuid, p_project uuid, p_issue uuid, p_correlation text) returns bigint
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; s stock_issues; unit bigint; amount bigint; spent bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.charge') then raise exception 'permission_denied: project.charge'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'ISSUED' then raise exception 'issue_not_issued: only stock that was handed out can be charged'; end if;
  if s.project_id is distinct from p_project then raise exception 'wrong_project: this request names a different project, or none'; end if;
  if p_actor in (s.requested_by, s.issued_by) then raise exception 'separation_of_duties: the person who asked for the stock or handed it out cannot charge it'; end if;
  if exists (select 1 from project_costs where tenant_id = p_tenant and source = 'stock' and source_id = p_issue) then raise exception 'already_charged: this stock request is already charged'; end if;
  unit := core.stock_unit_cost(p_tenant, s.item_id);
  if unit is null then raise exception 'item_not_valued: this item has no cost yet; value a received delivery first'; end if;
  amount := unit * s.quantity;
  spent := core.project_spent(p_tenant, p_project);
  if spent + amount > p.budget_minor then raise exception 'over_budget: this would take the project % above its budget', spent + amount - p.budget_minor; end if;
  begin
    insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, p_project, 'stock', p_issue, amount, p_actor);
  exception when unique_violation then
    raise exception 'already_charged: this stock request is already charged';
  end;
  perform core.log(p_tenant, p_actor, 'project.stock_charged', 'project', p_project::text, jsonb_build_object('issue', p_issue, 'amount', amount, 'unit_cost', unit), p_correlation);
  return amount;
end $$;

create or replace function core.charge_payment(p_tenant uuid, p_actor uuid, p_project uuid, p_payment uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; pay payments; spent bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.charge') then raise exception 'permission_denied: project.charge'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  select * into pay from payments where id = p_payment and tenant_id = p_tenant;
  if not found then raise exception 'payment_not_found'; end if;
  if pay.state not in ('CONFIRMED', 'RECONCILED') then raise exception 'payment_not_confirmed: only a payment the bank has confirmed can be charged'; end if;
  if pay.currency <> 'NGN' then raise exception 'currency_not_supported: only naira payments can be charged to a project'; end if;
  if core.payment_went_to_stock(p_tenant, p_payment) then raise exception 'goods_in_stock: these goods went on the shelf record; charge the stock requests to the project instead, so the cost is not counted twice'; end if;
  if p_actor = pay.requested_by then raise exception 'separation_of_duties: the person who requested the payment cannot choose its project'; end if;
  if exists (select 1 from project_costs where tenant_id = p_tenant and source = 'payment' and source_id = p_payment) then raise exception 'already_charged: this payment is already charged to a project'; end if;
  spent := core.project_spent(p_tenant, p_project);
  if spent + pay.amount_minor > p.budget_minor then raise exception 'over_budget: this would take the project % above its budget', spent + pay.amount_minor - p.budget_minor; end if;
  begin
    insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, p_project, 'payment', p_payment, pay.amount_minor, p_actor);
  exception when unique_violation then
    raise exception 'already_charged: this payment is already charged to a project';
  end;
  perform core.log(p_tenant, p_actor, 'project.payment_charged', 'project', p_project::text, jsonb_build_object('payment', p_payment, 'amount', pay.amount_minor), p_correlation);
end $$;

create or replace function core.project_flags(p_tenant uuid, p_actor uuid) returns table (kind text, project_id uuid, ref uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.watch') then raise exception 'permission_denied: project.watch'; end if;
  return query
    select 'near_budget'::text, p.id, null::uuid, 'spent ' || round(100.0 * core.project_spent(p_tenant, p.id) / p.budget_minor) || ' percent of the budget'
      from projects p where p.tenant_id = p_tenant and p.state = 'ACTIVE' and core.project_spent(p_tenant, p.id) * 10 >= p.budget_minor * 9
    union all
    select 'idle'::text, p.id, null::uuid, 'no cost charged for more than 90 days'
      from projects p where p.tenant_id = p_tenant and p.state = 'ACTIVE' and p.created_at < now() - interval '90 days'
       and not exists (select 1 from project_costs c where c.project_id = p.id and c.posted_at > now() - interval '90 days')
    union all
    select 'unclaimed'::text, null::uuid, y.id, 'confirmed more than 30 days ago and charged to no project'
      from payments y where y.tenant_id = p_tenant and y.state in ('CONFIRMED', 'RECONCILED') and y.currency = 'NGN' and y.created_at < now() - interval '30 days'
       and not exists (select 1 from project_costs c where c.tenant_id = p_tenant and c.source = 'payment' and c.source_id = y.id)
       and not core.payment_went_to_stock(p_tenant, y.id);
end $$;

reset role;
revoke all on function core.payment_went_to_stock(uuid, uuid), core.stock_unit_cost(uuid, uuid), core.value_receipt(uuid, uuid, uuid, text), core.charge_issue(uuid, uuid, uuid, uuid, text) from public;
grant execute on function core.payment_went_to_stock(uuid, uuid), core.stock_unit_cost(uuid, uuid), core.value_receipt(uuid, uuid, uuid, text), core.charge_issue(uuid, uuid, uuid, uuid, text) to oasward_app;
