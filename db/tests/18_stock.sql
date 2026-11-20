begin;
do $$
declare a jsonb := t.company('Kilo'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  item uuid; deliv uuid; iss uuid; cnt uuid; ev uuid; ev2 uuid; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  perform t.expect_error(format('select core.create_stock_item(%L,%L,''Diesel'',''litre'',null)', tn, emp), 'permission_denied');
  item := core.create_stock_item(tn, sto, 'Diesel', 'litre', 'c');
  perform t.expect_error(format('select core.create_stock_item(%L,%L,''  diesel '',''litre'',null)', tn, sto), 'stock_items_name');

  -- nothing on the shelf record until a delivery was really received; then once only
  perform t.expect_error(format('select core.stock_receipt_from_delivery(%L,%L,%L,%L,null)', tn, sto, gen_random_uuid(), item), 'delivery_not_received');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, item, 100, 'receipt', 'delivery:fixture-1', sto);
  perform t.eq(core.stock_balance(tn, item), 100, 'balance from the ledger');
  perform t.expect_error('update core.stock_moves set quantity = 5', 'append_only');
  perform t.expect_error('delete from core.stock_moves', 'append_only');
  perform t.expect_error(format('insert into core.stock_moves (tenant_id,item_id,quantity,kind,ref,posted_by) values (%L,%L,5,''receipt'',''delivery:fixture-1'',%L)', tn, item, sto), 'stock_one_receipt_per_delivery');

  -- issue: asked by one, approved by a second, handed out by a third; never more than is in stock
  iss := core.request_stock_issue(tn, emp, item, 30, 'Generator at depot two', 'c');
  perform t.expect_error(format('select core.decide_stock_issue(%L,%L,%L,''approve'',''needed for depot'',null)', tn, emp, iss), 'permission_denied');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss), 'issue_out_of_order');
  perform core.decide_stock_issue(tn, proc, iss, 'approve', 'needed for depot', 'c');
  perform t.expect_error(format('select core.decide_stock_issue(%L,%L,%L,''approve'',''again again'',null)', tn, fin, iss), 'issue_out_of_order');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, fin, iss), 'permission_denied');
  perform t.eq(core.issue_stock(tn, sto, iss, 'c'), 70, 'issued and balance left');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss), 'issue_out_of_order');
  iss := core.request_stock_issue(tn, proc, item, 500, 'Large job for a site', 'c');
  perform t.expect_error(format('select core.decide_stock_issue(%L,%L,%L,''approve'',''own request ok'',null)', tn, proc, iss), 'separation_of_duties');
  perform core.decide_stock_issue(tn, fin, iss, 'approve', 'agreed for the job', 'c');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss), 'insufficient_stock');
  iss := core.request_stock_issue(tn, sto, item, 5, 'Small job at the yard', 'c');
  perform core.decide_stock_issue(tn, fin, iss, 'approve', 'agreed for the job', 'c');
  perform t.expect_error(format('select core.issue_stock(%L,%L,%L,null)', tn, sto, iss), 'separation_of_duties');

  -- count: evidence from someone other than the counter, accepted; a difference needs a different person to approve
  ev := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'dip stick reading', 's3://e/c1', sha256('c1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,60,%L,null)', tn, aud, item, ev), 'count_evidence_required');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,60,%L,null)', tn, fin, item, ev), 'permission_denied');
  cnt := core.record_stock_count(tn, aud, item, 60, ev, 'c');
  perform t.eq((select state from core.stock_counts where id = cnt), 'COUNTED', 'a difference waits for approval');
  perform t.expect_error(format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''spillage during transfer'',null)', tn, aud, cnt), 'separation_of_duties');
  perform t.expect_error(format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''short'',null)', tn, own, cnt), 'reason_required');
  -- stock moves after the count: the old count can no longer be used
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, item, 1, 'receipt', 'delivery:fixture-2', sto);
  perform t.expect_error(format('select core.decide_count_adjustment(%L,%L,%L,''approve'',''spillage during transfer'',null)', tn, own, cnt), 'count_stale');
  perform core.decide_count_adjustment(tn, own, cnt, 'reject', 'stock moved after the count', 'c');
  perform t.eq((select state from core.stock_counts where id = cnt), 'REJECTED', 'stale count rejected');
  -- a storekeeper cannot count against evidence he supplied himself
  ev := core.submit_evidence(tn, sto, null, 'stock_item', item::text, 'physical_measurement', 'my own reading', 's3://e/c3', sha256('c3'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,60,%L,null)', tn, sto, item, ev), 'separation_of_duties');
  -- a fresh count that is approved posts the difference
  ev2 := core.submit_evidence(tn, fin, null, 'stock_item', item::text, 'physical_measurement', 'dip stick reading', 's3://e/c2', sha256('c2'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'recounted', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  cnt := core.record_stock_count(tn, aud, item, 60, ev2, 'c');
  perform core.decide_count_adjustment(tn, own, cnt, 'approve', 'spillage during transfer', 'c');
  perform t.eq(core.stock_balance(tn, item), 60, 'adjustment brings the ledger to the count');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
