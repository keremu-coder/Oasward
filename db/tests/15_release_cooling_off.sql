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
declare a jsonb := t.company('India'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sysid uuid; own2 uuid; mem uuid;
  b uuid; s uuid; acct uuid; ev uuid; inv uuid; r jsonb; p uuid; h uuid; evp uuid; su uuid; res jsonb;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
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
  inv := t.invoice_for(a, s, b, 'C1', 10, 580000000, '1012345678');
  r := core.request_payment(tn, dir, inv, 'c');
  p := (r->>'payment')::uuid; h := (r->>'hold')::uuid;
  evp := core.submit_evidence(tn, fin, null, 'payment', p::text, 'independent_confirmation', 'callback', 's3://e/cb.pdf', sha256('cb'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, evp, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, evp, aud, 'INDEPENDENTLY_VERIFIED', 'agreed', null);
  perform core.advance_evidence(tn, evp, aud, 'ACCEPTED', null, null);

  -- this company treats NGN 5,000,000 and above as "very large"
  update core.procurement_policy set large_release_minor = 500000000 where tenant_id = tn;
  su := t.stepup(a, own);
  res := core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', su, 'idem-cool-0001', false, 'c');
  perform t.eq(res->>'state', 'RELEASE_PENDING', 'a very large release is only requested');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and matched'',null)', tn, own, p), 'hold_not_released');
  -- cannot finish early, cannot be finished by someone who is not an owner, cannot be forced by a direct update
  su := t.stepup(a, own);
  perform t.expect_error(format('select core.finish_release(%L,%L,%L,''completing the release'',%L,''idem-cool-0002'',null)', tn, h, own, su), 'cooling_off');
  perform t.expect_error(format('select core.finish_release(%L,%L,%L,''completing the release'',%L,''idem-cool-0002'',null)', tn, h, dir, t.stepup(a, dir)), 'owner_authority_required');
  perform t.expect_error(format('update core.critical_holds set state = ''RELEASED_BY_OWNER'' where id = %L', h), 'owner_authority_required');
  -- the owner can cancel at any time; the hold is open again and a new request can be made
  perform core.cancel_release(tn, h, own, 'not sure about this one', 'c');
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'cancelled back to open');
  su := t.stepup(a, own);
  perform core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', su, 'idem-cool-0003', false, 'c');
  perform t.eq((select state from core.critical_holds where id = h), 'RELEASE_PENDING', 'requested again');

  -- time passes (the clock is moved by editing the stored time, as the database allows only through the test role)
  update core.critical_holds set release_after = now() - interval '1 minute' where id = h;
  su := t.stepup(a, own);
  -- with one owner the same owner can finish; with two, a different one must
  own2 := core.add_member(tn, own, 'India second owner', 'admin', 'c');
  perform core.grant_owner_authority(tn, own, own2, 'owner', 'Co-owner, CAC filing RC-India', null, 'c');
  su := t.stepup(a, own);
  perform t.expect_error(format('select core.finish_release(%L,%L,%L,''completing the release'',%L,''idem-cool-0004'',null)', tn, h, own, su), 'second_owner_required');
  su := t.stepup(a, own2);
  res := core.finish_release(tn, h, own2, 'completing the release', su, 'idem-cool-0005', 'c');
  perform t.eq(res->>'state', 'RELEASED_BY_OWNER', 'released by the second owner');
  perform core.approve_payment(tn, own, p, 'goods verified and invoice matched', 'c');
  perform t.eq((select state from core.payments where id = p), 'APPROVED', 'approval works after the completed release');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
