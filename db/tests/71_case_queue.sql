-- Test 71: cases come from somewhere, are assigned and dated by an owner/director, and an overdue or unassigned case shows in the queue.
begin;
do $$
declare a jsonb := t.company('CaseQ'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; emp uuid := (a->>'employee')::uuid;
  c1 uuid; c2 uuid; c3 uuid; q record;
begin
  perform core.use_tenant(tn);
  c1 := core.open_case_from(tn, aud, 'tip', 'tip-2026-12-01', 'high', 'tip_followup', 'tip', gen_random_uuid(), 'Tip about fuel at the depot', 'check the fuel log against trips', 'c');
  perform t.eq((select source from core.cases where id = c1), 'tip', 'the case remembers it came from a tip');
  perform t.eq((select priority from core.cases where id = c1), 'high', 'and its priority');
  c2 := core.open_case_from(tn, aud, 'finding', null, 'normal', 'driver_repeated_short', 'driver', gen_random_uuid(), 'Driver short twice on stock trips', 'compare both waybills', 'c');
  perform t.ok(c2 is not null, 'a finding about a driver can now be opened as a case');
  perform t.expect_error(format('select core.open_case_from(%L,%L,''gossip'',null,''normal'',''x_rule'',''tip'',%L,''A title here'',''a note here'',null)', tn, aud, gen_random_uuid()), 'bad_source');
  perform t.expect_error(format('select core.open_case_from(%L,%L,''manual'',null,''urgent'',''x_rule'',''tip'',%L,''A title here'',''a note here'',null)', tn, aud, gen_random_uuid()), 'bad_priority');

  -- assigning
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date + 5,null)', tn, aud, c1, dir), 'permission_denied');
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date + 5,null)', tn, own, c1, emp), 'assignee_not_allowed');
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date - 1,null)', tn, own, c1, dir), 'due_date_invalid');
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date + 200,null)', tn, own, c1, dir), 'due_date_invalid');
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date + 5,null)', tn, own, gen_random_uuid(), dir), 'case_not_found');
  perform core.assign_case(tn, own, c1, dir, current_date + 5, 'c');
  perform t.eq((select assigned_to from core.cases where id = c1), dir, 'assigned');

  -- the queue
  perform t.expect_error(format('select * from core.case_queue(%L,%L)', tn, emp), 'permission_denied');
  perform t.eq((select count(*)::int from core.case_queue(tn, aud)), 2, 'both open cases are queued');
  perform t.eq((select overdue from core.case_queue(tn, aud) where case_id = c1), false, 'not yet due');
  -- make c2 old and unassigned, and c1 overdue
  set local session_replication_role = replica;
  update core.cases set opened_at = now() - interval '5 days' where id = c2;
  update core.cases set due_on = current_date - 1 where id = c1;
  set local session_replication_role = origin;
  perform t.eq((select overdue from core.case_queue(tn, aud) where case_id = c1), true, 'a past due date shows as overdue');
  perform t.eq((select unassigned_too_long from core.case_queue(tn, aud) where case_id = c2), true, 'nobody after three days is called out');
  perform t.eq((select case_id from core.case_queue(tn, aud) limit 1), c1, 'overdue comes first');

  -- a closed case cannot be assigned
  perform core.add_case_note(tn, aud, c2, 'compared the two waybills', null, 'c'); perform core.add_case_note(tn, dir, c2, 'second look at the seals', null, 'c');
  perform core.close_case(tn, own, c2, 'explained', 'the driver had a documented breakdown', 'c');
  perform t.expect_error(format('select core.assign_case(%L,%L,%L,%L,current_date + 5,null)', tn, own, c2, dir), 'case_closed');
end $$;
rollback;
