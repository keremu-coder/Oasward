-- 033: three outside-review fixes (2026-11-24).
-- 1. Goods enter stock at the LOWER of the store count and the independent count; the difference stays in the audit record.
-- 2. An exception invoice that has a live (not rejected) payment counts as billed, so the same goods cannot be billed twice.
-- 3. Payroll approval re-checks that every worker in the run is still verified and in date (365 days).
-- Signatures are unchanged, so grants are unchanged.

create or replace function core.receive_goods(p_tenant uuid, p_actor uuid, p_delivery uuid, p_qty int, p_reason text, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d deliveries; po purchase_orders; r requisitions; posted int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'goods.receive') then raise exception 'permission_denied: goods.receive'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'VERIFIED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  select * into po from purchase_orders where id = d.order_id and tenant_id = p_tenant for update;
  select * into r from requisitions where id = po.requisition_id and tenant_id = p_tenant;
  if p_actor in (d.verified_by, d.gate_recorded_by, d.authorized_by, po.created_by, r.requested_by) then
    raise exception 'separation_of_duties: the receiver must be someone who took no other step on this purchase';
  end if;
  if p_qty <> d.verified_qty and length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'discrepancy_reason_required: the store count % differs from the verified count %', p_qty, d.verified_qty;
  end if;
  update deliveries set state = 'RECEIVED', received_by = p_actor, received_qty = p_qty, discrepancy_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_delivery;
  insert into inventory_movements (tenant_id, delivery_id, order_id, quantity, posted_by) values (p_tenant, p_delivery, d.order_id, least(p_qty, d.verified_qty), p_actor);
  select coalesce(sum(quantity), 0) into posted from inventory_movements where order_id = d.order_id and tenant_id = p_tenant;
  if posted >= coalesce(po.ordered_qty, d.expected_qty) then update purchase_orders set state = 'RECEIVED' where id = d.order_id; end if;
  perform core.log(p_tenant, p_actor, 'goods.received', 'delivery', p_delivery::text, jsonb_build_object('store_qty', p_qty, 'verified_qty', d.verified_qty, 'expected', d.expected_qty, 'discrepancy', p_qty <> d.verified_qty, 'posted_total', posted), p_correlation);
  return d.verified_qty;
end $$;

create or replace function core.match_invoice(p_tenant uuid, p_actor uuid, p_invoice uuid, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i invoices; po purchase_orders; acct supplier_bank_accounts; reasons text[] := '{}'; posted int; billed int; ordered int; result text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'invoice.match') then raise exception 'permission_denied: invoice.match'; end if;
  select * into i from invoices where id = p_invoice and tenant_id = p_tenant for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if i.state <> 'SUBMITTED' then raise exception 'invoice_already_matched: this invoice is %', i.state; end if;
  if i.submitted_by = p_actor then raise exception 'separation_of_duties: nobody matches the invoice they submitted'; end if;
  select * into po from purchase_orders where id = i.order_id and tenant_id = p_tenant for update;
  select * into acct from supplier_bank_accounts where id = po.bank_account_id and tenant_id = p_tenant;
  select coalesce(sum(quantity), 0) into posted from inventory_movements where order_id = i.order_id and tenant_id = p_tenant;
  select coalesce(sum(v.quantity), 0) into billed from invoices v where v.order_id = i.order_id and v.tenant_id = p_tenant and v.id <> i.id and v.created_at <= i.created_at
     and (v.state <> 'EXCEPTION' or exists (select 1 from payments y where y.invoice_id = v.id and y.tenant_id = v.tenant_id and y.state <> 'REJECTED'));
  ordered := po.ordered_qty;
  if posted = 0 then reasons := reasons || 'goods_not_received'::text; end if;
  if i.quantity > posted - billed then reasons := reasons || 'invoiced_quantity_above_received'::text; end if;
  if ordered is not null and i.quantity + billed > ordered then reasons := reasons || 'invoiced_quantity_above_ordered'::text; end if;
  if ordered is not null and (i.amount_minor::numeric * ordered) > (po.amount_minor::numeric * i.quantity) then reasons := reasons || 'invoiced_price_above_order'::text; end if;
  if i.amount_minor > po.amount_minor then reasons := reasons || 'invoiced_amount_above_order'::text; end if;
  if i.account_no <> acct.account_no or acct.status <> 'verified' then reasons := reasons || 'account_differs_from_verified_account'::text; end if;
  result := case when cardinality(reasons) = 0 then 'MATCHED' else 'EXCEPTION' end;
  insert into invoice_matches (tenant_id, invoice_id, matched, reasons, run_by) values (p_tenant, p_invoice, result = 'MATCHED', reasons, p_actor);
  update invoices set state = result where id = p_invoice;
  perform core.log(p_tenant, p_actor, 'invoice.' || lower(result), 'invoice', p_invoice::text, jsonb_build_object('reasons', reasons), p_correlation);
  perform core.emit(p_tenant, 'invoice.matched', 'invoice-match-' || p_invoice::text, jsonb_build_object('invoice', p_invoice, 'result', result));
  return result;
end $$;

create or replace function core.decide_payroll(p_tenant uuid, p_actor uuid, p_run uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r payroll_runs; gone int; stale int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payroll.decide') then raise exception 'permission_denied: payroll.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  select * into r from payroll_runs where id = p_run and tenant_id = p_tenant for update;
  if not found then raise exception 'run_not_found'; end if;
  if r.state <> 'PREPARED' then raise exception 'run_out_of_order: this run is %', r.state; end if;
  if r.prepared_by = p_actor then raise exception 'separation_of_duties: nobody approves the payroll they prepared'; end if;
  if p_decision = 'reject' and length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required: write why'; end if;
  if p_decision = 'approve' then
    select count(*) into gone from payroll_lines l join workers w on w.id = l.worker_id and w.tenant_id = l.tenant_id where l.run_id = p_run and w.state = 'LEFT';
    if gone > 0 then raise exception 'worker_left: % worker(s) left after this run was prepared, prepare it again', gone; end if;
    select count(*) into stale from payroll_lines l join workers w on w.id = l.worker_id and w.tenant_id = l.tenant_id where l.run_id = p_run and (w.state <> 'VERIFIED' or w.verified_at is null or w.verified_at <= now() - interval '365 days');
    if stale > 0 then raise exception 'worker_not_verified: % worker(s) are no longer verified and in date, prepare the run again', stale; end if;
    if r.previous_total_minor is not null and r.total_minor * 10 > r.previous_total_minor * 11 and length(btrim(coalesce(p_reason, ''))) < 10 then
      raise exception 'variance_reason_required: the total is more than 10 percent above the last approved run, write why (10 characters or more)';
    end if;
  end if;
  update payroll_runs set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_run;
  perform core.log(p_tenant, p_actor, 'payroll.' || p_decision || 'd', 'payroll_run', p_run::text, jsonb_build_object('month', r.month, 'total', r.total_minor), p_correlation);
end $$;
