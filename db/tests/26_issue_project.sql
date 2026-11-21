-- Test 26: naming the project stock is for.
begin;
do $$
declare a jsonb := t.company('Papa'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid; it uuid := gen_random_uuid(); i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); pr uuid; pr2 uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid; aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Cement', 'bag', sto);
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by) values (i1, tn, it, 10, 'foundation pour', 'REQUESTED', proc), (i2, tn, it, 5, 'wall repair', 'APPROVED', proc);
  set local session_replication_role = origin;
  pr := core.propose_project(tn, fin, 'RD-01', 'Road depot', 97000000, proc, 'c');
  pr2 := core.propose_project(tn, fin, 'OF-02', 'Office', 97000000, proc, 'c');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, proc, i1, pr), 'project_not_active');
  perform core.decide_project(tn, dir, pr, 'approve', 'budget looks right', 'c');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, aud, i1, pr), 'permission_denied');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, sto, i1, pr), 'not_your_request');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, proc, gen_random_uuid(), pr), 'issue_not_found');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, proc, i1, gen_random_uuid()), 'project_not_found');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, proc, i2, pr), 'issue_out_of_order');
  perform core.tag_issue_project(tn, proc, i1, pr, 'c');
  perform t.eq((select project_id from core.stock_issues where id = i1), pr, 'project named');
  perform t.expect_error(format('select core.tag_issue_project(%L,%L,%L,%L,null)', tn, proc, i1, pr), 'already_tagged');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
