-- Test 62 (migration 061): surprise spot-checks on payments that have gone out.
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
declare a jsonb := t.company('Spot'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; dir uuid := (a->>'director')::uuid; fin uuid := (a->>'finance')::uuid;
  aud uuid := (a->>'auditor')::uuid; fin2 uuid; b uuid; s uuid; inv uuid; r jsonb; pay uuid; i int; n int; c uuid; ids uuid[] := '{}'; involved uuid; ck uuid;
begin
  perform core.use_tenant(tn);
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  fin2 := core.add_member(tn, own, 'Spot finance two', 'finance', 'fixture');
  b := core.create_budget(tn, fin, 'Ops', 100000000000, 'NGN', current_date, current_date + 90, 'c');
  s := t.supplier_rc(a, 'Spot Test Supplies Ltd', '7000000001', 'RC-P1', 'SPOT TEST SUPPLIES LTD');
  perform core.declare_interest(tn, fin2, s, 'none', '', 'c'); perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  for i in 1..4 loop
    inv := t.small_invoice(a, s, b, 'P' || i, 100000000 + i, '7000000001');
    r := core.request_payment(tn, fin2, inv, 'c');
    pay := (r->>'payment')::uuid;
    perform core.approve_payment(tn, own, pay, 'goods verified and invoice matched', 'c');
    perform core.instruct_payment(tn, fin, pay, 'c');
    ids := ids || pay;
  end loop;
  perform t.eq((select count(*) from core.payments where tenant_id = tn and state = 'INSTRUCTED')::int, 4, 'four payments went out');

  -- Who may draw and who may read.
  perform t.expect_error(format('select core.draw_spot_checks(%L,%L,2,''c'')', tn, fin), 'permission_denied');
  perform t.expect_error(format('select core.draw_spot_checks(%L,%L,2,''c'')', tn, dir), 'permission_denied');
  perform t.expect_error(format('select core.draw_spot_checks(%L,%L,0,''c'')', tn, aud), 'count_invalid');
  perform t.expect_error(format('select core.draw_spot_checks(%L,%L,11,''c'')', tn, aud), 'count_invalid');
  perform t.expect_error(format('select * from core.list_spot_checks(%L,%L,''c'')', tn, fin), 'permission_denied');

  -- A draw takes the number asked for, never the same payment twice, and stops when none are left.
  perform t.eq(core.draw_spot_checks(tn, aud, 3, 'c'), 3, 'three drawn');
  perform t.eq(core.draw_spot_checks(tn, aud, 5, 'c'), 1, 'only the one left is drawn');
  perform t.eq(core.draw_spot_checks(tn, aud, 5, 'c'), 0, 'nothing left to draw');
  perform t.eq((select count(distinct payment_id) from core.spot_checks where tenant_id = tn)::int, 4, 'four different payments');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'spotcheck.drawn' and actor = aud), 'the draw is on the audit trail');

  -- The pick is not steerable: a pending payment that has not gone out is never drawn.
  inv := t.small_invoice(a, s, b, 'P9', 100000009, '7000000001');
  pay := ((core.request_payment(tn, fin2, inv, 'c'))->>'payment')::uuid;
  perform t.eq(core.draw_spot_checks(tn, aud, 5, 'c'), 0, 'a payment that has not gone out is not drawn');

  -- Checking: the person who took part cannot check; the note is required; the result must be valid.
  select id into ck from core.spot_checks where tenant_id = tn limit 1;
  select p.requested_by into involved from core.payments p join core.spot_checks sc on sc.payment_id = p.id and sc.tenant_id = p.tenant_id where sc.id = ck;
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''matched'',''Compared the invoice, the delivery note and the bank line'',''c'')', tn, fin, ck), 'permission_denied');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''matched'',''Compared the invoice, the delivery note and the bank line'',''c'')', tn, own, ck), 'separation_of_duties');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''matched'',''ok'',''c'')', tn, aud, ck), 'note_required');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''guilty'',''Compared the invoice, the delivery note and the bank line'',''c'')', tn, aud, ck), 'result_invalid');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,null,''Compared the invoice, the delivery note and the bank line'',''c'')', tn, aud, ck), 'result_invalid');
  perform core.record_spot_check(tn, aud, ck, 'could_not_match', 'The delivery note shows 10 units but the invoice charged for 12', 'c');
  perform t.eq((select result from core.spot_checks where id = ck), 'could_not_match', 'the result is recorded');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''matched'',''Compared the invoice, the delivery note and the bank line'',''c'')', tn, aud, ck), 'check_closed');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'spotcheck.could_not_match' and actor = aud), 'the result is on the audit trail');
  perform t.ok(not exists (select 1 from core.audit_events where tenant_id = tn and payload::text like '%delivery note shows%'), 'the note stays out of the audit trail');
  perform t.expect_error(format('select core.record_spot_check(%L,%L,%L,''matched'',''Compared the invoice, the delivery note and the bank line'',''c'')', tn, aud, gen_random_uuid()), 'check_not_found');

  -- The list says who may check which.
  select count(*) into n from core.list_spot_checks(tn, own, 'c') where can_check;
  perform t.eq(n, 0, 'the owner approved every payment, so can check none');
  select count(*) into n from core.list_spot_checks(tn, aud, 'c') where state = 'open' and can_check;
  perform t.eq(n, 3, 'the auditor can check the three open ones');
  perform t.ok((select supplier_name from core.list_spot_checks(tn, aud, 'c') limit 1) = 'Spot Test Supplies Ltd', 'the list names the supplier');

end $$;
rollback;
