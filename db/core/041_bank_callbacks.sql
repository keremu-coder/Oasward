-- Oasward core, step 41: the database half of the bank callback. Nothing here says a bank is connected; it only makes sure that when one is, a callback can
-- be matched to one payment, applied once, and never replayed.
--   * `bank_reference_index` lets a callback find its company from the bank's reference. It holds references only, never account numbers. The app login cannot read it.
--   * `bank_callbacks` keeps every callback that passed the signature check, once per (provider, event id). Rows cannot be deleted; the only changes allowed are the
--     outcome moving forward and the duplicate counter going up.
--   * `record_bank_callback` finds the payment. It returns "duplicate" for a repeat, "unmatched" or "ambiguous" when it cannot match exactly one payment,
--     and never guesses. `apply_bank_callback` runs inside the company and acts only on a payment that is still SUBMITTED, through the same
--     `confirm_payment` the people use, with the company's system seat. A failed or reversed transfer is recorded and flagged for a person; it changes no money state.
--   * Demo companies are never touched by a callback.

set role oasward_core;
set search_path = core, pg_temp;

create table bank_reference_index (
  reference text not null,
  tenant_id uuid not null references organizations(id),
  payment_id uuid not null references payments(id),
  primary key (reference, payment_id)
);
create index bank_reference_index_ref on bank_reference_index (reference);

create function core.index_bank_reference() returns trigger language plpgsql security definer set search_path = core, pg_temp as $$
begin
  if new.bank_reference is not null and new.bank_reference not like 'SIM-%' then
    insert into bank_reference_index (reference, tenant_id, payment_id) values (new.bank_reference, new.tenant_id, new.id) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger index_bank_reference after insert or update of bank_reference on payments for each row execute function core.index_bank_reference();

insert into bank_reference_index (reference, tenant_id, payment_id)
  select bank_reference, tenant_id, id from payments where bank_reference is not null and bank_reference not like 'SIM-%' on conflict do nothing;

create table bank_callbacks (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[a-z0-9_-]{2,40}$'),
  event_id text not null check (event_id ~ '^[A-Za-z0-9_.:-]{6,100}$'),
  body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'),
  reference text not null check (length(reference) between 6 and 100),
  status text not null check (status in ('completed', 'failed', 'reversed', 'pending')),
  amount_minor bigint check (amount_minor is null or amount_minor > 0),
  tenant_id uuid references organizations(id),
  payment_id uuid references payments(id),
  outcome text not null check (outcome in ('matched', 'unmatched', 'ambiguous', 'ignored_status', 'confirmed', 'mismatch', 'bank_reported_failure', 'out_of_order', 'demo_company', 'no_system_seat')),
  duplicate_count int not null default 0,
  received_at timestamptz not null default now(),
  unique (provider, event_id)
);
create function core.bank_callbacks_guard() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: bank callbacks cannot be removed'; end if;
  if (new.id, new.provider, new.event_id, new.body_hash, new.reference, new.status, new.amount_minor, new.received_at)
     is distinct from (old.id, old.provider, old.event_id, old.body_hash, old.reference, old.status, old.amount_minor, old.received_at) then
    raise exception 'append_only: a recorded callback cannot be edited';
  end if;
  if old.outcome in ('confirmed', 'mismatch', 'bank_reported_failure', 'ignored_status', 'demo_company') and new.outcome <> old.outcome then
    raise exception 'append_only: a settled callback outcome cannot change';
  end if;
  return new;
end $$;
create trigger bank_callbacks_guard before update or delete on bank_callbacks for each row execute function core.bank_callbacks_guard();

