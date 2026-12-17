-- Test 72: the two harder evasions are questions on a short invoice history, and they stay quiet once the supplier has a real history.
begin;
do $$
declare a jsonb := t.company('ShortHist'); tn uuid := (a->>'tenant')::uuid; aud uuid := (a->>'auditor')::uuid; proc uuid := (a->>'procurement')::uuid; fin uuid := (a->>'finance')::uuid;
  uneven uuid; busy uuid; near uuid; busyn uuid; n int;
begin
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  uneven := gen_random_uuid();
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (uneven, tn, 'Uneven Short Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, uneven, 'GTBank', '8100000001', 'Uneven Short', 'verified', proc, fin, now() - interval '200 days');
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at) values
    (tn, gen_random_uuid(), uneven, 'U-1', 1, 45000000, 'NGN', '8100000001', gen_random_uuid(), proc, now() - interval '1 day'),
    (tn, gen_random_uuid(), uneven, 'U-2', 1, 80000000, 'NGN', '8100000001', gen_random_uuid(), proc, now() - interval '2 hours');
  near := gen_random_uuid();
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (near, tn, 'Two Percent Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, near, 'GTBank', '8100000002', 'Two Percent', 'verified', proc, fin, now() - interval '200 days');
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at) values
    (tn, gen_random_uuid(), near, 'N-1', 1, 80000000, 'NGN', '8100000002', gen_random_uuid(), proc, now() - interval '6 days'),
    (tn, gen_random_uuid(), near, 'N-2', 1, 81600000, 'NGN', '8100000002', gen_random_uuid(), proc, now() - interval '1 day');
  busy := gen_random_uuid();
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (busy, tn, 'Busy Uneven Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, busy, 'GTBank', '8100000003', 'Busy Uneven', 'verified', proc, fin, now() - interval '200 days');
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at)
    select tn, gen_random_uuid(), busy, 'B-' || g, 1, 1000000 + g, 'NGN', '8100000003', gen_random_uuid(), proc, now() - (g || ' days')::interval from generate_series(10, 18) g;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at) values
    (tn, gen_random_uuid(), busy, 'B-U1', 1, 45000000, 'NGN', '8100000003', gen_random_uuid(), proc, now() - interval '1 day'),
    (tn, gen_random_uuid(), busy, 'B-U2', 1, 80000000, 'NGN', '8100000003', gen_random_uuid(), proc, now() - interval '2 hours');
  busyn := gen_random_uuid();
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (busyn, tn, 'Busy Near Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, busyn, 'GTBank', '8100000004', 'Busy Near', 'verified', proc, fin, now() - interval '200 days');
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at)
    select tn, gen_random_uuid(), busyn, 'BN-' || g, 1, 2000000 + g, 'NGN', '8100000004', gen_random_uuid(), proc, now() - (g || ' days')::interval from generate_series(10, 18) g;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at) values
    (tn, gen_random_uuid(), busyn, 'BN-1', 1, 80000000, 'NGN', '8100000004', gen_random_uuid(), proc, now() - interval '6 days'),
    (tn, gen_random_uuid(), busyn, 'BN-2', 1, 81600000, 'NGN', '8100000004', gen_random_uuid(), proc, now() - interval '1 day');
  set local session_replication_role = origin;

  select count(*) into n from core.supplier_flags(tn, aud) where supplier_id = uneven and flag = 'invoices_split_under_limit';
  perform t.eq(n, 1, 'two uneven pieces on a short history are one question');
  select count(*) into n from core.supplier_flags(tn, aud) where supplier_id = near and flag = 'near_duplicate_invoice';
  perform t.eq(n, 1, 'two large invoices 2 percent apart within a week are one question');
  perform t.ok(not exists (select 1 from core.supplier_flags(tn, aud) where supplier_id = busy and flag = 'invoices_split_under_limit'), 'the same uneven pieces inside a long history are not a split question');
  perform t.ok(not exists (select 1 from core.supplier_flags(tn, aud) where supplier_id = busyn and flag = 'near_duplicate_invoice'), 'a 2 percent pair inside a long history is not a near-copy question');
end $$;
rollback;
