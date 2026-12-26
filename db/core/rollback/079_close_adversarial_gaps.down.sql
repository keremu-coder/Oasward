-- Oasward core, step 79: rollback of 079 (restores the two previous definitions). (Development migration. NOT approved for production, NOT applied anywhere.)
--
set role oasward_core;
set search_path = core, pg_temp;

CREATE OR REPLACE FUNCTION core.verify_quantity(p_tenant uuid, p_actor uuid, p_delivery uuid, p_qty integer, p_evidence uuid, p_correlation text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare d deliveries; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'quantity.verify') then raise exception 'permission_denied: quantity.verify'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'ARRIVED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  if d.gate_recorded_by = p_actor then raise exception 'separation_of_duties: the person who recorded the arrival cannot verify the quantity'; end if;
  if d.authorized_by = p_actor then raise exception 'separation_of_duties: the person who authorized the delivery cannot verify the quantity'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('physical_measurement', 'inspection') or e.subject_type <> 'delivery' or e.subject_ref <> p_delivery::text then
    raise exception 'independent_evidence_required: accepted count or inspection evidence for this delivery is needed';
  end if;
  if e.submitted_by in (d.gate_recorded_by, d.authorized_by) then raise exception 'independent_evidence_required: the evidence cannot come from the gate or the authorizer'; end if;
  update deliveries set state = 'VERIFIED', verified_by = p_actor, verified_qty = p_qty, verification_evidence = p_evidence where id = p_delivery;
  perform core.log(p_tenant, p_actor, 'delivery.quantity_verified', 'delivery', p_delivery::text, jsonb_build_object('qty', p_qty, 'expected', d.expected_qty), p_correlation, array[p_evidence]);
end $function$;

CREATE OR REPLACE FUNCTION core.submit_invoice(p_tenant uuid, p_actor uuid, p_order uuid, p_invoice_no text, p_qty integer, p_amount bigint, p_currency text, p_account_no text, p_evidence uuid, p_correlation text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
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
end $function$;

reset role;
