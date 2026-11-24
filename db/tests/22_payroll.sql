begin;
do $$
declare a jsonb := t.company('Oscar'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  w1 uuid; w2 uuid; w3 uuid; w4 uuid; w5 uuid; w6 uuid; ev uuid; ev2 uuid; ev3 uuid; run1 uuid; run2 uuid; run3 uuid; run9 uuid; ch uuid; n int; i int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  perform t.expect_error(format('select core.propose_worker(%L,%L,''Ada Obi'',''Cleaner'',4000000,''Zenith'',''0123456789'',null)', tn, emp), 'permission_denied');
  perform t.expect_error(format('select core.propose_worker(%L,%L,''Ada Obi'',''Cleaner'',4000000,''Zenith'',''12345'',null)', tn, fin), 'workers_account_number_check');
  w1 := core.propose_worker(tn, fin, 'Ada Obi', 'Cleaner', 4000000, 'Zenith', '0123456789', 'c');
  perform t.expect_error(format('select core.propose_worker(%L,%L,''Ghost Twin'',''Cleaner'',4000000,''Zenith'',''0123456789'',null)', tn, fin), 'account_shared');
  perform t.expect_error(format('select core.prepare_payroll(%L,%L,''2026-11'',null)', tn, fin), 'nobody_payable');
  perform t.expect_error(format('select core.prepare_payroll(%L,%L,''2026-13'',null)', tn, fin), 'month_invalid');

  -- confirming in person: evidence, and a person who is neither the proposer nor the evidence supplier
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w1, gen_random_uuid()), 'worker_evidence_required');
  ev := core.submit_evidence(tn, sto, null, 'worker', w1::text, 'inspection', 'met Ada on site', 's3://e/w1', sha256('w1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w1, ev), 'worker_evidence_required');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, fin, w1, ev), 'permission_denied');
  w2 := core.propose_worker(tn, own, 'Emeka Eze', 'Driver', 6000000, 'GTB', '0222222222', 'c');
  ev2 := core.submit_evidence(tn, sto, null, 'worker', w2::text, 'inspection', 'met Emeka', 's3://e/w2', sha256('w2'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, own, w2, ev2), 'separation_of_duties');
  ev3 := core.submit_evidence(tn, dir, null, 'worker', w2::text, 'inspection', 'director met Emeka', 's3://e/w2b', sha256('w2b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev3, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev3, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev3, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w2, ev3), 'separation_of_duties');
  perform core.verify_worker(tn, dir, w1, ev, 'c');
  perform core.verify_worker(tn, dir, w2, ev2, 'c');
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w2, ev2), 'worker_evidence_old');
  perform t.eq((select state from core.workers where id = w1), 'VERIFIED', 'confirmed worker is payable');

  -- payroll: prepared by one, decided by an owner or director who did not prepare it
  perform t.expect_error(format('select core.prepare_payroll(%L,%L,''2026-11'',null)', tn, dir), 'permission_denied');
  run1 := core.prepare_payroll(tn, own, '2026-10', 'c');
  perform t.eq((select total_minor from core.payroll_runs where id = run1), 10000000::bigint, 'total of the two verified workers');
  perform t.expect_error(format('select core.prepare_payroll(%L,%L,''2026-10'',null)', tn, fin), 'run_exists');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, fin, run1), 'permission_denied');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, own, run1), 'separation_of_duties');
  perform t.expect_error('update core.payroll_lines set amount_minor = 1', 'append_only');
  perform t.expect_error('delete from core.payroll_lines', 'append_only');
  perform core.decide_payroll(tn, dir, run1, 'approve', null, 'c');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, dir, run1), 'run_out_of_order');

  -- a pay change: requested by one, decided by an owner or director who is not the requester
  perform t.expect_error(format('select core.request_pay_change(%L,%L,%L,5000000,''short'',null)', tn, fin, w1), 'reason_required');
  perform t.expect_error(format('select core.request_pay_change(%L,%L,%L,4000000,''same as before'',null)', tn, fin, w1), 'no_change');
  ch := core.request_pay_change(tn, own, w1, 5000000, 'annual rise agreed in review', 'c');
  perform t.expect_error(format('select core.request_pay_change(%L,%L,%L,5500000,''a second request now'',null)', tn, fin, w1), 'pay_change_open');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, fin, ch), 'permission_denied');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, own, ch), 'separation_of_duties');
  perform core.decide_pay_change(tn, dir, ch, 'approve', 'agreed in review', 'c');
  perform t.eq((select monthly_pay_minor from core.workers where id = w1), 5000000::bigint, 'approved pay takes effect');

  -- a total more than 10 percent above the last approved run needs a reason; a worker who left blocks approval
  w3 := core.propose_worker(tn, fin, 'Chi Nwosu', 'Guard', 3000000, 'UBA', '0333333333', 'c');
  ev := core.submit_evidence(tn, sto, null, 'worker', w3::text, 'inspection', 'met Chi', 's3://e/w3', sha256('w3'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_worker(tn, dir, w3, ev, 'c');
  run2 := core.prepare_payroll(tn, fin, '2026-11', 'c');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''ok'',null)', tn, dir, run2), 'variance_reason_required');
  perform core.end_worker(tn, fin, w3, 'c');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''growth and a pay rise'',null)', tn, dir, run2), 'worker_left');
  perform core.decide_payroll(tn, dir, run2, 'reject', 'prepare again without the leaver', 'c');
  -- a worker whose verification runs out between preparing and approving blocks approval
  run9 := core.prepare_payroll(tn, fin, '2027-01', 'c');
  update core.workers set verified_at = now() - interval '400 days' where id = w1;
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''growth and a pay rise'',null)', tn, dir, run9), 'worker_not_verified');
  update core.workers set verified_at = now() where id = w1;
  perform core.decide_payroll(tn, dir, run9, 'reject', 'testing the expiry check', 'c');
  perform t.expect_error(format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w3, ev), 'worker_left');
  -- the account of a worker who left is free again, but the new person starts unconfirmed
  w4 := core.propose_worker(tn, fin, 'Chi Again', 'Guard', 3000000, 'UBA', '0333333333', 'c');
  perform t.eq((select state from core.workers where id = w4), 'PROPOSED', 'a returning person is a new, unconfirmed worker');
  -- confirmations expire after a year; a newer confirmation renews them, an old piece of evidence does not
  update core.workers set verified_at = now() - interval '400 days' where id = w2;
  run3 := core.prepare_payroll(tn, fin, '2026-12', 'c');
  perform t.eq((select left_out_stale from core.payroll_runs where id = run3), 1, 'the expired worker is left out');
  perform t.eq((select line_count from core.payroll_runs where id = run3), 1, 'only the in-date worker is paid');
  ev2 := core.submit_evidence(tn, sto, null, 'worker', w2::text, 'inspection', 'annual headcount', 's3://e/w2c', sha256('w2c'::bytea), now() + interval '1 hour', null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  perform core.verify_worker(tn, dir, w2, ev2, 'c');
  perform t.ok((select verified_at > now() - interval '1 day' from core.workers where id = w2), 'renewed');

  -- the watch
  perform t.expect_error(format('select * from core.payroll_flags(%L,%L)', tn, emp), 'permission_denied');
  update core.workers set verified_at = now() - interval '320 days' where id = w2;
  update core.workers set created_at = now() - interval '10 days' where id = w4;
  select count(*) into n from core.payroll_flags(tn, aud) where kind = 'expiring';
  perform t.eq(n, 1, 'expiring confirmation listed');
  select count(*) into n from core.payroll_flags(tn, aud) where kind = 'waiting';
  perform t.eq(n, 1, 'worker waiting too long listed');
  select count(*) into n from core.payroll_flags(tn, aud) where kind = 'high_pay';
  perform t.eq(n, 0, 'no high pay with few workers');
  for i in 1..4 loop
    perform core.propose_worker(tn, fin, 'Staff Member ' || i, 'Clerk', 1000000, 'Access', '04000000' || lpad(i::text, 2, '0'), 'c');
  end loop;
  w5 := core.propose_worker(tn, fin, 'Big Earner', 'Manager', 90000000, 'Access', '0500000000', 'c');
  select count(*) into n from core.payroll_flags(tn, aud) where kind = 'high_pay';
  perform t.eq(n, 1, 'pay far above the median is listed');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
