-- Test 32: casual and daily-paid labour, the crew sheet.
begin;
do $$
declare a jsonb := t.company('Crew'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  pr uuid; pr2 uuid; c1 uuid; c2 uuid; c3 uuid; c4 uuid; ev uuid; ev2 uuid; ev3 uuid; ev4 uuid; sh uuid; sh2 uuid; sh3 uuid; sup uuid; n int; i int; lines jsonb;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'CR-01', 'Crew job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(tn, fin, 'CR-02', 'Not yet approved', 100000000, proc, 'c');

  -- proposing
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Sule Musa'',''Welder'',1500000,''Zenith'',''1111111111'',null)', tn, emp), 'permission_denied');
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Sule Musa'',''Welder'',0,''Zenith'',''1111111111'',null)', tn, fin), 'amount_invalid');
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Sule Musa'',''Welder'',1500000,''Zenith'',''123'',null)', tn, fin), 'casual_workers_account_number_check');
  perform core.propose_worker(tn, fin, 'Monthly Mary', 'Clerk', 4000000, 'Zenith', '2222222222', 'c');
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Ghost Twin'',''Welder'',1500000,''Zenith'',''2222222222'',null)', tn, fin), 'account_shared');
  sup := gen_random_uuid();
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (sup, tn, 'Hilltop Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by) values (tn, sup, 'GTB', '3333333333', 'Hilltop Ltd', 'verified', proc);
  set local session_replication_role = origin;
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Ghost Twin'',''Welder'',1500000,''Zenith'',''3333333333'',null)', tn, fin), 'account_belongs_to_supplier');
  c1 := core.propose_casual_worker(tn, fin, 'Sule Musa', 'Welder', 1500000, 'Zenith', '1111111111', 'c');
  perform t.expect_error(format('select core.propose_casual_worker(%L,%L,''Twin Sule'',''Welder'',1500000,''Zenith'',''1111111111'',null)', tn, fin), 'account_shared');
  c2 := core.propose_casual_worker(tn, fin, 'Tonye Brown', 'Rigger', 1000000, 'Access', '4444444444', 'c');
  c3 := core.propose_casual_worker(tn, fin, 'Peter Ade', 'Labourer', 800000, 'UBA', '5555555555', 'c');

  -- not payable until confirmed in person
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1))), 'worker_not_payable');

  -- confirming
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c1, gen_random_uuid()), 'worker_evidence_required');
  ev := core.submit_evidence(tn, sto, null, 'casual_worker', c1::text, 'inspection', 'met Sule at the yard', 's3://e/c1', sha256('c1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c1, ev), 'worker_evidence_required');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, emp, c1, ev), 'permission_denied');
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c2, ev), 'worker_evidence_required');   -- evidence is about someone else
  ev3 := core.submit_evidence(tn, dir, null, 'casual_worker', c2::text, 'inspection', 'director met Tonye', 's3://e/c2b', sha256('c2b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev3, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev3, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev3, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c2, ev3), 'separation_of_duties');   -- evidence supplier
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, fin, c1, ev), 'permission_denied');
  perform core.verify_casual_worker(tn, dir, c1, ev, 'c');
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c1, ev), 'worker_evidence_old');
  ev2 := core.submit_evidence(tn, sto, null, 'casual_worker', c2::text, 'inspection', 'met Tonye', 's3://e/c2', sha256('c2'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  perform core.verify_casual_worker(tn, aud, c2, ev2, 'c');
  perform t.eq((select state from core.casual_workers where id = c1), 'VERIFIED', 'confirmed worker is payable');

  -- submitting a sheet
  lines := jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1), jsonb_build_object('worker', c2, 'days', 0.5));
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, aud, pr, lines), 'permission_denied');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, gen_random_uuid(), lines), 'project_not_found');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr2, lines), 'project_not_active');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date + 1,%L::jsonb,null)', tn, sto, pr, lines), 'date_out_of_range');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date - 15,%L::jsonb,null)', tn, sto, pr, lines), 'date_out_of_range');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,''[]''::jsonb,null)', tn, sto, pr), 'lines_invalid');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 2))), 'days_invalid');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', gen_random_uuid(), 'days', 1))), 'worker_not_found');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1), jsonb_build_object('worker', c1, 'days', 0.5))), 'worker_twice');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', c3, 'days', 1))), 'worker_not_payable');
  perform t.eq((select count(*)::int from core.crew_sheets), 0, 'failed submissions leave nothing behind');
  sh := core.submit_crew_sheet(tn, sto, pr, current_date, lines, 'c');
  perform t.eq((select total_minor from core.crew_sheets where id = sh), 2000000::bigint, 'one full day at 1,500,000 and a half day at 1,000,000');
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date,%L::jsonb,null)', tn, emp, pr, jsonb_build_array(jsonb_build_object('worker', c2, 'days', 1))), 'worker_already_on_a_sheet');

  update core.casual_workers set verified_at = now() - interval '91 days' where id = c3;
  update core.casual_workers set state = 'VERIFIED' where id = c3;
  perform t.expect_error(format('select core.submit_crew_sheet(%L,%L,%L,current_date - 2,%L::jsonb,null)', tn, sto, pr, jsonb_build_array(jsonb_build_object('worker', c3, 'days', 1))), 'worker_not_payable');
  update core.casual_workers set state = 'PROPOSED', verified_at = null where id = c3;

  -- deciding
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, sto, sh), 'permission_denied');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, gen_random_uuid()), 'sheet_not_found');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''short'',null)', tn, fin, sh), 'reason_required');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''maybe'',''crew was on site all day'',null)', tn, fin, sh), 'bad_decision');
  sh3 := core.submit_crew_sheet(tn, own, pr, current_date - 1, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 1)), 'c');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, own, sh3), 'separation_of_duties');
  -- the confirmation lapses before approval
  update core.casual_workers set verified_at = now() - interval '91 days' where id = c2;
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh), 'worker_not_payable');
  update core.casual_workers set verified_at = now() where id = c2;
  perform core.decide_crew_sheet(tn, fin, sh, 'approve', 'crew was on site all day', 'c');
  perform t.eq(core.project_spent(tn, pr), 2000000::bigint, 'approval charges the project once');
  perform t.eq((select count(*)::int from core.project_costs where source = 'casual' and source_id = sh), 1, 'one cost row');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh), 'sheet_out_of_order');
  perform t.eq((select count(*)::int from core.crew_lines where sheet_id = sh and state = 'APPROVED'), 2, 'lines follow the sheet');
  -- rejecting frees the day
  perform core.decide_crew_sheet(tn, fin, sh3, 'reject', 'he was not on site that day', 'c');
  perform t.eq(core.project_spent(tn, pr), 2000000::bigint, 'a rejected sheet costs nothing');
  sh2 := core.submit_crew_sheet(tn, sto, pr, current_date - 1, jsonb_build_array(jsonb_build_object('worker', c1, 'days', 0.5)), 'c');
  perform t.ok(sh2 is not null, 'a rejected day can be submitted again');

  -- the project budget is a ceiling
  update core.projects set budget_minor = 2500000 where id = pr;
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh2), 'over_budget');
  update core.projects set budget_minor = 100000000 where id = pr;
  update core.projects set state = 'CLOSED' where id = pr;
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh2), 'project_not_active');
  update core.projects set state = 'ACTIVE' where id = pr;

  -- ending
  perform t.expect_error(format('select core.end_casual_worker(%L,%L,%L,null)', tn, emp, c1), 'permission_denied');
  perform core.end_casual_worker(tn, fin, c1, 'c');
  perform t.expect_error(format('select core.end_casual_worker(%L,%L,%L,null)', tn, fin, c1), 'worker_left');
  perform t.expect_error(format('select core.decide_crew_sheet(%L,%L,%L,''approve'',''crew was on site all day'',null)', tn, fin, sh2), 'worker_not_payable');
  perform t.expect_error(format('select core.verify_casual_worker(%L,%L,%L,%L,null)', tn, dir, c1, ev), 'worker_left');

  -- findings: a casual account that matches staff, and a sheet far above the usual
  set local session_replication_role = replica;
  insert into core.casual_workers (tenant_id, name, trade, daily_rate_minor, bank_name, account_number, proposed_by) values (tn, 'Mary Twin', 'Clerk', 500000, 'Zenith', '2222222222', fin);
  set local session_replication_role = origin;
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'casual_account_matches'), 1, 'casual account matching a monthly worker is flagged');
  for i in 1..4 loop
    set local session_replication_role = replica;
    insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (tn, pr, current_date - 20 - i, 3, 3000000, 'APPROVED', sto);
    set local session_replication_role = origin;
  end loop;
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'casual_sheet_spike'), 0, 'normal sheets raise nothing');
  set local session_replication_role = replica;
  insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (tn, pr, current_date - 10, 9, 9000000, 'SUBMITTED', sto);
  set local session_replication_role = origin;
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'casual_sheet_spike'), 1, 'a sheet far above the usual is flagged');
end $$;
rollback;
