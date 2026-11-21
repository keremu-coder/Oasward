-- Test 24: cross-module findings and investigation cases.
begin;
do $$
declare a jsonb := t.company('Papa'); b jsonb := t.company('Other'); tn uuid; tn2 uuid; own uuid; fin uuid; proc uuid; aud uuid; emp uuid; dir uuid;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); ac1 uuid := gen_random_uuid(); ac2 uuid := gen_random_uuid();
  w1 uuid := gen_random_uuid(); w2 uuid := gen_random_uuid(); w3 uuid := gen_random_uuid(); it uuid := gen_random_uuid(); as1 uuid := gen_random_uuid();
  r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid(); p3 uuid := gen_random_uuid(); p4 uuid := gen_random_uuid();
  n int; d text; cs uuid; cs2 uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; tn2 := (b->>'tenant')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Hilltop Ltd', 'verified', proc), (s2, tn, 'Quickline Supplies', 'verified', proc);
  insert into core.supplier_bank_accounts (id, tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at) values
    (ac1, tn, s1, 'GTBank', '0123456789', 'Hilltop Ltd', 'verified', proc, fin, now() - interval '40 days'),
    (ac2, tn, s2, 'Access', '5555555555', 'Quickline Supplies', 'verified', proc, fin, now() - interval '3 days');
  insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by, left_at) values
    (w1, tn, 'Emeka Obi', 'Driver', 15000000, 'GTBank', '0123456789', 'VERIFIED', fin, null),
    (w2, tn, 'Ada Nwosu', 'Clerk', 12000000, 'Zenith', '1111111111', 'LEFT', fin, '2026-08-15'),
    (w3, tn, 'Tunde Bello', 'Clerk', 12000000, 'Zenith', '1111111111', 'VERIFIED', fin, null);
  insert into core.payroll_runs (id, tenant_id, month, total_minor, line_count, state, prepared_by) values (r1, tn, '2026-08', 12000000, 1, 'APPROVED', fin), (r2, tn, '2026-10', 12000000, 1, 'APPROVED', fin);
  insert into core.payroll_lines (tenant_id, run_id, worker_id, amount_minor, bank_name, account_number) values (tn, r1, w2, 12000000, 'Zenith', '1111111111'), (tn, r2, w2, 12000000, 'Zenith', '1111111111');
  insert into core.interest_declarations (tenant_id, identity_id, supplier_id, relationship) values (tn, fin, s1, 'family');
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, created_at) values
    (p1, tn, gen_random_uuid(), gen_random_uuid(), s1, ac1, 30000000, 'NGN', 'CONFIRMED', proc, now() - interval '10 days'),
    (p2, tn, gen_random_uuid(), gen_random_uuid(), s1, ac1, 20000000, 'NGN', 'CONFIRMED', proc, now() - interval '100 days'),
    (p3, tn, gen_random_uuid(), gen_random_uuid(), s2, ac2, 60000000, 'NGN', 'CONFIRMED', proc, now()),
    (p4, tn, gen_random_uuid(), gen_random_uuid(), s2, ac2, 100000, 'NGN', 'CONFIRMED', proc, now());
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Cement', 'bag', proc);
  insert into core.assets (id, tenant_id, tag, description, cost_minor, location, custodian, created_by, invoice_id) values
    (as1, tn, 'GEN-1', 'Generator', 200000000, 'Depot', emp, fin, null),
    (gen_random_uuid(), tn, 'GEN-2', 'Generator', 200000000, 'Depot', emp, fin, gen_random_uuid()),
    (gen_random_uuid(), tn, 'DSK-1', 'Desk', 5000000, 'Office', emp, fin, null),
    (gen_random_uuid(), tn, 'OLD-1', 'Old truck', 900000000, 'Yard', emp, fin, null);
  update core.assets set state = 'DISPOSED' where tag = 'OLD-1';
  insert into core.stock_counts (tenant_id, item_id, counted_qty, system_qty, counted_by, evidence_id, state) values
    (tn, it, 80, 100, proc, gen_random_uuid(), 'COUNTED'), (tn, it, 95, 100, proc, gen_random_uuid(), 'COUNTED'), (tn, it, 70, 100, proc, gen_random_uuid(), 'MATCHED');
  set local session_replication_role = origin;

  perform t.expect_error(format('select * from core.insider_flags(%L,%L)', tn, emp), 'permission_denied');
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'worker_paid_to_supplier_account' and subject_id = w1;
  perform t.eq(n, 1, 'worker paid into a supplier account');
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'paid_after_leaving' and subject_id = w2;
  perform t.eq(n, 1, 'paid after leaving: only the later month');
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'leaver_account_reused' and subject_id = w3;
  perform t.eq(n, 1, 'leaver account reused');
  select detail into d from core.insider_flags(tn, aud) where rule = 'declared_link_paid' and subject_id = s1;
  perform t.ok(d like '%NGN 300000%', 'declared link paid counts the last 90 days only: ' || coalesce(d, 'none'));
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'paid_to_new_account';
  perform t.eq(n, 1, 'only the large payment to the new account');
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'count_came_up_short';
  perform t.eq(n, 1, 'only the count that is 10 percent or more short');
  select count(*) into n from core.insider_flags(tn, aud) where rule = 'asset_without_invoice' and subject_id = as1;
  perform t.eq(n, 1, 'only the large, live, invoice-less asset');
  select count(*) into n from core.insider_flags(tn, aud);
  perform t.eq(n, 7, 'seven findings in all');
  perform core.use_tenant(tn2);
  select count(*) into n from core.insider_flags(tn2, (b->>'auditor')::uuid);
  perform t.eq(n, 0, 'another company sees none of it');
  perform core.use_tenant(tn);

  -- cases
  perform t.expect_error(format('select core.open_case(%L,%L,''paid_after_leaving'',''worker'',%L,''Ada Nwosu paid after leaving'',''check the HR file'',null)', tn, emp, w2), 'permission_denied');
  perform t.expect_error(format('select core.open_case(%L,%L,''paid_after_leaving'',''worker'',%L,''Ada Nwosu paid after leaving'',''no'',null)', tn, aud, w2), 'note_required');
  cs := core.open_case(tn, aud, 'paid_after_leaving', 'worker', w2, 'Ada Nwosu paid after leaving', 'check the HR file and bank record', 'c');
  perform t.expect_error(format('select core.open_case(%L,%L,''paid_after_leaving'',''worker'',%L,''Ada again'',''checking again'',null)', tn, dir, w2), 'case_already_open');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''confirmed'',''the file shows she left in August'',null)', tn, aud, cs), 'permission_denied');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''confirmed'',''the file shows she left in August'',null)', tn, own, cs), 'no_findings');
  perform t.expect_error(format('select core.add_case_note(%L,%L,%L,''ok'',null,null)', tn, aud, cs), 'note_required');
  perform t.expect_error(format('select core.add_case_note(%L,%L,%L,''the file shows she left in August'',null,null)', tn, emp, cs), 'permission_denied');
  perform core.add_case_note(tn, aud, cs, 'HR file shows she left in August; bank shows October pay went out', null, 'c');
  -- the investigator cannot close the case he opened, even if he held the right to close
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''confirmed'',''the file shows she left in August'',null)', tn, aud, cs), 'permission_denied');
  cs2 := core.open_case(tn, dir, 'leaver_account_reused', 'worker', w3, 'Tunde Bello uses a leaver account', 'ask HR who recommended him', 'c');
  perform core.add_case_note(tn, dir, cs2, 'the two share a surname-less record; asking the clerk', null, 'c');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''explained'',''asked and explained by HR'',null)', tn, dir, cs2), 'separation_of_duties');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''whatever'',''asked and explained by HR'',null)', tn, own, cs2), 'bad_outcome');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''explained'',''short'',null)', tn, own, cs2), 'reason_required');
  perform core.close_case(tn, own, cs, 'confirmed', 'the file shows she left in August', 'c');
  perform t.eq((select outcome from core.cases where id = cs), 'confirmed', 'case closed with outcome');
  perform t.expect_error(format('select core.add_case_note(%L,%L,%L,''another thing I found later'',null,null)', tn, aud, cs), 'case_closed');
  perform t.expect_error(format('select core.close_case(%L,%L,%L,''explained'',''closing a second time here'',null)', tn, own, cs), 'case_closed');
  perform core.add_case_note(tn, own, cs2, 'HR explained the clerk was the sister; payroll to change', null, 'c');
  perform core.close_case(tn, own, cs2, 'explained', 'HR confirmed and payroll account changed', 'c');
  -- a closed finding can be looked at again later
  perform t.ok(core.open_case(tn, aud, 'paid_after_leaving', 'worker', w2, 'Ada Nwosu again', 'new payroll month appeared', 'c') is not null, 'a new case may open once the old one is closed');
  -- notes cannot be changed
  perform t.expect_error('update core.case_notes set body = ''edited later on'' where case_id = ''' || cs || '''', 'not allowed');
  perform t.expect_error('delete from core.case_notes where case_id = ''' || cs || '''', 'not allowed');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
