begin;
do $$
declare a jsonb := t.company('Papa'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  pr uuid; pr2 uuid; ch uuid; pay1 uuid := gen_random_uuid(); pay2 uuid := gen_random_uuid(); pay3 uuid := gen_random_uuid(); pay4 uuid := gen_random_uuid(); pay5 uuid := gen_random_uuid(); pay6 uuid := gen_random_uuid(); pr3 uuid; pr4 uuid; ch2 uuid;
  run uuid := gen_random_uuid(); run2 uuid := gen_random_uuid(); n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);

  -- stand-in records for the payments and payroll that real flows create (their own tests cover those flows)
  set local session_replication_role = replica;
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by) values
    (pay1, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 30000000, 'NGN', 'CONFIRMED', proc),
    (pay2, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 50000000, 'NGN', 'RECONCILED', own),
    (pay3, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 10000000, 'NGN', 'APPROVED', own),
    (pay4, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 10000000, 'USD', 'CONFIRMED', own),
    (pay5, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 28000000, 'NGN', 'CONFIRMED', proc);
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, created_at) values
    (pay6, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 7000000, 'NGN', 'RECONCILED', proc, now() - interval '40 days');
  insert into core.payroll_runs (id, tenant_id, month, total_minor, line_count, state, prepared_by) values (run, tn, '2026-10', 20000000, 3, 'APPROVED', fin);
  insert into core.payroll_runs (id, tenant_id, month, total_minor, line_count, state, prepared_by) values (run2, tn, '2026-11', 20000000, 3, 'PREPARED', fin);
  set local session_replication_role = origin;

  -- a project and its budget
  perform t.expect_error(format('select core.propose_project(%L,%L,''RD-01'',''Road depot'',100000000,%L,null)', tn, emp, proc), 'permission_denied');
  perform t.expect_error(format('select core.propose_project(%L,%L,''RD-01'',''Road depot'',0,%L,null)', tn, fin, proc), 'amount_invalid');
  perform t.expect_error(format('select core.propose_project(%L,%L,''RD-01'',''Road depot'',100000000,%L,null)', tn, fin, gen_random_uuid()), 'manager_invalid');
  pr := core.propose_project(tn, fin, 'RD-01', 'Road depot', 97000000, proc, 'c');
  perform t.expect_error(format('select core.propose_project(%L,%L,'' rd-01 '',''Other'',100,%L,null)', tn, fin, proc), 'code_used');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, fin, pr, pay1), 'project_not_active');
  perform t.expect_error(format('select core.decide_project(%L,%L,%L,''approve'',''budget looks right'',null)', tn, fin, pr), 'permission_denied');
  perform t.expect_error(format('select core.decide_project(%L,%L,%L,''approve'',''short'',null)', tn, dir, pr), 'reason_required');
  perform core.decide_project(tn, dir, pr, 'approve', 'budget looks right', 'c');
  perform t.eq((select state from core.projects where id = pr), 'ACTIVE', 'approved project is active');
  -- the manager and the proposer cannot approve
  pr2 := core.propose_project(tn, own, 'OF-02', 'Office fit-out', 20000000, dir, 'c');
  perform t.expect_error(format('select core.decide_project(%L,%L,%L,''approve'',''manager approving own budget'',null)', tn, dir, pr2), 'separation_of_duties');
  perform t.expect_error(format('select core.decide_project(%L,%L,%L,''approve'',''proposer approving own budget'',null)', tn, own, pr2), 'separation_of_duties');
  perform core.decide_project(tn, dir, core.propose_project(tn, fin, 'ZZ-03', 'Spare', 1000, proc, 'c'), 'reject', 'not needed this year', 'c');

  -- costs come only from confirmed payments and approved payroll
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, emp, pr, pay1), 'permission_denied');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, own, pr, pay3), 'payment_not_confirmed');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, own, pr, pay4), 'currency_not_supported');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, own, pr, pay2), 'separation_of_duties');
  perform core.charge_payment(tn, fin, pr, pay2, 'c');
  perform t.eq(core.project_spent(tn, pr), 50000000::bigint, 'spent after one payment');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, fin, pr, pay2), 'already_charged');
  perform core.charge_payment(tn, own, pr, pay1, 'c');
  perform t.eq(core.project_spent(tn, pr), 80000000::bigint, 'spent after two payments');
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,5000000,null)', tn, fin, pr, run), 'separation_of_duties');
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,0,null)', tn, own, pr, run), 'amount_invalid');
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,25000000,null)', tn, own, pr, run), 'run_overallocated');
  perform core.charge_payroll(tn, own, pr, run, 15000000, 'c');
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,6000000,null)', tn, own, pr, run), 'run_overallocated');
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,1000000,null)', tn, own, pr, run2), 'run_not_approved');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, own, pr, pay5), 'over_budget');
  perform t.expect_error('update core.project_costs set amount_minor = 1', 'append_only');
  perform t.expect_error('delete from core.project_costs', 'append_only');

  -- nothing beyond the budget; a budget change needs independent approval and cannot go below what is spent
  perform t.expect_error(format('select core.charge_payroll(%L,%L,%L,%L,5000000,null)', tn, own, pr, run), 'over_budget');
  perform t.expect_error(format('select core.request_budget_change(%L,%L,%L,90000000,''too low for what is spent'',null)', tn, fin, pr), 'below_spent');
  ch := core.request_budget_change(tn, fin, pr, 150000000, 'scope grew after survey', 'c');
  perform t.expect_error(format('select core.request_budget_change(%L,%L,%L,160000000,''a second request now'',null)', tn, fin, pr), 'change_open');
  perform t.expect_error(format('select core.decide_budget_change(%L,%L,%L,''approve'',''scope grew after survey'',null)', tn, fin, ch), 'permission_denied');
  perform t.expect_error(format('select core.decide_budget_change(%L,%L,%L,''approve'',''scope grew after survey'',null)', tn, fin, ch), 'permission_denied');
  perform t.expect_error(format('select core.decide_budget_change(%L,%L,%L,''approve'',''short'',null)', tn, dir, ch), 'reason_required');
  perform core.decide_budget_change(tn, dir, ch, 'approve', 'scope grew after survey', 'c');
  perform t.eq((select budget_minor from core.projects where id = pr), 150000000::bigint, 'approved budget takes effect');
  perform core.charge_payroll(tn, own, pr, run, 5000000, 'c');
  perform t.eq(core.project_spent(tn, pr), 100000000::bigint, 'spent after payroll shares');
  -- requester cannot decide their own change; the project manager cannot either
  ch2 := core.request_budget_change(tn, own, pr, 160000000, 'a further rise for extra work', 'c');
  perform t.expect_error(format('select core.decide_budget_change(%L,%L,%L,''approve'',''a further rise for extra work'',null)', tn, own, ch2), 'separation_of_duties');
  perform core.decide_budget_change(tn, dir, ch2, 'reject', 'not justified by the survey', 'c');
  pr3 := core.propose_project(tn, fin, 'WH-03', 'Warehouse', 30000000, dir, 'c');
  perform core.decide_project(tn, own, pr3, 'approve', 'budget checked against quotes', 'c');
  ch2 := core.request_budget_change(tn, fin, pr3, 35000000, 'quotes came back higher', 'c');
  perform t.expect_error(format('select core.decide_budget_change(%L,%L,%L,''approve'',''quotes came back higher'',null)', tn, dir, ch2), 'separation_of_duties');
  perform core.decide_budget_change(tn, own, ch2, 'reject', 'wait for the second quote', 'c');
  -- the watch
  perform t.expect_error(format('select * from core.project_flags(%L,%L)', tn, emp), 'permission_denied');
  perform core.charge_payment(tn, own, pr3, pay5, 'c');
  select count(*) into n from core.project_flags(tn, aud) where kind = 'near_budget';
  perform t.eq(n, 1, 'a project at 93 percent is listed');
  pr4 := core.propose_project(tn, fin, 'ID-04', 'Idle project', 5000000, proc, 'c');
  perform core.decide_project(tn, dir, pr4, 'approve', 'small and useful project', 'c');
  update core.projects set created_at = now() - interval '100 days' where id = pr4;
  select count(*) into n from core.project_flags(tn, aud) where kind = 'idle';
  perform t.eq(n, 1, 'an idle project is listed');
  select count(*) into n from core.project_flags(tn, aud) where kind = 'unclaimed';
  perform t.eq(n, 1, 'an old unclaimed payment is listed');
  -- closing stops everything
  perform t.expect_error(format('select core.close_project(%L,%L,%L,null)', tn, fin, pr4), 'permission_denied');
  perform core.close_project(tn, own, pr4, 'c');
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, own, pr4, pay6), 'project_not_active');
  perform t.expect_error(format('select core.request_budget_change(%L,%L,%L,9000000,''reopen it again please'',null)', tn, fin, pr4), 'project_not_active');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
