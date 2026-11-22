-- Test 30: phases inside a project, tagged costs, and the project manager's own view.
begin;
do $$
declare a jsonb := t.company('Yard'); tn uuid; own uuid; fin uuid; proc uuid; aud uuid; dir uuid; emp uuid; pr uuid; pr2 uuid; pr3 uuid;
  f1 uuid; f2 uuid; f3 uuid; k1 bigint; k2 bigint; k3 bigint; k4 bigint; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid; emp := (a->>'employee')::uuid;
  perform core.use_tenant(tn);
  -- the employee is the project manager
  pr := core.propose_project(tn, fin, 'FS-01', 'Flowline spools', 1000000000, emp, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(tn, fin, 'OT-02', 'Other job', 1000000000, proc, 'c'); perform core.decide_project(tn, own, pr2, 'approve', 'budget looks right', 'c');
  pr3 := core.propose_project(tn, fin, 'NW-03', 'Not yet approved', 1000000000, emp, 'c');
  set local session_replication_role = replica;
  insert into core.project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values
    (tn, pr, 'payment', gen_random_uuid(), 300000000, fin), (tn, pr, 'payment', gen_random_uuid(), 200000000, fin), (tn, pr, 'payment', gen_random_uuid(), 100000000, emp), (tn, pr2, 'payment', gen_random_uuid(), 100000000, fin);
  set local session_replication_role = origin;
  select id into k1 from core.project_costs where project_id = pr and amount_minor = 300000000;
  select id into k2 from core.project_costs where project_id = pr and amount_minor = 200000000;
  select id into k3 from core.project_costs where project_id = pr and amount_minor = 100000000;
  select id into k4 from core.project_costs where project_id = pr2;

  -- proposing a phase: the manager or a proposer, an active project, inside the budget
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',100000000,null)', tn, aud, pr), 'permission_denied');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',100000000,null)', tn, emp, gen_random_uuid()), 'project_not_found');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',100000000,null)', tn, emp, pr3), 'project_not_active');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',0,null)', tn, emp, pr), 'amount_invalid');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',1000000001,null)', tn, emp, pr), 'phases_exceed_budget');
  f1 := core.propose_phase(tn, emp, pr, 'FAB', 'Fabrication', 500000000, 'c');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''fab'',''Again'',100000000,null)', tn, emp, pr), 'code_used');
  perform t.expect_error(format('select core.propose_phase(%L,%L,%L,''ENG'',''Engineering'',500000001,null)', tn, emp, pr), 'phases_exceed_budget');
  f2 := core.propose_phase(tn, fin, pr, 'ENG', 'Engineering', 500000000, 'c');   -- a proposer who is not the manager may also propose

  -- deciding
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''phase budget is fair'',null)', tn, emp, f1), 'permission_denied');
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''phase budget is fair'',null)', tn, own, gen_random_uuid()), 'phase_not_found');
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''short'',null)', tn, own, f1), 'reason_required');
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''maybe'',''phase budget is fair'',null)', tn, own, f1), 'bad_decision');
  perform core.decide_phase(tn, own, f1, 'approve', 'phase budget is fair', 'c');
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''phase budget is fair'',null)', tn, own, f1), 'phase_out_of_order');
  perform core.decide_phase(tn, dir, f2, 'reject', 'engineering is inside fabrication', 'c');
  perform t.eq(core.propose_phase(tn, own, pr, 'INS', 'Installation', 500000000, 'c') is not null, true, 'a rejected phase frees its budget');
  f3 := (select id from core.project_phases where code = 'INS');
  perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''phase budget is fair'',null)', tn, own, f3), 'separation_of_duties');   -- the proposer cannot approve
  -- the manager cannot approve a phase even with decision rights: make the manager the proposer's seat check through a second project owned by the owner as manager
  perform core.decide_phase(tn, dir, f3, 'approve', 'installation budget is fair', 'c');

  -- the project manager cannot approve a phase even when his seat may decide: the owner manages a project here
  declare pr4 uuid; f4 uuid; begin
    pr4 := core.propose_project(tn, fin, 'OM-04', 'Owner managed', 1000000000, own, 'c'); perform core.decide_project(tn, dir, pr4, 'approve', 'budget looks right', 'c');
    f4 := core.propose_phase(tn, fin, pr4, 'FAB', 'Fabrication', 100000000, 'c');
    perform t.expect_error(format('select core.decide_phase(%L,%L,%L,''approve'',''phase budget is fair'',null)', tn, own, f4), 'separation_of_duties');
  end;

  -- tagging costs
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,0,%L,null)', tn, emp, f1), 'cost_not_found');
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, aud, k1, f1), 'permission_denied');
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, fin, k1, f1), 'separation_of_duties');   -- finance charged it
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, emp, k3, f1), 'separation_of_duties');   -- the manager charged k3
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, emp, k1, gen_random_uuid()), 'phase_not_found');
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, emp, k1, f2), 'phase_not_approved');
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, own, k4, f1), 'wrong_project');
  perform core.tag_cost_phase(tn, emp, k1, f1, 'c');
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, emp, k1, f3), 'already_tagged');
  perform core.tag_cost_phase(tn, emp, k2, f1, 'c');   -- 300m + 200m = the whole 500m phase
  perform t.expect_error(format('select core.tag_cost_phase(%L,%L,%L,%L,null)', tn, own, k3, f1), 'phase_over_budget');
  perform core.tag_cost_phase(tn, own, k3, f3, 'c');   -- the owner may phase a cost the manager charged
  perform t.expect_error('update core.cost_phase_tags set phase_id = phase_id', 'not allowed');

  -- the manager's own view
  select count(*)::int into n from core.my_projects(tn, emp);
  perform t.eq(n, 2, 'the manager sees the two projects he manages');
  select count(*)::int into n from core.my_projects(tn, fin);
  perform t.eq(n, 0, 'finance manages none');
  perform t.eq((select spent_minor from core.my_projects(tn, emp) where code = 'FS-01'), 600000000::bigint, 'with what was spent');
  perform t.expect_error(format('select * from core.my_projects(%L,%L)', tn, gen_random_uuid()), 'permission_denied');
end $$;
rollback;
