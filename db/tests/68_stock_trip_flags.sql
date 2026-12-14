-- Test 68: stock-trip reconciliation questions.
begin;
do $$
declare a jsonb := t.company('TripFlags'); tn uuid; own uuid; emp uuid; fin uuid; d1 uuid; d2 uuid;
  it uuid := gen_random_uuid(); n int; ast uuid := gen_random_uuid();
  iss uuid[] := array(select gen_random_uuid() from generate_series(1,6));
  tr uuid[] := array(select gen_random_uuid() from generate_series(1,6));
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; emp := (a->>'employee')::uuid; fin := (a->>'finance')::uuid; d1 := (a->>'storekeeper')::uuid; d2 := (a->>'procurement')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Rebar 16mm', 'bar', fin);
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by, issued_by)
    select iss[g], tn, it, 100, 'steel for the jetty', 'ISSUED', emp, fin from generate_series(1,6) g;
  -- 1 surplus, 2 unstarted >24h, 3 overdue >48h, 4 and 5 short with the same driver, 6 delivered exact (no flag)
  insert into core.trips (id, tenant_id, asset_id, driver, origin, destination, cargo, planned_qty, state, planned_by, loaded_by, loaded_qty, seal, started_at, received_by, received_qty, seal_intact, stock_issue_id, created_at) values
    (tr[1], tn, ast, d1, 'Yard', 'Site A', 'Rebar', 100, 'DELIVERED', fin, fin, 100, 'S1', now() - interval '3 days', own, 110, true, iss[1], now() - interval '4 days'),
    (tr[2], tn, gen_random_uuid(), d1, 'Yard', 'Site B', 'Rebar', 100, 'LOADED', fin, fin, 100, 'S2', null, null, null, null, iss[2], now() - interval '2 days'),
    (tr[3], tn, gen_random_uuid(), d2, 'Yard', 'Site C', 'Rebar', 100, 'IN_TRANSIT', fin, fin, 100, 'S3', now() - interval '3 days', null, null, null, iss[3], now() - interval '4 days'),
    (tr[4], tn, gen_random_uuid(), d2, 'Yard', 'Site D', 'Rebar', 100, 'DELIVERED', fin, fin, 100, 'S4', now() - interval '20 days', own, 90, true, iss[4], now() - interval '21 days'),
    (tr[5], tn, gen_random_uuid(), d2, 'Yard', 'Site D', 'Rebar', 100, 'DELIVERED', fin, fin, 100, 'S5', now() - interval '10 days', own, 80, true, iss[5], now() - interval '11 days'),
    (tr[6], tn, gen_random_uuid(), d1, 'Yard', 'Site E', 'Rebar', 100, 'DELIVERED', fin, fin, 100, 'S6', now() - interval '5 days', own, 100, true, iss[6], now() - interval '6 days');
  set local session_replication_role = origin;

  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'trip_surplus'), 1, 'more received than loaded is a question');
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'stock_trip_unstarted'), 1, 'loaded for over a day and not started');
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'stock_trip_overdue'), 1, 'left over two days ago and not received');
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where rule = 'driver_repeated_short'), 1, 'the same driver short twice');
  perform t.eq((select subject_id from core.insider_flags(tn, own) where rule = 'driver_repeated_short'), d2, 'and it names that driver');
  perform t.eq((select count(*)::int from core.insider_flags(tn, own) where detail like '%Site E%'), 0, 'an exact delivery raises nothing');
  perform t.expect_error(format('select * from core.stock_trip_flags(%L,%L)', tn, emp), 'permission_denied');
end $$;
rollback;
