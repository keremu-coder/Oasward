-- Test 31: trips that carry stock handed out of the store.
begin;
do $$
declare a jsonb := t.company('Yard'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  truck uuid; truck2 uuid; trp uuid; trp2 uuid; it uuid := gen_random_uuid(); pr uuid;
  i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); i3 uuid := gen_random_uuid(); i4 uuid := gen_random_uuid(); n int; d text;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  truck := core.register_asset(tn, sto, 'TRK-001', 'Flatbed truck', 'vehicle', 900000000, 'Yard', emp, 'c');
  truck2 := core.register_asset(tn, sto, 'TRK-002', 'Second truck', 'vehicle', 900000000, 'Yard', dir, 'c');
  pr := core.propose_project(tn, fin, 'FS-01', 'Flowline spools', 2000000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Steel plate 12mm', 'sheet', sto);
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by, approved_by, issued_by, project_id) values
    (i1, tn, it, 40, 'plates for the jetty fabrication', 'ISSUED', proc, fin, sto, pr),
    (i2, tn, it, 10, 'not handed out yet', 'REQUESTED', proc, null, null, pr),
    (i3, tn, it, 25, 'plates that arrive whole', 'ISSUED', proc, fin, sto, null),
    (i4, tn, it, 5, 'handed out by the finance seat', 'ISSUED', proc, own, fin, null);
  set local session_replication_role = origin;

  -- planning a trip for stock
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, aud, truck, i1), 'permission_denied');
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, proc, truck, gen_random_uuid()), 'issue_not_found');
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, proc, truck, i2), 'issue_not_issued');
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, sto, truck, i1), 'separation_of_duties');   -- the store handed it out
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, fin, truck, i4), 'separation_of_duties');
  trp := core.plan_stock_trip(tn, proc, truck, 'Yard', 'Jetty', i1, 'c');
  perform t.eq((select planned_qty from core.trips where id = trp), 40, 'the quantity comes from the stock request');
  perform t.ok((select cargo from core.trips where id = trp) like 'Steel plate 12mm%', 'the cargo is the item');
  perform t.expect_error(format('select core.plan_stock_trip(%L,%L,%L,''Yard'',''Jetty'',%L,null)', tn, proc, truck2, i1), 'already_on_trip');

  -- the load must match what the store handed out
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,39,''SL-5001'',null)', tn, sto, trp), 'load_differs_from_issue');
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,41,''SL-5001'',null)', tn, sto, trp), 'load_differs_from_issue');
  perform core.load_trip(tn, sto, trp, 40, 'SL-5001', 'c');
  perform core.start_trip(tn, emp, trp, 'SL-5001', 'c');

  -- a short delivery of stock is a finding that names the item, the numbers and the project
  perform t.eq((select count(*)::int from core.insider_flags(tn, aud) where rule = 'stock_short_on_delivery'), 0, 'nothing wrong yet');
  perform core.deliver_trip(tn, fin, trp, 32, true, '8 plates were left at the quay by the driver', 'c');
  select detail into d from core.insider_flags(tn, aud) where rule = 'stock_short_on_delivery';
  perform t.ok(d like '%Steel plate 12mm%40 left%32 arrived%FS-01%', 'the finding says what, how many and which project');

  -- stock that arrives whole is no finding; an ordinary trip is untouched
  trp2 := core.plan_stock_trip(tn, proc, truck, 'Yard', 'Jetty', i3, 'c');
  perform core.load_trip(tn, sto, trp2, 25, 'SL-5002', 'c');
  perform core.start_trip(tn, emp, trp2, 'SL-5002', 'c');
  perform core.deliver_trip(tn, fin, trp2, 25, true, null, 'c');
  perform t.eq((select count(*)::int from core.insider_flags(tn, aud) where rule = 'stock_short_on_delivery'), 1, 'only the short one');
  trp := core.plan_trip(tn, proc, truck, 'Yard', 'Aba', 'Pallets', 10, 'c');
  perform core.load_trip(tn, sto, trp, 7, 'SL-5003', 'c');
  perform t.eq((select loaded_qty from core.trips where id = trp), 7, 'an ordinary trip may load what it likes');
end $$;
rollback;
