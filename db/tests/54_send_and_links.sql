-- Test 54 (migration 053): the sender is known to the database, and suppliers that share an account or a name count as one.
begin;
create function t.pending_order(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_amount bigint) returns uuid language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; req uuid; q uuid;
begin
  perform core.use_tenant(tn);
  req := core.submit_requisition(tn, (a->>'employee')::uuid, 'Order ' || p_tag, p_amount, 'NGN', p_budget, 'c');
  perform core.decide_requisition(tn, (a->>'director')::uuid, req, 'approve', 'needed for depot', 'c');
  q := core.record_quotation(tn, (a->>'procurement')::uuid, req, p_supplier, p_amount, 'NGN', current_date + 30,
    core.submit_evidence(tn, (a->>'procurement')::uuid, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/' || p_tag || 'q', sha256(('q' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  return core.create_purchase_order(tn, (a->>'procurement')::uuid, req, p_supplier, q, p_amount, 'only one supplier stocks this locally', 'c');
end $$;
create function t.small_invoice(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_amount bigint, p_account text) returns uuid language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; po uuid; d uuid; ev uuid; inv uuid;
begin
  po := t.pending_order(a, p_supplier, p_budget, p_tag, p_amount);
  perform core.decide_purchase_order(tn, (a->>'director')::uuid, po, 'approve', 'approved against quotation', 'c');
  d := core.authorize_delivery(tn, (a->>'director')::uuid, po, 10, current_date + 5, '', 'c');
  perform core.record_gate_entry(tn, (a->>'employee')::uuid, d, 'Truck PHC-' || p_tag || ' waybill', core.submit_evidence(tn, (a->>'employee')::uuid, null, 'delivery', d::text, 'inspection', 'gate photo', 's3://e/gate-' || p_tag || '.jpg', sha256(('g' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'delivery', d::text, 'physical_measurement', 'count', 's3://e/' || p_tag || 'c', sha256(('c' || p_tag)::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform core.verify_quantity(tn, (a->>'auditor')::uuid, d, 10, ev, 'c');
  perform core.receive_goods(tn, (a->>'storekeeper')::uuid, d, 10, null, 'c');
  inv := core.submit_invoice(tn, (a->>'finance')::uuid, po, 'INV-' || p_tag, 10, p_amount, 'NGN', p_account,
    core.submit_evidence(tn, (a->>'finance')::uuid, null, 'invoice', 'INV-' || p_tag, 'external_document', 'pdf', 's3://e/' || p_tag || 'i', sha256(('i' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  perform core.match_invoice(tn, (a->>'auditor')::uuid, inv, 'c');
  return inv;
end $$;
create function t.supplier_rc(a jsonb, p_name text, p_acct text, p_rc text, p_acct_name text) returns uuid language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; s uuid; acct uuid; ev uuid;
begin
  perform core.use_tenant(tn);
  s := core.propose_supplier(tn, (a->>'procurement')::uuid, p_name, p_rc, null, 'c');
  perform core.verify_supplier(tn, (a->>'finance')::uuid, s, 'c');
  acct := core.propose_bank_account(tn, (a->>'procurement')::uuid, s, 'Zenith', p_acct, p_acct_name, 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/' || p_rc || '.pdf', sha256(p_rc::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, (a->>'auditor')::uuid, acct, ev, 'c');
  perform core.declare_interest(tn, (a->>'procurement')::uuid, s, 'none', '', 'c'); perform core.declare_interest(tn, (a->>'director')::uuid, s, 'none', '', 'c');
  return s;
end $$;

do $$
declare a jsonb := t.company('Sender'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; dir uuid := (a->>'director')::uuid; fin uuid := (a->>'finance')::uuid;
  sysid uuid := (a->>'system')::uuid; fin2 uuid; fin3 uuid; b uuid; s uuid; inv uuid; r jsonb; pay uuid; ref text := 'SEND-REF-0001';
  x uuid; y uuid; z uuid; w uuid; u1 uuid; u2 uuid; px uuid; py uuid; pz uuid; pw uuid; pu1 uuid; pu2 uuid;
begin
  perform core.use_tenant(tn);
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  fin2 := core.add_member(tn, own, 'Sender finance two', 'finance', 'fixture');
  fin3 := core.add_member(tn, own, 'Sender finance three', 'finance', 'fixture');
  b := core.create_budget(tn, fin, 'Ops', 100000000000, 'NGN', current_date, current_date + 90, 'c');

  -- SENDING. fin2 requests, the owner approves, fin instructs; then who may send?
  s := t.supplier_rc(a, 'Send Test Supplies Ltd', '6000000001', 'RC-S1', 'SEND TEST SUPPLIES LTD');
  perform core.declare_interest(tn, fin2, s, 'none', '', 'c'); perform core.declare_interest(tn, fin3, s, 'none', '', 'c');
  inv := t.small_invoice(a, s, b, 'S1', 580000000, '6000000001');
  r := core.request_payment(tn, fin2, inv, 'c');
  pay := (r->>'payment')::uuid;
  perform core.approve_payment(tn, own, pay, 'goods verified and invoice matched', 'c');
  perform core.instruct_payment(tn, fin, pay, 'c');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,%L)', tn, sysid, pay, ref, fin2), 'separation_of_duties');   -- the requester
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,%L)', tn, sysid, pay, ref, own), 'separation_of_duties');    -- the approver
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,%L)', tn, sysid, pay, ref, dir), 'permission_denied');       -- no right to send at all
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,%L)', tn, sysid, pay, ref, sysid), 'permission_denied');     -- the system cannot vouch for itself
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,null)', tn, sysid, pay, ref), 'sender_required');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null,%L)', tn, fin3, pay, ref, fin), 'permission_denied');         -- the recorder must be the system identity
  perform t.eq((select state from core.payments where id = pay), 'INSTRUCTED', 'every refusal left the payment untouched');
  -- the app role can no longer use the form that cannot see the sender; the new form works for it
  set local role oasward_app;
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,%L,null)', tn, sysid, pay, ref), 'permission denied');
  perform core.submit_payment_to_bank(tn, sysid, pay, ref, 'c', fin3);
  reset role;
  perform t.eq((select state from core.payments where id = pay), 'SUBMITTED', 'a different finance person sent it');
  perform t.eq((select sent_by from core.payments where id = pay), fin3, 'the sender is on the payment');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.submitted' and actor = fin3), 'the audit line names the sender, not the system');

  -- LINKED SUPPLIERS. Limit is NGN 1,000,000. 450k + 800k to two records is one purchase of 1.25m when the records are linked.
  x := t.supplier_rc(a, 'Link Alpha Ltd', '6100000001', 'RC-L1', 'LINK ALPHA LTD');
  y := t.supplier_rc(a, 'Totally Different Name', '6100000001', 'RC-L2', 'TOTALLY DIFFERENT');                 -- same account number as x
  z := t.supplier_rc(a, 'Link Beta Ltd.', '6100000003', 'RC-L3', 'LINK BETA LTD');
  w := t.supplier_rc(a, 'LINK BETA LIMITED', '6100000004', 'RC-L4', 'LINK BETA LIMITED');                       -- same name apart from the ending
  u1 := t.supplier_rc(a, 'Plain One Ltd', '6100000005', 'RC-L5', 'PLAIN ONE LTD');
  u2 := t.supplier_rc(a, 'Plain Two Ltd', '6100000006', 'RC-L6', 'PLAIN TWO LTD');                              -- nothing in common with u1
  perform core.declare_interest(tn, fin2, x, 'none', '', 'c'); perform core.declare_interest(tn, fin2, y, 'none', '', 'c'); perform core.declare_interest(tn, fin2, z, 'none', '', 'c');
  perform core.declare_interest(tn, fin2, w, 'none', '', 'c'); perform core.declare_interest(tn, fin2, u1, 'none', '', 'c'); perform core.declare_interest(tn, fin2, u2, 'none', '', 'c');
  perform t.ok((select count(*) from core.linked_suppliers(tn, x)) = 2, 'same account links two records');
  perform t.ok((select count(*) from core.linked_suppliers(tn, z)) = 2, 'same plain name links two records');
  perform t.ok((select count(*) from core.linked_suppliers(tn, u1)) = 1, 'unrelated records are not linked');
  px := t.pending_order(a, x, b, 'L1', 45000000); py := t.pending_order(a, y, b, 'L2', 80000000);
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, py), 'cumulative_approval_required');
  pz := t.pending_order(a, z, b, 'L3', 45000000); pw := t.pending_order(a, w, b, 'L4', 80000000);
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, pw), 'cumulative_approval_required');
  pu1 := t.pending_order(a, u1, b, 'L5', 45000000); pu2 := t.pending_order(a, u2, b, 'L6', 80000000);
  perform core.decide_purchase_order(tn, fin2, pu2, 'approve', 'approved against quotation', 'c');   -- unrelated suppliers: unchanged behaviour
  perform t.ok(true, 'unrelated suppliers are unaffected');
  set local role oasward_app;
  perform t.expect_error(format('select core.linked_suppliers(%L,%L)', tn, x), 'permission denied');
  reset role;
end $$;
rollback;
