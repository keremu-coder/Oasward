do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  proc uuid := (a->>'procurement')::uuid; fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid;
  emp uuid := (a->>'employee')::uuid; sto uuid := (a->>'storekeeper')::uuid; sysid uuid := (a->>'system')::uuid; s uuid := (a->>'supplier')::uuid;
  w1 uuid; w2 uuid; wg uuid; ev uuid; evg uuid; run uuid; ch uuid; pr uuid; h1 uuid; l1 bigint; l2 bigint; cl uuid; cl2 uuid; n int; flags int;
begin
  perform core.use_tenant(tn);
  -- ===== payroll =====
  perform t.attack('payroll','employee adds a worker to payroll','permission_denied', format('select core.propose_worker(%L,%L,''Ghost One'',''Cleaner'',4000000,''Zenith'',''0600000001'',null)', tn, emp));
  w1 := core.propose_worker(tn, fin, 'Ada Obi', 'Cleaner', 4000000, 'Zenith', '0123456780', 'c');
  perform t.attack('payroll','second worker uses an account already on payroll','account_shared', format('select core.propose_worker(%L,%L,''Ghost Twin'',''Cleaner'',4000000,''Zenith'',''0123456780'',null)', tn, fin));
  perform t.attack('payroll','worker whose bank account is a supplier''s bank account is ACCEPTED (by design; it is flagged, see detection row)','ALLOWED', format('select core.propose_worker(%L,%L,''Ghost Vendor'',''Cleaner'',4000000,''Zenith'',''0123456789'',null)', tn, fin));
  perform t.attack('payroll','supplier bank account proposed with a number already used by a live worker is ACCEPTED (by design)','ALLOWED', format('select core.propose_bank_account(%L,%L,%L,''Zenith'',''0123456780'',''ADA OBI'',null)', tn, proc, (a->>'supplier')::uuid));
  perform t.attack('payroll','negative monthly pay','check', format('select core.propose_worker(%L,%L,''Neg Pay'',''Cleaner'',-4000000,''Zenith'',''0600000009'',null)', tn, fin));
  evg := core.submit_evidence(tn, sto, null, 'worker', w1::text, 'inspection', 'met Ada on site', 's3://e/adv-w1', sha256('adv-w1'::bytea), now(), null, '', 'c');
  perform t.attack('payroll','verify worker with evidence still only SUBMITTED','worker_evidence_required', format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, w1, evg));
  perform core.advance_evidence(tn, evg, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, evg, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, evg, aud, 'ACCEPTED', null, null);
  perform t.attack('payroll','proposer (finance) verifies own worker','permission_denied', format('select core.verify_worker(%L,%L,%L,%L,null)', tn, fin, w1, evg));
  perform t.attack('payroll','worker evidence submitted for ANOTHER worker reused','worker_evidence_required', format('select core.verify_worker(%L,%L,(select id from core.workers where name=''Ada Obi''),%L,null)', tn, dir, ev));
  perform core.verify_worker(tn, dir, w1, evg, 'c');
  -- ghost worker: four people each do an allowed step
  wg := core.propose_worker(tn, fin, 'Phantom Worker', 'Driver', 9000000, 'GTB', '0655555555', 'c');
  ev := core.submit_evidence(tn, sto, null, 'worker', wg::text, 'inspection', 'claims to have met phantom', 's3://e/adv-wg', sha256('adv-wg'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.attack('payroll','COLLUSION: finance proposes, storekeeper uploads "evidence", auditor accepts, director verifies a ghost worker','ALLOWED', format('select core.verify_worker(%L,%L,%L,%L,null)', tn, dir, wg, ev), null, true);
  run := core.prepare_payroll(tn, own, to_char(current_date,'YYYY-MM'), 'c');
  perform t.attack('payroll','run prepared twice for the same month','run_exists', format('select core.prepare_payroll(%L,%L,%L,null)', tn, fin, to_char(current_date,'YYYY-MM')));
  perform t.attack('payroll','preparer approves own payroll run','separation_of_duties', format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, own, run));
  perform t.attack('payroll','finance approves payroll','permission_denied', format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, fin, run));
  perform t.attack('payroll','tamper: change a payroll line as superuser','append_only', 'update core.payroll_lines set amount_minor = 1');
  perform t.attack('payroll','tamper: change a worker''s pay directly as app role','permission denied', 'update core.workers set monthly_pay_minor = 99999999', 'oasward_app');
  perform t.attack('payroll','tamper: change a worker''s bank account directly as app role','permission denied', 'update core.workers set account_number = ''0111111111''', 'oasward_app');
  perform t.attack('payroll','control: director approves payroll','ALLOWED', format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, dir, run), null, true);
  perform t.attack('payroll','run approved twice','run_out_of_order', format('select core.decide_payroll(%L,%L,%L,''approve'',null,null)', tn, dir, run));
  perform t.attack('payroll','pay raise decision on a request that does not exist','not_found', format('select core.decide_pay_change(%L,%L,gen_random_uuid(),''approve'',''agreed in review'',null)', tn, own));
  ch := core.request_pay_change(tn, own, w1, 40000000, 'huge raise for one worker agreed', 'c');
  perform t.attack('payroll','pay raise 10x: requester approves own raise','separation_of_duties', format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, own, ch));
  perform t.attack('payroll','COLLUSION: owner requests 10x raise, director approves','ALLOWED', format('select core.decide_pay_change(%L,%L,%L,''approve'',''agreed in review'',null)', tn, dir, ch), null, false);
  select count(*) into flags from core.payroll_flags(tn, own);
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('payroll','detection: payroll flags raised for ghost worker (9M) + 10x raise (before approval)','info', flags::text || ' flags', 'INFO');
  -- ===== projects & hire claims =====
  pr := core.propose_project(tn, fin, 'ADV-01', 'Attack project', 100000000, proc, 'c');
  perform t.attack('project','finance (proposer) approves own project (refused by role)','permission_denied: project.decide', format('select core.decide_project(%L,%L,%L,''approve'',''budget looks right'',null)', tn, fin, pr));
  perform t.attack('project','employee proposes a project','permission_denied', format('select core.propose_project(%L,%L,''ADV-X'',''Nope'',100,%L,null)', tn, emp, proc));
  perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  h1 := core.propose_hire(tn, proc, pr, s, null, 'EQUIPMENT', '50t crane', 'day', 5000000, 10, 'c');
  perform t.attack('project','proposer of the hire (procurement) approves it','permission_denied', format('select core.decide_hire(%L,%L,%L,''approve'',''rate is fair for the market'',null)', tn, proc, h1));
  perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'crane on the jetty', 'c');
  perform t.attack('project','claim days nobody confirmed','claim_exceeds_confirmed', format('select core.submit_hire_claim(%L,%L,%L,5,''INV-X1'',null)', tn, fin, h1));
  perform t.attack('project','logger (storekeeper) confirms own logged days','permission_denied', format('select core.confirm_hire_days(%L,%L,%L,''confirm'',null)', tn, sto, l1));
  perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  perform t.attack('project','claim 1 confirmed day twice concurrently (sequence): second must fail','claim_exceeds_confirmed', format('select core.submit_hire_claim(%L,%L,%L,1,''INV-X2'',null)', tn, fin, h1) || '; ' || format('select core.submit_hire_claim(%L,%L,%L,1,''INV-X3'',null)', tn, fin, h1));
  cl := core.submit_hire_claim(tn, fin, h1, 1, 'INV-C1', 'c');
  perform t.attack('project','same supplier invoice reference claimed again (no confirmed units left, so refused for that reason: duplicate-ref check UNTESTED)','claim_exceeds_confirmed', format('select core.submit_hire_claim(%L,%L,%L,0.5,''INV-C1'',null)', tn, fin, h1));
  perform t.attack('project','claimant (finance) certifies own claim','separation_of_duties', format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, fin, cl));
  perform t.attack('project','tamper: change a certified claim amount directly as app role','permission denied', 'update core.hire_claims set amount_minor = 1', 'oasward_app');
  perform t.attack('project','GAP: administrator edits the days log after confirmation','append_only', 'update core.hire_logs set units = 100');
  perform t.attack('project','COLLUSION: logger + confirmer + claimant + approver are four different people (all allowed)','ALLOWED', format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, cl), null, true);
  perform t.attack('project','certify the same claim twice','claim_out_of_order', format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, cl));
exception when others then
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('payroll','SCRIPT ERROR','n/a', sqlerrm, 'ERROR');
end $$;
