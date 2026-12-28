begin;
create function t.watch_invoice(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_amount bigint) returns void
language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; req uuid; q uuid; po uuid; d uuid; ev uuid;
begin
  req := core.submit_requisition(tn, (a->>'employee')::uuid, 'Order ' || p_tag || ' generators', 600000000, 'NGN', p_budget, 'c');
  perform core.decide_requisition(tn, (a->>'director')::uuid, req, 'approve', 'needed for depot', 'c');
  q := core.record_quotation(tn, (a->>'procurement')::uuid, req, p_supplier, 580000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, (a->>'procurement')::uuid, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/' || p_tag || 'q', sha256(('q' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, (a->>'procurement')::uuid, req, p_supplier, q, 580000000, 'only one supplier stocks this model locally', 'c');
  perform core.decide_purchase_order(tn, (a->>'director')::uuid, po, 'approve', 'approved against quotation', 'c');
  perform core.submit_invoice(tn, (a->>'finance')::uuid, po, 'INV-' || p_tag, 10, p_amount, 'NGN', '1012345678',
    core.submit_evidence(tn, (a->>'finance')::uuid, null, 'invoice', 'INV-' || p_tag, 'external_document', 'pdf', 's3://e/' || p_tag || 'i', sha256(('i' || p_tag)::bytea), now(), null, '', 'c'), 'c');
end $$;

do $$
declare a jsonb := t.company('Hotel'); tn uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sysid uuid; own uuid;
  b uuid; s uuid; s2 uuid; acct uuid; acct2 uuid; ev uuid; flags text[];
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  b := core.create_budget(tn, fin, 'Ops', 9000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-1', null, 'c');
  s2 := core.propose_supplier(tn, proc, 'Eze Trading Ltd', 'RC-2', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  -- another supplier proposes the same account number
  acct2 := core.propose_bank_account(tn, proc, s2, 'Zenith', '1012345678', 'EZE TRADING LTD', 'c');
  perform core.declare_interest(tn, emp, s, 'family', 'cousin', 'c');

  -- only someone who may read the audit sees flags
  perform t.expect_error(format('select * from core.supplier_flags(%L,%L)', tn, emp), 'permission_denied');
  select array_agg(flag) into flags from core.supplier_flags(tn, aud);
  perform t.ok(flags @> array['account_recently_verified', 'shared_bank_account', 'declared_link'], 'account, shared account and declared link flagged');

  perform t.watch_invoice(a, s, b, 'W1', 95000000);
  perform t.watch_invoice(a, s, b, 'W2', 95000000);
  perform t.watch_invoice(a, s, b, 'W3', 95000000);
  select array_agg(flag) into flags from core.supplier_flags(tn, aud);
  perform t.ok(flags @> array['invoices_just_under_limit', 'repeated_invoice_amount', 'orders_without_competition'], 'invoice and order patterns flagged');
  perform t.ok(not exists (select 1 from core.supplier_flags(tn, own) f where f.supplier_id = s2 and f.flag = 'declared_link'), 'no link flag on the clean supplier');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
