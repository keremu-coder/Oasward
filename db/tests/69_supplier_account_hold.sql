-- Test 69: a payment to an account tied to someone else is held for the owner; a clean account is not.
begin;
do $$
declare a jsonb := t.company('AcctHold'); tn uuid; own uuid; fin uuid; proc uuid; r jsonb;
  s uuid[] := array(select gen_random_uuid() from generate_series(1,6));
  ac uuid[] := array(select gen_random_uuid() from generate_series(1,7));
  o uuid[] := array(select gen_random_uuid() from generate_series(1,4));
  i uuid[] := array(select gen_random_uuid() from generate_series(1,4));
  n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) select s[g], tn, 'Supplier ' || g, 'verified', proc from generate_series(1,6) g;
  -- s1 shares 1111111111 with s2; s3 has a clean account; s4's account is a worker's; s5's account was earlier s6's (s6 changed account)
  insert into core.supplier_bank_accounts (id, tenant_id, supplier_id, bank_name, account_no, account_name, status, verified_at, proposed_by) values
    (ac[1], tn, s[1], 'Zenith', '1111111111', 'SUPPLIER 1', 'verified', now() - interval '400 days', proc),
    (ac[2], tn, s[2], 'Zenith', '1111111111', 'SUPPLIER 2', 'verified', now() - interval '400 days', proc),
    (ac[3], tn, s[3], 'Zenith', '2222222222', 'SUPPLIER 3', 'verified', now() - interval '400 days', proc),
    (ac[4], tn, s[4], 'Zenith', '3333333333', 'SUPPLIER 4', 'verified', now() - interval '400 days', proc),
    (ac[5], tn, s[5], 'Zenith', '4444444444', 'SUPPLIER 5', 'verified', now() - interval '400 days', proc),
    (ac[6], tn, s[6], 'Zenith', '4444444444', 'SUPPLIER 6 OLD', 'superseded', now() - interval '500 days', proc),
    (ac[7], tn, s[6], 'Zenith', '5555555555', 'SUPPLIER 6', 'verified', now() - interval '300 days', proc);
  insert into core.workers (tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by) values (tn, 'A Worker', 'Driver', 10000000, 'Zenith', '3333333333', 'VERIFIED', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o[1], tn, gen_random_uuid(), s[1], ac[1], 5000000, 'NGN', 'APPROVED', proc), (o[2], tn, gen_random_uuid(), s[3], ac[3], 5000000, 'NGN', 'APPROVED', proc),
    (o[3], tn, gen_random_uuid(), s[4], ac[4], 5000000, 'NGN', 'APPROVED', proc), (o[4], tn, gen_random_uuid(), s[5], ac[5], 5000000, 'NGN', 'APPROVED', proc);
  insert into core.invoices (id, tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, state, submitted_by)
    select i[g], tn, o[g], (select supplier_id from core.purchase_orders where id = o[g]), 'INV' || g, 1, 1000000, 'NGN', '0000000000', gen_random_uuid(), 'MATCHED', fin from generate_series(1,4) g;
  set local session_replication_role = origin;

  r := core.request_payment(tn, own, i[1], 'c');
  perform t.eq(r->>'state', 'HELD', 'an account shared with another supplier is held');
  perform t.ok((r->'reasons') ? 'account_shared_with_supplier', 'and says why');
  r := core.request_payment(tn, own, i[2], 'c');
  perform t.eq(r->>'state', 'PENDING_APPROVAL', 'a clean account is not held');
  r := core.request_payment(tn, own, i[3], 'c');
  perform t.ok((r->'reasons') ? 'account_shared_with_worker', 'an account a staff member is paid into is held');
  r := core.request_payment(tn, own, i[4], 'c');
  perform t.ok((r->'reasons') ? 'account_was_other_supplier', 'an account that was earlier another supplier''s is held');
end $$;
rollback;
