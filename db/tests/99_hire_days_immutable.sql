-- Test 99: confirmed hire days cannot be edited silently; corrections need three people and the owner (migration 080).
begin;
do $$
declare a jsonb := t.company('HireImm'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  pr uuid; s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); h1 uuid; l1 bigint; l2 bigint; c1 uuid; c2 uuid; cl uuid; n int; u numeric;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'HI-01', 'Hire immutability', 900000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Delta Cranes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 50000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 1000000, 10, 'c'); perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 5, 1, 'one day on the jetty', 'c');
  l2 := core.log_hire_days(tn, sto, h1, current_date - 4, 1, 'another day on the jetty', 'c');
  -- a day that is only logged cannot be edited either
  perform t.expect_error(format('update core.hire_logs set units = 9 where id = %s', l1), 'hire_log_immutable');
  perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  perform core.confirm_hire_days(tn, aud, l2, 'confirm', 'c');
  perform t.eq((select state from core.hire_logs where id = l1), 'CONFIRMED', 'the normal confirmation still works');
  -- direct attempts
  perform t.expect_error(format('update core.hire_logs set units = 1 where id = %s', l1), 'hire_log_immutable');
  perform t.expect_error(format('update core.hire_logs set state = ''LOGGED'' where id = %s', l1), 'hire_log_immutable');
  perform t.expect_error(format('update core.hire_logs set work_date = current_date where id = %s', l1), 'hire_log_immutable');
  perform t.expect_error(format('update core.hire_logs set confirmed_by = %L where id = %s', own, l1), 'hire_log_immutable');
  perform t.expect_error(format('delete from core.hire_logs where id = %s', l1), 'hire_log_append_only');
  perform t.expect_error('truncate core.hire_logs', 'cannot truncate a table');
  set local role oasward_app;
  perform t.expect_error(format('update core.hire_logs set units = 1 where id = %s', l1), 'permission denied');
  perform t.expect_error('insert into core.hire_log_corrections (tenant_id, log_id, old_units, new_units, reason, requested_by, state) values (gen_random_uuid(), 1, 1, 2, ''long enough reason'', gen_random_uuid(), ''APPLIED'')', 'permission denied');
  reset role;
  perform t.eq((select units from core.hire_logs where id = l1), 1.0::numeric, 'nothing changed');
  -- the workflow: requests
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,0.5,''the site sheet says half a day only'',null)', tn, emp, l1), 'permission_denied');
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,1,''the site sheet says half a day only'',null)', tn, fin, l1), 'units_invalid');
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,0,''the site sheet says one day only'',null)', tn, fin, l1), 'units_invalid');
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,0.5,''short'',null)', tn, fin, l1), 'reason_required');
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,0.5,''the site sheet says half a day only'',null)', tn, sto, l1), 'permission_denied');
  c1 := core.request_hire_day_correction(tn, fin, l1, 0.5, 'the site sheet says half a day only', 'c');
  perform t.expect_error(format('select core.request_hire_day_correction(%L,%L,%s,0.7,''a second open request must fail'',null)', tn, dir, l1), 'one_open_hire_correction');
  -- verification needs a fourth person
  perform t.expect_error(format('select core.verify_hire_day_correction(%L,%L,%L,''verify'',null)', tn, fin, c1), 'separation_of_duties');
  perform t.expect_error(format('select core.verify_hire_day_correction(%L,%L,%L,''verify'',null)', tn, aud, c1), 'separation_of_duties');
  perform t.expect_error(format('select core.verify_hire_day_correction(%L,%L,%L,''verify'',null)', tn, emp, c1), 'permission_denied');
  perform t.expect_error(format('select core.decide_hire_day_correction(%L,%L,%L,''apply'',''the owner decides this one'',null)', tn, own, c1), 'correction_out_of_order');
  perform core.verify_hire_day_correction(tn, dir, c1, 'verify', 'c');
  -- only the owner applies
  perform t.expect_error(format('select core.decide_hire_day_correction(%L,%L,%L,''apply'',''the owner decides this one'',null)', tn, dir, c1), 'owner_authority_required');
  perform t.expect_error(format('select core.decide_hire_day_correction(%L,%L,%L,''apply'',''the owner decides this one'',null)', tn, fin, c1), 'owner_authority_required');
  perform t.expect_error(format('select core.decide_hire_day_correction(%L,%L,%L,''apply'',''short'',null)', tn, own, c1), 'reason_required');
  perform t.eq((select units from core.hire_logs where id = l1), 1.0::numeric, 'still unchanged before the owner decides');
  perform core.decide_hire_day_correction(tn, own, c1, 'apply', 'the site sheet and the gate log agree: half a day', 'c');
  perform t.eq((select units from core.hire_logs where id = l1), 0.5::numeric, 'the owner correction applied');
  perform t.eq((select state from core.hire_log_corrections where id = c1), 'APPLIED', 'correction is closed');
  -- before and after are recorded twice over
  perform t.eq((select count(*) from core.hire_log_history where log_id = l1 and (before_row->>'units')::numeric = 1 and (after_row->>'units')::numeric = 0.5)::int, 1, 'history holds before and after');
  perform t.eq((select count(*) from core.audit_events where action = 'hire.correction_applyd' and (payload->>'before_units')::numeric = 1 and (payload->>'after_units')::numeric = 0.5)::int, 1, 'audit chain holds before and after');
  perform t.expect_error('update core.hire_log_history set db_user = ''x''', 'hire_history_append_only');
  perform t.expect_error('delete from core.hire_log_history', 'hire_history_append_only');
  perform t.expect_error('delete from core.hire_log_corrections', 'hire_history_append_only');
  -- payment recalculation: a correction that leaves fewer confirmed units than the units already claimed is refused
  cl := core.submit_hire_claim(tn, fin, h1, 1.5, 'INV-HI-1', 'c');
  c2 := core.request_hire_day_correction(tn, fin, l2, 0.5, 'the site sheet says half a day', 'c');
  perform core.verify_hire_day_correction(tn, dir, c2, 'verify', 'c');
  perform t.expect_error(format('select core.decide_hire_day_correction(%L,%L,%L,''apply'',''the owner decides this one'',null)', tn, own, c2), 'claims_exceed_corrected_days');
  perform core.decide_hire_day_correction(tn, own, c2, 'reject', 'claims already made on those days', 'c');
  perform t.eq((select units from core.hire_logs where id = l2), 1.0::numeric, 'a rejected correction changes nothing');
    -- documented limit: an administrator who sets the switch by hand is not stopped, but the change is recorded in the history with the database user
  perform set_config('core.hire_correction', 'on', true);
  update core.hire_logs set units = 3 where id = l2;
  perform set_config('core.hire_correction', 'off', true);
  perform t.eq((select count(*) from core.hire_log_history where log_id = l2 and (after_row->>'units')::numeric = 3)::int, 1, 'an administrator bypass leaves a history row (visible, not prevented)');
  -- the audit chain still verifies
  perform t.ok(core.verify_audit_chain(tn) is null, 'audit chain intact');
end $$;
rollback;
select 'ok 99_hire_days_immutable' as result;
