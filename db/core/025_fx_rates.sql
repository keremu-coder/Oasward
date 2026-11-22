-- Oasward core, step 25: money in other currencies. (Pitch track P2.)
-- Until now every size rule (senior approval, owner review, very large release) compared raw minor units, so a dollar payment of USD 50,000
-- (5,000,000 cents) looked 100 times smaller than it is and slipped under the limits. This step puts a confirmed exchange rate behind every
-- size rule:
--  * `fx_rates`: finance records the naira price of one unit of a foreign currency (kobo per whole unit) with its source; `fx_confirmations`:
--    a DIFFERENT person (owner, director or auditor) confirms it. Both append only. Only a confirmed rate counts, and only for 14 days.
--  * `naira_value`: the company's base-currency value of an amount, rounded UP; null if there is no usable rate.
--  * `policy_value`: the same, but refuses (`no_exchange_rate`) when there is none, so a foreign-currency order, payment or release cannot be
--    judged against the limits without a rate. The four size rules call it.
--  * The 'just under the limit' supplier watch and the large-payment-to-a-new-account finding now look at naira invoices/payments by value only.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'fx.record'), ('finance', 'fx.record'), ('owner', 'fx.confirm'), ('director', 'fx.confirm'), ('auditor', 'fx.confirm');

create table fx_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  kobo_per_unit bigint not null check (kobo_per_unit between 1 and 100000000),
  source_note text not null check (length(btrim(source_note)) >= 5),
  recorded_by uuid not null references identities(id),
  recorded_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create table fx_confirmations (
  rate_id uuid not null,
  tenant_id uuid not null,
  confirmed_by uuid not null references identities(id),
  confirmed_at timestamptz not null default now(),
  primary key (rate_id),
  foreign key (rate_id, tenant_id) references fx_rates (id, tenant_id)
);
create trigger fx_rates_no_change before update or delete on fx_rates for each row execute function core.refuse_change();
create trigger fx_confirmations_no_change before update or delete on fx_confirmations for each row execute function core.refuse_change();
alter table fx_rates enable row level security; alter table fx_rates force row level security;
alter table fx_confirmations enable row level security; alter table fx_confirmations force row level security;
create policy tenant_isolation on fx_rates using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on fx_confirmations using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on fx_rates, fx_confirmations to oasward_app;

create function core.record_fx_rate(p_tenant uuid, p_actor uuid, p_currency text, p_kobo_per_unit bigint, p_source text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare base text; r uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'fx.record') then raise exception 'permission_denied: fx.record'; end if;
  select base_currency into base from organizations where id = p_tenant;
  if p_currency = base then raise exception 'rate_for_base_currency: % is the company currency', base; end if;
  if length(btrim(coalesce(p_source, ''))) < 5 then raise exception 'source_required: say where the rate came from'; end if;
  insert into fx_rates (tenant_id, currency, kobo_per_unit, source_note, recorded_by) values (p_tenant, p_currency, p_kobo_per_unit, btrim(p_source), p_actor) returning id into r;
  perform core.log(p_tenant, p_actor, 'fx.recorded', 'fx_rate', r::text, jsonb_build_object('currency', p_currency, 'kobo_per_unit', p_kobo_per_unit, 'source', btrim(p_source)), p_correlation);
  return r;
end $$;

create function core.confirm_fx_rate(p_tenant uuid, p_actor uuid, p_rate uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare x fx_rates;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'fx.confirm') then raise exception 'permission_denied: fx.confirm'; end if;
  select * into x from fx_rates where id = p_rate and tenant_id = p_tenant;
  if not found then raise exception 'rate_not_found'; end if;
  if x.recorded_by = p_actor then raise exception 'separation_of_duties: nobody confirms the rate they recorded'; end if;
  if exists (select 1 from fx_confirmations where rate_id = p_rate) then raise exception 'already_confirmed'; end if;
  insert into fx_confirmations (rate_id, tenant_id, confirmed_by) values (p_rate, p_tenant, p_actor);
  perform core.log(p_tenant, p_actor, 'fx.confirmed', 'fx_rate', p_rate::text, jsonb_build_object('currency', x.currency, 'kobo_per_unit', x.kobo_per_unit), p_correlation);
end $$;

