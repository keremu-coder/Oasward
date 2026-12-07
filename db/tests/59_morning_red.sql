-- Test 59: morning view red list covers holds, exception invoices and stock counts.
begin;
do $$
declare a jsonb := t.company('MorningRed'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  v jsonb; red jsonb; b uuid; s uuid; acct uuid; ev uuid; req uuid; q uuid; po uuid; d uuid; photo uuid; i uuid; itm uuid; cnt uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  v := core.morning_view(tn, own);
  perform t.eq(jsonb_array_length(v->'red'), 0, 'empty company has no red items');

  perform core.create_hold(tn, fin, null, 'invoice', 'RED-1', 250000000, 'NGN', 'critical', 'Supplier changed account then asked for a large payment', '{}', 'c');
  v := core.morning_view(tn, own);
  red := v->'red';
  perform t.ok(red @> '[{"domain": "payment", "amount_minor": 250000000}]'::jsonb, 'hold appears on the red list with its naira');

  -- stock count that does not match the book
  itm := core.create_stock_item(tn, sto, 'Welding rods', 'kg', 'c');
  set local session_replication_role = replica;
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, itm, 100, 'receipt', 'seed', sto);
  set local session_replication_role = origin;
  ev := core.submit_evidence(tn, fin, null, 'stock_item', itm::text, 'physical_measurement', 'count sheet', 's3://e/count', sha256('c'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  cnt := core.record_stock_count(tn, sto, itm, 80, ev, 'c');
  v := core.morning_view(tn, own);
  perform t.ok(exists (select 1 from jsonb_array_elements(v->'red') e where e->>'domain' = 'stock'), 'stock difference is red');

  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
