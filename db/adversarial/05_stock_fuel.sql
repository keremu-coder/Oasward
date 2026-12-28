do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  proc uuid := (a->>'procurement')::uuid; fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid;
  emp uuid := (a->>'employee')::uuid; sto uuid := (a->>'storekeeper')::uuid; sysid uuid := (a->>'system')::uuid;
  item uuid; gen uuid; iss uuid; iss2 uuid; cnt uuid; ev uuid; n int; tb jsonb; fl bigint;
begin
  perform core.use_tenant(tn);
  item := core.create_stock_item(tn, sto, 'Diesel adv', 'litres', 'c');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, item, 1000, 'receipt', 'delivery:adv-fx', sto);
  gen := core.register_asset(tn, sto, 'GEN-ADV1', 'Generator', 'plant', 500000000, 'Depot', emp, 'c');
  perform t.attack('stock','employee creates a stock item','permission_denied', format('select core.create_stock_item(%L,%L,''Fake item'',''bags'',null)', tn, emp));
  perform t.attack('stock','app role inserts a stock receipt directly (phantom stock)','permission denied', format('insert into core.stock_moves (tenant_id,item_id,quantity,kind,ref,posted_by) values (%L,%L,5000,''receipt'',''delivery:fake'',%L)', tn, item, sto), 'oasward_app');
  perform t.attack('stock','app role inserts a negative stock move directly (hide theft)','permission denied', format('insert into core.stock_moves (tenant_id,item_id,quantity,kind,ref,posted_by) values (%L,%L,-500,''adjustment'',''x'',%L)', tn, item, sto), 'oasward_app');
  perform t.attack('stock','receipt from a delivery that never happened','delivery_not_received', format('select core.stock_receipt_from_delivery(%L,%L,%L,%L,null)', tn, sto, gen_random_uuid(), item));
  perform t.attack('stock','request zero litres','quantity_invalid', format('select core.request_stock_issue(%L,%L,%L,0,''Attack zero request'',null)', tn, emp, item));
  perform t.attack('stock','request negative litres (add stock through the back door)','quantity_invalid', format('select core.request_stock_issue(%L,%L,%L,-100,''Attack negative request'',null)', tn, emp, item));
  iss := core.request_stock_issue(tn, proc, item, 80, 'Generator at the depot, week 1', 'c');
  perform t.attack('stock','requester approves own issue request','separation_of_duties', format('select core.decide_stock_issue(%L,%L,%L,''approve'',''I need this fuel myself'',null)', tn, proc, iss));
  perform t.attack('stock','issue before any approval','issue_out_of_order', format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss));
  perform core.decide_stock_issue(tn, fin, iss, 'approve', 'agreed for the generator', 'c');
  perform t.attack('stock','approver (finance) hands out the stock','permission_denied', format('select core.issue_stock(%L,%L,%L,null)', tn, fin, iss));
  perform t.attack('stock','request cannot be re-approved after approval','issue_out_of_order', format('select core.decide_stock_issue(%L,%L,%L,''approve'',''approve it again please'',null)', tn, dir, iss));
  perform t.attack('stock','control: legitimate issue of 80 by storekeeper','ALLOWED', format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss), null, true);
  perform t.attack('stock','issue the same request twice (double draw)','issue_out_of_order', format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss));
  perform t.ok(core.stock_balance(tn, item) = 920, 'balance 920 after one issue');
  iss2 := core.request_stock_issue(tn, proc, item, 5000, 'Attack: drain everything in stock', 'c');
  perform core.decide_stock_issue(tn, fin, iss2, 'approve', 'agreed in a hurry', 'c');
  perform t.attack('stock','issue more than is in stock','insufficient_stock', format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss2));
  perform t.attack('stock','tamper: delete a stock move as superuser','append_only', 'delete from core.stock_moves');
  perform t.attack('stock','tamper: change a stock quantity as superuser','append_only', 'update core.stock_moves set quantity = 5');
  -- fuel
  perform t.attack('fuel','non-custodian confirms fuel for an asset','not_custodian', format('select core.log_fuel(%L,%L,%L,%L,100,null)', tn, fin, iss, gen));
  perform t.attack('fuel','reading is not a positive number','reading_invalid', format('select core.log_fuel(%L,%L,%L,%L,-1,null)', tn, emp, iss, gen));
  perform t.attack('fuel','the proposer of the issue (procurement) confirms it was used','not_custodian', format('select core.log_fuel(%L,%L,%L,%L,100,null)', tn, proc, iss, gen));
  perform t.attack('fuel','control: custodian confirms fuel received','ALLOWED', format('select core.log_fuel(%L,%L,%L,%L,100,null)', tn, emp, iss, gen), null, true);
  perform t.attack('fuel','confirm the same fuel issue twice','already_confirmed', format('select core.log_fuel(%L,%L,%L,%L,150,null)', tn, emp, iss, gen));
  perform t.attack('fuel','tamper: change litres in the fuel log (superuser)','append_only', 'update core.fuel_logs set litres = 1');
  perform t.attack('fuel','tamper: delete fuel log (app role)','permission denied', 'delete from core.fuel_logs', 'oasward_app');
  -- count & adjustment
  ev := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'dip stick', 's3://e/adv-c1', sha256('adv-c1'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.attack('stock','storekeeper records a count (by design; needs independent accepted evidence)','ALLOWED', format('select core.record_stock_count(%L,%L,%L,600,%L,null)', tn, sto, item, ev));
  cnt := core.record_stock_count(tn, aud, item, 600, ev, 'c');
  perform t.attack('stock','counter approves own count adjustment (a 320 litre shortage written off)','separation_of_duties', format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''adjust the books to the count'',null)', tn, aud, cnt));
  perform t.attack('stock','storekeeper approves the write-off of their own shortage','permission_denied', format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''adjust the books to the count'',null)', tn, sto, cnt));
  perform t.attack('stock','employee approves the write-off','permission_denied', format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''adjust the books to the count'',null)', tn, emp, cnt));
  perform t.attack('stock','tamper: app role writes balance directly via stock_moves adjustment','permission denied', format('insert into core.stock_moves (tenant_id,item_id,quantity,kind,ref,posted_by) values (%L,%L,320,''adjustment'',''count'',%L)', tn, item, sto), 'oasward_app');
  -- detection probes (information only)
  select count(*) into n from core.fuel_flags(tn, own);
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('fuel','detection: fuel flags raised for the 80 L issue to one custodian (single event)','info', n::text || ' flags', 'INFO');
exception when others then
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('stock','SCRIPT ERROR','n/a', sqlerrm, 'ERROR');
end $$;
