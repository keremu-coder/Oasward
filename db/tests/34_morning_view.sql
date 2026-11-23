-- Test 34: the owner's morning view.
begin;
do $$
declare a jsonb := t.company('Morning'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  pr uuid; pr2 uuid; pr3 uuid; s1 uuid := gen_random_uuid(); v jsonb; w jsonb; h uuid; cs uuid := gen_random_uuid(); k text; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  perform t.expect_error(format('select core.morning_view(%L,%L)', tn, emp), 'permission_denied');
  perform t.expect_error(format('select core.morning_view(%L,%L)', tn, sto), 'permission_denied');
  perform t.expect_error(format('select core.morning_view(%L,%L)', tn, proc), 'permission_denied');

  -- an empty company: nothing waiting, nothing out
  v := core.morning_view(tn, own);
  perform t.eq((v->>'out_today_minor')::bigint, 0::bigint, 'nothing out yet');
  perform t.eq(jsonb_array_length(v->'waiting'), 0, 'nothing waiting yet');
  perform t.eq(jsonb_array_length(v->'projects'), 0, 'no active projects yet');

  -- projects: 90% used, 40% used, and one only proposed
  pr := core.propose_project(tn, fin, 'AA-01', 'Nearly spent', 1000000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(tn, fin, 'BB-02', 'Half done', 1000000000, proc, 'c'); perform core.decide_project(tn, own, pr2, 'approve', 'budget looks right', 'c');
  pr3 := core.propose_project(tn, fin, 'CC-03', 'Not yet approved', 1000000000, proc, 'c');
  set local session_replication_role = replica;
  insert into core.project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (tn, pr, 'payment', gen_random_uuid(), 900000000, fin), (tn, pr2, 'payment', gen_random_uuid(), 300000000, fin);
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Delta Cranes', 'verified', proc);
  set local session_replication_role = origin;
  -- an active hire holds back its ceiling: BB-02 goes from 30% to 40% + 10% = 40%
  h := core.propose_hire(tn, proc, pr2, s1, null, 'EQUIPMENT', '50t crane', 'day', 10000000, 10, 'c');   -- 100,000,000 = 10% of 1,000,000,000
  v := core.morning_view(tn, dir);
  perform t.eq(v->'projects'->0->>'code', 'AA-01', 'the project closest to its budget comes first');
  perform t.eq((v->'projects'->0->>'used_pct')::int, 90, '900 of 1000 is 90 percent');
  perform t.eq((v->'projects'->1->>'used_pct')::int, 30, 'a proposed hire holds nothing back yet');
  perform core.decide_hire(tn, dir, h, 'approve', 'rate is fair for the market', 'c');
  v := core.morning_view(tn, dir);
  perform t.eq((v->'projects'->1->>'used_pct')::int, 40, 'an active hire holds back its ceiling');
  perform t.eq((v->'projects'->1->>'held_back')::bigint, 100000000::bigint, 'the held-back amount is shown');
  perform t.eq(jsonb_array_length(v->'projects'), 2, 'only active projects are listed');

  -- waiting for a decision
  w := v->'waiting';
  perform t.ok(w @> '[{"kind": "projects_to_approve", "count": 1}]'::jsonb, 'the proposed project waits');
  perform t.ok(not (w @> '[{"kind": "hires_to_approve"}]'::jsonb), 'a decided hire no longer waits');
  perform core.log_hire_days(tn, sto, h, current_date - 1, 1, 'worked', 'c');
  set local session_replication_role = replica;
  insert into core.crew_sheets (id, tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by, created_at) values (cs, tn, pr2, current_date - 1, 3, 3000000, 'SUBMITTED', sto, now() - interval '3 days');
  set local session_replication_role = origin;
  set local session_replication_role = replica;
  insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (tn, pr2, current_date - 2, 3, 3000000, 'APPROVED', sto);
  set local session_replication_role = origin;
  v := core.morning_view(tn, own);
  w := v->'waiting';
  perform t.ok(w @> '[{"kind": "hire_days_to_confirm", "count": 1}]'::jsonb, 'logged days wait for confirmation');
  perform t.ok(w @> '[{"kind": "crew_sheets_to_approve", "count": 1, "oldest_days": 3}]'::jsonb, 'a crew sheet waits, and how long it has waited is shown');
  perform t.eq(jsonb_array_length(w), 3, 'three kinds waiting');

  -- money out today, in naira, Lagos day; foreign payments are counted, not added
  set local session_replication_role = replica;
  insert into core.payments (tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, instructed_at) values
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 30000000, 'NGN', 'CONFIRMED', proc, now()),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 20000000, 'NGN', 'INSTRUCTED', proc, now()),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 99000000, 'NGN', 'CONFIRMED', proc, now() - interval '2 days'),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 5000000, 'USD', 'CONFIRMED', proc, now()),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 70000000, 'NGN', 'APPROVED', proc, null),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 40000000, 'USD', 'APPROVED', proc, null),
    (tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 10000000, 'NGN', 'PENDING_APPROVAL', proc, null);
  set local session_replication_role = origin;
  v := core.morning_view(tn, fin);
  perform t.eq((v->>'out_today_minor')::bigint, 50000000::bigint, 'only naira instructed today counts');
  perform t.eq((v->>'out_today_count')::int, 2, 'two naira payments left today');
  perform t.eq((v->>'foreign_out_today')::int, 1, 'a foreign payment is counted apart');
  perform t.eq((v->>'approved_not_sent_minor')::bigint, 70000000::bigint, 'approved but not sent');
  perform t.ok(v->'waiting' @> '[{"kind": "payments_to_approve", "count": 1}]'::jsonb, 'a payment waits for approval');

  -- only the eight nearest the limit are listed, and the nearest is never the one dropped
  for k in select generate_series(1, 8)::text loop
    perform core.decide_project(tn, own, core.propose_project(tn, fin, 'ZZ-' || k, 'Filler ' || k, 1000000000, proc, 'c'), 'approve', 'budget looks right', 'c');
  end loop;
  w := core.morning_view(tn, own);
  perform t.eq(jsonb_array_length(w->'projects'), 8, 'a list of eight at most');
  perform t.eq(w->'projects'->0->>'code', 'AA-01', 'the nearest project is still listed first');

  -- findings are for seats that may read the audit
  perform t.ok(v->'findings' = 'null'::jsonb, 'finance cannot read the audit, so no findings are shown');
  v := core.morning_view(tn, own);
  perform t.ok(v->'findings' is not null and v->'findings' <> 'null'::jsonb, 'the owner sees the findings summary');
  perform t.eq(core.morning_view(tn, aud)->'findings'->>'high', v->'findings'->>'high', 'the auditor sees the same count');
  n := (v->'findings'->>'medium')::int;
  set local session_replication_role = replica;
  insert into core.assets (tenant_id, tag, description, cost_minor, location, custodian, state, created_by) values (tn, 'AS-1', 'Welding set', 200000000, 'Yard', sto, 'IN_USE', sto);
  set local session_replication_role = origin;
  perform t.eq((core.morning_view(tn, own)->'findings'->>'medium')::int, n + 1, 'a new finding shows in the count');
end $$;
rollback;
