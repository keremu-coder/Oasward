-- Oasward core, step 6 (Phase 2, part C): the payment half.
-- Protection policy at the moment a payment is requested (a risky payment becomes a critical hold only the owner can release,
-- with fresh authentication), then approval, instruction, bank submission, bank confirmation and reconciliation.
-- Each step is a different person. A bank confirmation that does not match the instruction is recorded as a mismatch, never as paid.
-- This stage does not move money: the bank submission is a recorded step that a later bank connector will perform.

set role oasward_core;
set search_path = core, pg_temp;

alter table procurement_policy
  add column new_account_hold_days int not null default 7 check (new_account_hold_days between 0 and 90),
  add column owner_review_minor bigint not null default 500000000 check (owner_review_minor > 0);

insert into role_permissions (role, permission) values
  ('finance', 'payment.request'), ('director', 'payment.request'), ('owner', 'payment.request'),
  ('owner', 'payment.approve'), ('director', 'payment.approve'), ('finance', 'payment.approve'),
  ('finance', 'payment.instruct'), ('owner', 'payment.instruct'),
  ('system', 'payment.submit'),
  ('auditor', 'payment.confirm'), ('system', 'payment.confirm'),
  ('finance', 'payment.reconcile'), ('auditor', 'payment.reconcile');

create table payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  invoice_id uuid not null,
  order_id uuid not null,
  supplier_id uuid not null,
  bank_account_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  state text not null default 'PENDING_APPROVAL' check (state in ('PENDING_APPROVAL', 'HELD', 'APPROVED', 'REJECTED', 'INSTRUCTED', 'SUBMITTED', 'CONFIRMED', 'CONFIRMATION_MISMATCH', 'RECONCILED')),
  hold_id uuid references critical_holds(id),
  hold_reasons text[] not null default '{}',
  requested_by uuid not null references identities(id),
  approved_by uuid references identities(id),
  decision_reason text,
  instructed_by uuid references identities(id),
  instructed_at timestamptz,
  bank_name text,
  account_no text,
  account_name text,
  submitted_by uuid references identities(id),
  bank_reference text,
  confirmed_by uuid references identities(id),
  confirmed_amount_minor bigint,
  confirmed_account_no text,
  reconciled_by uuid references identities(id),
  created_at timestamptz not null default now(),
  foreign key (invoice_id, tenant_id) references invoices (id, tenant_id),
  foreign key (order_id, tenant_id) references purchase_orders (id, tenant_id),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  foreign key (bank_account_id, tenant_id) references supplier_bank_accounts (id, tenant_id),
  unique (invoice_id),
  unique (id, tenant_id)
);
create unique index payments_bank_ref on payments (tenant_id, bank_reference) where bank_reference is not null;

create trigger payments_no_delete before delete on payments for each row execute function core.refuse_change();

create function core.payment_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.invoice_id, new.order_id, new.supplier_id, new.bank_account_id, new.amount_minor, new.currency, new.requested_by, new.created_at)
     is distinct from (old.id, old.tenant_id, old.invoice_id, old.order_id, old.supplier_id, old.bank_account_id, old.amount_minor, old.currency, old.requested_by, old.created_at) then
    raise exception 'payment_immutable: the facts of a payment cannot be changed';
  end if;
  if old.account_no is not null and (new.bank_name, new.account_no, new.account_name, new.instructed_by) is distinct from (old.bank_name, old.account_no, old.account_name, old.instructed_by) then
    raise exception 'payment_immutable: the instructed account cannot be changed';
  end if;
  if new.state is distinct from old.state and not (
       (old.state = 'PENDING_APPROVAL' and new.state in ('APPROVED', 'REJECTED')) or (old.state = 'HELD' and new.state in ('APPROVED', 'REJECTED'))
    or (old.state = 'APPROVED' and new.state = 'INSTRUCTED') or (old.state = 'INSTRUCTED' and new.state = 'SUBMITTED')
    or (old.state = 'SUBMITTED' and new.state in ('CONFIRMED', 'CONFIRMATION_MISMATCH')) or (old.state = 'CONFIRMED' and new.state = 'RECONCILED')) then
    raise exception 'payment_out_of_order: % cannot become %', old.state, new.state;
  end if;
  return new;
end $$;
create trigger payment_facts_guard before update on payments for each row execute function core.payment_guard();

