begin;
do $$
declare a jsonb := t.company('November'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  truck uuid; truck2 uuid; trp uuid; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  truck := core.register_asset(tn, sto, 'TRK-001', 'Flatbed truck', 'vehicle', 900000000, 'Depot', emp, 'c');
  truck2 := core.register_asset(tn, sto, 'TRK-002', 'Own truck of the planner', 'vehicle', 900000000, 'Depot', proc, 'c');

  perform t.expect_error(format('select core.plan_trip(%L,%L,%L,''Port Harcourt'',''Aba'',''Cement bags'',100,null)', tn, aud, truck), 'permission_denied');
  perform t.expect_error(format('select core.plan_trip(%L,%L,%L,''Port Harcourt'',''Aba'',''Cement bags'',0,null)', tn, proc, truck), 'quantity_invalid');
  perform t.expect_error(format('select core.plan_trip(%L,%L,%L,''Port Harcourt'',''Aba'',''Cement bags'',100,null)', tn, proc, truck2), 'separation_of_duties');
  trp := core.plan_trip(tn, proc, truck, 'Port Harcourt', 'Aba', 'Cement bags', 100, 'c');
  perform t.expect_error(format('select core.plan_trip(%L,%L,%L,''Port Harcourt'',''Aba'',''More cement'',50,null)', tn, fin, truck), 'vehicle_busy');

  -- loading: not the planner, not the driver; a seal number is required
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,100,''SL-1001'',null)', tn, fin, trp), 'permission_denied');
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,100,''SL-1001'',null)', tn, proc, trp), 'separation_of_duties');
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,100,''x'',null)', tn, sto, trp), 'seal_required');
  perform t.expect_error(format('select core.start_trip(%L,%L,%L,''SL-1001'',null)', tn, emp, trp), 'trip_out_of_order');
  perform core.load_trip(tn, sto, trp, 100, 'SL-1001', 'c');
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,100,''SL-1001'',null)', tn, sto, trp), 'trip_out_of_order');

  -- the driver accepts the load by repeating the seal number
  perform t.expect_error(format('select core.start_trip(%L,%L,%L,''SL-1001'',null)', tn, fin, trp), 'not_driver');
  perform t.expect_error(format('select core.start_trip(%L,%L,%L,''SL-9999'',null)', tn, emp, trp), 'seal_mismatch');
  perform core.start_trip(tn, emp, trp, ' sl-1001 ', 'c');
  perform t.eq((select state from core.trips where id = trp), 'IN_TRANSIT', 'on the road');

  -- receiving: none of the other three; a difference needs a reason
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,100,true,null,null)', tn, aud, trp), 'permission_denied');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,100,true,null,null)', tn, sto, trp), 'separation_of_duties');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,100,true,null,null)', tn, proc, trp), 'separation_of_duties');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,100,null,null,null)', tn, fin, trp), 'seal_answer_required');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,90,true,null,null)', tn, fin, trp), 'discrepancy_reason_required');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,100,false,''short'',null)', tn, fin, trp), 'discrepancy_reason_required');
  perform core.deliver_trip(tn, fin, trp, 90, true, '10 bags fell off on a bad road section', 'c');
  perform t.eq((select state from core.trips where id = trp), 'DELIVERED', 'delivered');
  perform t.expect_error(format('select core.deliver_trip(%L,%L,%L,90,true,''again again again'',null)', tn, fin, trp), 'trip_out_of_order');

  -- the vehicle can go again after delivery; an old trip on the road is flagged
  trp := core.plan_trip(tn, proc, truck, 'Aba', 'Port Harcourt', 'Empty pallets', 40, 'c');
  perform core.load_trip(tn, sto, trp, 40, 'SL-2002', 'c');
  perform core.start_trip(tn, emp, trp, 'SL-2002', 'c');
  perform t.expect_error(format('select * from core.trip_flags(%L,%L)', tn, emp), 'permission_denied');
  select count(*) into n from core.trip_flags(tn, aud) where kind = 'overdue';
  perform t.eq(n, 0, 'a new trip is not overdue');
  update core.trips set started_at = now() - interval '3 days' where id = trp;
  select count(*) into n from core.trip_flags(tn, aud) where kind = 'overdue';
  perform t.eq(n, 1, 'an old trip is flagged');
  select count(*) into n from core.trip_flags(tn, aud) where kind = 'short';
  perform t.eq(n, 1, 'the short delivery is flagged');
  perform core.deliver_trip(tn, own, trp, 40, false, 'seal was cut when we opened it', 'c');
  select count(*) into n from core.trip_flags(tn, aud) where kind = 'seal_broken';
  perform t.eq(n, 1, 'the broken seal is flagged');
  -- a driver who also has loading rights cannot load his own trip
  truck2 := core.register_asset(tn, sto, 'TRK-003', 'Truck held by the storekeeper', 'vehicle', 900000000, 'Depot', sto, 'c');
  trp := core.plan_trip(tn, proc, truck2, 'Aba', 'Owerri', 'Roofing sheets', 20, 'c');
  perform t.expect_error(format('select core.load_trip(%L,%L,%L,20,''SL-3003'',null)', tn, sto, trp), 'separation_of_duties');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
