-- Oasward core, step 9: partial deliveries.
-- An order can now arrive in several deliveries, one at a time. The first authorization states the full ordered quantity; each delivery
-- states what is expected in that load. A new delivery cannot be authorized while an earlier one is still open, and never for more than
-- what is still outstanding (ordered minus what was actually posted to stock). The order counts as received only when the stock posted
-- reaches the ordered quantity. An invoice may bill only goods received and not yet invoiced. The order closes only when the invoices
-- that were paid and reconciled cover the whole ordered quantity.

set role oasward_core;
set search_path = core, pg_temp;

alter table purchase_orders add column ordered_qty int check (ordered_qty > 0);
alter table deliveries drop constraint deliveries_order_id_key;
create index deliveries_order_idx on deliveries (order_id);

-- Once stated, the ordered quantity is fixed.
create or replace function core.order_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.requisition_id, new.supplier_id, new.bank_account_id, new.quotation_id, new.amount_minor, new.currency, new.sole_source_reason, new.created_by, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.requisition_id, old.supplier_id, old.bank_account_id, old.quotation_id, old.amount_minor, old.currency, old.sole_source_reason, old.created_by, old.created_at) then
    raise exception 'order_immutable: the facts of a purchase order cannot be changed';
  end if;
  if old.ordered_qty is not null and new.ordered_qty is distinct from old.ordered_qty then raise exception 'order_immutable: the ordered quantity is fixed'; end if;
  if old.state in ('REJECTED', 'CLOSED', 'CANCELLED') and new.state is distinct from old.state then raise exception 'order_closed: a closed order does not reopen'; end if;
  return new;
end $$;

create or replace function core.authorize_delivery(p_tenant uuid, p_actor uuid, p_order uuid, p_qty int, p_order_qty int, p_expected_on date, p_carrier text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d uuid; po purchase_orders; posted int; open_count int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'delivery.authorize') then raise exception 'permission_denied: delivery.authorize'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant for update;
  if not found or po.state <> 'APPROVED' then raise exception 'order_not_approved: only an approved order can be delivered'; end if;
  if po.created_by = p_actor then raise exception 'separation_of_duties: the person who created the order cannot authorize its delivery'; end if;
  if p_qty is null or p_qty < 1 or p_order_qty is null or p_order_qty < p_qty then raise exception 'delivery_quantity_invalid: a delivery cannot be larger than the order'; end if;
  if po.ordered_qty is null then
    update purchase_orders set ordered_qty = p_order_qty where id = p_order;
    po.ordered_qty := p_order_qty;
  elsif po.ordered_qty <> p_order_qty then
    raise exception 'order_quantity_differs: this order is for % units', po.ordered_qty;
  end if;
  select count(*) into open_count from deliveries where order_id = p_order and tenant_id = p_tenant and state <> 'RECEIVED';
  if open_count > 0 then raise exception 'delivery_in_progress: finish the open delivery before authorizing another'; end if;
  select coalesce(sum(quantity), 0) into posted from inventory_movements where order_id = p_order and tenant_id = p_tenant;
  if p_qty > po.ordered_qty - posted then raise exception 'delivery_exceeds_order: only % units are still outstanding', po.ordered_qty - posted; end if;
  insert into deliveries (tenant_id, order_id, expected_qty, expected_on, carrier, authorized_by) values (p_tenant, p_order, p_qty, p_expected_on, coalesce(p_carrier, ''), p_actor) returning id into d;
  perform core.log(p_tenant, p_actor, 'delivery.authorized', 'delivery', d::text, jsonb_build_object('order', p_order, 'qty', p_qty, 'order_qty', po.ordered_qty), p_correlation);
  return d;
end $$;

