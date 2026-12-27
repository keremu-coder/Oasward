-- Test 60: surprise counts — owner marks items, storekeeper cannot be a counter, weekly assignment, only assigned person counts.
begin;
do $$
declare a jsonb := t.company('Surprise'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  item uuid; item2 uuid; n int; asg uuid; who uuid; other uuid; ev uuid; c uuid; v jsonb;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  item := core.create_stock_item(tn, sto, 'Welding rods', 'kg', 'c');
  item2 := core.create_stock_item(tn, sto, 'Cable 70mm', 'metre', 'c');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values
    (tn, item, 200, 'receipt', 'seed-rods', sto), (tn, item2, 500, 'receipt', 'seed-cable', sto);

  perform t.expect_error(format('select core.mark_surprise_item(%L,%L,%L,true,null)', tn, emp, item), 'permission_denied');
  perform core.mark_surprise_item(tn, own, item, true, 'c');
  perform core.mark_surprise_item(tn, own, item2, true, 'c');
  perform t.eq((select count(*) from core.surprise_watch where tenant_id = tn)::int, 2, 'two items watched');

  perform t.expect_error(format('select core.add_surprise_counter(%L,%L,%L,null)', tn, own, sto), 'storekeeper_not_counter');
  perform core.add_surprise_counter(tn, own, aud, 'c');
  perform t.expect_error(format('select core.add_surprise_counter(%L,%L,%L,null)', tn, own, fin), 'counter_cannot_count');
  perform t.expect_error(format('select core.run_surprise_week(%L,%L,null)', tn, emp), 'permission_denied');

  n := core.run_surprise_week(tn, own, 'c');
  perform t.eq(n, 2, 'two assignments this week');
  perform t.eq(core.run_surprise_week(tn, own, 'c'), 0, 'second run this week assigns nothing more');
  perform t.eq((select count(*) from core.surprise_assignments where tenant_id = tn and state = 'OPEN')::int, 2, 'two open');

  select id, assigned_to into asg, who from core.surprise_assignments where tenant_id = tn and item_id = item and state = 'OPEN';
  -- Finance submits the count sheet (the auditor has no evidence.submit right, and which counter is assigned is random); the auditor checks it and the owner accepts it.
  ev := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'count', 's3://e/s1', sha256('s1'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);

  perform t.expect_error(format('select core.record_surprise_count(%L,%L,%L,190,%L,null)', tn, emp, asg, ev), 'separation_of_duties');
  c := core.record_surprise_count(tn, who, asg, 190, ev, 'c');
  perform t.eq((select state from core.surprise_assignments where id = asg), 'DONE', 'assignment closed');
  perform t.eq((select state from core.stock_counts where id = c), 'COUNTED', 'difference waits for adjust');

  update core.surprise_assignments set created_at = now() - interval '5 days' where tenant_id = tn and state = 'OPEN';
  v := core.morning_view(tn, own);
  perform t.ok(exists (
    select 1 from jsonb_array_elements(v->'red') e where e->>'detail' like 'Surprise count still open%'
  ), 'overdue surprise shows on morning red');

  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