-- Step 1, no company needed: record the callback once and find the one payment it belongs to.
create function core.record_bank_callback(p_provider text, p_event_id text, p_body_hash text, p_reference text, p_status text, p_amount bigint) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c bank_callbacks; n int; t uuid; pay uuid; o text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_provider || '|' || p_event_id, 0));
  select * into c from bank_callbacks where provider = p_provider and event_id = p_event_id;
  if found then
    update bank_callbacks set duplicate_count = duplicate_count + 1 where id = c.id;
    if c.body_hash <> p_body_hash then
      -- the same event id carrying different content is not a retry; refuse to treat it as one
      return jsonb_build_object('outcome', 'rejected_conflict', 'duplicate', true);
    end if;
    if c.outcome = 'unmatched' then
      select count(distinct payment_id), min(tenant_id::text)::uuid, min(payment_id::text)::uuid into n, t, pay from bank_reference_index where reference = c.reference;
      if n = 1 then update bank_callbacks set outcome = 'matched', tenant_id = t, payment_id = pay where id = c.id; return jsonb_build_object('id', c.id, 'outcome', 'matched', 'duplicate', true, 'tenant', t, 'payment', pay, 'status', c.status); end if;
    end if;
    return jsonb_build_object('id', c.id, 'outcome', c.outcome, 'duplicate', true, 'tenant', c.tenant_id, 'payment', c.payment_id, 'status', c.status);
  end if;
  select count(distinct payment_id), min(tenant_id::text)::uuid, min(payment_id::text)::uuid into n, t, pay from bank_reference_index where reference = p_reference;
  o := case when p_status = 'pending' then 'ignored_status' when n = 0 then 'unmatched' when n > 1 then 'ambiguous' else 'matched' end;
  insert into bank_callbacks (provider, event_id, body_hash, reference, status, amount_minor, tenant_id, payment_id, outcome)
    values (p_provider, p_event_id, p_body_hash, p_reference, p_status, p_amount, case when n = 1 then t end, case when n = 1 then pay end, o) returning * into c;
  return jsonb_build_object('id', c.id, 'outcome', o, 'duplicate', false, 'tenant', c.tenant_id, 'payment', c.payment_id, 'status', c.status);
end $$;

-- Step 2, inside the company: act on a matched callback, once. Safe failure everywhere: if anything is off, record why and leave the payment alone.
create function core.apply_bank_callback(p_tenant uuid, p_callback uuid, p_account_no text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c bank_callbacks; p payments; sysid uuid; actor uuid; result text;
begin
  perform core.need_context(p_tenant);
  select * into c from bank_callbacks where id = p_callback for update;
  if not found or c.tenant_id is distinct from p_tenant then raise exception 'callback_not_found'; end if;
  if c.outcome <> 'matched' then return c.outcome; end if;
  if core.is_demo(p_tenant) then update bank_callbacks set outcome = 'demo_company' where id = c.id; return 'demo_company'; end if;
  select * into p from payments where id = c.payment_id and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if c.status in ('failed', 'reversed') then
    update bank_callbacks set outcome = 'bank_reported_failure' where id = c.id;
    select m.identity_id into actor from memberships m where m.tenant_id = p_tenant and m.status = 'active' and m.role in ('system', 'owner') order by m.role = 'system' desc, m.created_at limit 1;
    if actor is not null then
      perform core.log(p_tenant, actor, 'payment.bank_reported_' || c.status, 'payment', p.id::text, jsonb_build_object('callback', c.id, 'provider', c.provider), 'bank-callback');
    end if;
    perform core.emit(p_tenant, 'payment.bank_reported_failure', 'payment-bank-failure-' || c.id::text, jsonb_build_object('payment', p.id, 'status', c.status));
    return 'bank_reported_failure';
  end if;
  if p.state <> 'SUBMITTED' then update bank_callbacks set outcome = 'out_of_order' where id = c.id; return 'out_of_order'; end if;
  select m.identity_id into sysid from memberships m where m.tenant_id = p_tenant and m.role = 'system' and m.status = 'active' order by m.created_at limit 1;
  if sysid is null then update bank_callbacks set outcome = 'no_system_seat' where id = c.id; return 'no_system_seat'; end if;
  if c.amount_minor is null then update bank_callbacks set outcome = 'out_of_order' where id = c.id; return 'out_of_order'; end if;
  result := core.confirm_payment(p_tenant, sysid, p.id, c.amount_minor, p_account_no, 'bank-callback');
  update bank_callbacks set outcome = case when result = 'CONFIRMED' then 'confirmed' else 'mismatch' end where id = c.id;
  return case when result = 'CONFIRMED' then 'confirmed' else 'mismatch' end;
end $$;

revoke all on bank_reference_index, bank_callbacks from public;
revoke all on function core.index_bank_reference(), core.bank_callbacks_guard(), core.record_bank_callback(text, text, text, text, text, bigint), core.apply_bank_callback(uuid, uuid, text) from public;
grant execute on function core.record_bank_callback(text, text, text, text, text, bigint), core.apply_bank_callback(uuid, uuid, text) to oasward_app;
reset role;
