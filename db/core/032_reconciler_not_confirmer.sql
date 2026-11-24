-- 032: the person who confirmed a payment against the bank cannot also reconcile it.
-- Found by an outside review (2026-11-24): reconcile_payment checked requester, approver and instructor but not confirmed_by.
-- Every step of a payment is now a different person: request, approve, instruct, submit, confirm, reconcile.
-- Only reconcile_payment changes. Grants are unchanged because the function keeps its signature.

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
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by, p.confirmed_by) then raise exception 'separation_of_duties: the requester, approver, instructor and confirmer cannot reconcile the payment'; end if;
  update payments set state = 'RECONCILED', reconciled_by = p_actor where id = p_payment;
  select * into po from purchase_orders where id = p.order_id and tenant_id = p_tenant for update;
  select coalesce(sum(i.quantity), 0) into paid_qty from invoices i join payments y on y.invoice_id = i.id and y.tenant_id = i.tenant_id where i.order_id = p.order_id and i.tenant_id = p_tenant and y.state = 'RECONCILED';
  select count(*) into open_payments from payments where order_id = p.order_id and tenant_id = p_tenant and state not in ('RECONCILED', 'REJECTED');
  if po.state = 'RECEIVED' and open_payments = 0 and paid_qty >= coalesce(po.ordered_qty, 0) then
    update purchase_orders set state = 'CLOSED' where id = p.order_id and tenant_id = p_tenant;
  end if;
  perform core.log(p_tenant, p_actor, 'payment.reconciled', 'payment', p_payment::text, jsonb_build_object('amount_minor', p.amount_minor, 'order_closed', (select state = 'CLOSED' from purchase_orders where id = p.order_id)), p_correlation);
end $$;
