-- Test 33: hired equipment and subcontractors, with a rate and a days check.
begin;
do $$
declare a jsonb := t.company('Hire'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  pr uuid; pr2 uuid; s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
  h1 uuid; h2 uuid; h3 uuid; l1 bigint; l2 bigint; l3 bigint; cl1 uuid; cl2 uuid; pay uuid := gen_random_uuid(); n int; i int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'HR-01', 'Hire job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(tn, fin, 'HR-02', 'Not yet approved', 100000000, proc, 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Delta Cranes', 'verified', proc), (s2, tn, 'Harbour Rigging', 'verified', proc), (s3, tn, 'Pending Hire Co', 'pending_verification', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 50000000, 'NGN', 'APPROVED', proc), (o2, tn, gen_random_uuid(), s2, gen_random_uuid(), 50000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;

  -- proposing
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, emp, pr, s1), 'permission_denied');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''OTHER'',''50t crane'',''day'',5000000,10,null)', tn, proc, pr, s1), 'kind_invalid');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',0,10,null)', tn, proc, pr, s1), 'amount_invalid');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,0,null)', tn, proc, pr, s1), 'amount_invalid');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, proc, gen_random_uuid(), s1), 'project_not_found');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, proc, pr2, s1), 'project_not_active');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, proc, pr, gen_random_uuid()), 'supplier_not_found');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,null,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, proc, pr, s3), 'supplier_not_verified');
  perform t.expect_error(format('select core.propose_hire(%L,%L,%L,%L,%L,''EQUIPMENT'',''50t crane'',''day'',5000000,10,null)', tn, proc, pr, s1, o2), 'order_mismatch');
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 10, 'c');
  perform t.eq((select ceiling_minor from core.hire_agreements where id = h1), 50000000::bigint, 'ceiling is rate times units');

  -- deciding
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, fin, h1), 'permission_denied');
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, dir, gen_random_uuid()), 'agreement_not_found');
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''short'',null)', tn, dir, h1), 'reason_required');
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''maybe'',''rate is fair for the market'',null)', tn, dir, h1), 'bad_decision');
  h3 := core.propose_hire(tn, own, pr, s2, null, 'SUBCONTRACT', 'blasting gang', 'day', 1000000, 5, 'c');
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, own, h3), 'separation_of_duties');
  perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, dir, h1), 'agreement_out_of_order');
  perform t.eq(core.hire_committed(tn, pr), 50000000::bigint, 'an active hire holds its ceiling back');
  -- the budget is a ceiling counting what is committed
  h2 := core.propose_hire(tn, proc, pr, s2, o2, 'SUBCONTRACT', 'pipe fitting gang', 'day', 1200000, 50, 'c');   -- 60,000,000: with 50,000,000 committed it passes 100,000,000
  perform t.expect_error(format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, dir, h2), 'over_budget');
  perform core.decide_hire(tn, dir, h2, 'reject', 'too large for this project', 'c');
  perform core.decide_hire(tn, dir, h3, 'approve', 'rate is fair for the market', 'c');

  -- logging days
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date,1,null,null)', tn, aud, h1), 'permission_denied');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date,1,null,null)', tn, sto, h2), 'agreement_not_active');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date + 1,1,null,null)', tn, sto, h1), 'date_out_of_range');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date - 31,1,null,null)', tn, sto, h1), 'date_out_of_range');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date,1.5,null,null)', tn, sto, h1), 'units_invalid');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date,0,null,null)', tn, sto, h1), 'units_invalid');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'crane on the jetty', 'c');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date - 3,0.5,null,null)', tn, emp, h1), 'day_already_logged');
  l2 := core.log_hire_days(tn, sto, h1, current_date - 2, 0.5, 'half day, wind stopped work', 'c');
  l3 := core.log_hire_days(tn, sto, h1, current_date - 1, 1, 'a day that will be rejected', 'c');

  -- confirming
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, emp, l1), 'permission_denied');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,0,''confirm'',null)', tn, aud), 'log_not_found');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''maybe'',null)', tn, aud, l1), 'bad_decision');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, own, (select id from core.hire_logs where logged_by = own limit 1)), 'log_not_found');
  perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, aud, l1), 'log_out_of_order');
  perform core.confirm_hire_days(tn, aud, l2, 'confirm', 'c');
  perform core.confirm_hire_days(tn, aud, l3, 'reject', 'c');
  perform t.ok(core.log_hire_days(tn, sto, h1, current_date - 1, 1, 'logged again after a rejection', 'c') is not null, 'a rejected day can be logged again');
  -- the same person cannot confirm what he logged (the owner logs, then tries)
  l3 := core.log_hire_days(tn, own, h3, current_date - 1, 1, 'owner logs a day', 'c');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, own, l3), 'separation_of_duties');
  perform core.confirm_hire_days(tn, aud, l3, 'confirm', 'c');

  -- confirmed units never pass the agreed units: agreement h3 has 5 units
  for i in 1..4 loop
    perform core.confirm_hire_days(tn, aud, core.log_hire_days(tn, sto, h3, current_date - 1 - i, 1, 'day ' || i, 'c'), 'confirm', 'c');
  end loop;
  l3 := core.log_hire_days(tn, sto, h3, current_date - 10, 1, 'a sixth day on a five day hire', 'c');
  perform t.expect_error(format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, aud, l3), 'beyond_agreed');

  -- claims: only confirmed, unclaimed units, at the agreed rate
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,1.5,''INV-1'',null)', tn, sto, h1), 'permission_denied');
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,1.5,''INV-1'',null)', tn, fin, h2), 'agreement_not_active');
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,0,''INV-1'',null)', tn, fin, h1), 'units_invalid');
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,1.5,'' '',null)', tn, fin, h1), 'invoice_ref_required');
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,2,''INV-1'',null)', tn, fin, h1), 'claim_exceeds_confirmed');   -- only 1.5 confirmed
  cl1 := core.submit_hire_claim(tn, fin, h1, 1.5, 'INV-1', 'c');
  perform t.eq((select amount_minor from core.hire_claims where id = cl1), 7500000::bigint, '1.5 days at the agreed 5,000,000');
  perform t.expect_error(format('select core.submit_hire_claim(%L,%L,%L,0.5,''INV-2'',null)', tn, fin, h1), 'claim_exceeds_confirmed');   -- already claimed

  -- certifying
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, sto, cl1), 'permission_denied');
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, gen_random_uuid()), 'claim_not_found');
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''short'',null)', tn, dir, cl1), 'reason_required');
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, fin, cl1), 'separation_of_duties');
  perform core.decide_hire_claim(tn, dir, cl1, 'approve', 'days match the site log', 'c');
  perform t.eq(core.project_spent(tn, pr), 7500000::bigint, 'certifying charges the project once');
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, cl1), 'claim_out_of_order');
  perform t.eq(core.hire_committed(tn, pr), (50000000 - 7500000 + 5000000)::bigint, 'what is certified leaves the held-back amount');
  -- a rejected claim frees its units
  cl2 := core.submit_hire_claim(tn, fin, h3, 3, 'INV-9', 'c');
  perform core.decide_hire_claim(tn, dir, cl2, 'reject', 'the invoice has the wrong gang size', 'c');
  perform t.ok(core.submit_hire_claim(tn, fin, h3, 3, 'INV-9B', 'c') is not null, 'a rejected claim frees its units');
  -- the budget is a ceiling for certified cost
  update core.projects set budget_minor = 8000000 where id = pr;
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, (select id from core.hire_claims where invoice_ref = 'INV-9B')), 'over_budget');
  update core.projects set budget_minor = 100000000 where id = pr;
  perform t.eq((select count(*)::int from core.project_costs where source = 'hire'), 1, 'one hire cost row so far');

  -- closing
  perform t.expect_error(format('select core.close_hire(%L,%L,%L,null)', tn, fin, h1), 'permission_denied');
  perform t.expect_error(format('select core.close_hire(%L,%L,%L,null)', tn, dir, h3), 'claim_waiting');
  perform t.expect_error(format('select core.close_hire(%L,%L,%L,null)', tn, dir, h2), 'agreement_out_of_order');
  perform core.close_hire(tn, dir, h1, 'c');
  perform t.expect_error(format('select core.log_hire_days(%L,%L,%L,current_date,0.5,null,null)', tn, sto, h1), 'agreement_not_active');

  -- an order that is a hire agreement cannot be charged as a payment too
  set local session_replication_role = replica;
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by) values
    (pay, tn, gen_random_uuid(), o1, s1, gen_random_uuid(), 30000000, 'NGN', 'CONFIRMED', proc);
  set local session_replication_role = origin;
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, fin, pr, pay), 'hire_covered');

  -- finding: paid more than was certified
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'hire_paid_over_certified'), 1, 'NGN 300,000 paid against NGN 75,000 certified is flagged');
end $$;
rollback;
