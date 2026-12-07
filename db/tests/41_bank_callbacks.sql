begin;
-- (copied from test 10) One full order, from requisition to a matched (or not) invoice. Returns the invoice id.
create function t.invoice_for(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_inv_qty int, p_inv_amount bigint, p_account text) returns uuid
language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; req uuid; q uuid; po uuid; d uuid; ev uuid; inv uuid;
begin
  perform core.use_tenant(tn);
  req := core.submit_requisition(tn, (a->>'employee')::uuid, 'Order ' || p_tag || ' generators', 600000000, 'NGN', p_budget, 'c');
  perform core.decide_requisition(tn, (a->>'director')::uuid, req, 'approve', 'needed for depot', 'c');
  q := core.record_quotation(tn, (a->>'procurement')::uuid, req, p_supplier, 580000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, (a->>'procurement')::uuid, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/' || p_tag || 'q', sha256(('q' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, (a->>'procurement')::uuid, req, p_supplier, q, 580000000, 'only one supplier stocks this model locally', 'c');
  perform core.decide_purchase_order(tn, (a->>'director')::uuid, po, 'approve', 'approved against quotation', 'c');
  d := core.authorize_delivery(tn, (a->>'director')::uuid, po, 10, current_date + 5, '', 'c');
  perform core.record_gate_entry(tn, (a->>'employee')::uuid, d, 'Truck PHC-' || p_tag || ' waybill', core.submit_evidence(tn, (a->>'employee')::uuid, null, 'delivery', d::text, 'inspection', 'gate photo', 's3://e/gate-' || p_tag || '.jpg', sha256(('g' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'delivery', d::text, 'physical_measurement', 'count', 's3://e/' || p_tag || 'c', sha256(('c' || p_tag)::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform core.verify_quantity(tn, (a->>'auditor')::uuid, d, 10, ev, 'c');
  perform core.receive_goods(tn, (a->>'storekeeper')::uuid, d, 10, null, 'c');
  inv := core.submit_invoice(tn, (a->>'finance')::uuid, po, 'INV-' || p_tag, p_inv_qty, p_inv_amount, 'NGN', p_account,
    core.submit_evidence(tn, (a->>'finance')::uuid, null, 'invoice', 'INV-' || p_tag, 'external_document', 'pdf', 's3://e/' || p_tag || 'i', sha256(('i' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  perform core.match_invoice(tn, (a->>'auditor')::uuid, inv, 'c');
  return inv;
end $$;

do $$
declare a jsonb := t.company('Callback'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid; pay uuid[] := '{}'; cb uuid; cb4 uuid; inv uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv1 uuid; inv2 uuid; inv3 uuid; inv4 uuid; r jsonb; p1 uuid; p2 uuid; p3 uuid; p4 uuid; h uuid; evp uuid; su uuid; res text; aud2 uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-1', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  for i in 1..5 loop
    inv := t.invoice_for(a, s, b, 'C' || i, 10, 580000000, '1012345678');
    r := core.request_payment(tn, dir, inv, 'c');
    pay[i] := (r->>'payment')::uuid;
    perform core.approve_payment(tn, own, pay[i], 'goods verified and invoice matched', 'c');
    perform core.instruct_payment(tn, fin, pay[i], 'c');
    perform core.submit_payment_to_bank(tn, sysid, pay[i], 'BNK-CB-00000' || i, 'c');
  end loop;
  perform t.eq((select count(*)::int from core.bank_reference_index where tenant_id = tn), 5, 'every submitted bank reference is indexed');
  perform t.eq((select count(*)::int from core.bank_reference_index where reference like 'SIM-%'), 0, 'a simulated reference is never indexed');

  -- 1. a good callback is recorded once and matched to its payment
  r := core.record_bank_callback('acme-bank', 'evt-0000001', repeat('a', 64), 'BNK-CB-000001', 'completed', 580000000);
  perform t.ok(r->>'outcome' = 'matched' and (r->>'duplicate')::boolean = false and (r->>'payment')::uuid = pay[1] and (r->>'tenant')::uuid = tn, 'matched to the one payment');
  cb := (r->>'id')::uuid;
  -- the same event again (a retry) is a duplicate, not a second action
  r := core.record_bank_callback('acme-bank', 'evt-0000001', repeat('a', 64), 'BNK-CB-000001', 'completed', 580000000);
  perform t.ok((r->>'duplicate')::boolean and r->>'outcome' = 'matched', 'a retry is recognised as a duplicate');
  perform t.eq((select duplicate_count from core.bank_callbacks where id = cb), 1, 'the duplicate is counted');
  -- the same event id with different content is refused, not treated as a retry
  r := core.record_bank_callback('acme-bank', 'evt-0000001', repeat('b', 64), 'BNK-CB-000001', 'completed', 1);
  perform t.eq(r->>'outcome', 'rejected_conflict', 'same id, different content is refused');
  -- another provider may reuse an event id without colliding
  r := core.record_bank_callback('other-bank', 'evt-0000001', repeat('c', 64), 'NO-SUCH-REF', 'completed', 100);
  perform t.eq(r->>'outcome', 'unmatched', 'unknown reference is unmatched, not guessed');

  -- apply: confirms through the same confirm_payment, as the company's system seat, and only once
  perform t.eq(core.apply_bank_callback(tn, cb, '1012345678'), 'confirmed', 'applied: confirmed');
  perform t.eq((select state from core.payments where id = pay[1]), 'CONFIRMED', 'payment is confirmed');
  perform t.eq((select confirmed_by from core.payments where id = pay[1]), sysid, 'confirmed by the system seat');
  perform t.eq(core.apply_bank_callback(tn, cb, '1012345678'), 'confirmed', 'applying again changes nothing');
  r := core.record_bank_callback('acme-bank', 'evt-0000002', repeat('d', 64), 'BNK-CB-000001', 'completed', 580000000);
  perform t.eq(core.apply_bank_callback(tn, (r->>'id')::uuid, '1012345678'), 'out_of_order', 'a new event for a payment already confirmed does nothing');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action = 'payment.confirmed' and target_id = pay[1]::text), 1, 'confirmed once in the audit trail');

  -- 2. wrong amount or wrong account is a mismatch, never a payment
  r := core.record_bank_callback('acme-bank', 'evt-0000003', repeat('e', 64), 'BNK-CB-000002', 'completed', 579999999);
  perform t.eq(core.apply_bank_callback(tn, (r->>'id')::uuid, '1012345678'), 'mismatch', 'wrong amount: mismatch');
  perform t.eq((select state from core.payments where id = pay[2]), 'CONFIRMATION_MISMATCH', 'payment shows the mismatch');

  -- 3. a failed transfer is recorded and flagged for a person; the payment is left alone
  r := core.record_bank_callback('acme-bank', 'evt-0000004', repeat('f', 64), 'BNK-CB-000003', 'failed', 580000000);
  perform t.eq(core.apply_bank_callback(tn, (r->>'id')::uuid, '1012345678'), 'bank_reported_failure', 'failed transfer is reported');
  perform t.eq((select state from core.payments where id = pay[3]), 'SUBMITTED', 'a reported failure changes no payment state');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action = 'payment.bank_reported_failed'), 1, 'the failure is in the audit trail');

  -- 4. a pending status is recorded and ignored
  r := core.record_bank_callback('acme-bank', 'evt-0000005', repeat('1', 64), 'BNK-CB-000004', 'pending', null);
  perform t.eq(r->>'outcome', 'ignored_status', 'pending is ignored');
  perform t.eq((select state from core.payments where id = pay[4]), 'SUBMITTED', 'a pending callback changes nothing');

  -- 5. a callback that arrives before we know the reference is retried later and then matches
  r := core.record_bank_callback('acme-bank', 'evt-0000006', repeat('2', 64), 'BNK-CB-LATE01', 'completed', 580000000);
  perform t.eq(r->>'outcome', 'unmatched', 'early callback is unmatched');
  insert into core.bank_reference_index (reference, tenant_id, payment_id) values ('BNK-CB-LATE01', tn, pay[4]);
  r := core.record_bank_callback('acme-bank', 'evt-0000006', repeat('2', 64), 'BNK-CB-LATE01', 'completed', 580000000);
  perform t.ok(r->>'outcome' = 'matched' and (r->>'payment')::uuid = pay[4], 'the retry matches once the reference is known');
  cb4 := (r->>'id')::uuid;

  -- 6. one reference that points at two payments is ambiguous and is never applied
  insert into core.bank_reference_index (reference, tenant_id, payment_id) values ('BNK-CB-000005', tn, pay[4]);
  r := core.record_bank_callback('acme-bank', 'evt-0000007', repeat('3', 64), 'BNK-CB-000005', 'completed', 580000000);
  perform t.eq(r->>'outcome', 'ambiguous', 'ambiguous reference');
  perform t.expect_error(format('select core.apply_bank_callback(%L,%L,%L)', tn, (r->>'id')::uuid, '1012345678'), 'callback_not_found');

  -- 7. no system seat: the callback is recorded, the payment is left for a person
  update core.memberships set status = 'suspended' where tenant_id = tn and identity_id = sysid;
  perform t.eq(core.apply_bank_callback(tn, cb4, '1012345678'), 'no_system_seat', 'no active system seat: nothing is confirmed');
  perform t.eq((select state from core.payments where id = pay[4]), 'SUBMITTED', 'payment untouched without a system seat');
  update core.memberships set status = 'active' where tenant_id = tn and identity_id = sysid;

  -- 8. a demo company is never touched by a callback (the database already stops a company with payments becoming a demo; this is the second lock)
  declare dco jsonb := t.company('CallbackDemo'); dt uuid := (dco->>'tenant')::uuid; dp uuid := gen_random_uuid(); dcb uuid := gen_random_uuid();
  begin
    perform core.mark_demo(dt);
    set local session_replication_role = replica;
    insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by)
      values (dp, dt, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'SUBMITTED', (dco->>'finance')::uuid);
    insert into core.bank_callbacks (id, provider, event_id, body_hash, reference, status, amount_minor, tenant_id, payment_id, outcome)
      values (dcb, 'acme-bank', 'evt-demo-001', repeat('9', 64), 'BNK-DEMO-001', 'completed', 100000, dt, dp, 'matched');
    set local session_replication_role = origin;
    perform core.use_tenant(dt);
    perform t.eq(core.apply_bank_callback(dt, dcb, '1012345678'), 'demo_company', 'a demo company is never confirmed by a callback');
    perform t.eq((select state from core.payments where id = dp), 'SUBMITTED', 'demo payment untouched');
    perform core.use_tenant(tn);
  end;

  -- the log cannot be rewritten; the app login cannot read it
  perform t.expect_error('delete from core.bank_callbacks', 'append_only');
  perform t.expect_error(format('update core.bank_callbacks set reference = ''OTHER-REF-1'' where id = %L', cb), 'append_only');
  perform t.expect_error(format('update core.bank_callbacks set outcome = ''matched'' where id = %L', cb), 'append_only');
  set local role oasward_app;
  perform t.expect_error('select count(*) from core.bank_callbacks', 'permission denied');
  perform t.expect_error('select count(*) from core.bank_reference_index', 'permission denied');
  reset role;
end $$;
rollback;
