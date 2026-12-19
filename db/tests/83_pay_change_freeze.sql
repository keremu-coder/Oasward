-- worker_pay_changes.APPROVED cannot be used to get around the payment freeze:
-- approving a pay change moves no money; the money steps (payroll run insert/approve) stay refused while frozen.
begin;
do $$
declare a jsonb := t.company('Pay83'); b jsonb := t.company('Other83'); tn uuid; own uuid; fin uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  w1 uuid; ev uuid; run1 uuid; run2 uuid; ch uuid; ch2 uuid; ch3 uuid; btn uuid; bown uuid; bdir uuid; bfin uuid; paid_before bigint;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  btn := (b->>'tenant')::uuid; bown := (b->>'owner')::uuid; bdir := (b->>'director')::uuid; bfin := (b->>'finance')::uuid;
  perform core.use_tenant(tn);
  w1 := core.propose_worker(tn, fin, 'Ada Obi', 'Cleaner', 4000000, 'Zenith', '0123456789', 'c');
  ev := core.submit_evidence(tn, sto, null, 'worker', w1::text, 'inspection', 'met Ada on site', 's3://e/w1', sha256('w1'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_worker(tn, dir, w1, ev, 'c');
  -- a run prepared before the freeze
  run1 := core.prepare_payroll(tn, own, '2026-10', 'c');

  -- unauthorised / invalid transitions (not frozen yet)
  ch := core.request_pay_change(tn, own, w1, 5000000, 'annual rise agreed in review', 'c');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, emp, ch), 'permission_denied');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, fin, ch), 'permission_denied');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, own, ch), 'separation_of_duties');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''maybe'',''agreed in review'',null)', tn, dir, ch), 'bad_decision');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''short'',null)', tn, dir, ch), 'reason_required');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, dir, gen_random_uuid()), 'pay_change_not_found');
  -- another company's director cannot decide this company's change
  perform core.use_tenant(btn);
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', btn, bdir, ch), 'pay_change_not_found');
  perform core.use_tenant(tn);
  perform t.eq((select state from core.worker_pay_changes where id = ch), 'REQUESTED', 'nothing above changed the request');
  perform t.eq((select monthly_pay_minor from core.workers where id = w1), 4000000::bigint, 'nor the pay');

  -- the owner freezes payments
  perform t.freeze(tn, own, true, 'test freeze');

  -- legitimate decision still works while frozen (it moves no money) ...
  perform core.decide_pay_change(tn, dir, ch, 'approve', 'agreed in review', 'c');
  perform t.eq((select state from core.worker_pay_changes where id = ch), 'APPROVED', 'approval recorded');
  perform t.eq((select monthly_pay_minor from core.workers where id = w1), 5000000::bigint, 'rate changed');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, dir, ch), 'pay_change_out_of_order');
  perform t.expect_error(format('select core.decide_pay_change(%L,%L,%L,''reject'',''changed my mind now'',null)', tn, dir, ch), 'pay_change_out_of_order');
  -- ... but no money step opens: a draft run may be prepared (it moves nothing) and carries the new rate,
  -- yet neither it nor the earlier run can be approved while frozen
  run2 := core.prepare_payroll(tn, own, '2026-11', 'c');
  perform t.eq((select total_minor from core.payroll_runs where id = run2), 5000000::bigint, 'draft run uses the new rate');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''growth and a pay rise'',null)', tn, dir, run1), 'payment_frozen');
  perform t.expect_error(format('select core.decide_payroll(%L,%L,%L,''approve'',''growth and a pay rise'',null)', tn, dir, run2), 'payment_frozen');
  perform t.eq((select count(*) from core.payroll_runs where tenant_id = tn and state = 'APPROVED'), 0::bigint, 'nothing was approved while frozen');
  -- rejecting a draft is allowed (it moves nothing)

  -- lifting the freeze: approval works again
  perform t.freeze(tn, own, false, 'test unfreeze');
  perform core.decide_payroll(tn, dir, run2, 'approve', 'growth and a pay rise', 'c');
  perform t.eq((select state from core.payroll_runs where id = run2), 'APPROVED', 'approved after the freeze was lifted');
end $$;
rollback;
