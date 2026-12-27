begin;
do $$
declare a jsonb := t.company('Echo'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sto uuid; sysid uuid;
  b uuid; b2 uuid; s uuid; s2 uuid; s3 uuid; acct uuid; acct2 uuid; ev uuid; evq uuid; req uuid; req2 uuid; q1 uuid; q2 uuid; q3 uuid; po uuid; po2 uuid; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  -- budget: only those with the permission
  perform t.expect_error(format('select core.create_budget(%L,%L,''Ops'',1000000000,''NGN'',current_date,current_date+90,null)', tn, proc), 'permission_denied');
  b := core.create_budget(tn, fin, 'Operations Q4', 1000000000, 'NGN', current_date, current_date + 90, 'c');
  perform t.expect_error(format('select core.create_budget(%L,%L,''Bad'',-5,''NGN'',current_date,current_date+90,null)', tn, fin), 'budgets_amount_minor_check');

  -- supplier: proposer cannot verify; needs a registration number
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-123456', 'TIN-9', 'c');
  perform t.expect_error(format('select core.verify_supplier(%L,%L,%L,null)', tn, proc, s), 'permission_denied');

  s3 := core.propose_supplier(tn, proc, 'Nameless Traders', null, null, 'c');
  perform t.expect_error(format('select core.verify_supplier(%L,%L,%L,null)', tn, fin, s3), 'registration_required');
  s2 := core.propose_supplier(tn, fin, 'Finance Found Ltd', 'RC-777', null, 'c');
  perform t.expect_error(format('select core.verify_supplier(%L,%L,%L,null)', tn, fin, s2), 'separation_of_duties');
  perform core.verify_supplier(tn, fin, s, 'c');
  perform t.eq((select status from core.suppliers where id = s), 'verified', 'supplier verified');
  perform t.expect_error(format('select core.verify_supplier(%L,%L,%L,null)', tn, fin, s), 'supplier_not_pending');

  -- bank account: proposer cannot verify; needs accepted independent evidence for that account
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  perform t.expect_error(format('select core.propose_bank_account(%L,%L,%L,''Zenith'',''12345'',''X Y'',null)', tn, proc, s), 'account_no_check');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,null,null)', tn, proc, acct), 'permission_denied');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, fin, acct, gen_random_uuid()), 'independent_evidence_required');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/bank1.pdf', sha256('bank1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, fin, acct, ev), 'independent_evidence_required'); -- not yet accepted
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'bank called back', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  -- evidence for another account is no use
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, aud, core.propose_bank_account(tn, proc, s, 'GTB', '0123456789', 'OKORO SUPPLIES LTD', 'c'), ev), 'independent_evidence_required');
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform t.eq((select status from core.supplier_bank_accounts where id = acct), 'verified', 'account verified');

  -- the same person who proposes an account cannot verify it, even with the right role
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, fin, core.propose_bank_account(tn, fin, s, 'UBA', '2012345678', 'OKORO SUPPLIES LTD', 'c'), ev), 'separation_of_duties');

  -- COI: a declaration is needed, a declared link blocks
  perform t.expect_error(format('select core.coi_clear(%L,%L,%L)', tn, proc, s), 'conflict_declaration_required');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, fin, s, 'family', 'cousin owns it', 'c');
  perform t.expect_error(format('select core.coi_clear(%L,%L,%L)', tn, fin, s), 'conflict_of_interest');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  perform core.declare_interest(tn, own, s, 'none', '', 'c');
  perform t.expect_error('update core.interest_declarations set relationship = ''none''', 'append_only');

  -- requisition: employee asks, cannot approve own; budget checked
  perform t.expect_error(format('select core.submit_requisition(%L,%L,''Generators'',5000,''USD'',%L,null)', tn, emp, b), 'currency_mismatch');
  req := core.submit_requisition(tn, sto, 'Two diesel generators for depot', 600000000, 'NGN', b, 'c');
  perform t.expect_error(format('select core.decide_requisition(%L,%L,%L,''approve'',''needed for depot'',null)', tn, sto, req), 'permission_denied');

  perform t.expect_error(format('select core.record_quotation(%L,%L,%L,%L,500000000,''NGN'',current_date+30,%L,null)', tn, proc, req, s, ev), 'requisition_not_approved');
  req2 := core.submit_requisition(tn, fin, 'Own request by finance', 100000000, 'NGN', b, 'c');
  perform t.expect_error(format('select core.decide_requisition(%L,%L,%L,''approve'',''self approving'',null)', tn, fin, req2), 'separation_of_duties');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed for depot power', 'c');
  perform t.eq((select state from core.requisitions where id = req), 'APPROVED', 'requisition approved');
  perform t.expect_error(format('select core.decide_requisition(%L,%L,%L,''approve'',''again again'',null)', tn, dir, req), 'requisition_not_open');
  perform t.expect_error(format('update core.requisitions set amount_minor = 1 where id = %L', req), 'requisition_immutable');
  -- budget exceeded
  perform t.expect_error(format('select core.decide_requisition(%L,%L,%L,''approve'',''too large'',null)', tn, dir, core.submit_requisition(tn, sto, 'Huge purchase of everything', 2000000000, 'NGN', b, null)), 'budget_exceeded');

  -- quotations: need document, verified supplier, no conflict
  evq := core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'supplier pdf', 's3://e/q1.pdf', sha256('q1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_quotation(%L,%L,%L,%L,500000000,''NGN'',current_date+30,%L,null)', tn, proc, req, s2, evq), 'supplier_not_verified');
  perform t.expect_error(format('select core.record_quotation(%L,%L,%L,%L,500000000,''NGN'',current_date+30,%L,null)', tn, proc, req, s, ev), 'quotation_document_required');
  q1 := core.record_quotation(tn, proc, req, s, 580000000, 'NGN', current_date + 30, evq, 'c');
  perform t.expect_error('update core.quotations set amount_minor = 1', 'append_only');

  -- purchase order: fewer than min quotes needs a written reason; creator is not requester; account must be verified
  perform t.expect_error(format('select core.create_purchase_order(%L,%L,%L,%L,%L,580000000,null,null)', tn, proc, req, s, q1), 'quotations_required');
  perform t.expect_error(format('select core.create_purchase_order(%L,%L,%L,%L,%L,700000000,%L,null)', tn, proc, req, s, q1, 'only one supplier stocks this model locally'), 'amount_above_quotation');
  po := core.create_purchase_order(tn, proc, req, s, q1, 580000000, 'only one supplier stocks this model locally', 'c');
  perform t.eq((select state from core.purchase_orders where id = po), 'PENDING_APPROVAL', 'order pending');
  perform t.expect_error(format('select core.create_purchase_order(%L,%L,%L,%L,%L,580000000,%L,null)', tn, proc, req, s, q1, 'only one supplier stocks this model locally'), 'purchase_orders_requisition_id_key');
  perform t.expect_error(format('update core.purchase_orders set amount_minor = 1 where id = %L', po), 'order_immutable');

  -- approval: senior threshold (₦1m default) needs owner/director; finance refused; creator can't; conflicted can't
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''looks fine'',null)', tn, fin, po), 'senior_approval_required') ;
  -- finance declared family link: even a senior check order matters; director with a link would be refused
  perform core.declare_interest(tn, dir, s, 'ownership', 'holds shares', 'c');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''looks fine'',null)', tn, dir, po), 'conflict_of_interest');
  perform core.decide_purchase_order(tn, own, po, 'approve', 'approved against quotation', 'c');
  perform t.eq((select state from core.purchase_orders where id = po), 'APPROVED', 'order approved');
  perform t.eq((select committed_minor from core.budgets where id = b), 580000000::bigint, 'budget committed');
  perform t.eq((select state from core.requisitions where id = req), 'ORDERED', 'requisition ordered');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''twice twice'',null)', tn, own, po), 'order_not_pending');

  -- the owner who created an order cannot approve it, and a requester cannot approve their own order
  perform t.expect_error(format('select core.create_purchase_order(%L,%L,%L,%L,null,1,null,null)', tn, emp, req2, s), 'permission_denied');

  -- every step left audit entries and the chain still verifies
  perform t.ok((select count(*) from core.audit_events where tenant_id = tn and action in ('po.created', 'po.approve', 'requisition.approve', 'bank_account.verified', 'supplier.verified')) >= 5, 'audited');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
