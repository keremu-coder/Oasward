-- Test 58: gate arrival needs a timestamped photo of the offloaded goods.
begin;
do $$
declare a jsonb := t.company('GatePhoto'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid;
  b uuid; s uuid; acct uuid; ev uuid; req uuid; q uuid; po uuid; d uuid; photo uuid; wrong uuid; other uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  b := core.create_budget(tn, fin, 'Ops', 1000000000, 'NGN', current_date, current_date + 90, 'c');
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
  req := core.submit_requisition(tn, emp, 'Pipe fittings for the line', 50000000, 'NGN', b, 'c');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed on site', 'c');
  q := core.record_quotation(tn, proc, req, s, 48000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/q', sha256('q'::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, proc, req, s, q, 48000000, 'only one supplier stocks this size locally', 'c');
  perform core.decide_purchase_order(tn, dir, po, 'approve', 'approved against quotation', 'c');
  d := core.authorize_delivery(tn, dir, po, 20, current_date + 2, 'Haulage Ltd', 'c');

  -- no photo at all
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck PHC-1 waybill'',null,null)', tn, emp, d), 'gate_photo_required');

  -- photo for a different subject is refused
  wrong := core.submit_evidence(tn, emp, null, 'delivery', gen_random_uuid()::text, 'inspection', 'gate photo', 's3://e/wrong.jpg', sha256('w'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck PHC-1 waybill'',%L,null)', tn, emp, d, wrong), 'gate_photo_required');

  -- a bank letter is the wrong kind of evidence
  other := core.submit_evidence(tn, emp, null, 'delivery', d::text, 'bank_confirmation', 'not a photo', 's3://e/bank.pdf', sha256('x'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck PHC-1 waybill'',%L,null)', tn, emp, d, other), 'gate_photo_required');

  -- finance took the photo; the gate person cannot use it
  photo := core.submit_evidence(tn, fin, null, 'delivery', d::text, 'inspection', 'gate photo', 's3://e/photo.jpg', sha256('p'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck PHC-1 waybill'',%L,null)', tn, emp, d, photo), 'gate_photo_required');

  -- the gate person takes the photo, then records arrival
  photo := core.submit_evidence(tn, emp, null, 'delivery', d::text, 'inspection', 'offloaded goods at gate', 's3://e/gate.jpg', sha256('g'::bytea), now(), null, '', 'c');
  perform core.record_gate_entry(tn, emp, d, 'Truck PHC-9 waybill 441', photo, 'c');
  perform t.eq((select state from core.deliveries where id = d), 'ARRIVED', 'arrived with photo');
  perform t.eq((select gate_photo_evidence from core.deliveries where id = d), photo, 'photo stored on the delivery');
  perform t.ok(exists (
    select 1 from core.audit_events
     where tenant_id = tn and action = 'delivery.arrived' and target_id = d::text
       and photo = any(evidence_refs)
  ), 'photo is named on the sealed line');
  -- a delivery that has already arrived cannot be recorded again
  -- authorizer still cannot record the gate
  perform t.expect_error(format('select core.record_gate_entry(%L,%L,%L,''Truck'',%L,null)', tn, emp, d, photo), 'delivery_out_of_order');

  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
