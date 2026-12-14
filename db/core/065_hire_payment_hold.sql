-- Oasward core, step 65: stop paying a hire above what was certified on site. (Phase 2, hired equipment.)
-- Until now the system only FLAGGED a payment on a hire agreement's order that went past the certified days (finding hire_paid_over_certified), after the money was already asked for.
-- Now request_payment holds such a payment: it goes to the owner as a critical hold with the reason hire_above_certified, and cannot be approved until the owner releases it with a reason.
-- A legitimate deposit or mobilisation advance is therefore still possible, but it is a recorded owner decision, never a silent one.
-- Orders that are not hire agreements are untouched. No money moves here. NOT approved for production.

set role oasward_core;
set search_path = core, pg_temp;

-- what may still be paid on this order against certified hire days: certified claims less payments not rejected. Null when the order is not a hire agreement's order.
create or replace function core.hire_payable_room(p_tenant uuid, p_order uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$
  select case when exists (select 1 from hire_agreements a where a.tenant_id = p_tenant and a.order_id = p_order)
    then coalesce((select sum(c.amount_minor) from hire_claims c join hire_agreements a on a.id = c.agreement_id and a.tenant_id = c.tenant_id
                   where a.tenant_id = p_tenant and a.order_id = p_order and c.state = 'APPROVED'), 0)
       - coalesce((select sum(amount_minor) from payments where tenant_id = p_tenant and order_id = p_order and state <> 'REJECTED'), 0)
    end;
$$;

create or replace function core.request_payment(p_tenant uuid, p_actor uuid, p_invoice uuid, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i invoices; po purchase_orders; acct supplier_bank_accounts; pol procurement_policy := core.policy_of(p_tenant);
  reasons text[] := '{}'; need text[] := '{}'; p uuid := gen_random_uuid(); h uuid; paid bigint; room bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.request') then raise exception 'permission_denied: payment.request'; end if;
  select * into i from invoices where id = p_invoice and tenant_id = p_tenant for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if i.state = 'SUBMITTED' then raise exception 'invoice_not_matched: run the match before paying'; end if;
  select * into po from purchase_orders where id = i.order_id and tenant_id = p_tenant for update;
  if i.submitted_by = p_actor then raise exception 'separation_of_duties: the person who submitted the invoice cannot request its payment'; end if;
  if po.created_by = p_actor then raise exception 'separation_of_duties: the person who created the order cannot request its payment'; end if;
  select coalesce(sum(amount_minor), 0) into paid from payments where order_id = po.id and tenant_id = p_tenant and state <> 'REJECTED';
  if paid + i.amount_minor > po.amount_minor then raise exception 'payment_above_order: payments would exceed the order'; end if;
  select * into acct from supplier_bank_accounts where id = po.bank_account_id and tenant_id = p_tenant;
  if acct.status <> 'verified' then raise exception 'account_changed_since_order: the supplier account is no longer the verified one'; end if;

  if i.state = 'EXCEPTION' then reasons := reasons || 'invoice_exception'::text; need := array['independent_confirmation']; end if;
  if pol.new_account_hold_days > 0 and acct.verified_at > now() - make_interval(days => pol.new_account_hold_days) then
    reasons := reasons || 'bank_account_recently_changed'::text; need := array['independent_confirmation'];
  end if;
  room := core.hire_payable_room(p_tenant, po.id);
  if room is not null and i.amount_minor > room then
    reasons := reasons || 'hire_above_certified'::text; need := array['independent_confirmation'];
  end if;
  if core.policy_value(p_tenant, i.amount_minor, i.currency) >= pol.owner_review_minor then reasons := reasons || 'owner_review_amount'::text; end if;

  if cardinality(reasons) > 0 then
    insert into critical_holds (tenant_id, legal_entity_id, subject_type, subject_ref, amount_minor, currency, severity, reason, required_evidence_types, raised_by)
    values (p_tenant, null, 'payment', p::text, i.amount_minor, i.currency, 'critical', 'Payment held: ' || array_to_string(reasons, ', '), need, p_actor) returning id into h;
    perform core.emit(p_tenant, 'hold.created', 'hold-created-' || h::text, jsonb_build_object('hold_id', h, 'amount_minor', i.amount_minor, 'currency', i.currency));
  end if;
  insert into payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, hold_id, hold_reasons, requested_by)
  values (p, p_tenant, p_invoice, po.id, po.supplier_id, acct.id, i.amount_minor, i.currency, case when h is null then 'PENDING_APPROVAL' else 'HELD' end, h, reasons, p_actor);
  perform core.log(p_tenant, p_actor, case when h is null then 'payment.requested' else 'payment.held' end, 'payment', p::text,
    jsonb_build_object('amount_minor', i.amount_minor, 'currency', i.currency, 'reasons', reasons, 'hold', h), p_correlation);
  return jsonb_build_object('payment', p, 'state', case when h is null then 'PENDING_APPROVAL' else 'HELD' end, 'hold', h, 'reasons', reasons);
end $$;
revoke all on function core.hire_payable_room(uuid, uuid) from public;

reset role;
