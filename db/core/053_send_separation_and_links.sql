-- Oasward core, step 53: the database now knows who sent a payment, and suppliers that share an account or a name count as one.
--
-- 1. Sending. The app records the bank step as the company's `system` identity, so until now the database saw only that identity and could not
--    tell the requester from anyone else. The new submit_payment_to_bank takes the human sender too. It refuses a sender who requested or
--    approved the payment, requires the sender to hold payment.instruct, writes the sender on the payment (sent_by) and names the sender in the audit
--    line. The old five-argument form can no longer be called by the app, so a compromised or mistaken app cannot skip the rule.
-- 2. Linked suppliers. The cumulative approval limit (052) added up one supplier's recent orders and payments. Two supplier records that use the same
--    bank account, or whose names are the same apart from a word like Ltd or Limited, are now added together. A pair with different accounts AND
--    different names is still not linked: nothing here can see that, and the register says so.
-- Applied to production only with the founder's approval. The grants run as the function owner (oasward_core), before `reset role`.

set role oasward_core;
set search_path = core, pg_temp;

alter table payments add column sent_by uuid references identities(id);

create function core.submit_payment_to_bank(p_tenant uuid, p_actor uuid, p_payment uuid, p_bank_reference text, p_correlation text, p_sender uuid) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments;
begin
  perform core.need_context(p_tenant);
  if p_sender is null then raise exception 'sender_required: say who is sending this payment'; end if;
  if not core.has_permission(p_tenant, p_actor, 'payment.submit') then raise exception 'permission_denied: payment.submit'; end if;
  if not core.has_permission(p_tenant, p_sender, 'payment.instruct') then raise exception 'permission_denied: payment.instruct'; end if;
  if length(btrim(coalesce(p_bank_reference, ''))) < 6 then raise exception 'bank_reference_required'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'INSTRUCTED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_sender in (p.requested_by, p.approved_by) then raise exception 'separation_of_duties: the requester and the approver cannot send the payment'; end if;
  update payments set state = 'SUBMITTED', submitted_by = p_actor, sent_by = p_sender, bank_reference = btrim(p_bank_reference) where id = p_payment;
  perform core.log(p_tenant, p_sender, 'payment.submitted', 'payment', p_payment::text, jsonb_build_object('bank_reference', btrim(p_bank_reference), 'recorded_by_system', p_actor), p_correlation);
  perform core.emit(p_tenant, 'payment.submitted', 'payment-submitted-' || p_payment::text, jsonb_build_object('payment', p_payment));
end $$;

-- A name with the legal ending and punctuation taken off, so "Okoro Supplies Ltd." and "OKORO SUPPLIES LIMITED" are the same name.
create function core.plain_name(n text) returns text language sql immutable set search_path = core, pg_temp as
$$ select regexp_replace(regexp_replace(lower(coalesce(n, '')), '[^a-z0-9 ]', '', 'g'), '\m(ltd|limited|nig|nigeria|enterprises|enterprise|company|co|plc)\M|\s', '', 'g') $$;

-- The supplier itself, plus any supplier of this company that uses the same bank account number or has the same plain name or account name.
create function core.linked_suppliers(p_tenant uuid, p_supplier uuid) returns setof uuid
language sql stable security definer set search_path = core, pg_temp
as $$
  select p_supplier
  union
  select b.supplier_id from supplier_bank_accounts a join supplier_bank_accounts b on b.tenant_id = a.tenant_id and b.account_no = a.account_no
   where a.tenant_id = p_tenant and a.supplier_id = p_supplier
  union
  select o.id from suppliers s join suppliers o on o.tenant_id = s.tenant_id and core.plain_name(o.name) = core.plain_name(s.name) and core.plain_name(s.name) <> ''
   where s.tenant_id = p_tenant and s.id = p_supplier
  union
  select b.supplier_id from supplier_bank_accounts a join supplier_bank_accounts b on b.tenant_id = a.tenant_id and core.plain_name(b.account_name) = core.plain_name(a.account_name) and core.plain_name(a.account_name) <> ''
   where a.tenant_id = p_tenant and a.supplier_id = p_supplier
$$;

create or replace function core.supplier_exposure(p_tenant uuid, p_supplier uuid, p_days integer, p_exclude uuid, p_kind text) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare total bigint := 0; r record;
begin
  if p_days <= 0 then return 0; end if;
  if p_kind = 'order' then
    for r in select amount_minor, currency from purchase_orders where tenant_id = p_tenant and supplier_id in (select core.linked_suppliers(p_tenant, p_supplier)) and id <> p_exclude
              and state not in ('REJECTED', 'CANCELLED') and created_at >= now() - make_interval(days => p_days) loop
      total := total + core.policy_value(p_tenant, r.amount_minor, r.currency);
    end loop;
  else
    for r in select amount_minor, currency from payments where tenant_id = p_tenant and supplier_id in (select core.linked_suppliers(p_tenant, p_supplier)) and id <> p_exclude
              and state <> 'REJECTED' and created_at >= now() - make_interval(days => p_days) loop
      total := total + core.policy_value(p_tenant, r.amount_minor, r.currency);
    end loop;
  end if;
  return total;
end $$;

revoke all on function core.submit_payment_to_bank(uuid, uuid, uuid, text, text, uuid), core.plain_name(text), core.linked_suppliers(uuid, uuid) from public;
grant execute on function core.submit_payment_to_bank(uuid, uuid, uuid, text, text, uuid) to oasward_app;
-- The five-argument form is the one that cannot tell who pressed the button. The app may no longer call it.
revoke execute on function core.submit_payment_to_bank(uuid, uuid, uuid, text, text) from oasward_app;

reset role;