create function core.naira_value(p_tenant uuid, p_amount bigint, p_currency text) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare base text; k bigint;
begin
  perform core.need_context(p_tenant);
  select base_currency into base from organizations where id = p_tenant;
  if p_currency = base then return p_amount; end if;
  select r.kobo_per_unit into k from fx_rates r join fx_confirmations c on c.rate_id = r.id
   where r.tenant_id = p_tenant and r.currency = p_currency and c.confirmed_at > now() - interval '14 days'
   order by r.recorded_at desc, r.id limit 1;
  if k is null then return null; end if;
  return ceil((p_amount::numeric * k) / 100)::bigint;
end $$;

create function core.policy_value(p_tenant uuid, p_amount bigint, p_currency text) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare v bigint;
begin
  v := core.naira_value(p_tenant, p_amount, p_currency);
  if v is null then raise exception 'no_exchange_rate: no confirmed % rate from the last 14 days; finance records it and another person confirms it', p_currency; end if;
  return v;
end $$;

create or replace function core.decide_purchase_order(p_tenant uuid, p_actor uuid, p_order uuid, p_decision text, p_reason text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare po purchase_orders; r requisitions; b budgets; pol procurement_policy := core.policy_of(p_tenant); role text;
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

create or replace function core.request_payment(p_tenant uuid, p_actor uuid, p_invoice uuid, p_correlation text) returns jsonb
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

create or replace function core.approve_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_reason text, p_correlation text) returns void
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
  if core.policy_value(p_tenant, p.amount_minor, p.currency) >= pol.senior_approval_minor and core.role_of(p_tenant, p_actor) not in ('owner', 'director') then
    raise exception 'senior_approval_required: payments of this size need the owner or a director';
  end if;
  update payments set state = 'APPROVED', approved_by = p_actor, decision_reason = p_reason where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.approved', 'payment', p_payment::text, jsonb_build_object('reason', p_reason, 'amount_minor', p.amount_minor), p_correlation);
end $$;

