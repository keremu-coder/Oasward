-- Test 29: mill certificates for steel and pipe, traced from the delivery to the issue.
begin;
do $$
declare a jsonb := t.company('Yard'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid; emp uuid; sysid uuid;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); it uuid := gen_random_uuid(); it2 uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); d3 uuid := gen_random_uuid(); o3 uuid := gen_random_uuid();
  i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); i3 uuid := gen_random_uuid(); i4 uuid := gen_random_uuid(); i5 uuid := gen_random_uuid(); i6 uuid := gen_random_uuid();
  ev uuid; ev_self uuid; ev_wrong uuid; c1 uuid; c2 uuid; c3 uuid; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Hilltop Steel', 'verified', proc), (s2, tn, 'Harbour Pipes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 100000000, 'NGN', 'RECEIVED', proc), (o2, tn, gen_random_uuid(), s2, gen_random_uuid(), 100000000, 'NGN', 'RECEIVED', proc), (o3, tn, gen_random_uuid(), s1, gen_random_uuid(), 100000000, 'NGN', 'RECEIVED', proc);
  insert into core.deliveries (id, tenant_id, order_id, expected_qty, expected_on, authorized_by, state) values (d1, tn, o1, 100, current_date, dir, 'RECEIVED'), (d2, tn, o2, 40, current_date, dir, 'RECEIVED'), (d3, tn, o3, 30, current_date, dir, 'RECEIVED');
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Steel plate 12mm', 'sheet', sto), (it2, tn, 'Cement', 'bag', sto);
  insert into core.inventory_movements (tenant_id, delivery_id, order_id, quantity, posted_by) values (tn, d1, o1, 100, sto), (tn, d2, o2, 40, sto), (tn, d3, o3, 30, sto);
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, it, 100, 'receipt', 'delivery:' || d1, sto), (tn, it, 40, 'receipt', 'delivery:' || d2, sto), (tn, it2, 30, 'receipt', 'delivery:' || d3, sto);
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by, approved_by) values
    (i1, tn, it, 60, 'plates for spool fabrication', 'APPROVED', proc, fin), (i2, tn, it, 50, 'more plates for the yard', 'APPROVED', proc, fin),
    (i3, tn, it, 10, 'issue not approved yet', 'REQUESTED', proc, null), (i4, tn, it2, 5, 'cement for the slab', 'APPROVED', proc, fin), (i5, tn, it, 20, 'plates for the jetty', 'APPROVED', proc, fin), (i6, tn, it, 5, 'asked by the storekeeper', 'APPROVED', sto, fin);
  set local session_replication_role = origin;

  -- evidence of the certificate document for delivery 1 (supplied by finance, verified by the auditor)
  ev := core.submit_evidence(tn, fin, null, 'delivery', d1::text, 'external_document', 'mill certificate scan', 's3://e/cert1.pdf', sha256('cert1'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'matches the mill portal', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  ev_self := core.submit_evidence(tn, sto, null, 'delivery', d1::text, 'external_document', 'storekeeper own scan', 's3://e/cert1b.pdf', sha256('cert1b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev_self, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev_self, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform core.advance_evidence(tn, ev_self, own, 'ACCEPTED', null, null);
  ev_wrong := core.submit_evidence(tn, fin, null, 'delivery', d1::text, 'external_document', 'not yet accepted', 's3://e/cert1c.pdf', sha256('cert1c'::bytea), now(), null, '', 'c');

  -- the item flag
  perform t.expect_error(format('select core.set_certificate_required(%L,%L,%L,true,null)', tn, aud, it), 'permission_denied');
  perform t.expect_error(format('select core.set_certificate_required(%L,%L,%L,true,null)', tn, sto, gen_random_uuid()), 'item_not_found');
  perform core.set_certificate_required(tn, sto, it, true, 'c');

  -- recording a certificate
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',60,%L,null)', tn, emp, it, d1, ev), 'permission_denied');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''M'',''H-100'',''Mill'',60,%L,null)', tn, sto, it, d1, ev), 'certificate_details_required');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',0,%L,null)', tn, sto, it, d1, ev), 'quantity_invalid');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',60,%L,null)', tn, sto, gen_random_uuid(), d1, ev), 'item_not_found');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',60,%L,null)', tn, sto, it2, d1, ev), 'not_on_shelf');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',60,%L,null)', tn, sto, it, d1, ev_wrong), 'certificate_evidence_required');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',60,%L,null)', tn, sto, it, d1, ev_self), 'separation_of_duties');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-1'',''H-100'',''Mill'',101,%L,null)', tn, sto, it, d1, ev), 'certificates_exceed_delivery');
  c1 := core.record_material_certificate(tn, sto, it, d1, 'MC-1', 'H-100', 'Mill A', 60, ev, 'c');
  ev := core.submit_evidence(tn, fin, null, 'delivery', d1::text, 'external_document', 'mill certificate scan again', 's3://e/cert1dup.pdf', sha256('cert1dup'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''mc-1'',''H-101'',''Mill'',10,%L,null)', tn, sto, it, d1, ev), 'certificate_already_recorded');
  perform t.expect_error(format('select core.record_material_certificate(%L,%L,%L,%L,''MC-2'',''H-101'',''Mill'',41,%L,null)', tn, sto, it, d1, ev), 'certificates_exceed_delivery');
  c2 := core.record_material_certificate(tn, proc, it, d1, 'MC-2', 'H-101', 'Mill A', 40, ev, 'c');
  perform t.expect_error('update core.material_certificates set quantity = 1', 'not allowed');

  -- attaching certificates to an issue
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, emp, i1, c1), 'permission_denied');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, sto, i3, c1), 'issue_out_of_order');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, sto, gen_random_uuid(), c1), 'issue_not_found');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, sto, i1, gen_random_uuid()), 'certificate_not_found');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, sto, i4, c1), 'wrong_material');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,0,null)', tn, sto, i1, c1), 'quantity_invalid');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,61,null)', tn, sto, i1, c1), 'more_than_issued');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,5,null)', tn, sto, i6, c1), 'separation_of_duties');
  perform core.attach_issue_certificate(tn, sto, i1, c1, 40, 'c');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,10,null)', tn, sto, i1, c1), 'already_attached');

  -- a certificate can never back more than it covered: c1 covered 60, 40 used, 20 left
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,21,null)', tn, sto, i2, c1), 'certificate_exceeded');
  perform core.attach_issue_certificate(tn, sto, i2, c1, 20, 'c');
  perform t.expect_error(format('select core.attach_issue_certificate(%L,%L,%L,%L,1,null)', tn, sto, i5, c1), 'certificate_exceeded');

  -- a certificate-required item is not handed out until its certificates cover the full quantity
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, i1), 'certificate_required');
  perform core.attach_issue_certificate(tn, sto, i1, c2, 20, 'c');
  perform t.eq(core.issue_stock(tn, sto, i1, 'c'), 80, 'handed out once covered');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, i2), 'certificate_required');
  -- an item that does not need a certificate is handed out as before
  perform t.eq(core.issue_stock(tn, sto, i4, 'c'), 25, 'cement needs no certificate');
  -- the trace: certificate 1 went to two issues, 60 in all, nothing left
  select coalesce(sum(quantity), 0)::int into n from core.issue_certificates where certificate_id = c1;
  perform t.eq(n, 60, 'the whole certificate is accounted for');

  -- the finding: one heat number on certificates for deliveries from two suppliers
  perform t.eq((select count(*)::int from core.insider_flags(tn, aud) where rule = 'heat_number_reused'), 0, 'no finding yet');
  ev := core.submit_evidence(tn, fin, null, 'delivery', d2::text, 'external_document', 'mill certificate scan', 's3://e/cert3.pdf', sha256('cert3'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  c3 := core.record_material_certificate(tn, sto, it, d2, 'MC-9', 'h-100', 'Mill B', 40, ev, 'c');
  perform t.eq((select count(*)::int from core.insider_flags(tn, aud) where rule = 'heat_number_reused'), 1, 'the same heat number from two suppliers is a finding');
end $$;
rollback;
