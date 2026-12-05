-- Oasward core, step 52: a purchase cut into pieces is still one purchase. A control, not a flag.
-- Detection can never close every way of splitting a purchase (pieces of any size, spread over any days). So the approval limit itself now looks at the
-- supplier's recent total. When an order or a payment is approved, the same supplier's other orders (or payments) from the last N days are added to it
-- (N = `cumulative_window_days`, default 7, 0 turns it off, at most 31). If the total reaches the senior approval limit, only the owner or a director
-- may approve, exactly as for one large order. Orders and payments not rejected or cancelled count, including ones still waiting, so approving the
-- first piece already sees the others. The cost is friction, not false alarms: a regular big supplier will need the owner or a director more often.
-- This changes what existing companies must do the day it is applied, so it is applied to production only with the founder's approval.

set role oasward_core;
set search_path = core, pg_temp;

alter table procurement_policy add column cumulative_window_days integer not null default 7 check (cumulative_window_days between 0 and 31);
create index purchase_orders_supplier_recent on purchase_orders (tenant_id, supplier_id, created_at);
create index payments_supplier_recent on payments (tenant_id, supplier_id, created_at);

-- Value, in the company's currency, of this supplier's other orders or payments in the last p_days days. A foreign amount with no usable rate refuses (no_exchange_rate)
-- rather than being counted as zero.
create function core.supplier_exposure(p_tenant uuid, p_supplier uuid, p_days integer, p_exclude uuid, p_kind text) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare total bigint := 0; r record;
begin
  if p_days <= 0 then return 0; end if;
  if p_kind = 'order' then
    for r in select amount_minor, currency from purchase_orders where tenant_id = p_tenant and supplier_id = p_supplier and id <> p_exclude
              and state not in ('REJECTED', 'CANCELLED') and created_at >= now() - make_interval(days => p_days) loop
      total := total + core.policy_value(p_tenant, r.amount_minor, r.currency);
    end loop;
  else
    for r in select amount_minor, currency from payments where tenant_id = p_tenant and supplier_id = p_supplier and id <> p_exclude
              and state <> 'REJECTED' and created_at >= now() - make_interval(days => p_days) loop
      total := total + core.policy_value(p_tenant, r.amount_minor, r.currency);
    end loop;
  end if;
  return total;
end $$;


create or replace function core.decide_purchase_order(p_tenant uuid, p_actor uuid, p_order uuid, p_decision text, p_reason text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare po purchase_orders; r requisitions; b budgets; pol procurement_policy := core.policy_of(p_tenant); role text; own bigint; exp bigint;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not core.has_permission(p_tenant, p_actor, 'po.approve') then raise exception 'permission_denied: po.approve'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant for update;
  if not found then raise exception 'order_not_found'; end if;
  if po.state <> 'PENDING_APPROVAL' then raise exception 'order_not_pending: this order is %', po.state; end if;
  select * into r from requisitions where id = po.requisition_id and tenant_id = p_tenant for update;
  if po.created_by = p_actor then raise exception 'separation_of_duties: nobody approves an order they created'; end if;
  if r.requested_by = p_actor then raise exception 'separation_of_duties: nobody approves an order for their own requisition'; end if;
  if p_decision = 'approve' then
    role := core.role_of(p_tenant, p_actor);
    if core.policy_value(p_tenant, po.amount_minor, po.currency) >= pol.senior_approval_minor and role not in ('owner', 'director') then
      raise exception 'senior_approval_required: orders of this size need the owner or a director';
    end if;
    -- A purchase cut into several orders, each under the limit, is still one purchase: orders to this supplier in the last N days count together.
    own := core.policy_value(p_tenant, po.amount_minor, po.currency);
    exp := core.supplier_exposure(p_tenant, po.supplier_id, pol.cumulative_window_days, po.id, 'order');
    if pol.cumulative_window_days > 0 and own + exp >= pol.senior_approval_minor and role not in ('owner', 'director') then
      raise exception 'cumulative_approval_required: orders to this supplier in the last % days together reach the senior approval limit; the owner or a director must approve', pol.cumulative_window_days;
    end if;
    perform core.coi_clear(p_tenant, p_actor, po.supplier_id);
    select * into b from budgets where id = r.budget_id and tenant_id = p_tenant for update;
    if po.amount_minor > b.amount_minor - b.committed_minor then raise exception 'budget_exceeded: only % remains', b.amount_minor - b.committed_minor; end if;
    update budgets set committed_minor = committed_minor + po.amount_minor where id = b.id;
    update requisitions set state = 'ORDERED' where id = r.id;
  end if;
  update purchase_orders set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decided_at = now(), decision_reason = p_reason where id = p_order;
  perform core.log(p_tenant, p_actor, 'po.' || p_decision, 'purchase_order', p_order::text, jsonb_build_object('reason', p_reason, 'amount_minor', po.amount_minor), p_correlation);
  perform core.emit(p_tenant, 'po.decided', 'po-decided-' || p_order::text, jsonb_build_object('order', p_order, 'decision', p_decision));
  return case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end;
end $$;

create or replace function core.approve_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; po purchase_orders; i invoices; hs text; pol procurement_policy := core.policy_of(p_tenant); own bigint; exp bigint;
begin
  perform core.need_context(p_tenant);
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not core.has_permission(p_tenant, p_actor, 'payment.approve') then raise exception 'permission_denied: payment.approve'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state not in ('PENDING_APPROVAL', 'HELD') then raise exception 'payment_not_open: this payment is %', p.state; end if;
  select * into po from purchase_orders where id = p.order_id and tenant_id = p_tenant;
  select * into i from invoices where id = p.invoice_id and tenant_id = p_tenant;
  if p_actor in (p.requested_by, po.created_by, i.submitted_by) then raise exception 'separation_of_duties: the requester, the order creator and the invoice submitter cannot approve this payment'; end if;
  if p.state = 'HELD' then
    select state into hs from critical_holds where id = p.hold_id and tenant_id = p_tenant;
    if hs = 'REJECTED_BY_OWNER' then raise exception 'hold_rejected: the owner rejected this payment'; end if;
    if hs <> 'RELEASED_BY_OWNER' then raise exception 'hold_not_released: the owner has not released the hold'; end if;
  end if;
  if core.policy_value(p_tenant, p.amount_minor, p.currency) >= pol.senior_approval_minor and core.role_of(p_tenant, p_actor) not in ('owner', 'director') then
    raise exception 'senior_approval_required: payments of this size need the owner or a director';
  end if;
  -- Payments to this supplier in the last N days count together, so a payment cut into pieces is still one payment.
  own := core.policy_value(p_tenant, p.amount_minor, p.currency);
  exp := core.supplier_exposure(p_tenant, p.supplier_id, pol.cumulative_window_days, p.id, 'payment');
  if pol.cumulative_window_days > 0 and own + exp >= pol.senior_approval_minor and core.role_of(p_tenant, p_actor) not in ('owner', 'director') then
    raise exception 'cumulative_approval_required: payments to this supplier in the last % days together reach the senior approval limit; the owner or a director must approve', pol.cumulative_window_days;
  end if;
  update payments set state = 'APPROVED', approved_by = p_actor, decision_reason = p_reason where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.approved', 'payment', p_payment::text, jsonb_build_object('reason', p_reason, 'amount_minor', p.amount_minor), p_correlation);
end $$;

revoke all on function core.supplier_exposure(uuid, uuid, integer, uuid, text) from public;

reset role;
