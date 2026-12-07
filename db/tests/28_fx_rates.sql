begin;
-- A full dollar order to a matched invoice, approved by the director (needs a confirmed rate).
create function t.usd_invoice_for(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_account text) returns uuid
language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; req uuid; q uuid; po uuid; d uuid; ev uuid; inv uuid;
begin
  perform core.use_tenant(tn);
  req := core.submit_requisition(tn, (a->>'employee')::uuid, 'Order ' || p_tag || ' plate', 6000000, 'USD', p_budget, 'c');
  perform core.decide_requisition(tn, (a->>'director')::uuid, req, 'approve', 'needed for the job', 'c');
  q := core.record_quotation(tn, (a->>'procurement')::uuid, req, p_supplier, 5800000, 'USD', current_date + 30,
    core.submit_evidence(tn, (a->>'procurement')::uuid, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/' || p_tag || 'q', sha256(('q' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, (a->>'procurement')::uuid, req, p_supplier, q, 5800000, 'only one mill supplies this grade abroad', 'c');
  perform core.decide_purchase_order(tn, (a->>'director')::uuid, po, 'approve', 'approved against quotation', 'c');
  d := core.authorize_delivery(tn, (a->>'director')::uuid, po, 10, current_date + 5, '', 'c');
  perform core.record_gate_entry(tn, (a->>'employee')::uuid, d, 'Truck PHC-' || p_tag || ' waybill', core.submit_evidence(tn, (a->>'employee')::uuid, null, 'delivery', d::text, 'inspection', 'gate photo', 's3://e/gate-' || p_tag || '.jpg', sha256(('g' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'delivery', d::text, 'physical_measurement', 'count', 's3://e/' || p_tag || 'c', sha256(('c' || p_tag)::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform core.verify_quantity(tn, (a->>'auditor')::uuid, d, 10, ev, 'c');
  perform core.receive_goods(tn, (a->>'storekeeper')::uuid, d, 10, null, 'c');
  inv := core.submit_invoice(tn, (a->>'finance')::uuid, po, 'INV-' || p_tag, 10, 5800000, 'USD', p_account,
    core.submit_evidence(tn, (a->>'finance')::uuid, null, 'invoice', 'INV-' || p_tag, 'external_document', 'pdf', 's3://e/' || p_tag || 'i', sha256(('i' || p_tag)::bytea), now(), null, '', 'c'), 'c');
  perform core.match_invoice(tn, (a->>'auditor')::uuid, inv, 'c');
  return inv;
end $$;

do $$
declare a jsonb := t.company('Hotel'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; emp uuid; sysid uuid; fin2 uuid;
  b uuid; s uuid; acct uuid; ev uuid; rate uuid; req uuid; q uuid; po uuid; inv1 uuid; inv2 uuid; r jsonb; p1 uuid; p2 uuid; h uuid; su uuid; res jsonb; old_rate uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  fin2 := core.legacy_person(tn, 'fin2', 'Finance Two', 'finance', 'c');
  b := core.create_budget(tn, fin, 'Imports', 100000000, 'USD', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Rotterdam Steel BV', 'NL-1', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'ING', '1012345678', 'ROTTERDAM STEEL BV', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');

  -- the base currency needs no rate; a foreign one has none yet
  perform t.eq(core.naira_value(tn, 12345, 'NGN'), 12345::bigint, 'naira is itself');
  perform t.ok(core.naira_value(tn, 100, 'USD') is null, 'no rate, no value');
  perform t.expect_error(format('select core.policy_value(%L, 100, ''USD'')', tn), 'no_exchange_rate');

  -- an order in dollars cannot be judged against the limits without a rate
  req := core.submit_requisition(tn, emp, 'Plate, 40 tonnes', 6000000, 'USD', b, 'c');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed for the job', 'c');
  q := core.record_quotation(tn, proc, req, s, 5800000, 'USD', current_date + 30,
    core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/fxq', sha256('fxq'::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, proc, req, s, q, 5800000, 'only one mill supplies this grade abroad', 'c');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''looks fine'',null)', tn, fin, po), 'no_exchange_rate');

  -- recording and confirming a rate: right people, different people, once, a real source, never for the home currency
  perform t.expect_error(format('select core.record_fx_rate(%L,%L,''USD'',150000,''CBN rate of the day'',null)', tn, emp), 'permission_denied');
  perform t.expect_error(format('select core.record_fx_rate(%L,%L,''NGN'',100,''CBN rate of the day'',null)', tn, fin), 'rate_for_base_currency');
  perform t.expect_error(format('select core.record_fx_rate(%L,%L,''USD'',150000,''x'',null)', tn, fin), 'source_required');
  perform t.expect_error(format('select core.record_fx_rate(%L,%L,''USD'',0,''CBN rate of the day'',null)', tn, fin), 'fx_rates_kobo_per_unit_check');
  rate := core.record_fx_rate(tn, fin, 'USD', 150000, 'CBN rate of the day', 'c');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''looks fine'',null)', tn, fin, po), 'no_exchange_rate');   -- recorded is not confirmed
  perform t.expect_error(format('select core.confirm_fx_rate(%L,%L,%L,null)', tn, fin, rate), 'permission_denied');
  perform t.expect_error(format('select core.confirm_fx_rate(%L,%L,%L,null)', tn, own, core.record_fx_rate(tn, own, 'EUR', 160000, 'CBN rate of the day', 'c')), 'separation_of_duties');
  perform t.expect_error(format('select core.confirm_fx_rate(%L,%L,%L,null)', tn, emp, rate), 'permission_denied');
  perform core.confirm_fx_rate(tn, aud, rate, 'c');
  perform t.expect_error(format('select core.confirm_fx_rate(%L,%L,%L,null)', tn, own, rate), 'already_confirmed');
  perform t.expect_error(format('update core.fx_rates set kobo_per_unit = 1 where id = %L', rate), 'append_only');
  perform t.expect_error(format('delete from core.fx_confirmations where rate_id = %L', rate), 'append_only');

  -- the value is exact and rounded up
  perform t.eq(core.naira_value(tn, 6000000, 'USD'), 9000000000::bigint, 'USD 60,000 at 1,500 naira is NGN 90,000,000');
  perform core.confirm_fx_rate(tn, aud, core.record_fx_rate(tn, fin, 'CAD', 150, 'test rate with a fraction', 'c'), 'c');
  perform t.eq(core.naira_value(tn, 1, 'CAD'), 2::bigint, 'a fraction of a kobo is rounded up');

  -- the dollar order now meets the naira limits: finance (not owner or director) is refused, the director may approve
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,''approve'',''looks fine'',null)', tn, fin, po), 'senior_approval_required');
  perform core.decide_purchase_order(tn, dir, po, 'approve', 'approved against quotation', 'c');

  -- payment: USD 58,000 is NGN 87,000,000, so it is held for the owner and its release is only requested (cooling off)
  inv1 := t.usd_invoice_for(a, s, b, 'U1', '1012345678');
  r := core.request_payment(tn, dir, inv1, 'c');
  p1 := (r->>'payment')::uuid; h := (r->>'hold')::uuid;
  perform t.eq(r->>'state', 'HELD', 'a large dollar payment is held');
  perform t.ok((r->'reasons') @> '["owner_review_amount"]'::jsonb, 'held because of its naira size');
  ev := core.submit_evidence(tn, fin, null, 'payment', p1::text, 'independent_confirmation', 'callback', 's3://e/cb.pdf', sha256('cb'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'agreed', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  su := t.stepup(a, own);
  res := core.release_hold(tn, h, own, 'release', 'supplier confirmed by phone', su, 'idem-fx-0001', false, 'c');
  perform t.eq(res->>'state', 'RELEASE_PENDING', 'a very large dollar release is only requested');

  -- an unheld dollar payment still meets the senior rule: finance Two is refused, the owner may approve
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  inv2 := t.usd_invoice_for(a, s, b, 'U2', '1012345678');
  r := core.request_payment(tn, dir, inv2, 'c');
  p2 := (r->>'payment')::uuid;
  perform t.eq(r->>'state' || ' ' || (r->'reasons')::text, 'PENDING_APPROVAL []', 'not held when the company limit is high');
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and matched'',null)', tn, fin2, p2), 'senior_approval_required');
  perform core.approve_payment(tn, own, p2, 'goods verified and matched', 'c');

  -- a rate older than 14 days stops counting (an old confirmed rate for another currency)
  old_rate := gen_random_uuid();
  insert into core.fx_rates (id, tenant_id, currency, kobo_per_unit, source_note, recorded_by, recorded_at) values (old_rate, tn, 'GBP', 190000, 'old rate from last month', fin, now() - interval '20 days');
  insert into core.fx_confirmations (rate_id, tenant_id, confirmed_by, confirmed_at) values (old_rate, tn, aud, now() - interval '20 days');
  perform t.ok(core.naira_value(tn, 100, 'GBP') is null, 'an old rate is not used');
  perform t.expect_error(format('select core.policy_value(%L, 100, ''GBP'')', tn), 'no_exchange_rate');

  -- another company cannot see or use these rates
  declare b2 jsonb := t.company('India'); begin
    perform core.use_tenant((b2->>'tenant')::uuid);
    perform t.ok(core.naira_value((b2->>'tenant')::uuid, 100, 'USD') is null, 'rates belong to one company');
  end;
end $$;
rollback;
