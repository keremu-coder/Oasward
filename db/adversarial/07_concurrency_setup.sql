do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  proc uuid := (a->>'procurement')::uuid; fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid;
  emp uuid := (a->>'employee')::uuid; sto uuid := (a->>'storekeeper')::uuid; sysid uuid := (a->>'system')::uuid; s uuid := (a->>'supplier')::uuid; bud uuid := (a->>'budget')::uuid;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; p2 uuid; p3 uuid; p4 uuid; r jsonb; item uuid; ia uuid; ib uuid; ic uuid; pr uuid; h1 uuid; l1 bigint; l2 bigint; l3 bigint; hold uuid; su1 uuid; su2 uuid; c jsonb;
begin
  perform core.use_tenant(tn);
  i1 := t.invoice_for(a, s, bud, 'CC1', 10, 580000000, '0123456789');
  i2 := t.invoice_for(a, s, bud, 'CC2', 10, 580000000, '0123456789');
  i3 := t.invoice_for(a, s, bud, 'CC3', 10, 580000000, '0123456789');
  i4 := t.invoice_for(a, s, bud, 'CC4', 10, 580000000, '0123456789');
  perform core.use_tenant(tn);
  update core.procurement_policy set new_account_hold_days = 0, owner_review_minor = 90000000000 where tenant_id = tn;
  r := core.request_payment(tn, dir, i2, 'c'); p2 := (r->>'payment')::uuid;
  r := core.request_payment(tn, dir, i3, 'c'); p3 := (r->>'payment')::uuid; perform core.approve_payment(tn, own, p3, 'goods verified and invoice matched', 'c');
  r := core.request_payment(tn, dir, i4, 'c'); p4 := (r->>'payment')::uuid; perform core.approve_payment(tn, own, p4, 'goods verified and invoice matched', 'c'); perform core.instruct_payment(tn, fin, p4, 'c');
  item := core.create_stock_item(tn, sto, 'Diesel conc', 'litres', 'c');
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (tn, item, 1000, 'receipt', 'delivery:conc-fx', sto);
  ia := core.request_stock_issue(tn, proc, item, 600, 'Concurrent draw A on the tank', 'c'); perform core.decide_stock_issue(tn, fin, ia, 'approve', 'agreed for tank A', 'c');
  ib := core.request_stock_issue(tn, proc, item, 600, 'Concurrent draw B on the tank', 'c'); perform core.decide_stock_issue(tn, fin, ib, 'approve', 'agreed for tank B', 'c');
  ic := core.request_stock_issue(tn, proc, item, 10, 'Single issue, double click', 'c'); perform core.decide_stock_issue(tn, fin, ic, 'approve', 'agreed small issue', 'c');
  pr := core.propose_project(tn, fin, 'CONC-1', 'Concurrency project', 900000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  h1 := core.propose_hire(tn, proc, pr, s, null, 'EQUIPMENT', 'crane conc', 'day', 1000000, 10, 'c'); perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'one day only', 'c'); perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  hold := t.hold(a, 120000000, '{}', 'PW-CONC'); perform core.use_tenant(tn);
  su1 := t.stepup(a, own); perform core.use_tenant(tn);
  insert into t.fx values ('C', jsonb_build_object('tenant', tn, 'owner', own, 'fin', fin, 'dir', dir, 'sto', sto, 'aud', aud, 'proc', proc, 'sysid', sysid,
    'inv1', i1, 'p2', p2, 'p3', p3, 'p4', p4, 'item', item, 'ia', ia, 'ib', ib, 'ic', ic, 'h1', h1, 'hold', hold, 'su1', su1));
end $$;
