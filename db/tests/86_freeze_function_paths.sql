-- Test 86: two money-out paths test 74 reaches only by direct write are also refused through their own functions while payments are frozen:
-- finish_release (a held payment's release being completed) and decide_crew_sheet (a casual-labour sheet being approved).
-- Cancelling a pending release and rejecting a sheet move nothing and stay allowed.
begin;
-- One full order, from requisition to a matched (or not) invoice. Returns the invoice id.
create function t.invoice_for86(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_inv_qty int, p_inv_amount bigint, p_account text) returns uuid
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
declare a jsonb := t.company('Path86'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; dir uuid; aud uuid; emp uuid; sysid uuid; h uuid; su uuid; res jsonb; pr uuid; c1 uuid; sh uuid; sh2 uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv uuid; r jsonb; p uuid; evp uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  -- A. finish_release. A very large payment held in the database is only REQUESTED for release, then completed after the cooling-off.
  b := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Path86 Supplies Ltd', 'RC-86', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  inv := t.invoice_for86(a, s, b, 'P86', 10, 580000000, '1012345678');
  r := core.request_payment(tn, dir, inv, 'c');
  p := (r->>'payment')::uuid; h := (r->>'hold')::uuid;
  evp := core.submit_evidence(tn, fin, null, 'payment', p::text, 'independent_confirmation', 'callback', 's3://e/cb.pdf', sha256('cb'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, evp, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, evp, aud, 'INDEPENDENTLY_VERIFIED', 'agreed', null);
  perform core.advance_evidence(tn, evp, aud, 'ACCEPTED', null, null);
  update core.procurement_policy set large_release_minor = 500000000 where tenant_id = tn;
  res := core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', t.stepup(a, own), 'idem-p86-0001', false, 'c');
  perform t.eq(res->>'state', 'RELEASE_PENDING', 'release requested before the freeze');
  update core.critical_holds set release_after = now() - interval '1 minute' where id = h;

  perform t.freeze(tn, own, true, 'test freeze');
  perform t.expect_error(format('select core.finish_release(%L,%L,%L,''completing the release'',%L,''idem-p86-0002'',null)', tn, h, own, t.stepup(a, own)), 'payment_frozen');
  perform t.eq((select state from core.critical_holds where id = h), 'RELEASE_PENDING', 'PREVENTED: the release was not completed while frozen');
  perform t.eq((select count(*)::int from core.hold_decisions where hold_id = h and decision = 'release'), 0, 'and no completion decision was written');
  -- the owner can still cancel a pending release: nothing is paid, the hold goes back to open
  perform core.cancel_release(tn, h, own, 'stopping this while payments are frozen', 'c');
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'cancel stays allowed while frozen');
  -- and a new request to release is refused while frozen
  perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',%L,''idem-p86-0003'',false,null)', tn, h, own, t.stepup(a, own)), 'payment_frozen');
  perform t.freeze(tn, own, false, 'test unfreeze');
  res := core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', t.stepup(a, own), 'idem-p86-0004', false, 'c');
  perform t.eq(res->>'state', 'RELEASE_PENDING', 'after the lift the release can be requested again');

  -- B. decide_crew_sheet
  pr := core.propose_project(tn, fin, 'P86-01', 'Crew job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  c1 := core.propose_casual_worker(tn, fin, 'Sule Musa', 'Welder', 1500000, 'Zenith', '1111111111', 'c');
  update core.casual_workers set state = 'VERIFIED', verified_at = now() where id = c1;
  sh := core.submit_crew_sheet(tn, sto, pr, current_date, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1)), 'c');
  perform t.freeze(tn, own, true, 'test freeze again');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh), 'payment_frozen');
  perform t.eq((select state from core.crew_sheets where id = sh), 'SUBMITTED', 'PREVENTED: the sheet was not approved while frozen');
  perform t.eq(core.project_spent(tn, pr), 0::bigint, 'and the project was not charged');
  -- rejecting moves nothing and stays allowed
  perform core.decide_crew_sheet(tn, fin, sh, 'reject', 'he was not on site that day', 'c');
  perform t.eq((select state from core.crew_sheets where id = sh), 'REJECTED', 'reject stays allowed while frozen');
  perform t.freeze(tn, own, false, 'test unfreeze again');
  sh2 := core.submit_crew_sheet(tn, sto, pr, current_date, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1)), 'c');
  perform core.decide_crew_sheet(tn, fin, sh2, 'approve', 'crew was on site all day', 'c');
  perform t.eq((select state from core.crew_sheets where id = sh2), 'APPROVED', 'approved after the lift');
end $$;
rollback;
