-- Test 67: a payment on a hire agreement's order is held when it would pay past what was certified on site.
begin;
do $$
declare a jsonb := t.company('HireHold'); tn uuid; own uuid; fin uuid; proc uuid;
  s uuid := gen_random_uuid(); o uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); acct uuid := gen_random_uuid(); ag uuid := gen_random_uuid(); cl uuid := gen_random_uuid();
  i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); i3 uuid := gen_random_uuid(); r jsonb; room bigint;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s, tn, 'Delta Cranes', 'verified', proc);
  insert into core.supplier_bank_accounts (id, tenant_id, supplier_id, bank_name, account_no, account_name, status, verified_at, proposed_by)
    values (acct, tn, s, 'Zenith', '1012345678', 'DELTA CRANES', 'verified', now() - interval '400 days', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o, tn, gen_random_uuid(), s, acct, 50000000, 'NGN', 'APPROVED', proc), (o2, tn, gen_random_uuid(), s, acct, 50000000, 'NGN', 'APPROVED', proc);
  insert into core.invoices (id, tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, state, submitted_by) values
    (i1, tn, o, s, 'A', 1, 20000000, 'NGN', '1012345678', gen_random_uuid(), 'MATCHED', fin), (i2, tn, o, s, 'B', 1, 5000000, 'NGN', '1012345678', gen_random_uuid(), 'MATCHED', fin), (i3, tn, o2, s, 'C', 1, 20000000, 'NGN', '1012345678', gen_random_uuid(), 'MATCHED', fin);
  insert into core.hire_agreements (id, tenant_id, project_id, supplier_id, order_id, kind, description, unit, rate_minor, agreed_units, ceiling_minor, proposed_by, state)
    values (ag, tn, gen_random_uuid(), s, o, 'EQUIPMENT', 'crane', 'day', 5000000, 10, 50000000, proc, 'ACTIVE');
  insert into core.hire_claims (id, tenant_id, agreement_id, units, rate_minor, amount_minor, invoice_ref, claimed_by, state)
    values (cl, tn, ag, 1.5, 5000000, 7500000, 'INV-1', fin, 'APPROVED');
  set local session_replication_role = origin;

  perform t.eq(core.hire_payable_room(tn, o), 7500000::bigint, 'room is what was certified');
  perform t.ok(core.hire_payable_room(tn, o2) is null, 'an order that is not a hire has no hire limit');

  -- 20,000,000 asked against 7,500,000 certified: held, with the reason
  r := core.request_payment(tn, own, i1, 'c');
  perform t.eq(r->>'state', 'HELD', 'a payment past the certified value is held');
  perform t.ok((r->'reasons') ? 'hire_above_certified', 'the reason is recorded');
  perform t.ok(r->>'hold' is not null, 'a critical hold is raised for the owner');

  -- the held payment still counts against the room, so the room is negative and a later small payment is held too
  r := core.request_payment(tn, own, i2, 'c');
  perform t.eq(r->>'state', 'HELD', 'still held while earlier payments already passed the certified value');

  -- a non-hire order is not affected by this rule
  r := core.request_payment(tn, own, i3, 'c');
  perform t.ok(not ((r->'reasons') ? 'hire_above_certified'), 'a normal order is untouched');
end $$;
rollback;
