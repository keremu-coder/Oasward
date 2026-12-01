-- Test 40: the owner-approval limit is company policy. Owner only, bounded, audited, lowers at once, raises after 24 hours,
-- cannot be bypassed while a raise waits, and the detection rules read it.
begin;
do $$
declare a jsonb := t.company('Limit'); o jsonb := t.company('LimitOther'); tn uuid; own uuid; fin uuid; proc uuid; aud uuid; dir uuid; adm uuid; emp uuid; sysid uuid;
  b uuid; s uuid; s2 uuid; acct uuid; ev uuid; req uuid; q uuid; po uuid; r jsonb; n int; lim bigint; pend bigint; pf timestamptz;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; aud := (a->>'auditor')::uuid;
  dir := (a->>'director')::uuid; adm := (a->>'admin')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);

  -- default and who may read it
  perform t.eq(core.senior_limit(tn), 100000000::bigint, 'default limit is NGN 1,000,000');
  select limit_minor into lim from core.approval_limit(tn, aud);
  perform t.eq(lim, 100000000::bigint, 'an auditor can read the limit');
  perform t.expect_error(format('select * from core.approval_limit(%L,%L)', tn, emp), 'permission_denied');

  -- who may change it, and how
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,50000000,%L,%L)', tn, dir, 'Tighten for the audit period', 'x'), 'permission_denied');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,50000000,%L,%L)', tn, fin, 'Tighten for the audit period', 'x'), 'permission_denied');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,50000000,%L,%L)', tn, adm, 'Tighten for the audit period', 'x'), 'permission_denied');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,50000000,%L,%L)', tn, own, 'short', 'x'), 'reason_required');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,999999,%L,%L)', tn, own, 'Tighten for the audit period', 'x'), 'bad_limit');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,100000000001,%L,%L)', tn, own, 'Tighten for the audit period', 'x'), 'bad_limit');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,0,%L,%L)', tn, own, 'Tighten for the audit period', 'x'), 'bad_limit');
  perform t.expect_error(format('select core.set_approval_limit(%L,%L,100000000,%L,%L)', tn, own, 'Same as it is now ok', 'x'), 'no_change');
  perform t.eq(core.senior_limit(tn), 100000000::bigint, 'refused changes changed nothing');

  -- a flag appears only under a lower limit: three invoices of NGN 200,000 are under a quarter of NGN 1,000,000
  s2 := core.propose_supplier(tn, proc, 'Splitter Ltd', 'RC-2', null, 'c');
  set local session_replication_role = replica;
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by)
    select tn, gen_random_uuid(), s2, 'S' || g, 1, 20000000, 'NGN', '3000000003', gen_random_uuid(), proc from generate_series(1, 3) g;
  set local session_replication_role = origin;
  select count(*) into n from core.supplier_flags(tn, aud) where supplier_id = s2 and flag = 'invoices_split_under_limit';
  perform t.eq(n, 0, 'no split flag at the default limit');

  -- lowering applies at once
  r := core.set_approval_limit(tn, own, 50000000, 'Tighten for the audit period', 'x');
  perform t.eq(r->>'kind', 'lowered', 'lowered');
  perform t.eq(core.senior_limit(tn), 50000000::bigint, 'the lower limit is in force at once');
  select count(*) into n from core.supplier_flags(tn, aud) where supplier_id = s2 and flag = 'invoices_split_under_limit' and detail like '%each under NGN 500,000%';
  perform t.eq(n, 1, 'the detection rule reads the new limit and says it');

  -- an order above the new limit needs the owner or a director
  b := core.create_budget(tn, fin, 'Ops', 10000000000, 'NGN', current_date, current_date + 90, 'c');
  s := core.propose_supplier(tn, proc, 'Okoro Supplies Ltd', 'RC-1', null, 'c');
  perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES LTD', 'c');
  ev := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct::text, 'bank_confirmation', 'bank letter', 's3://e/b.pdf', sha256('b'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev, aud, 'ACCEPTED', null, null);
  perform core.verify_bank_account(tn, aud, acct, ev, 'c');
  perform core.declare_interest(tn, proc, s, 'none', '', 'c');
  perform core.declare_interest(tn, dir, s, 'none', '', 'c');
  perform core.declare_interest(tn, fin, s, 'none', '', 'c');
  req := core.submit_requisition(tn, emp, 'Generators for depot', 600000000, 'NGN', b, 'c');
  perform core.decide_requisition(tn, dir, req, 'approve', 'needed for depot', 'c');
  q := core.record_quotation(tn, proc, req, s, 580000000, 'NGN', current_date + 30,
    core.submit_evidence(tn, proc, null, 'requisition', req::text, 'external_document', 'pdf', 's3://e/q.pdf', sha256('q'::bytea), now(), null, '', 'c'), 'c');
  po := core.create_purchase_order(tn, proc, req, s, q, 580000000, 'only one supplier stocks this model locally', 'c');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,%L,%L,%L)', tn, fin, po, 'approve', 'approved against quotation', 'c'), 'senior_approval_required');

  -- raising waits 24 hours; until then the old limit governs and the bypass fails
  r := core.set_approval_limit(tn, own, 800000000, 'Larger orders are routine now', 'x');
  perform t.eq(r->>'kind', 'raise_scheduled', 'raise is scheduled, not applied');
  perform t.eq(core.senior_limit(tn), 50000000::bigint, 'the old limit still governs');
  select limit_minor, pending_minor, pending_from into lim, pend, pf from core.approval_limit(tn, aud);
  perform t.ok(lim = 50000000 and pend = 800000000 and pf > now() + interval '23 hours', 'the waiting raise is visible to the auditor');
  perform t.expect_error(format('select core.decide_purchase_order(%L,%L,%L,%L,%L,%L)', tn, fin, po, 'approve', 'approved against quotation', 'c'), 'senior_approval_required');

  -- time passes (the test moves the clock by moving the stored time)
  update core.procurement_policy set senior_approval_pending_from = now() - interval '1 minute' where tenant_id = tn;
  perform t.eq(core.senior_limit(tn), 800000000::bigint, 'after 24 hours the raise is in force');
  perform core.decide_purchase_order(tn, fin, po, 'approve', 'approved against quotation', 'c');
  perform t.eq((select state from core.purchase_orders where id = po), 'APPROVED', 'finance can approve below the new limit');

  -- a due raise is stored before the next change, and a lower limit clears nothing else
  r := core.set_approval_limit(tn, own, 100000000, 'Back to the standard limit', 'x');
  perform t.eq(r->>'kind', 'lowered', 'lowered again');
  perform t.eq(core.senior_limit(tn), 100000000::bigint, 'limit is the standard one again');
  perform t.ok((select senior_approval_pending_minor is null from core.procurement_policy where tenant_id = tn), 'nothing is left waiting');

  -- asking for the current limit while a raise waits cancels the raise
  perform core.set_approval_limit(tn, own, 900000000, 'Planned raise for the new contract', 'x');
  r := core.set_approval_limit(tn, own, 100000000, 'Contract fell through, cancel it', 'x');
  perform t.eq(r->>'kind', 'raise_cancelled', 'raise cancelled');
  perform t.eq(core.senior_limit(tn), 100000000::bigint, 'limit unchanged after the cancel');

  -- history cannot be edited, and is audited
  select count(*) into n from core.approval_limit_history(tn, aud);
  perform t.eq(n, 5, 'five recorded changes');
  perform t.expect_error('update core.policy_changes set reason = ''edited reason here''', 'append_only');
  perform t.expect_error('delete from core.policy_changes', 'append_only');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action like 'policy.approval_limit_%'), 5, 'each change is in the audit trail');

  -- another company sees none of it and its limit is untouched
  perform core.use_tenant((o->>'tenant')::uuid);
  set local role oasward_app;
  perform t.eq((select count(*)::int from core.policy_changes), 0, 'the other company sees no changes');
  reset role;
  perform t.eq(core.senior_limit((o->>'tenant')::uuid), 100000000::bigint, 'the other company still has the default');
end $$;
rollback;
