-- Oasward core, step 53: the person who asked for a payment, and the person who approved it, cannot be the person who sends it.
-- Instruct already refuses those two. Send did not: the screen let them press it, and the database recorded the bank step as the system
-- identity, so it never saw who asked. The system identity is still the only one that may record the step. The human who asked is now
-- a required argument, and must be someone else, with permission to instruct.

set role oasward_core;
set search_path = core, pg_temp;

drop function core.submit_payment_to_bank(uuid, uuid, uuid, text, text);

create function core.submit_payment_to_bank(p_tenant uuid, p_actor uuid, p_payment uuid, p_bank_reference text, p_correlation text, p_asked_by uuid) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.submit') then raise exception 'permission_denied: payment.submit'; end if;
  if length(btrim(coalesce(p_bank_reference, ''))) < 6 then raise exception 'bank_reference_required'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'INSTRUCTED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_asked_by is null or not core.has_permission(p_tenant, p_asked_by, 'payment.instruct') then raise exception 'permission_denied: payment.instruct'; end if;
  if p_asked_by in (p.requested_by, p.approved_by) then raise exception 'separation_of_duties: the requester and the approver cannot send the payment'; end if;
  update payments set state = 'SUBMITTED', submitted_by = p_actor, bank_reference = btrim(p_bank_reference) where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.submitted', 'payment', p_payment::text, jsonb_build_object('bank_reference', btrim(p_bank_reference), 'asked_by', p_asked_by), p_correlation);
  perform core.emit(p_tenant, 'payment.submitted', 'payment-submitted-' || p_payment::text, jsonb_build_object('payment', p_payment));
end $$;

reset role;
revoke all on function core.submit_payment_to_bank(uuid, uuid, uuid, text, text, uuid) from public;
grant execute on function core.submit_payment_to_bank(uuid, uuid, uuid, text, text, uuid) to oasward_app;
