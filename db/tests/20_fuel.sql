begin;
do $$
declare a jsonb := t.company('Mike'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid;
  fuel uuid; gen uuid; oth uuid; iss uuid; n int; i int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  fuel := core.create_stock_item(tn, sto, 'Diesel', 'litres', 'c');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, fuel, 1000, 'receipt', 'delivery:fx', sto);
  gen := core.register_asset(tn, sto, 'GEN-001', 'Generator', 'plant', 500000000, 'Depot', emp, 'c');
  oth := core.register_asset(tn, sto, 'GEN-002', 'Other generator', 'plant', 500000000, 'Depot', fin, 'c');

  iss := core.request_stock_issue(tn, emp, fuel, 100, 'Generator at depot', 'c');
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,100,null)', tn, emp, iss, gen), 'issue_out_of_order');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed at the depot', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  -- confirmation: only the holder, never the one who handed it out; the reading must rise
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,100,null)', tn, fin, iss, gen), 'not_custodian');
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,-1,null)', tn, emp, iss, gen), 'reading_invalid');
  perform core.log_fuel(tn, emp, iss, gen, 100, 'c');
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,150,null)', tn, emp, iss, gen), 'already_confirmed');
  perform t.expect_error('update core.fuel_logs set litres = 1', 'append_only');
  perform t.expect_error('delete from core.fuel_logs', 'append_only');
  -- the storekeeper who hands out fuel cannot confirm it for an asset he holds
  gen := core.register_asset(tn, sto, 'GEN-003', 'Storekeeper generator', 'plant', 100, 'Depot', sto, 'c');
  iss := core.request_stock_issue(tn, emp, fuel, 50, 'Top up generator three', 'c');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed at the depot', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,10,null)', tn, sto, iss, gen), 'separation_of_duties');
  -- a thing counted in bags is not fuel
  declare cement uuid; ci uuid; begin
    cement := core.create_stock_item(tn, sto, 'Cement', 'bags', 'c');
    insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, cement, 100, 'receipt', 'delivery:fx2', sto);
    ci := core.request_stock_issue(tn, emp, cement, 10, 'Wall at the depot', 'c');
    perform core.decide_stock_issue(tn, proc, ci, 'approve', 'needed at the depot', 'c');
    perform core.issue_stock(tn, sto, ci, 'c');
    perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,500,null)', tn, fin, ci, oth), 'not_fuel');
  end;
  -- readings must rise on one asset
  for i in 1..3 loop
    iss := core.request_stock_issue(tn, proc, fuel, 10, 'Normal running fuel', 'c');
    perform core.decide_stock_issue(tn, fin, iss, 'approve', 'normal running fuel', 'c');
    perform core.issue_stock(tn, sto, iss, 'c');
    perform core.log_fuel(tn, fin, iss, oth, i * 100, 'c');
    if i = 3 then perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,250,null)', tn, fin, iss, oth), 'already_confirmed'); end if;
  end loop;
  iss := core.request_stock_issue(tn, proc, fuel, 10, 'One more normal load', 'c');
  perform core.decide_stock_issue(tn, own, iss, 'approve', 'normal running fuel', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform t.expect_error(format('select core.log_fuel(%L,%L,%L,%L,300,null)', tn, fin, iss, oth), 'reading_not_higher');
  -- heavy use: far more litres for the same distance
  perform core.log_fuel(tn, fin, iss, oth, 400, 'c');
  iss := core.request_stock_issue(tn, proc, fuel, 90, 'A very large load of fuel', 'c');
  perform core.decide_stock_issue(tn, own, iss, 'approve', 'agreed for the big job', 'c');
  perform core.issue_stock(tn, sto, iss, 'c');
  perform core.log_fuel(tn, fin, iss, oth, 410, 'c');
  perform t.expect_error(format('select * from core.fuel_flags(%L,%L)', tn, emp), 'permission_denied');
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'heavy_use';
  perform t.eq(n, 1, 'one heavy-use flag');
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'unconfirmed';
  perform t.eq(n, 0, 'nothing unconfirmed yet, all recent');
  -- fuel handed out more than a day ago and never confirmed
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by, approved_by, issued_by)
    values ('00000000-0000-4000-8000-000000000001', tn, fuel, 20, 'Old unexplained fuel', 'ISSUED', emp, proc, sto);
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by, posted_at)
    values (tn, fuel, -20, 'issue', 'issue:00000000-0000-4000-8000-000000000001', sto, now() - interval '2 days');
  select count(*) into n from core.fuel_flags(tn, aud) where kind = 'unconfirmed';
  perform t.eq(n, 1, 'old unconfirmed fuel is listed');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
