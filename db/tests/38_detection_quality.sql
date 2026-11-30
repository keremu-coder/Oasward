-- Test 38: detection quality. Labelled scenarios with known ground truth, and the case-outcome report.
-- Fraud scenarios must be flagged. Look-alike legitimate scenarios are listed with what Oasward does today, including the ones it flags
-- when it should only ask. Fraud the rules cannot see is listed too, and asserted as a miss, so a future improvement has to change this test on purpose.
begin;
do $$
declare a jsonb := t.company('Labelled'); tn uuid; own uuid; fin uuid; proc uuid; aud uuid; dir uuid;
  s uuid[]; ac uuid[]; i int; n int; tp int := 0; fn_known int := 0; fp_known int := 0; q record; cs uuid; k int; b jsonb;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  s := array(select gen_random_uuid() from generate_series(1, 12)); ac := array(select gen_random_uuid() from generate_series(1, 12));
  set local session_replication_role = replica;
  -- suppliers 1..12: names Fraud-1.., Legit-..
  insert into core.suppliers (id, tenant_id, name, status, proposed_by)
    select s[g], tn, (case when g <= 4 or g in (9, 10, 11) then 'F' else 'L' end) || g || ' Ltd', 'verified', proc from generate_series(1, 12) g;
  -- accounts, all verified long ago except where the scenario says otherwise
  insert into core.supplier_bank_accounts (id, tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    select ac[g], tn, s[g], 'GTBank', lpad((1000000000 + g)::text, 10, '0'), 'Acct ' || g, 'verified', proc, fin, now() - interval '200 days' from generate_series(1, 12) g;
  -- F1 (supplier 1) and F1b (supplier 2) share one account number
  update core.supplier_bank_accounts set account_no = '2222222222' where supplier_id in (s[1], s[2]);
  -- F2 (3): three invoices just under the owner limit
  -- F3 (4): two invoices with the same exact amount in kobo
  -- F4 (9): account replaced and re-verified 5 days ago
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = s[9];
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, s[9], 'Access', '3333333333', 'New acct', 'verified', proc, fin, now() - interval '5 days');
  -- M1 (10): split below the limit with different amounts, summing far above it: not seen by any rule
  -- M2 (11): duplicate invoice with a one-naira difference: not seen
  -- L1 (5): rent, three equal monthly invoices; L2 (6): one invoice just under the limit; L3 (7): ordinary varied invoices; L4 (8): sister company sharing a paying account
  update core.supplier_bank_accounts set account_no = '4444444444' where supplier_id in (s[8], s[12]);
  for k in 1..3 loop
    insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values
      (tn, gen_random_uuid(), s[3], 'F2-' || k, 1, 95000000 + k * 1000, 'NGN', '1000000003', gen_random_uuid(), proc),
      (tn, gen_random_uuid(), s[5], 'L1-' || k, 1, 45000000, 'NGN', '1000000005', gen_random_uuid(), proc),
      (tn, gen_random_uuid(), s[7], 'L3-' || k, 1, 10000000 + k * 7777700, 'NGN', '1000000007', gen_random_uuid(), proc),
      (tn, gen_random_uuid(), s[10], 'M1-' || k, 1, 40000000 + k * 1230000, 'NGN', '1000000010', gen_random_uuid(), proc);
  end loop;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values
    (tn, gen_random_uuid(), s[4], 'F3-1', 1, 31250075, 'NGN', '1000000004', gen_random_uuid(), proc),
    (tn, gen_random_uuid(), s[4], 'F3-2', 1, 31250075, 'NGN', '1000000004', gen_random_uuid(), proc),
    (tn, gen_random_uuid(), s[6], 'L2-1', 1, 96000000, 'NGN', '1000000006', gen_random_uuid(), proc),
    (tn, gen_random_uuid(), s[11], 'M2-1', 1, 80000000, 'NGN', '1000000011', gen_random_uuid(), proc),
    (tn, gen_random_uuid(), s[11], 'M2-2', 1, 80000100, 'NGN', '1000000011', gen_random_uuid(), proc);
  update core.invoices set created_at = now() - (substr(invoice_no, 4)::int * interval '30 days') where invoice_no like 'L1-%';
  set local session_replication_role = origin;

  create temp table flagged on commit drop as select supplier_id, flag from core.supplier_flags(tn, aud);
  -- Fraud that must be seen
  perform t.ok(exists (select 1 from flagged where supplier_id = s[1] and flag = 'shared_bank_account'), 'F1 shell suppliers sharing one account');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[3] and flag = 'invoices_just_under_limit'), 'F2 invoices just under the limit');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[4] and flag = 'repeated_invoice_amount'), 'F3 repeated exact amount');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[9] and flag = 'account_changed_before') and exists (select 1 from flagged where supplier_id = s[9] and flag = 'account_recently_verified'), 'F4 account replaced and just verified');
  tp := 4;
  -- Closed in migration 038 (they were misses before).
  perform t.ok(exists (select 1 from flagged where supplier_id = s[10] and flag = 'invoices_split_under_limit'), 'M1 split below the limit with varied amounts');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[11] and flag = 'near_duplicate_invoice'), 'M2 near-duplicate invoice');
  tp := tp + 2;
  perform t.ok(not exists (select 1 from flagged where supplier_id in (s[5], s[6], s[7]) and flag in ('invoices_split_under_limit', 'near_duplicate_invoice')), 'look-alikes do not trip the new rules');
  fn_known := 0;
  -- Legitimate look-alikes
  perform t.ok(not exists (select 1 from flagged where supplier_id = s[6]), 'L2 one invoice near the limit is not flagged');
  perform t.ok(not exists (select 1 from flagged where supplier_id = s[7]), 'L3 ordinary varied invoices are not flagged');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[5] and flag = 'repeated_invoice_amount'), 'L1 monthly rent IS flagged today (known false positive)');
  perform t.ok(exists (select 1 from flagged where supplier_id = s[8] and flag = 'shared_bank_account'), 'L4 sister companies sharing an account ARE flagged today (known false positive)');
  fp_known := 2;
  raise notice 'labelled scenarios: fraud seen % of %, known misses %, known false positives % of 4 look-alikes', tp, tp + fn_known, fn_known, fp_known;

  -- Case outcomes: five closed cases on one rule, one on another
  for k in 1..6 loop
    cs := core.open_case(tn, aud, case when k <= 5 then 'rule_a' else 'rule_b' end, 'supplier', gen_random_uuid(), 'Look at finding ' || k, 'Will check the invoices', 'q');
    perform core.add_case_note(tn, aud, cs, 'Checked the paperwork and called them', null, 'q');
    perform core.close_case(tn, dir, cs, case when k in (1, 2) then 'confirmed' when k in (3, 4) then 'explained' else 'no_action' end, 'Decided after reading both notes', 'q');
  end loop;
  perform core.add_case_note(tn, aud, core.open_case(tn, aud, 'rule_c', 'supplier', gen_random_uuid(), 'Still waiting', 'Not looked at yet', 'q'), 'Nothing more yet', null, 'q');
  select * into q from core.detection_quality(tn, aud) where rule = 'rule_a';
  perform t.eq(q.opened, 5, 'rule_a opened'); perform t.eq(q.confirmed, 2, 'rule_a confirmed'); perform t.eq(q.share_confirmed, 0.40::numeric, 'rule_a share needs 5 closed');
  select * into q from core.detection_quality(tn, aud) where rule = 'rule_b';
  perform t.ok(q.share_confirmed is null, 'rule_b has 1 closed case: no share shown');
  select * into q from core.detection_quality(tn, aud) where rule = 'rule_c';
  perform t.eq(q.open_now, 1, 'rule_c still open');
  perform t.expect_error(format('select * from core.detection_quality(%L,%L)', tn, (a->>'employee')::uuid), 'permission_denied');
  b := t.company('Other');
  select count(*) into n from core.detection_quality((b->>'tenant')::uuid, (b->>'auditor')::uuid);
  perform t.eq(n, 0, 'another company sees none of it');
end $$;
rollback;