create or replace function core.release_hold(p_tenant uuid, p_hold uuid, p_actor uuid, p_decision text, p_reason text, p_step_up uuid, p_idempotency_key text, p_override boolean, p_correlation text)
returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare h critical_holds; d hold_decisions; auth uuid; su step_up_events; missing text[] := '{}'; kind text; new_state text; overridden boolean := false; pol procurement_policy; after_ts timestamptz;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('release', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, in at least 10 characters'; end if;
  if length(coalesce(p_idempotency_key, '')) < 8 then raise exception 'idempotency_key_required'; end if;

  select * into h from critical_holds where id = p_hold and tenant_id = p_tenant for update;
  if not found then raise exception 'hold_not_found'; end if;

  select * into d from hold_decisions where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
  if found then
    if d.hold_id = p_hold and d.decided_by = p_actor and d.decision = p_decision then
      return jsonb_build_object('replayed', true, 'hold_id', p_hold, 'state', h.state);
    end if;
    raise exception 'idempotency_key_reused: this key belongs to a different decision';
  end if;

  auth := core.active_authority(p_tenant, p_actor, h.legal_entity_id);
  if auth is null then raise exception 'owner_authority_required: only an active owner authority can decide a critical hold'; end if;

  if h.state not in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED') then raise exception 'hold_not_open: this hold is already %', h.state; end if;

  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then decide';
  end if;

  if p_decision = 'release' then
    select coalesce(array_agg(t), '{}') into missing from unnest(h.required_evidence_types) as t
      where not exists (select 1 from evidence_objects e where e.tenant_id = p_tenant and e.subject_type = h.subject_type and e.subject_ref = h.subject_ref
                        and e.evidence_type = t and e.state = 'ACCEPTED');
    if coalesce(array_length(missing, 1), 0) > 0 then
      if not coalesce(p_override, false) then
        raise exception 'policy_conditions_unmet: accepted evidence is missing: %', array_to_string(missing, ', ');
      end if;
      overridden := true;
    end if;

    -- A very large payment held in this database is only REQUESTED for release now; it can be completed after the cooling-off period.
    pol := core.policy_of(p_tenant);
    if h.subject_type = 'payment' and core.policy_value(p_tenant, h.amount_minor, h.currency) >= pol.large_release_minor
       and exists (select 1 from payments y where y.tenant_id = p_tenant and y.id::text = h.subject_ref) then
      after_ts := now() + make_interval(hours => pol.release_delay_hours);
      perform set_config('core.owner_decision', 'on', true);
      update critical_holds set state = 'RELEASE_PENDING', version = version + 1, release_after = after_ts, release_requested_by = p_actor where id = p_hold;
      perform set_config('core.owner_decision', 'off', true);
      update step_up_events set consumed_at = now() where id = p_step_up;
      perform core.log(p_tenant, p_actor, 'hold.release_requested', 'hold', p_hold::text,
        jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'currency', h.currency, 'release_after', after_ts), p_correlation);
      perform core.emit(p_tenant, 'hold.release_requested', 'hold-release-requested-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'release_after', after_ts));
      return jsonb_build_object('replayed', false, 'hold_id', p_hold, 'state', 'RELEASE_PENDING', 'release_after', after_ts);
    end if;
  end if;

  new_state := case p_decision when 'release' then 'RELEASED_BY_OWNER' else 'REJECTED_BY_OWNER' end;
  perform set_config('core.owner_decision', 'on', true);
  update critical_holds set state = new_state, version = version + 1, decided_at = now() where id = p_hold;
  perform set_config('core.owner_decision', 'off', true);
  insert into hold_decisions (tenant_id, hold_id, decision, override_policy, decided_by, authority_id, step_up_id, reason, idempotency_key)
  values (p_tenant, p_hold, p_decision, overridden, p_actor, auth, p_step_up, p_reason, p_idempotency_key);
  update step_up_events set consumed_at = now() where id = p_step_up;

  kind := case when overridden then 'hold.release.override' else 'hold.' || p_decision end;
  perform core.log(p_tenant, p_actor, kind, 'hold', p_hold::text,
    jsonb_build_object('reason', p_reason, 'amount_minor', h.amount_minor, 'currency', h.currency, 'authority', auth, 'missing_evidence', missing, 'override', overridden), p_correlation);
  perform core.emit(p_tenant, 'hold.decided', 'hold-decided-' || p_hold::text, jsonb_build_object('hold_id', p_hold, 'decision', p_decision, 'state', new_state));
  return jsonb_build_object('replayed', false, 'hold_id', p_hold, 'state', new_state);
end $$;

create or replace function core.supplier_flags(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select s.id, s.name, 'account_recently_verified', 'account ending ' || right(a.account_no, 4) || ' verified ' || greatest(0, extract(day from now() - a.verified_at)::int) || ' days ago'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'verified' where s.tenant_id = p_tenant and a.verified_at > now() - interval '30 days'
  union all
  select s.id, s.name, 'account_changed_before', 'the bank account was replaced ' || count(*) || ' time(s)'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'superseded' where s.tenant_id = p_tenant group by s.id, s.name
  union all
  select s.id, s.name, 'shared_bank_account', 'account ending ' || right(a.account_no, 4) || ' is also used by ' || o.name
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status <> 'superseded'
    join supplier_bank_accounts b on b.tenant_id = a.tenant_id and b.account_no = a.account_no and b.supplier_id <> a.supplier_id and b.status <> 'superseded'
    join suppliers o on o.id = b.supplier_id where s.tenant_id = p_tenant
  union all
  select s.id, s.name, 'declared_link', 'a staff member declared a ' || d.relationship || ' link'
    from suppliers s join interest_declarations d on d.supplier_id = s.id where s.tenant_id = p_tenant and d.relationship <> 'none' and d.declared_at > now() - interval '365 days'
  union all
  select s.id, s.name, 'invoices_just_under_limit', count(*) || ' invoices between NGN 900,000 and NGN 999,999.99, just under the owner-approval limit'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant and i.amount_minor between 90000000 and 99999999 and i.currency = (select base_currency from organizations where id = p_tenant) group by s.id, s.name having count(*) >= 2
  union all
  select s.id, s.name, 'repeated_invoice_amount', count(*) || ' invoices for exactly NGN ' || (i.amount_minor / 100) || ' (' || to_char((i.amount_minor % 100), 'FM00') || ' kobo)'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant group by s.id, s.name, i.amount_minor having count(*) >= 2
  union all
  select s.id, s.name, 'orders_without_competition', count(*) || ' orders placed without three quotations'
    from suppliers s join purchase_orders p on p.supplier_id = s.id where s.tenant_id = p_tenant and p.sole_source_reason is not null and p.state <> 'REJECTED' group by s.id, s.name having count(*) >= 2;
end $$;

create or replace function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'worker_paid_to_supplier_account'::text, 'high'::text, 'worker'::text, w.id, w.name || ' is paid into the same bank account (ending ' || right(w.account_number, 4) || ') as supplier ' || s.name
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status <> 'superseded'
    join suppliers s on s.id = a.supplier_id where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  select 'paid_after_leaving', 'high', 'worker', w.id, w.name || ' left on ' || to_char(w.left_at, 'YYYY-MM-DD') || ' but is in the ' || r.month || ' payroll'
    from workers w join payroll_lines l on l.worker_id = w.id and l.tenant_id = w.tenant_id
    join payroll_runs r on r.id = l.run_id and r.tenant_id = l.tenant_id and r.state <> 'REJECTED'
   where w.tenant_id = p_tenant and w.state = 'LEFT' and w.left_at is not null and r.month > to_char(w.left_at, 'YYYY-MM')
  union all
  select 'leaver_account_reused', 'medium', 'worker', n.id, n.name || ' is paid into the account (ending ' || right(n.account_number, 4) || ') of ' || o.name || ', who left'
    from workers n join workers o on o.tenant_id = n.tenant_id and o.account_number = n.account_number and o.id <> n.id and o.state = 'LEFT'
   where n.tenant_id = p_tenant and n.state <> 'LEFT'
  union all
  select 'declared_link_paid', 'high', 'supplier', s.id, s.name || ' has a declared ' || d.relationship || ' link to staff and was paid NGN ' || (sum(p.amount_minor) / 100) || ' in the last 90 days'
    from suppliers s join interest_declarations d on d.supplier_id = s.id and d.relationship <> 'none'
    join payments p on p.supplier_id = s.id and p.tenant_id = s.tenant_id and p.state in ('CONFIRMED', 'RECONCILED') and p.currency = 'NGN' and p.created_at > now() - interval '90 days'
   where s.tenant_id = p_tenant group by s.id, s.name, d.relationship
  union all
  select 'paid_to_new_account', 'medium', 'payment', p.id, p.currency || ' ' || (p.amount_minor / 100) || ' was sent to an account verified only ' || greatest(0, extract(day from p.created_at - a.verified_at)::int) || ' days before'
    from payments p join supplier_bank_accounts a on a.id = p.bank_account_id
   where p.tenant_id = p_tenant and p.state in ('CONFIRMED', 'RECONCILED', 'APPROVED') and a.verified_at is not null
     and p.created_at >= a.verified_at and p.created_at < a.verified_at + interval '14 days' and core.naira_value(p_tenant, p.amount_minor, p.currency) >= 50000000
  union all
  select 'count_came_up_short', 'medium', 'stock_item', i.id, i.name || ': counted ' || c.counted_qty || ' but the books said ' || c.system_qty
    from stock_counts c join stock_items i on i.id = c.item_id
   where c.tenant_id = p_tenant and c.state <> 'MATCHED' and c.system_qty > 0 and c.counted_qty < c.system_qty
     and (c.system_qty - c.counted_qty) * 10 >= c.system_qty and c.created_at > now() - interval '90 days'
  union all
  select 'asset_without_invoice', 'medium', 'asset', x.id, x.tag || ' (' || x.description || ') of NGN ' || (x.cost_minor / 100) || ' was registered with no invoice behind it'
    from assets x
   where x.tenant_id = p_tenant and x.invoice_id is null and x.state <> 'DISPOSED' and x.cost_minor >= 100000000;
end $$;

reset role;
revoke all on function core.record_fx_rate(uuid, uuid, text, bigint, text, text), core.confirm_fx_rate(uuid, uuid, uuid, text), core.naira_value(uuid, bigint, text), core.policy_value(uuid, bigint, text) from public;
grant execute on function core.record_fx_rate(uuid, uuid, text, bigint, text, text), core.confirm_fx_rate(uuid, uuid, uuid, text), core.naira_value(uuid, bigint, text) to oasward_app;
