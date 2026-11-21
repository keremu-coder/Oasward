-- Test 27: stock cost, and stock charged to a project without counting anything twice.
begin;
do $$
declare a jsonb := t.company('Papa'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid;
  s1 uuid := gen_random_uuid(); it uuid := gen_random_uuid(); it2 uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); o3 uuid := gen_random_uuid(); d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); d3 uuid := gen_random_uuid();
  pr uuid; pr2 uuid; pr3 uuid; i1 uuid := gen_random_uuid(); i2 uuid := gen_random_uuid(); i3 uuid := gen_random_uuid(); i4 uuid := gen_random_uuid(); i5 uuid := gen_random_uuid(); i6 uuid := gen_random_uuid();
  y1 uuid := gen_random_uuid(); y2 uuid := gen_random_uuid(); y3 uuid := gen_random_uuid(); u bigint; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid; aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'RD-01', 'Road depot', 2000000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(tn, fin, 'OF-02', 'Office', 2000000000, proc, 'c'); perform core.decide_project(tn, own, pr2, 'approve', 'budget looks right', 'c');
  pr3 := core.propose_project(tn, fin, 'SM-03', 'Small job', 50000000, proc, 'c'); perform core.decide_project(tn, own, pr3, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Hilltop Ltd', 'verified', proc);
  insert into core.stock_items (id, tenant_id, name, unit, created_by) values (it, tn, 'Steel plate', 'sheet', sto), (it2, tn, 'Welding rod', 'box', sto);
  insert into core.inventory_movements (tenant_id, delivery_id, order_id, quantity, posted_by) values (tn, d1, o1, 100, sto), (tn, d2, o2, 50, sto), (tn, d3, o3, 20, sto);
  insert into core.stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values
    (tn, it, 100, 'receipt', 'delivery:' || d1, own), (tn, it, 50, 'receipt', 'delivery:' || d2, sto), (tn, it, 20, 'receipt', 'delivery:' || d3, sto);
  insert into core.invoices (id, tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, state) values
    (gen_random_uuid(), tn, o1, s1, 'INV-1', 100, 500000000, 'NGN', '0123456789', gen_random_uuid(), proc, 'MATCHED'),
    (gen_random_uuid(), tn, o2, s1, 'INV-2', 50, 400000000, 'NGN', '0123456789', gen_random_uuid(), fin, 'MATCHED'),
    (gen_random_uuid(), tn, o3, s1, 'INV-3', 20, 100000000, 'NGN', '0123456789', gen_random_uuid(), proc, 'EXCEPTION');
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by, issued_by, project_id) values
    (i1, tn, it, 10, 'plates for the depot', 'ISSUED', proc, sto, pr),
    (i2, tn, it, 5, 'not handed out yet', 'APPROVED', proc, null, pr),
    (i3, tn, it, 5, 'names another project', 'ISSUED', proc, sto, pr2),
    (i4, tn, it, 5, 'asked by finance', 'ISSUED', fin, sto, pr),
    (i5, tn, it2, 5, 'rods never valued', 'ISSUED', proc, sto, pr),
    (i6, tn, it, 10, 'plates for the small job', 'ISSUED', proc, sto, pr3);
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, created_at) values
    (y1, tn, gen_random_uuid(), o1, s1, gen_random_uuid(), 500000000, 'NGN', 'CONFIRMED', proc, now() - interval '40 days'),
    (y2, tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 10000000, 'NGN', 'CONFIRMED', proc, now() - interval '5 days'),
    (y3, tn, gen_random_uuid(), gen_random_uuid(), s1, gen_random_uuid(), 10000000, 'NGN', 'CONFIRMED', proc, now() - interval '40 days');
  set local session_replication_role = origin;

  -- valuing a receipt
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, aud, d1), 'permission_denied');
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, fin, gen_random_uuid()), 'not_in_stock');
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, fin, d3), 'no_matched_invoice');
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, own, d1), 'separation_of_duties');
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, fin, d2), 'separation_of_duties');
  perform t.ok(core.stock_unit_cost(tn, it) is null, 'no cost before any valuation');
  u := core.value_receipt(tn, fin, d1, 'c');
  perform t.eq(u, 5000000::bigint, 'first receipt: invoice total over quantity');
  perform t.expect_error(format('select core.value_receipt(%L,%L,%L,null)', tn, fin, d1), 'already_valued');
  perform core.value_receipt(tn, own, d2, 'c');
  perform t.eq(core.stock_unit_cost(tn, it), 6000000::bigint, 'weighted average of both receipts');
  perform t.expect_error('update core.stock_valuations set unit_cost_minor = 1', 'not allowed');

  -- charging stock to a project
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, aud, pr, i1), 'permission_denied');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, gen_random_uuid(), i1), 'project_not_found');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, gen_random_uuid()), 'issue_not_found');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, i2), 'issue_not_issued');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, i3), 'wrong_project');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, i4), 'separation_of_duties');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, i5), 'item_not_valued');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr3, i6), 'over_budget');
  perform t.eq(core.charge_issue(tn, fin, pr, i1, 'c'), 60000000::bigint, 'ten sheets at the average cost');
  perform t.eq(core.project_spent(tn, pr), 60000000::bigint, 'the project shows the cost');
  perform t.expect_error(format('select core.charge_issue(%L,%L,%L,%L,null)', tn, fin, pr, i1), 'already_charged');

  -- no double counting
  perform t.expect_error(format('select core.charge_payment(%L,%L,%L,%L,null)', tn, fin, pr, y1), 'goods_in_stock');
  perform core.charge_payment(tn, fin, pr, y2, 'c');
  perform t.eq(core.project_spent(tn, pr), 70000000::bigint, 'a direct purchase is still charged by payment');
  select count(*) into n from core.project_flags(tn, own) where kind = 'unclaimed' and ref = y1;
  perform t.eq(n, 0, 'a payment whose goods went to stock is not called unclaimed');
  select count(*) into n from core.project_flags(tn, own) where kind = 'unclaimed' and ref = y3;
  perform t.eq(n, 1, 'a direct purchase charged to nothing still is');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;
