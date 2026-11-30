-- Test 39: explaining a flag keeps it visible, is bounded, audited and cannot cover a new finding.
begin;
do $$
declare a jsonb := t.company('Explain'); tn uuid; own uuid; fin uuid; proc uuid; aud uuid; dir uuid; s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); x uuid; n int; d text;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Landlord Ltd', 'verified', proc), (s2, tn, 'Bank Changer Ltd', 'verified', proc);
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values
    (tn, gen_random_uuid(), s1, 'R1', 1, 45000000, 'NGN', '1000000001', gen_random_uuid(), proc), (tn, gen_random_uuid(), s1, 'R2', 1, 45000000, 'NGN', '1000000001', gen_random_uuid(), proc);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by) values (tn, s2, 'GTBank', '2000000002', 'Old', 'superseded', proc);
  set local session_replication_role = origin;
  select detail into d from core.supplier_flags(tn, aud) where supplier_id = s1 and flag = 'repeated_invoice_amount';
  perform t.ok(d like '2 invoices%', 'flag raised: ' || coalesce(d, 'none'));
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,90,%L)', tn, aud, s1, 'repeated_invoice_amount', d, 'Monthly office rent, lease on file', 'x'), 'permission_denied');
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,90,%L)', tn, own, s2, 'account_changed_before', 'x', 'The supplier told us so by phone', 'x'), 'not_explainable');
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,90,%L)', tn, own, s1, 'repeated_invoice_amount', d, 'short', 'x'), 'reason_required');
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,400,%L)', tn, own, s1, 'repeated_invoice_amount', d, 'Monthly office rent, lease on file', 'x'), 'bad_days');
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,90,%L)', tn, own, s1, 'repeated_invoice_amount', '2 invoices for exactly NGN 1 (00 kobo)', 'Monthly office rent, lease on file', 'x'), 'finding_not_found');
  x := core.explain_flag(tn, own, s1, 'repeated_invoice_amount', d, 'Monthly office rent, lease on file', 90, 'x');
  select count(*) into n from core.supplier_flags(tn, aud) where supplier_id = s1 and flag = 'repeated_invoice_amount';
  perform t.eq(n, 1, 'the flag is still raised after it is explained');
  select count(*) into n from core.active_flag_explanations(tn, aud) where supplier_id = s1;
  perform t.eq(n, 1, 'one active explanation');
  -- a third invoice for the same amount: same finding, still explained (count is not part of the key)
  set local session_replication_role = replica;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values (tn, gen_random_uuid(), s1, 'R3', 1, 45000000, 'NGN', '1000000001', gen_random_uuid(), proc);
  set local session_replication_role = origin;
  select count(*) into n from core.active_flag_explanations(tn, aud) e join core.supplier_flags(tn, aud) f on f.supplier_id = e.supplier_id and f.flag = e.flag and regexp_replace(f.detail, '^[0-9]+ ', '') = e.finding_key;
  perform t.eq(n, 1, 'same amount still matches the explanation');
  -- a different amount is a new finding and is not covered
  set local session_replication_role = replica;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values
    (tn, gen_random_uuid(), s1, 'X1', 1, 99000000, 'NGN', '1000000001', gen_random_uuid(), proc), (tn, gen_random_uuid(), s1, 'X2', 1, 99000000, 'NGN', '1000000001', gen_random_uuid(), proc);
  set local session_replication_role = origin;
  select count(*) into n from core.supplier_flags(tn, aud) f where f.supplier_id = s1 and f.flag = 'repeated_invoice_amount'
    and not exists (select 1 from core.active_flag_explanations(tn, aud) e where e.supplier_id = f.supplier_id and e.flag = f.flag and e.finding_key = regexp_replace(f.detail, '^[0-9]+ ', ''));
  perform t.eq(n, 1, 'a different amount is a new, unexplained finding');
  insert into core.interest_declarations (tenant_id, identity_id, supplier_id, relationship) values (tn, own, s1, 'family');
  perform t.expect_error(format('select core.explain_flag(%L,%L,%L,%L,%L,%L,90,%L)', tn, own, s1, 'repeated_invoice_amount', d, 'Monthly office rent, lease on file', 'x'), 'conflict_of_interest');
  perform t.expect_error('update core.flag_explanations set reason = ''changed my mind here''', 'append_only');
  perform t.expect_error('delete from core.flag_explanations', 'append_only');
  perform core.withdraw_flag_explanation(tn, aud, x, 'x');
  select count(*) into n from core.active_flag_explanations(tn, aud);
  perform t.eq(n, 0, 'withdrawn');
  perform t.expect_error(format('select core.withdraw_flag_explanation(%L,%L,%L,%L)', tn, aud, x, 'x'), 'explanation_not_found');
  perform t.ok((select count(*) from core.audit_events where tenant_id = tn and action in ('flag.explained', 'flag.explanation_withdrawn')) = 2, 'both are in the audit trail');
end $$;
rollback;