-- The old call (whole order in one delivery) keeps working: the delivery quantity is the order quantity.
create or replace function core.authorize_delivery(p_tenant uuid, p_actor uuid, p_order uuid, p_qty int, p_expected_on date, p_carrier text, p_correlation text) returns uuid
language sql security definer set search_path = core, pg_temp
as $$ select core.authorize_delivery(p_tenant, p_actor, p_order, p_qty, p_qty, p_expected_on, p_carrier, p_correlation) $$;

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
  insert into inventory_movements (tenant_id, delivery_id, order_id, quantity, posted_by) values (p_tenant, p_delivery, d.order_id, d.verified_qty, p_actor);
  select coalesce(sum(quantity), 0) into posted from inventory_movements where order_id = d.order_id and tenant_id = p_tenant;
  if posted >= coalesce(po.ordered_qty, d.expected_qty) then update purchase_orders set state = 'RECEIVED' where id = d.order_id; end if;
  perform core.log(p_tenant, p_actor, 'goods.received', 'delivery', p_delivery::text, jsonb_build_object('store_qty', p_qty, 'verified_qty', d.verified_qty, 'expected', d.expected_qty, 'discrepancy', p_qty <> d.verified_qty, 'posted_total', posted), p_correlation);
  return d.verified_qty;
end $$;

create or replace function core.submit_invoice(p_tenant uuid, p_actor uuid, p_order uuid, p_invoice_no text, p_qty int, p_amount bigint, p_currency text, p_account_no text, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i uuid; po purchase_orders; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'invoice.submit') then raise exception 'permission_denied: invoice.submit'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant;
  if not found then raise exception 'order_not_found'; end if;
  if po.currency <> p_currency then raise exception 'currency_mismatch'; end if;
  if exists (select 1 from deliveries where order_id = p_order and tenant_id = p_tenant and received_by = p_actor) then raise exception 'separation_of_duties: the receiver cannot submit the invoice'; end if;
  if po.created_by = p_actor then raise exception 'separation_of_duties: the person who created the order cannot submit its invoice'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.evidence_type <> 'external_document' or e.state = 'REJECTED' then raise exception 'invoice_document_required: attach the supplier invoice as an external document'; end if;
  insert into invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by)
  values (p_tenant, p_order, po.supplier_id, btrim(p_invoice_no), p_qty, p_amount, p_currency, p_account_no, p_evidence, p_actor) returning id into i;
  perform core.log(p_tenant, p_actor, 'invoice.submitted', 'invoice', i::text, jsonb_build_object('order', p_order, 'amount_minor', p_amount, 'qty', p_qty), p_correlation, array[p_evidence]);
  return i;
end $$;

-- Order, goods actually posted to stock (all loads), and invoice. An invoice may bill only goods received and not already billed by an earlier invoice.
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
  select coalesce(sum(quantity), 0) into billed from invoices where order_id = i.order_id and tenant_id = p_tenant and id <> i.id and created_at <= i.created_at and state <> 'EXCEPTION';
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

create or replace function core.reconcile_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; po purchase_orders; paid_qty int; open_payments int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.reconcile') then raise exception 'permission_denied: payment.reconcile'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'CONFIRMED' then raise exception 'payment_not_confirmed: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by) then raise exception 'separation_of_duties: the requester, approver and instructor cannot reconcile the payment'; end if;
  update payments set state = 'RECONCILED', reconciled_by = p_actor where id = p_payment;
  select * into po from purchase_orders where id = p.order_id and tenant_id = p_tenant for update;
  select coalesce(sum(i.quantity), 0) into paid_qty from invoices i join payments y on y.invoice_id = i.id and y.tenant_id = i.tenant_id where i.order_id = p.order_id and i.tenant_id = p_tenant and y.state = 'RECONCILED';
  select count(*) into open_payments from payments where order_id = p.order_id and tenant_id = p_tenant and state not in ('RECONCILED', 'REJECTED');
  if po.state = 'RECEIVED' and open_payments = 0 and paid_qty >= coalesce(po.ordered_qty, 0) then
    update purchase_orders set state = 'CLOSED' where id = p.order_id and tenant_id = p_tenant;
  end if;
  perform core.log(p_tenant, p_actor, 'payment.reconciled', 'payment', p_payment::text, jsonb_build_object('amount_minor', p.amount_minor, 'order_closed', (select state = 'CLOSED' from purchase_orders where id = p.order_id)), p_correlation);
end $$;

reset role;
revoke all on function core.authorize_delivery(uuid, uuid, uuid, int, int, date, text, text) from public;
grant execute on function core.authorize_delivery(uuid, uuid, uuid, int, int, date, text, text) to oasward_app;