-- Protection policy and request. Anything risky is held for the owner.
create function core.request_payment(p_tenant uuid, p_actor uuid, p_invoice uuid, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i invoices; po purchase_orders; acct supplier_bank_accounts; pol procurement_policy := core.policy_of(p_tenant);
  reasons text[] := '{}'; need text[] := '{}'; p uuid := gen_random_uuid(); h uuid; paid bigint;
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
  if i.amount_minor >= pol.owner_review_minor then reasons := reasons || 'owner_review_amount'::text; end if;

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

create function core.approve_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; po purchase_orders; i invoices; hs text; pol procurement_policy := core.policy_of(p_tenant);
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
  if p.amount_minor >= pol.senior_approval_minor and core.role_of(p_tenant, p_actor) not in ('owner', 'director') then
    raise exception 'senior_approval_required: payments of this size need the owner or a director';
  end if;
  update payments set state = 'APPROVED', approved_by = p_actor, decision_reason = p_reason where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.approved', 'payment', p_payment::text, jsonb_build_object('reason', p_reason, 'amount_minor', p.amount_minor), p_correlation);
end $$;

create function core.reject_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; hs text;
begin
  perform core.need_context(p_tenant);
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not core.has_permission(p_tenant, p_actor, 'payment.approve') then raise exception 'permission_denied: payment.approve'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state not in ('PENDING_APPROVAL', 'HELD') then raise exception 'payment_not_open: this payment is %', p.state; end if;
  if p.requested_by = p_actor then raise exception 'separation_of_duties: the requester cannot decide this payment'; end if;
  if p.state = 'HELD' then
    select state into hs from critical_holds where id = p.hold_id and tenant_id = p_tenant;
    if hs in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED') then raise exception 'hold_open: the owner decides the hold first'; end if;
  end if;
  update payments set state = 'REJECTED', approved_by = p_actor, decision_reason = p_reason where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.rejected', 'payment', p_payment::text, jsonb_build_object('reason', p_reason), p_correlation);
end $$;

create function core.instruct_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; a supplier_bank_accounts;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.instruct') then raise exception 'permission_denied: payment.instruct'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'APPROVED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by) then raise exception 'separation_of_duties: the requester and the approver cannot instruct the payment'; end if;
  select * into a from supplier_bank_accounts where id = p.bank_account_id and tenant_id = p_tenant;
  if a.status <> 'verified' then raise exception 'account_changed_since_order: the supplier account is no longer the verified one'; end if;
  update payments set state = 'INSTRUCTED', instructed_by = p_actor, instructed_at = now(), bank_name = a.bank_name, account_no = a.account_no, account_name = a.account_name where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.instructed', 'payment', p_payment::text, jsonb_build_object('amount_minor', p.amount_minor, 'last4', right(a.account_no, 4)), p_correlation);
end $$;

create function core.submit_payment_to_bank(p_tenant uuid, p_actor uuid, p_payment uuid, p_bank_reference text, p_correlation text) returns void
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
  update payments set state = 'SUBMITTED', submitted_by = p_actor, bank_reference = btrim(p_bank_reference) where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.submitted', 'payment', p_payment::text, jsonb_build_object('bank_reference', btrim(p_bank_reference)), p_correlation);
  perform core.emit(p_tenant, 'payment.submitted', 'payment-submitted-' || p_payment::text, jsonb_build_object('payment', p_payment));
end $$;

create function core.confirm_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_amount bigint, p_account_no text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments; result text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.confirm') then raise exception 'permission_denied: payment.confirm'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'SUBMITTED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by) then raise exception 'separation_of_duties: the requester, approver and instructor cannot confirm the payment'; end if;
  result := case when p_amount = p.amount_minor and p_account_no = p.account_no then 'CONFIRMED' else 'CONFIRMATION_MISMATCH' end;
  update payments set state = result, confirmed_by = p_actor, confirmed_amount_minor = p_amount, confirmed_account_no = p_account_no where id = p_payment;
  perform core.log(p_tenant, p_actor, case when result = 'CONFIRMED' then 'payment.confirmed' else 'payment.confirmation_mismatch' end, 'payment', p_payment::text,
    jsonb_build_object('instructed_minor', p.amount_minor, 'confirmed_minor', p_amount, 'last4_instructed', right(p.account_no, 4), 'last4_confirmed', right(p_account_no, 4)), p_correlation);
  if result = 'CONFIRMATION_MISMATCH' then
    perform core.emit(p_tenant, 'payment.mismatch', 'payment-mismatch-' || p_payment::text, jsonb_build_object('payment', p_payment));
  end if;
  return result;
end $$;

create function core.reconcile_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.reconcile') then raise exception 'permission_denied: payment.reconcile'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'CONFIRMED' then raise exception 'payment_not_confirmed: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by) then raise exception 'separation_of_duties: the requester, approver and instructor cannot reconcile the payment'; end if;
  update payments set state = 'RECONCILED', reconciled_by = p_actor where id = p_payment;
  update purchase_orders set state = 'CLOSED' where id = p.order_id and tenant_id = p_tenant;
  perform core.log(p_tenant, p_actor, 'payment.reconciled', 'payment', p_payment::text, jsonb_build_object('amount_minor', p.amount_minor), p_correlation);
end $$;

alter table payments enable row level security;
alter table payments force row level security;
create policy tenant_isolation on payments using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.request_payment(uuid, uuid, uuid, text), core.approve_payment(uuid, uuid, uuid, text, text), core.reject_payment(uuid, uuid, uuid, text, text),
  core.instruct_payment(uuid, uuid, uuid, text), core.submit_payment_to_bank(uuid, uuid, uuid, text, text),
  core.confirm_payment(uuid, uuid, uuid, bigint, text, text), core.reconcile_payment(uuid, uuid, uuid, text) from public;
grant execute on function core.request_payment(uuid, uuid, uuid, text), core.approve_payment(uuid, uuid, uuid, text, text), core.reject_payment(uuid, uuid, uuid, text, text),
  core.instruct_payment(uuid, uuid, uuid, text), core.submit_payment_to_bank(uuid, uuid, uuid, text, text),
  core.confirm_payment(uuid, uuid, uuid, bigint, text, text), core.reconcile_payment(uuid, uuid, uuid, text) to oasward_app;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities,
  core.budgets, core.suppliers, core.supplier_bank_accounts, core.requisitions, core.quotations, core.purchase_orders,
  core.deliveries, core.inventory_movements, core.invoices, core.invoice_matches, core.payments to oasward_app;
