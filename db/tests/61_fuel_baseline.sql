-- Test 61: owner-set diesel baseline; fills more than 10 percent above are red.
begin;
do $$
declare a jsonb := t.company('Baseline'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid;
  fuel uuid; gen uuid; iss uuid; n int; i int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid;
  sto := (a->>'storekeeper')::uuid; aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid;
  perform core.use_tenant(tn);

  fuel := core.create_stock_item(tn, sto, 'Diesel', 'litres', 'c');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, fuel, 2000, 'receipt', 'delivery:bl', sto);
  gen := core.register_asset(tn, sto, 'GEN-BL-1', 'Site generator', 'plant', 500000000, 'Yard', emp, 'c');

  perform t.expect_error(format('select core.set_fuel_baseline(%L,%L,%L,12,''hour'',null)', tn, emp, gen), 'permission_denied');
  perform t.expect_error(format('select core.set_fuel_baseline(%L,%L,%L,0,''hour'',null)', tn, own, gen), 'baseline_invalid');
  perform core.set_fuel_baseline(tn, own, gen, 10, 'hour', 'c');
  perform t.eq((select litres_per_unit from core.fuel_baselines where asset_id = gen), 10::numeric, 'baseline stored');

  -- first reading establishes previous; second within baseline stays quiet; third above 10 percent is red
  iss := core.request_stock_issue(tn, emp, fuel, 50, 'First fill', 'c');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed on site', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform core.log_fuel(tn, emp, iss, gen, 10, 'c');

  iss := core.request_stock_issue(tn, emp, fuel, 50, 'Normal fill', 'c');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed on site', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform core.log_fuel(tn, emp, iss, gen, 15, 'c');
  -- 50 litres over 5 hours = 10 L/h, equal to baseline — not red on above_baseline
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'above_baseline' and asset_id = gen;
  perform t.eq(n, 0, 'on baseline is not red');

  iss := core.request_stock_issue(tn, emp, fuel, 80, 'Heavy fill', 'c');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed on site', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform core.log_fuel(tn, emp, iss, gen, 20, 'c');
  -- 80 litres over 5 hours = 16 L/h, 60% above 10 — red
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'above_baseline' and asset_id = gen;
  perform t.eq(n, 1, 'more than 10 percent above baseline is red');

  perform core.set_fuel_baseline(tn, own, gen, 20, 'hour', 'c');
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'above_baseline' and asset_id = gen;
  perform t.eq(n, 0, 'raising the baseline clears the flag');

  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
