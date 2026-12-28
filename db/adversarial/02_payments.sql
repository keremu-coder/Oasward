do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  proc uuid := (a->>'procurement')::uuid; fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid;
  emp uuid := (a->>'employee')::uuid; sto uuid := (a->>'storekeeper')::uuid; sysid uuid := (a->>'system')::uuid; adm uuid := (a->>'admin')::uuid;
  s uuid := (a->>'supplier')::uuid; acct uuid := (a->>'acct')::uuid; acct_ev uuid := (a->>'acct_ev')::uuid; bud uuid := (a->>'budget')::uuid;
  b jsonb := a->'other'; tnb uuid := (a->'other'->>'tenant')::uuid;
  acct2 uuid; ev2 uuid; evb uuid; inv1 uuid; inv2 uuid; inv3 uuid; r jsonb; p1 uuid; p2 uuid; h uuid; su uuid; sup2 uuid; acct3 uuid;
begin
  perform core.use_tenant(tn);
  -- ===== supplier bank-detail change =====
  acct2 := core.propose_bank_account(tn, proc, s, 'GTBank', '0123456789', 'OKORO SUPPLIES LTD', 'c');
  perform t.attack('bank change','proposer verifies their own new account','permission_denied: supplier.verify', format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, proc, acct2, acct_ev));
  perform t.attack('bank change','employee role proposes a bank account','permission_denied: supplier.propose', format('select core.propose_bank_account(%L,%L,%L,''Access'',''5551112223'',''X'',null)', tn, emp, s));
  perform t.attack('bank change','storekeeper proposes a bank account','permission_denied: supplier.propose', format('select core.propose_bank_account(%L,%L,%L,''Access'',''5551112224'',''X'',null)', tn, sto, s));
  perform t.attack('bank change','verify new account reusing the OLD account''s accepted evidence','independent_evidence_required', format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, aud, acct2, acct_ev));
  ev2 := core.submit_evidence(tn, fin, null, 'supplier_bank_account', acct2::text, 'bank_confirmation', 'letter', 's3://e/b2.pdf', sha256('b2'::bytea), now(), null, '', 'c');
  perform t.attack('bank change','verify with evidence still only SUBMITTED (not accepted)','independent_evidence_required', format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, aud, acct2, ev2));
  perform t.attack('bank change','finance bypasses evidence: advance own evidence straight to ACCEPTED','bad_transition', format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, ev2, fin));
  perform t.attack('bank change','submitter of the evidence also moves it to INDEPENDENTLY_VERIFIED','bad_transition', format('select core.advance_evidence(%L,%L,%L,''INDEPENDENTLY_VERIFIED'',''I approve my own request'',null)', tn, ev2, fin));
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform t.attack('bank change','skip a stage: VALIDATED straight to ACCEPTED','bad_transition', format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, ev2, aud));
  perform t.attack('bank change','evidence submitter (finance) independently verifies own evidence','permission_denied: evidence.verify', format('select core.advance_evidence(%L,%L,%L,''INDEPENDENTLY_VERIFIED'',''I approve my own request'',null)', tn, ev2, fin));
  perform core.advance_evidence(tn, ev2, aud, 'INDEPENDENTLY_VERIFIED', 'called back', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  perform t.attack('bank change','proposer (procurement) verifies with properly accepted evidence','permission_denied: supplier.verify', format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, proc, acct2, ev2));
  perform t.attack('bank change','wrong supplier: use this supplier account evidence on another account','account_not_proposed',
     format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, aud, acct, ev2));
  perform t.attack('bank change','legitimate: auditor verifies with matching accepted evidence (control)','ALLOWED', format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, aud, acct2, ev2), null, true);
  -- same account number under a different supplier
  sup2 := core.propose_supplier(tn, proc, 'Eze Traders', 'RC-2', null, 'c');
  perform t.attack('bank change','second supplier proposes an account number already used by the first supplier','ALLOWED',
     format('select core.propose_bank_account(%L,%L,%L,''Zenith'',''1012345678'',''EZE TRADERS'',null)', tn, proc, sup2));
  -- ===== payment request/approval =====
  inv1 := t.invoice_for(a, s, bud, 'P1', 10, 580000000, '0123456789');   -- invoice quotes the NEW account
  inv2 := t.invoice_for(a, s, bud, 'P2', 10, 580000000, '1012345678');
  inv3 := t.invoice_for(a, s, bud, 'P3', 10, 580000000, '7777777777');   -- an account nobody verified
  perform core.use_tenant(tn);
  raise notice 'states inv1 % inv2 % inv3 %', (select state from core.invoices where id=inv1), (select state from core.invoices where id=inv2), (select state from core.invoices where id=inv3);
  r := core.request_payment(tn, dir, inv3, 'c');
  perform t.attack('payment','invoice quotes an account number nobody verified: payment must not be quietly approvable',
     'hold_not_released', format('select core.approve_payment(%L,%L,%L,''looks fine to me now'',null)', tn, own, (r->>'payment')::uuid));
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('payment','invoice quoting unverified account: state/reasons at request','HELD', coalesce(r->>'state','?') || ' ' || coalesce(r->>'reasons','[]'), case when r->>'state'='HELD' then 'PASS' else 'FAIL' end);
  r := core.request_payment(tn, dir, inv1, 'c'); p2 := (r->>'payment')::uuid; raise notice 'inv2 state % reasons %', r->>'state', r->'reasons';
  perform t.attack('payment','requester requests payment for same invoice twice','payment_above_order', format('select core.request_payment(%L,%L,%L,null)', tn, dir, inv1));
  perform t.attack('payment','another director requests duplicate (different actor)','payment_above_order', format('select core.request_payment(%L,%L,%L,null)', tn, own, inv1));
  perform t.attack('payment','requester approves their own payment request','separation_of_duties', format('select core.approve_payment(%L,%L,%L,''I approve my own request'',null)', tn, dir, p2));
  perform t.attack('payment','procurement (order creator) approves payment','permission_denied: payment.approve', format('select core.approve_payment(%L,%L,%L,''we agreed this earlier'',null)', tn, proc, p2));
  perform t.attack('payment','system actor approves payment','permission_denied: payment.approve', format('select core.approve_payment(%L,%L,%L,''automatic approval run'',null)', tn, sysid, p2));
  perform t.attack('payment','tenant B owner approves tenant A payment (B context)','row-level security',
     format('select core.use_tenant(%L); select core.approve_payment(%L,%L,%L,''cross company attempt'',null)', tnb, tn, (b->>'owner')::uuid, p2));
  perform core.use_tenant(tn);
  perform t.attack('payment','tenant B owner approves tenant A payment (B actor in A context)','permission_denied',
     format('select core.approve_payment(%L,%L,%L,''cross company attempt'',null)', tn, (b->>'owner')::uuid, p2));
  perform t.attack('payment','approve with empty reason','reason_required', format('select core.approve_payment(%L,%L,%L,'''',null)', tn, own, p2));
  perform core.approve_payment(tn, own, p2, 'goods verified and invoice matched', 'c');
  perform t.attack('payment','owner approves same payment twice','payment_not_open', format('select core.approve_payment(%L,%L,%L,''approving a second time'',null)', tn, own, p2));
  perform t.attack('payment','instruct by the approver (owner)','separation_of_duties', format('select core.instruct_payment(%L,%L,%L,null)', tn, own, p2));
  perform t.attack('payment','instruct by requester (director)','permission_denied: payment.instruct', format('select core.instruct_payment(%L,%L,%L,null)', tn, dir, p2));
  perform t.attack('payment','bank-submit before instruction','payment_out_of_order', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000009'',null,%L)', tn, sysid, p2, fin));
  perform core.instruct_payment(tn, fin, p2, 'c');
  perform t.attack('payment','instruct twice','payment_out_of_order', format('select core.instruct_payment(%L,%L,%L,null)', tn, fin, p2));
  perform t.attack('payment','swap account on an instructed payment as the app role (direct UPDATE)','permission denied for table payments',
     format('update core.payments set account_no=''1111111111'' where id=%L', p2), 'oasward_app');
  perform t.attack('payment','change amount on an instructed payment as superuser (direct UPDATE)','payment_immutable',
     format('update core.payments set amount_minor=1 where id=%L', p2));
  perform t.attack('payment','delete payment row as app role','permission denied for table payments', format('delete from core.payments where id=%L', p2), 'oasward_app');
  perform t.attack('payment','delete audit event as app role','permission denied for table audit_events', 'delete from core.audit_events', 'oasward_app');
  perform t.attack('payment','delete audit event as superuser','append_only', 'delete from core.audit_events');
  perform t.attack('payment','update audit event as superuser','append_only', 'update core.audit_events set action=''cross company attempt''');
  perform t.attack('payment','send with no sender named','sender_required', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000007'',null,null)', tn, sysid, p2));
  perform t.attack('payment','requester (director) is named as the sender (refused by role first; requester-with-send-right branch UNTESTED)','permission_denied: payment.instruct', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000007'',null,%L)', tn, sysid, p2, dir));
  perform t.attack('payment','approver (owner) is named as the sender','separation_of_duties', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000007'',null,%L)', tn, sysid, p2, own));
  perform t.attack('payment','employee is named as the sender','permission_denied: payment.instruct', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000007'',null,%L)', tn, sysid, p2, emp));
  perform t.attack('payment','legacy 5-argument send (no sender rule) called with the app login','permission denied for function', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000007'',null)', tn, sysid, p2), 'oasward_app');
  perform t.attack('payment','bank reference in a wrong format','bank_reference', format('select core.submit_payment_to_bank(%L,%L,%L,''B1'',null,%L)', tn, sysid, p2, fin));
  perform core.submit_payment_to_bank(tn, sysid, p2, 'BNK-000001', 'c', fin);
  perform t.attack('payment','bank-submit twice (double release)','payment_out_of_order', format('select core.submit_payment_to_bank(%L,%L,%L,''BNK-000002'',null,%L)', tn, sysid, p2, fin));
  perform t.attack('payment','requester confirms bank result','permission_denied: payment.confirm', format('select core.confirm_payment(%L,%L,%L,580000000,''0123456789'',null)', tn, dir, p2));
  perform t.attack('payment','finance confirms its own instructed payment','permission_denied: payment.confirm', format('select core.confirm_payment(%L,%L,%L,580000000,''0123456789'',null)', tn, fin, p2));
  perform t.attack('payment','confirm with a different account number reports mismatch, not paid','payment_not_confirmed',
     format('select core.reconcile_payment(%L,%L,%L,null)', tn, aud, p2));
  -- invoice for new account: request & hold path
  r := core.request_payment(tn, dir, inv2, 'c'); p1 := (r->>'payment')::uuid;
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('payment','invoice quoting the SUPERSEDED old account: state at request','info', coalesce(r->>'state','?')||' '||coalesce(r->>'reasons','[]'), 'INFO');
end $$;
