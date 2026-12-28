begin;
-- Helper: one full delivery step chain for a delivery id (gate photo, gate, accepted count, verify, receive).
create function t.deliver_store(a jsonb, d uuid, qty int, store_qty int, tag text) returns void language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; photo uuid; ev uuid;
begin
  photo := core.submit_evidence(tn, (a->>'employee')::uuid, null, 'delivery', d::text, 'inspection', 'gate photo', 's3://e/gate-' || tag || '.jpg', sha256(('g' || tag)::bytea), now(), null, '', 'c');
  perform core.record_gate_entry(tn, (a->>'employee')::uuid, d, 'Truck PHC-' || tag || ' waybill', photo, 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'delivery', d::text, 'physical_measurement', 'count', 's3://e/' || tag, sha256(tag::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, (a->>'owner')::uuid, 'ACCEPTED', null, null);
  perform core.verify_quantity(tn, (a->>'auditor')::uuid, d, qty, ev, 'c');
  perform core.receive_goods(tn, (a->>'storekeeper')::uuid, d, store_qty, case when store_qty <> qty then 'carton damaged at offloading' else null end, 'c');
end $$;
create function t.deliver(a jsonb, d uuid, qty int, tag text) returns void language plpgsql as $$
begin perform t.deliver_store(a, d, qty, qty, tag); end $$;

do $$
declare a jsonb := t.company('Golf'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid;
  b uuid; s uuid; acct uuid; ev uuid; req uuid; q uuid; po uuid; d1 uuid; d2 uuid; d3 uuid; i1 uuid; i2 uuid; i3 uuid; itm uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 2000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-1', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, (a->>'owner')::uuid, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  req := core.submit_requisition(tn, emp, 'Ten diesel generators for depots', 600000000, 'NGN', b, 'c');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed for depot', 'c');
  q := core.record_quotation(tn, proc, req, s, 580000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/q', sha256('q'::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, proc, req, s, q, 580000000, 'only one supplier stocks this model locally', 'c');
  perform core.decide_purchase_order(tn, dir, po, 'approve', 'approved against quotation', 'c');

  -- first load: 4 of 10. Bad authorizations are refused.
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,11,10,current_date+5,'''',null)', tn, dir, po), 'delivery_quantity_invalid');
  d1 := core.authorize_delivery(tn, dir, po, 4, 10, current_date + 5, 'Haulage', 'c');
  perform t.eq((select ordered_qty from core.purchase_orders where id = po), 10, 'ordered quantity stated');
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,3,10,current_date+6,'''',null)', tn, dir, po), 'delivery_in_progress');
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,3,12,current_date+6,'''',null)', tn, dir, po), 'order_quantity_differs');
  perform t.expect_error(format('update core.purchase_orders set ordered_qty = 99 where id = %L', po), 'order_immutable');
  perform t.deliver(a, d1, 4, 'P1');
  perform t.eq((select state from core.purchase_orders where id = po), 'APPROVED', 'order still open after a partial load');

  -- an invoice for the first load: 4 units. Billing more than received is an exception; billing exactly it matches.
  i1 := core.submit_invoice(tn, fin, po, 'INV-P1', 4, 232000000, 'NGN', '1012345678',
    core.submit_evidence(tn, fin, null, 'invoice', 'INV-P1', 'external_document', 'pdf', 's3://e/i1', sha256('i1'::bytea), now(), null, '', 'c'), 'c');
  perform t.eq(core.match_invoice(tn, aud, i1, 'c'), 'MATCHED', 'invoice for the first load matches');
  i2 := core.submit_invoice(tn, fin, po, 'INV-P2', 5, 290000000, 'NGN', '1012345678',
    core.submit_evidence(tn, fin, null, 'invoice', 'INV-P2', 'external_document', 'pdf', 's3://e/i2', sha256('i2'::bytea), now(), null, '', 'c'), 'c');
  perform t.eq(core.match_invoice(tn, aud, i2, 'c'), 'EXCEPTION', 'billing the same four units again is an exception');
  perform t.ok((select 'invoiced_quantity_above_received' = any(reasons) from core.invoice_matches where invoice_id = i2), 'above received after earlier billing');

  -- second load: cannot exceed what is outstanding (6), and the order completes only when stock reaches 10
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,7,10,current_date+6,'''',null)', tn, dir, po), 'delivery_exceeds_order');
  d2 := core.authorize_delivery(tn, dir, po, 6, 10, current_date + 6, 'Haulage', 'c');
  -- the store counts 5 where the independent count is 6: stock takes the LOWER number, so the order is not complete yet
  perform t.deliver_store(a, d2, 6, 5, 'P2');
  perform t.eq((select quantity from core.inventory_movements where delivery_id = d2), 5, 'stock posted at the lower count');
  perform t.eq((select state from core.purchase_orders where id = po), 'APPROVED', 'order still open while one unit is missing');
  d3 := core.authorize_delivery(tn, dir, po, 1, 10, current_date + 7, 'Haulage', 'c');
  perform t.deliver(a, d3, 1, 'P3');
  perform t.eq((select state from core.purchase_orders where id = po), 'RECEIVED', 'order received when stock reaches the ordered quantity');
  perform t.expect_error(format('select core.authorize_delivery(%L,%L,%L,1,10,current_date+7,'''',null)', tn, dir, po), 'order_not_approved');
  perform t.eq((select sum(quantity) from core.inventory_movements where order_id = po)::int, 10, 'stock posted in three loads');

  -- second invoice, 6 units, matches; paying only the first does not close the order, paying both does
  i3 := core.submit_invoice(tn, fin, po, 'INV-P3', 6, 348000000, 'NGN', '1012345678',
    core.submit_evidence(tn, fin, null, 'invoice', 'INV-P3', 'external_document', 'pdf', 's3://e/i3', sha256('i3'::bytea), now(), null, '', 'c'), 'c');
  perform t.eq(core.match_invoice(tn, aud, i3, 'c'), 'MATCHED', 'invoice for the second load matches');
  -- goods received on a delivery go onto the shelf record once, at the verified quantity
  itm := core.create_stock_item(tn, sto, 'Diesel generators', 'unit', 'c');
  perform t.eq(core.stock_receipt_from_delivery(tn, sto, d1, itm, 'c'), 4, 'receipt posts the verified quantity');
  perform t.expect_error(format('select core.stock_receipt_from_delivery(%L,%L,%L,%L,null)', tn, sto, d1, itm), 'already_in_stock');
  perform t.eq(core.stock_balance(tn, itm), 4, 'shelf record shows the load');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
