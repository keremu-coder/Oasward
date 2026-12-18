begin;
-- The payment freeze (migration 071): one company-level state, enforced in the database on every Oasward-managed release step.
create function t.freeze_invoice_for(a jsonb, p_supplier uuid, p_budget uuid, p_tag text, p_inv_qty int, p_inv_amount bigint, p_account text) returns uuid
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

create function t.expect_one_of(p_sql text, p_patterns text) returns void
language plpgsql as $$
declare msg text; pat text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics msg = message_text;
    foreach pat in array string_to_array(p_patterns, '|') loop
      if msg like '%' || pat || '%' then return; end if;
    end loop;
    raise exception 'wrong error. wanted one of [%], got [%], for: %', p_patterns, msg, p_sql;
  end;
  raise exception 'expected an error but the statement succeeded: %', p_sql;
end $$;

do $$
declare
  a jsonb := t.company('Lima'); b2 jsonb := t.company('Mike'); tn uuid; own uuid; proc uuid; fin uuid; dir uuid; aud uuid; sysid uuid; emp uuid; sto uuid; adm uuid;
  bud uuid; sup uuid; acct uuid; ev uuid; inv1 uuid; inv2 uuid; inv3 uuid; inv4 uuid; r jsonb; p1 uuid; p2 uuid; p3 uuid; p4 uuid; h uuid; h2 uuid; ent uuid; who text; st jsonb;
  run uuid; pr uuid; sh uuid; own_b uuid; tn_b uuid; fr jsonb; before_n int; msg text;
  roles text[] := array['finance','admin','director','auditor','system','procurement','storekeeper','employee'];
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; proc := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; dir := (a->>'director')::uuid;
  aud := (a->>'auditor')::uuid; sysid := (a->>'system')::uuid; emp := (a->>'employee')::uuid; sto := (a->>'storekeeper')::uuid; adm := (a->>'admin')::uuid;
  tn_b := (b2->>'tenant')::uuid; own_b := (b2->>'owner')::uuid;
  perform core.use_tenant(tn);

  -- fixtures: four payments in different states
  bud := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  sup := core.propose_supplier(tn, proc, 'Freeze Supplies Ltd', 'RC-77', null, 'c');
  perform core.verify_supplier(tn, fin, sup, 'c');
  acct := core.propose_bank_account(tn, proc, sup, 'Zenith', '1012345678', 'FREEZE SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/fz.pdf', sha256('fz'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, sup, 'none', '', 'c');
  perform core.declare_interest(tn, dir, sup, 'none', '', 'c');
  perform core.declare_interest(tn, fin, sup, 'none', '', 'c');
  perform core.policy_of(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  inv1 := t.freeze_invoice_for(a, sup, bud, 'F1', 10, 580000000, '1012345678');
  inv2 := t.freeze_invoice_for(a, sup, bud, 'F2', 10, 580000000, '1012345678');
  inv3 := t.freeze_invoice_for(a, sup, bud, 'F3', 10, 580000000, '1012345678');
  inv4 := t.freeze_invoice_for(a, sup, bud, 'F4', 10, 580000000, '1012345678');
  p1 := (core.request_payment(tn, dir, inv1, 'c')->>'payment')::uuid;                                   -- stays PENDING_APPROVAL
  p2 := (core.request_payment(tn, dir, inv2, 'c')->>'payment')::uuid; perform core.approve_payment(tn, own, p2, 'goods verified and invoice matched', 'c');   -- APPROVED
  p3 := (core.request_payment(tn, dir, inv3, 'c')->>'payment')::uuid; perform core.approve_payment(tn, own, p3, 'goods verified and invoice matched', 'c');
  perform core.instruct_payment(tn, fin, p3, 'c');                                                      -- INSTRUCTED
  p4 := (core.request_payment(tn, dir, inv4, 'c')->>'payment')::uuid; perform core.approve_payment(tn, own, p4, 'goods verified and invoice matched', 'c');
  perform core.instruct_payment(tn, fin, p4, 'c'); perform core.submit_payment_to_bank(tn, sysid, p4, 'FRZ-REF-0004', 'c');                              -- SUBMITTED (already sent)
  h := t.hold(a, 120000000, '{}', 'FZ-1');

  -- 1. nobody but an owner can switch it, whatever they hold
  perform t.eq((core.payment_freeze_state(tn)->>'frozen')::boolean, false, 'not frozen to begin with');
  foreach who in array roles loop
    ent := (a->>who)::uuid;
    perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,''I want to stop payments'',null,null)', tn, ent), 'owner_authority_required');
  end loop;
  perform t.eq((core.payment_freeze_state(tn)->>'frozen')::boolean, false, 'a refused attempt freezes nothing');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,null)', tn, gen_random_uuid()), 'owner_authority_required');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,null,null,null,null)', tn, own), 'bad_request');
  -- another company's owner has no say here
  perform t.expect_one_of(format('select core.set_payment_freeze(%L,%L,true,null,null,null)', tn, own_b), 'owner_authority_required|tenant_context_mismatch');

  -- 2. the owner freezes; it is written to the audit trail; a repeat changes nothing
  fr := t.freeze(tn, own, true, 'Suspected fraud at the yard');
  perform t.ok((fr->>'frozen')::boolean and (fr->>'changed')::boolean, 'owner froze');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.freeze' and actor = own), 'freeze is audited with the owner');
  perform t.ok(exists (select 1 from core.outbox_events where tenant_id = tn and event_type = 'payment.freeze_changed'), 'freeze is announced through the outbox');
  perform t.ok(not (t.freeze(tn, own, true)->>'changed')::boolean, 'freezing twice changes nothing');
  perform t.eq((select count(*) from core.audit_events where tenant_id = tn and action = 'payment.freeze')::int, 1, 'no duplicate audit row');

  -- 3. every release step is refused, through the functions and by direct writes, whoever tries
  perform t.expect_error(format('select core.approve_payment(%L,%L,%L,''goods verified and invoice matched'',null)', tn, own, p1), 'payment_frozen');
  perform t.expect_one_of(format('select core.approve_payment(%L,%L,%L,''goods verified and invoice matched'',null)', tn, dir, p1), 'payment_frozen|permission_denied|separation_of_duties');
  perform t.expect_error(format('select core.instruct_payment(%L,%L,%L,null)', tn, fin, p2), 'payment_frozen');
  perform t.expect_error(format('select core.submit_payment_to_bank(%L,%L,%L,''FRZ-REF-0003'',null)', tn, sysid, p3), 'payment_frozen');
  perform t.expect_one_of(format('select core.claim_bank_dispatch(%L,%L,%L,%L)', tn, sysid, p3, fin), 'payment_frozen|separation_of_duties|permission_denied');
  perform t.expect_error(format('update core.payments set state = ''APPROVED'' where id = %L', p1), 'payment_frozen');
  perform t.expect_error(format('update core.payments set state = ''INSTRUCTED'' where id = %L', p2), 'payment_frozen');
  perform t.expect_error(format('update core.payments set state = ''SUBMITTED'' where id = %L', p3), 'payment_frozen');
  perform t.expect_error(format('insert into core.bank_dispatches(tenant_id,payment_id,actor_id,sender_id) values (%L,%L,%L,%L)', tn, p3, sysid, fin), 'payment_frozen');
  foreach who in array roles loop
    ent := (a->>who)::uuid;
    perform t.expect_one_of(format('select core.approve_payment(%L,%L,%L,''goods verified and invoice matched'',null)', tn, ent, p1), 'payment_frozen|permission_denied|separation_of_duties');
    perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''Releasing this because I say so'',%L,%L,false,null)', tn, h, ent, t.stepup(a, ent), 'frz-' || who || '-0001'), 'owner_authority_required');
  end loop;
  -- the owner too: a hold cannot be released while payments are frozen, but can be rejected
  perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''Verified by phone with the supplier'',%L,''frz-own-0001'',false,null)', tn, h, own, t.stepup(a, own)), 'payment_frozen');
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'hold still open');
  perform t.eq((select state from core.payments where id = p1), 'PENDING_APPROVAL', 'p1 untouched');
  perform t.eq((select state from core.payments where id = p2), 'APPROVED', 'p2 untouched');
  perform t.eq((select state from core.payments where id = p3), 'INSTRUCTED', 'p3 untouched');

  -- 4. payroll and casual-labour approval are release steps too
  perform core.propose_worker(tn, fin, 'Ada Obi', 'Cleaner', 4000000, 'Zenith', '0123456789', 'c');
  insert into core.payroll_runs (tenant_id, month, total_minor, line_count, prepared_by) values (tn, '2026-10', 4000000, 1, fin) returning id into run;
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''checked against the register'',null)', tn, own, run), 'payment_frozen');
  perform t.expect_error(format('update core.payroll_runs set state = ''APPROVED'' where id = %L', run), 'payment_frozen');
  pr := core.propose_project(tn, fin, 'FZ-01', 'Freeze job', 100000000, proc, 'c');
  insert into core.crew_sheets (id, tenant_id, project_id, work_date, line_count, total_minor, submitted_by) values (gen_random_uuid(), tn, pr, current_date, 1, 1000000, sto) returning id into sh;
  perform t.expect_error(format('update core.crew_sheets set state = ''APPROVED'' where id = %L', sh), 'payment_frozen');

  -- 4b. a row can also be CREATED already past the gate, so direct inserts are refused too (migration 071 guards insert as well as update)
  foreach who in array array['APPROVED','INSTRUCTED','SUBMITTED'] loop
    perform t.expect_error(format('insert into core.payments (tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by) select tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, %L, requested_by from core.payments where id = %L', who, p2), 'payment_frozen');
  end loop;
  begin
    insert into core.payments (tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by)
      select tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, 'PENDING_APPROVAL', requested_by from core.payments where id = p2;
  exception when others then
    get stacked diagnostics who = message_text;
    perform t.ok(who not like '%payment_frozen%', 'a payment created as a request is not blocked by the freeze: ' || who);
  end;
  perform t.expect_error(format('insert into core.payroll_runs (tenant_id, month, total_minor, line_count, prepared_by, state) values (%L, ''2026-11'', 4000000, 1, %L, ''APPROVED'')', tn, fin), 'payment_frozen');
  perform t.expect_error(format('insert into core.crew_sheets (id, tenant_id, project_id, work_date, line_count, total_minor, submitted_by, state) values (gen_random_uuid(), %L, %L, current_date - 1, 1, 1000000, %L, ''APPROVED'')', tn, pr, sto), 'payment_frozen');

  -- 4c. a critical hold cannot be CREATED already released while frozen (direct insert). Where another guard refuses it first, that is fine:
  -- the point is that no such row can exist.
  before_n := (select count(*) from core.critical_holds where tenant_id = tn)::int;
  foreach who in array array['RELEASED_BY_OWNER','RELEASE_PENDING'] loop
    begin
      execute format('insert into core.critical_holds (tenant_id, legal_entity_id, subject_type, subject_ref, amount_minor, currency, severity, reason, required_evidence_types, raised_by, state) select tenant_id, legal_entity_id, subject_type, subject_ref || ''-ins'', amount_minor, currency, severity, reason, required_evidence_types, raised_by, %L from core.critical_holds where id = %L', who, h);
      raise exception 'a hold was created already released while frozen (%)', who;
    exception when others then
      get stacked diagnostics msg = message_text;
      perform t.ok(msg not like 'a hold was created%', 'direct insert of a ' || who || ' hold is refused: ' || msg);
    end;
  end loop;
  perform t.eq((select count(*) from core.critical_holds where tenant_id = tn)::int, before_n, 'no released hold row was created');

  -- 5. what must keep working during a freeze: refusing, evidence, investigation, and the record of money already sent
  perform core.reject_payment(tn, own, p1, 'Not paying while frozen, rejected by the owner', 'c');
  perform t.eq((select state from core.payments where id = p1), 'REJECTED', 'the owner can still reject a payment');
  perform core.release_hold(tn, h, own, 'reject', 'Vendor is under investigation. Do not pay.', t.stepup(a, own), 'frz-rej-0001', false, null);
  perform t.eq((select state from core.critical_holds where id = h), 'REJECTED_BY_OWNER', 'the owner can still reject a hold');
  perform core.submit_evidence(tn, fin, null, 'payment', p3::text, 'inspection', 'auditor checked the invoice', 's3://e/fz-more.pdf', sha256('fz-more'::bytea), now(), null, '', 'c');
  perform t.ok(true, 'evidence can still be submitted');
  perform core.confirm_payment(tn, aud, p4, 580000000, '1012345678', 'c');
  perform t.eq((select state from core.payments where id = p4), 'CONFIRMED', 'the bank confirmation of a payment already sent is still recorded');
  perform t.eq((select state from core.payments where id = p4) = 'CONFIRMED' and (select bank_reference from core.payments where id = p4) = 'FRZ-REF-0004', true, 'a payment already sent was not cancelled');

  -- 6. only an owner lifts it; then the same steps work again, with their own rules (separation of duties, holds) intact
  foreach who in array roles loop
    perform t.expect_error(format('select core.set_payment_freeze(%L,%L,false,null,null,null)', tn, (a->>who)::uuid), 'owner_authority_required');
  end loop;
  perform t.eq((core.payment_freeze_state(tn)->>'frozen')::boolean, true, 'still frozen after refused lifts');
  perform t.ok((t.freeze(tn, own, false)->>'changed')::boolean, 'the owner lifted it');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.unfreeze' and actor = own), 'lift is audited');
  perform core.instruct_payment(tn, fin, p2, 'c');
  perform t.eq((select state from core.payments where id = p2), 'INSTRUCTED', 'after the lift the normal steps run');
  perform t.expect_one_of(format('select core.instruct_payment(%L,%L,%L,null)', tn, own, p3), 'separation_of_duties|payment_out_of_order|permission_denied');

  -- 7. the freeze belongs to one company: the other company was never touched
  perform core.use_tenant(tn_b);
  perform t.eq((core.payment_freeze_state(tn_b)->>'frozen')::boolean, false, 'another company is not frozen');
end $$;
rollback;
