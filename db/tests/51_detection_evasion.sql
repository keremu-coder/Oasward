-- Test 51: a supplier that takes over an account another supplier has just left is flagged (migration 050), and nothing else changes.
begin;
do $$
declare a jsonb := t.company('Evasion'); tn uuid; pr uuid; fin uuid; aud uuid; x uuid := gen_random_uuid(); y uuid := gen_random_uuid(); z uuid := gen_random_uuid(); n int;
begin
  tn := (a->>'tenant')::uuid; pr := (a->>'procurement')::uuid; fin := (a->>'finance')::uuid; aud := (a->>'auditor')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (x, tn, 'First holder Ltd', 'verified', pr), (y, tn, 'Taker Ltd', 'verified', pr), (z, tn, 'Unrelated Ltd', 'verified', pr);
  -- X held 3000000001, then moved to 3000000002. Y now holds 3000000001. Z is unrelated.
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at) values
    (tn, x, 'GTBank', '3000000001', 'x old', 'superseded', pr, fin, now() - interval '300 days'),
    (tn, x, 'GTBank', '3000000002', 'x new', 'verified', pr, fin, now() - interval '200 days'),
    (tn, y, 'GTBank', '3000000001', 'y holder', 'verified', pr, fin, now() - interval '200 days'),
    (tn, z, 'GTBank', '3000000009', 'z holder', 'verified', pr, fin, now() - interval '200 days');
  set local session_replication_role = origin;
  create temp table fl on commit drop as select supplier_id, flag, detail from core.supplier_flags(tn, aud);
  perform t.ok(exists (select 1 from fl where supplier_id = y and flag = 'shared_bank_account' and detail like '%earlier the account of First holder Ltd%'), 'the taker is flagged');
  select count(*) into n from fl where supplier_id = y and flag = 'shared_bank_account'; perform t.eq(n, 1, 'flagged once');
  perform t.ok(not exists (select 1 from fl where supplier_id = z), 'an unrelated supplier is quiet');
  perform t.ok(not exists (select 1 from fl where supplier_id = x and flag = 'shared_bank_account'), 'the supplier that moved is not flagged for sharing');
  perform t.expect_error(format('select * from core.supplier_flags(%L,%L)', tn, (a->>'employee')::uuid), 'permission_denied');
end $$;
rollback;
