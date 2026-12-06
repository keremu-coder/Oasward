begin;
-- One full order, from requisition to a matched (or not) invoice. Returns the invoice id.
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
  perform core.record_gate_entry(tn, (a->>'employee')::uuid, d, 'Truck PHC-' || p_tag || ' waybill', 'c');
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
declare a jsonb := t.company('Golf'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid;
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

  inv1 := t.invoice_for(a, s, b, 'A1', 10, 580000000, '1012345678');
  inv2 := t.invoice_for(a, s, b, 'A2', 10, 580000000, '1012345678');
  inv3 := t.invoice_for(a, s, b, 'A3', 11, 580000000, '1012345678');   -- invoiced more than received: an exception
  inv4 := t.invoice_for(a, s, b, 'A4', 10, 580000000, '1012345678');
  perform t.eq((select state from core.invoices where id = inv3), 'EXCEPTION', 'third invoice is an exception');

  -- request: right permission, not the invoice submitter, not the order creator
  perform t.expect_error(format('select core.request_payment(%L,%L,%L,null)', tn, aud, inv1), 'permission_denied');
  perform t.expect_error(format('select core.request_payment(%L,%L,%L,null)', tn, fin, inv1), 'separation_of_duties');

  -- protection policy: a new account and a large amount put the payment on hold for the owner
  r := core.request_payment(tn, dir, inv1, 'c');
  p1 := (r->>'payment')::uuid; h := (r->>'hold')::uuid;
  perform t.eq(r->>'state', 'HELD', 'risky payment is held');
  perform t.ok((r->'reasons') @> '["bank_account_recently_changed", "owner_review_amount"]'::jsonb, 'reasons recorded');
  perform t.expect_error(format('select core.request_payment(%L,%L,%L,null)', tn, dir, inv1), 'payment_above_order');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''looks fine'',null)', tn, own, p1), 'hold_not_released');
  -- the owner cannot release it without the evidence the policy asked for, then can, with fresh authentication
  su := t.stepup(a, own);
  perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',%L,''idem-pay-0001'',false,null)', tn, h, own, su), 'policy_conditions_unmet');
  evp := core.submit_evidence(tn, fin, null, 'payment', p1::text, 'independent_confirmation', 'callback to the supplier', 's3://e/cb.pdf', sha256('cb'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, evp, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, evp, aud, 'INDEPENDENTLY_VERIFIED', 'second callback agreed', null);
  perform core.advance_evidence(tn, evp, aud, 'ACCEPTED', null, null);
  su := t.stepup(a, own);
  perform core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', su, 'idem-pay-0001', false, 'c');

  -- approval: not the requester, not the invoice submitter; large payments need owner or director
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''looks fine'',null)', tn, dir, p1), 'separation_of_duties');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''looks fine'',null)', tn, fin, p1), 'separation_of_duties');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''looks fine'',null)', tn, aud, p1), 'permission_denied');
  perform core.approve_payment(tn, own, p1, 'goods verified and invoice matched', 'c');
  perform t.eq((select state from core.payments where id = p1), 'APPROVED', 'approved');

  -- instruction, bank submission, confirmation, reconciliation: each a different person, in order
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000001'',null,%L)', tn, sysid, p1, fin), 'payment_out_of_order');
  perform t.expect_error(format('select core.instruct_payment(%L,%L,%L,null)', tn, own, p1), 'separation_of_duties');
  perform t.expect_error(format('select core.instruct_payment(%L,%L,%L,null)', tn, dir, p1), 'permission_denied');
  perform core.instruct_payment(tn, fin, p1, 'c');
  perform t.eq((select account_no from core.payments where id = p1), '1012345678', 'account copied at instruction');
  perform t.expect_error(format('update core.payments set account_no = ''9999999999'' where id = %L', p1), 'payment_immutable');
  perform t.expect_error(format('update core.payments set amount_minor = 1 where id = %L', p1), 'payment_immutable');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000001'',null,%L)', tn, fin, p1, fin), 'permission_denied');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-NOPE-1'',null,%L)', tn, sysid, p1, dir), 'separation_of_duties');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-NOPE-2'',null,%L)', tn, sysid, p1, own), 'separation_of_duties');
  perform core.submit_payment_to_bank(tn, sysid, p1, 'BNK-000001', 'c', fin);
  perform t.expect_error(format('select core.confirm_payment(%L,%L,%L,580000000,''1012345678'',null)', tn, fin, p1), 'permission_denied');
  perform t.eq(core.confirm_payment(tn, aud, p1, 580000000, '1012345678', 'c'), 'CONFIRMED', 'bank confirmed');
  perform t.expect_error(format('select core.reconcile_payment(%L,%L,%L,null)', tn, fin, p1), 'separation_of_duties');
  perform t.expect_error(format('select core.reconcile_payment(%L,%L,%L,null)', tn, aud, p1), 'separation_of_duties');
  aud2 := core.add_member(tn, own, 'Golf second auditor', 'auditor', 'fixture');
  perform core.reconcile_payment(tn, aud2, p1, 'c');
  perform t.eq((select state from core.purchase_orders where id = (select order_id from core.payments where id = p1)), 'CLOSED', 'order closed');
  perform t.expect_error(format('update core.payments set state = ''APPROVED'' where id = %L', p1), 'payment_out_of_order');
  perform t.expect_error(format('delete from core.payments where id = %L', p1), 'append_only');

  -- a quiet payment (policy relaxed for this company) is not held; a bank confirmation that does not match is a mismatch, never paid
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  r := core.request_payment(tn, dir, inv2, 'c');
  p2 := (r->>'payment')::uuid;
  perform t.eq(r->>'state', 'PENDING_APPROVAL', 'quiet payment not held');
  perform core.approve_payment(tn, own, p2, 'goods verified and invoice matched', 'c');
  perform core.instruct_payment(tn, fin, p2, 'c');
  perform core.submit_payment_to_bank(tn, sysid, p2, 'BNK-000002', 'c', fin);
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000002'',null,%L)', tn, sysid, p2, fin), 'payment_out_of_order');
  perform t.eq(core.confirm_payment(tn, aud, p2, 579999999, '1012345678', 'c'), 'CONFIRMATION_MISMATCH', 'wrong amount is a mismatch');
  perform t.expect_error(format('select core.reconcile_payment(%L,%L,%L,null)', tn, aud, p2), 'payment_not_confirmed');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.confirmation_mismatch'), 'mismatch audited');
  perform t.ok(exists (select 1 from core.outbox_events where tenant_id = tn and event_type = 'payment.mismatch'), 'mismatch raised');

  -- an invoice that failed the match is held; if the owner rejects, the payment cannot be approved, only rejected
  r := core.request_payment(tn, dir, inv3, 'c');
  p3 := (r->>'payment')::uuid;
  perform t.eq(r->>'state', 'HELD', 'exception invoice is held');
  perform t.ok((r->'reasons') @> '["invoice_exception"]'::jsonb, 'invoice_exception reason');
  perform t.expect_error(format('select core.reject_payment(%L,%L,%L,''not right'',null)', tn, own, p3), 'hold_open');
  su := t.stepup(a, own);
  perform core.release_hold(tn, (r->>'hold')::uuid, own, 'reject', 'invoice quantity above what was received', su, 'idem-pay-0003', false, 'c');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''pay anyway'',null)', tn, own, p3), 'hold_rejected');
  perform t.expect_error(format('select core.reject_payment(%L,%L,%L,''not right'',null)', tn, dir, p3), 'separation_of_duties');
  perform core.reject_payment(tn, own, p3, 'invoice quantity above what was received', 'c');
  perform t.eq((select state from core.payments where id = p3), 'REJECTED', 'rejected');

  -- the supplier account changes after approval: the instruction is refused
  r := core.request_payment(tn, dir, inv4, 'c');
  p4 := (r->>'payment')::uuid;
  perform core.approve_payment(tn, own, p4, 'goods verified and invoice matched', 'c');
  update core.supplier_bank_accounts set status = 'superseded' where id = acct;
  perform t.expect_error(format('select core.instruct_payment(%L,%L,%L,null)', tn, fin, p4), 'account_changed_since_order');

  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
