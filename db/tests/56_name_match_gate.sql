-- Test 56 (migration 055): the name on the bank letter must match the account name and the supplier name, or a written exception is recorded.
begin;
create function t.proposed(a jsonb, p_name text, p_rc text, p_acct text, p_acct_name text, p_proposer text default 'procurement') returns uuid[] language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; s uuid; acct uuid; ev uuid;
begin
  perform core.use_tenant(tn);
  s := core.propose_supplier(tn, (a->>'procurement')::uuid, p_name, p_rc, null, 'c');
  perform core.verify_supplier(tn, (a->>'finance')::uuid, s, 'c');
  acct := core.propose_bank_account(tn, (a->>p_proposer)::uuid, s, 'Zenith', p_acct, p_acct_name, 'c');
  ev := core.submit_evidence(tn, (a->>'finance')::uuid, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/' || p_rc || '.pdf', sha256(p_rc::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  return array[s, acct, ev];
end $$;

do $$
declare a jsonb := t.company('Names'); tn uuid := (a->>'tenant')::uuid; aud uuid := (a->>'auditor')::uuid;
  p1 uuid[]; p2 uuid[]; p3 uuid[]; p4 uuid[];
begin
  -- The matching rule.
  perform t.ok(core.name_match('Okoro Supplies Ltd.', 'OKORO SUPPLIES LIMITED'), 'ending and case do not matter');
  perform t.ok(core.name_match('Okoro John', 'John Okoro'), 'word order does not matter');
  perform t.ok(core.name_match('Okoro Supplies', 'Okoro Supplies and Services Nigeria'), 'a shortened bank name still matches');
  perform t.ok(not core.name_match('Okoro John', 'Okoro Peter'), 'a shared surname alone is not a match');
  perform t.ok(not core.name_match('Dangote', 'Dangote Cement'), 'one word must be identical');
  perform t.ok(core.name_match('Dangote', 'DANGOTE LTD'), 'one identical word matches');
  perform t.ok(not core.name_match('', 'Okoro Supplies'), 'an empty name matches nothing');
  perform t.ok(not core.name_match('Okoro Supplies', 'Okoro Supplies Global Trading Services Ventures'), 'a much longer name is not a match');

  -- A clean verify.
  perform core.use_tenant(tn);
  p1 := t.proposed(a, 'Okoro Supplies Ltd', 'RC 700001', '2000000001', 'Okoro Supplies Limited');
  perform core.verify_bank_account(tn, aud, p1[2], p1[3], 'c', 'OKORO SUPPLIES LTD', null);
  perform t.eq((select status from core.supplier_bank_accounts where id = p1[2]), 'verified', 'matching letter verifies');
  perform t.ok((select (payload->>'name_checked')::boolean from core.audit_events where target_id = p1[2]::text and action = 'bank_account.verified'), 'the audit line says the name was checked');

  -- A letter in a different name is refused, with or without a thin reason.
  p2 := t.proposed(a, 'Eze Traders', 'RC 700002', '2000000002', 'Eze Traders');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'',''Chukwu Holdings'',null)', tn, aud, p2[2], p2[3]), 'name_mismatch');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'',''Chukwu Holdings'',''because'')', tn, aud, p2[2], p2[3]), 'name_mismatch');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'','''',null)', tn, aud, p2[2], p2[3]), 'letter_name_required');
  perform t.eq((select status from core.supplier_bank_accounts where id = p2[2]), 'proposed', 'a refused name leaves the account unverified');

  -- A proposer who typed a matching name against a letter that says something else is caught.
  p3 := t.proposed(a, 'Ade Foods', 'RC 700003', '2000000003', 'Ade Foods');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'',''Personal Account Bola'',null)', tn, aud, p3[2], p3[3]), 'name_mismatch');

  -- A real difference goes through with a written reason, and the reason is recorded.
  perform core.verify_bank_account(tn, aud, p2[2], p2[3], 'c', 'Chukwu Holdings', 'Eze Traders is the trading name of Chukwu Holdings, confirmed by CAC search');
  perform t.eq((select status from core.supplier_bank_accounts where id = p2[2]), 'verified', 'a written exception verifies');
  perform t.ok(exists (select 1 from core.audit_events where target_id = p2[2]::text and action = 'bank_account.name_exception' and payload->>'reason' like 'Eze Traders is the trading name%'), 'the exception is on the audit trail');
  perform t.ok(not (select (payload->>'name_checked')::boolean from core.audit_events where target_id = p2[2]::text and action = 'bank_account.verified'), 'the verified line says the name was not a clean match');

  -- The proposer still cannot verify, and the five-argument form is closed to the app.
  p4 := t.proposed(a, 'Bello Ventures', 'RC 700004', '2000000004', 'Bello Ventures', 'finance');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'',''Bello Ventures'',null)', tn, (a->>'finance')::uuid, p4[2], p4[3]), 'separation_of_duties');
  set local role oasward_app;
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,''c'')', tn, aud, p4[2], p4[3]), 'permission denied');
  perform t.expect_error(format('select core.name_match(%L,%L)', 'a', 'b'), 'permission denied');
  reset role;
end $$;
rollback;
