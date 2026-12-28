begin;
do $$
declare a jsonb := t.company('Foxtrot'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid;
  b uuid; s uuid; acct uuid; ev uuid; evq uuid; evi uuid; evd uuid; photo uuid; req uuid; q uuid; po uuid; d uuid; req2 uuid; q2 uuid; po2 uuid; d2 uuid; i1 uuid; i2 uuid; i3 uuid; ev2 uuid; res text; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  -- set up: a verified supplier with a verified account, and two approved orders (one asked for by the employee, one by the storekeeper)
  b := core.create_budget(tn, fin, 'Ops', 1000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-1', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');

  req := core.submit_requisition(tn, emp, 'Two diesel generators for depot', 600000000, 'NGN', b, 'c');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed for depot', 'c');
  evq := core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'supplier pdf', 's3://e/q.pdf', sha256('q'::bytea), now(), null, '', 'c');
  q := core.record_quotation(tn, proc, req, s, 580000000, 'NGN', current_date + 30, evq, 'c');
  po := core.create_purchase_order(tn, proc, req, s, q, 580000000, 'only one supplier stocks this model locally', 'c');
  perform core.decide_purchase_order(tn, dir, po, 'approve', 'approved against quotation', 'c');

  req2 := core.submit_requisition(tn, sto, 'Fuel storage tank for the depot', 300000000, 'NGN', b, 'c');
  perform core.decide_requisition(tn, dir, req2, 'approve', 'needed for fuel', 'c');
  q2 := core.record_quotation(tn, proc, req2, s, 290000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, proc, null, 'requisition', req2::text, 'external_document', 'supplier pdf', 's3://e/q2.pdf', sha256('q2'::bytea), now(), null, '', 'c'), 'c');
  po2 := core.create_purchase_order(tn, proc, req2, s, q2, 290000000, 'only one supplier stocks this model locally', 'c');
  perform core.decide_purchase_order(tn, dir, po2, 'approve', 'approved against quotation', 'c');

  -- delivery authorization: not by the order's creator; one open delivery per order; only approved orders
  d := core.authorize_delivery(tn, dir, po, 10, current_date + 5, 'Haulage Ltd', 'c');
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,10,current_date+5,'''',null)', tn, dir, po), 'delivery_in_progress');
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,10,current_date+5,'''',null)', tn, own, gen_random_uuid()), 'order_not_approved');

  -- nothing can be skipped: no count or receipt before the arrival is recorded
  evd := core.submit_evidence(tn, fin, null, 'delivery', d::text, 'physical_measurement', 'store count sheet', 's3://e/count.pdf', sha256('count'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.verify_quantity(%L,%L,%L,10,%L,null)', tn, aud, d, evd), 'delivery_out_of_order');
  perform t.expect_error(format('select core.receive_goods(%L,%L,%L,10,null,null)', tn, sto, d), 'delivery_out_of_order');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''LAGOS-123'',null,null)', tn, aud, d), 'permission_denied');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''x'',null,null)', tn, emp, d), 'vehicle_required');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck PHC-123-AA waybill 5521'',null,null)', tn, emp, d), 'gate_photo_required');
  photo := core.submit_evidence(tn, emp, null, 'delivery', d::text, 'inspection', 'offloaded goods', 's3://e/gate1.jpg', sha256('g1'::bytea), now(), null, '', 'c');
  perform core.record_gate_entry(tn, emp, d, 'Truck PHC-123-AA waybill 5521', photo, 'c');
  perform t.eq((select state from core.deliveries where id = d), 'ARRIVED', 'arrived');

  -- the count: needs accepted evidence for this delivery; the gate cannot count
  perform t.expect_error(format('select core.verify_quantity(%L,%L,%L,10,%L,null)', tn, aud, d, evd), 'independent_evidence_required');
  perform core.advance_evidence(tn, evd, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, evd, aud, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, evd, own, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_quantity(%L,%L,%L,10,%L,null)', tn, emp, d, evd), 'permission_denied');
  perform t.expect_error(format('select core.verify_quantity(%L,%L,%L,10,%L,null)', tn, aud, d, ev), 'independent_evidence_required');
  perform core.verify_quantity(tn, aud, d, 10, evd, 'c');
  perform t.eq((select verified_qty from core.deliveries where id = d), 10, 'verified quantity');
  perform t.expect_error(format('update core.deliveries set verified_qty = 99 where id = %L', d), 'delivery_immutable');
  perform t.expect_error(format('update core.deliveries set state = ''AUTHORIZED'' where id = %L', d), 'delivery_out_of_order');
  perform t.expect_error(format('update core.deliveries set expected_qty = 99 where id = %L', d), 'delivery_immutable');

  -- receipt: only the storekeeper; a difference from the independent count needs a reason; stock is posted at the LOWER of the store count and the independent count
  perform t.expect_error(format('select core.receive_goods(%L,%L,%L,10,null,null)', tn, aud, d), 'permission_denied');
  perform t.expect_error(format('select core.receive_goods(%L,%L,%L,9,null,null)', tn, sto, d), 'discrepancy_reason_required');
  perform t.eq(core.receive_goods(tn, sto, d, 10, null, 'c'), 10, 'returns verified count');
  perform t.eq((select quantity from core.inventory_movements where delivery_id = d), 10, 'inventory posted');
  perform t.eq((select state from core.purchase_orders where id = po), 'RECEIVED', 'order received');
  perform t.expect_error('update core.inventory_movements set quantity = 1', 'append_only');
  perform t.expect_error(format('select core.receive_goods(%L,%L,%L,10,null,null)', tn, sto, d), 'delivery_out_of_order');

  -- the storekeeper who asked for the goods cannot be the one who receives them
  d2 := core.authorize_delivery(tn, dir, po2, 1, current_date + 5, '', 'c');
  photo := core.submit_evidence(tn, emp, null, 'delivery', d2::text, 'inspection', 'offloaded goods', 's3://e/gate2.jpg', sha256('g2'::bytea), now(), null, '', 'c');
  perform core.record_gate_entry(tn, emp, d2, 'Truck PHC-777-BB waybill 9', photo, 'c');
  ev2 := core.submit_evidence(tn, fin, null, 'delivery', d2::text, 'inspection', 'tank inspection', 's3://e/t.pdf', sha256('t'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev2, own, 'ACCEPTED', null, null);
  perform core.verify_quantity(tn, aud, d2, 1, ev2, 'c');
  perform t.expect_error(format('select core.receive_goods(%L,%L,%L,1,null,null)', tn, sto, d2), 'separation_of_duties');

  -- invoices: document required, not the order's creator, no duplicate invoice numbers
  evi := core.submit_evidence(tn, fin, null, 'invoice', 'INV-1', 'external_document', 'supplier invoice', 's3://e/i1.pdf', sha256('i1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.submit_invoice(%L,%L,%L,''INV-1'',10,580000000,''NGN'',''1012345678'',%L,null)', tn, proc, po, evi), 'separation_of_duties');
  perform t.expect_error(format('select core.submit_invoice(%L,%L,%L,''INV-1'',10,580000000,''NGN'',''1012345678'',%L,null)', tn, fin, po, ev), 'invoice_document_required');
  i1 := core.submit_invoice(tn, fin, po, 'INV-1', 10, 580000000, 'NGN', '1012345678', evi, 'c');
  evi := core.submit_evidence(tn, fin, null, 'invoice', 'INV-1', 'external_document', 'supplier invoice again', 's3://e/i1b.pdf', sha256('i1b'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.submit_invoice(%L,%L,%L,''INV-1'',10,580000000,''NGN'',''1012345678'',%L,null)', tn, fin, po, evi), 'invoices_tenant_id_supplier_id_invoice_no_key');

  -- the match: not by the submitter; a clean invoice matches; a bad one is an exception with every reason
  perform t.expect_error(format('select core.match_invoice(%L,%L,%L,null)', tn, fin, i1), 'separation_of_duties');
  perform t.eq(core.match_invoice(tn, aud, i1, 'c'), 'MATCHED', 'clean invoice matches');
  perform t.expect_error(format('select core.match_invoice(%L,%L,%L,null)', tn, aud, i1), 'invoice_already_matched');
  i2 := core.submit_invoice(tn, fin, po, 'INV-2', 12, 700000000, 'NGN', '2012345678',
    core.submit_evidence(tn, fin, null, 'invoice', 'INV-2', 'external_document', 'supplier invoice', 's3://e/i2.pdf', sha256('i2'::bytea), now(), null, '', 'c'), 'c');
  perform t.eq(core.match_invoice(tn, aud, i2, 'c'), 'EXCEPTION', 'bad invoice is an exception');
  perform t.ok((select reasons @> array['invoiced_quantity_above_received', 'invoiced_quantity_above_ordered', 'invoiced_price_above_order', 'invoiced_amount_above_order', 'account_differs_from_verified_account'] from core.invoice_matches where invoice_id = i2), 'all reasons recorded');
  -- an invoice for goods that never arrived cannot match
  i3 := core.submit_invoice(tn, fin, po2, 'INV-3', 1, 290000000, 'NGN', '1012345678',
    core.submit_evidence(tn, fin, null, 'invoice', 'INV-3', 'external_document', 'supplier invoice', 's3://e/i3.pdf', sha256('i3'::bytea), now(), null, '', 'c'), 'c');
  perform t.eq(core.match_invoice(tn, aud, i3, 'c'), 'EXCEPTION', 'goods not received');
  perform t.ok((select 'goods_not_received' = any(reasons) from core.invoice_matches where invoice_id = i3), 'goods_not_received reason');
  perform t.expect_error('update core.invoice_matches set matched = true', 'append_only');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
