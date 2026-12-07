-- Test 53 (migration 052): a purchase cut into pieces is still one purchase. Attacks through the real functions, not through fixtures.
begin;
-- one order from requisition to approved (or pending) purchase order; amount_minor is the whole order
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
-- the same, carried through delivery to a matched invoice for the whole order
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
create function t.supplier_with_account(a jsonb, p_name text, p_acct text) returns uuid language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; s uuid; acct uuid; ev uuid;
begin
  perform core.use_tenant(tn);
  s := core.propose_supplier(tn, (a->>'procurement')::uuid, p_name, 'RC-' || p_acct, null, 'c');
  perform core.verify_supplier(tn, (a->>'finance')::uuid, s, 'c');
  acct := core.propose_bank_account(tn, (a->>'procurement')::uuid, s, 'Zenith', p_acct, upper(p_name), 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/' || p_acct || '.pdf', sha256(p_acct::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, (a->>'auditor')::uuid, acct, ev, 'c');
  perform core.declare_interest(tn, (a->>'procurement')::uuid, s, 'none', '', 'c'); perform core.declare_interest(tn, (a->>'director')::uuid, s, 'none', '', 'c'); perform core.declare_interest(tn, (a->>'finance')::uuid, s, 'none', '', 'c');
  return s;
end $$;

do $$
declare a jsonb := t.company('Cumulative'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; dir uuid := (a->>'director')::uuid; fin uuid := (a->>'finance')::uuid;
  fin2 uuid; b uuid; s1 uuid; s2 uuid; s3 uuid; s4 uuid; po1 uuid; po2 uuid; po3 uuid; po4 uuid; po5 uuid; po6 uuid; i1 uuid; i2 uuid; p1 uuid; p2 uuid;
begin
  perform core.use_tenant(tn);
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  perform t.eq((select cumulative_window_days from core.procurement_policy where tenant_id = tn), 7, 'the window defaults to 7 days');
  fin2 := core.add_member(tn, own, 'Cumulative finance two', 'finance', 'fixture');
  b := core.create_budget(tn, fin, 'Ops', 100000000000, 'NGN', current_date, current_date + 90, 'c');
  s1 := t.supplier_with_account(a, 'Split Supplies Ltd', '4000000001');
  s2 := t.supplier_with_account(a, 'Other Supplies Ltd', '4000000002');
  s3 := t.supplier_with_account(a, 'Old Orders Ltd', '4000000003');
  s4 := t.supplier_with_account(a, 'Payment Split Ltd', '4000000004');
  perform core.declare_interest(tn, fin2, s1, 'none', '', 'c'); perform core.declare_interest(tn, fin2, s2, 'none', '', 'c');
  perform core.declare_interest(tn, fin2, s3, 'none', '', 'c'); perform core.declare_interest(tn, fin2, s4, 'none', '', 'c');

  -- ORDERS. The senior approval limit is NGN 1,000,000 (100,000,000 kobo). Two orders of 450k and 800k to one supplier are one purchase of 1.25m.
  po1 := t.pending_order(a, s1, b, 'P1', 45000000);
  po2 := t.pending_order(a, s1, b, 'P2', 80000000);
  po3 := t.pending_order(a, s2, b, 'P3', 45000000);
  perform core.decide_purchase_order(tn, fin2, po3, 'approve', 'approved against quotation', 'c');   -- a single small order is still approved by finance
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, po1), 'cumulative_approval_required');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, po2), 'cumulative_approval_required');
  perform core.decide_purchase_order(tn, dir, po1, 'approve', 'approved against quotation', 'c');   -- a director may
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, po2), 'cumulative_approval_required');
  -- an approved piece counts as much as a waiting one; turning the control off restores the old behaviour exactly
  update core.procurement_policy set cumulative_window_days = 0 where tenant_id = tn;
  perform core.decide_purchase_order(tn, fin2, po2, 'approve', 'approved against quotation', 'c');
  update core.procurement_policy set cumulative_window_days = 7 where tenant_id = tn;
  -- pieces older than the window no longer count
  po4 := t.pending_order(a, s3, b, 'P4', 80000000);
  po5 := t.pending_order(a, s3, b, 'P5', 45000000);
  set local session_replication_role = replica;
  update core.purchase_orders set created_at = now() - interval '10 days' where id = po4;
  set local session_replication_role = origin;
  perform core.decide_purchase_order(tn, fin2, po5, 'approve', 'approved against quotation', 'c');
  -- a rejected piece does not count
  po6 := t.pending_order(a, s2, b, 'P6', 80000000);
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''approved against quotation'',null)', tn, fin2, po6), 'cumulative_approval_required');
  perform core.decide_purchase_order(tn, dir, po6, 'reject', 'not needed after all', 'c');

  -- PAYMENTS. Two small invoices to one supplier, 450k and 800k, each under the limit.
  i1 := t.small_invoice(a, s4, b, 'Q1', 45000000, '4000000004');
  i2 := t.small_invoice(a, s4, b, 'Q2', 80000000, '4000000004');
  p1 := (core.request_payment(tn, dir, i1, 'c')->>'payment')::uuid;
  p2 := (core.request_payment(tn, dir, i2, 'c')->>'payment')::uuid;
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and matched'',null)', tn, fin2, p1), 'cumulative_approval_required');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and matched'',null)', tn, fin2, p2), 'cumulative_approval_required');
  perform core.approve_payment(tn, own, p1, 'goods verified and matched', 'c');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and matched'',null)', tn, fin2, p2), 'cumulative_approval_required');
  perform core.approve_payment(tn, own, p2, 'goods verified and matched', 'c');
  perform t.eq((select count(*)::int from core.payments where state = 'APPROVED'), 2, 'both approved by the owner');

  -- DUPLICATE. A second invoice for the same order, 2 percent higher so it is no exact copy, must not become a payment.
  declare po_q2 uuid := (select order_id from core.invoices where id = i2); dup uuid; dup_state text := 'none'; blocked text := '';
  begin
    begin
      dup := core.submit_invoice(tn, fin, po_q2, 'INV-Q2-AGAIN', 10, 81600000, 'NGN', '4000000004',
        core.submit_evidence(tn, fin, null, 'invoice', 'INV-Q2-AGAIN', 'external_document', 'pdf', 's3://e/dup.pdf', sha256('dup'::bytea), now(), null, '', 'c'), 'c');
      dup_state := 'submitted';
      perform core.match_invoice(tn, (a->>'auditor')::uuid, dup, 'c');
      perform core.request_payment(tn, dir, dup, 'c');
      dup_state := 'payment requested';
    exception when others then blocked := sqlerrm;
    end;
    perform t.ok(dup_state <> 'payment requested', 'the duplicate never became a payment request (stopped: ' || blocked || ')');
  end;

  -- the helper is not callable by the app role
  set local role oasward_app;
  perform t.expect_error(format('select core.supplier_exposure(%L,%L,7,null,''order'')', tn, s1), 'permission denied');
  reset role;
end $$;
rollback;
