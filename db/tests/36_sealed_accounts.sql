-- Test 36: sealed (encrypted) account numbers behave like plain ones for every check, and never leak beyond the last four digits.
begin;
do $$
declare a jsonb := t.company('Sealed'); tn uuid; fin uuid; proc uuid; aud uuid; s1 uuid := gen_random_uuid(); ac1 uuid := gen_random_uuid(); w1 uuid := gen_random_uuid(); w2 uuid := gen_random_uuid();
  tok text := 'v1.4321.' || repeat('Ab3_-', 9); n int; d text;
begin
  tn := (a->>'tenant')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; aud := (a->>'auditor')::uuid;
  perform core.use_tenant(tn);
  perform t.eq(core.acct_last4(tok), '4321', 'last four are read from a sealed value');
  perform t.eq(core.acct_last4('0123456789'), '6789', 'last four are read from a plain value');
  perform t.ok(core.acct_ok(tok) and core.acct_ok('0123456789'), 'both shapes are accepted');
  perform t.ok(not core.acct_ok('12345') and not core.acct_ok('v1.43.short') and not core.acct_ok(' 0123456789'), 'other shapes are refused');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Hilltop Ltd', 'verified', proc);
  insert into core.supplier_bank_accounts (id, tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (ac1, tn, s1, 'GTBank', tok, 'Hilltop Ltd', 'verified', proc, fin, now() - interval '40 days');
  insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by)
    values (w1, tn, 'Emeka Obi', 'Driver', 15000000, 'GTBank', tok, 'VERIFIED', fin);
  set local session_replication_role = origin;
  -- the same sealed number in two places is still found
  select detail into d from core.insider_flags(tn, aud) where rule = 'worker_paid_to_supplier_account' and subject_id = w1;
  perform t.ok(d is not null, 'a worker paid into a supplier account is found when both are sealed');
  perform t.ok(d like '%ending 4321%' and d not like '%Ab3_-%', 'the finding shows the last four and never the sealed value');
  -- a second live worker on the same sealed number is refused
  perform t.expect_error(format('insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by) values (%L,%L,''Ada'',''Clerk'',1000000,''Zenith'',%L,''PROPOSED'',%L)', w2, tn, tok, fin), 'one_live_worker_per_account');
  -- a plain number is not the same as the sealed one, so a backfill must seal every row
  insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by)
    values (w2, tn, 'Ada Nwosu', 'Clerk', 1000000, 'Zenith', '0123456789', 'PROPOSED', fin);
  perform t.eq((select count(*)::int from core.workers where tenant_id = tn), 2, 'a plain number is still accepted before the backfill');
  perform t.expect_error(format('update core.workers set account_number = ''v1.43.short'' where id = %L', w2), 'workers_account_number_check');
end $$;
rollback;
