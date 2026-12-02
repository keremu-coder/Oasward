begin;
do $$
declare a jsonb := t.company('Mismatch'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; aud uuid := (a->>'auditor')::uuid; dir uuid := (a->>'director')::uuid;
  pay uuid := gen_random_uuid(); ok_pay uuid := gen_random_uuid(); own_pay uuid := gen_random_uuid();
begin
  perform core.use_tenant(tn);
  -- fixtures: one payment in mismatch (instructed by finance, confirmed by the auditor) and one that is simply confirmed
  set local session_replication_role = replica;
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, instructed_by, confirmed_by)
    values (pay, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'CONFIRMATION_MISMATCH', fin, fin, aud),
           (own_pay, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'CONFIRMATION_MISMATCH', fin, fin, own),
           (ok_pay, tn, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'CONFIRMED', fin, fin, aud);
  set local session_replication_role = origin;

  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, fin, pay, 'statement_misread', 'the statement line was read wrongly by the clerk'), 'permission_denied');
  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, own, ok_pay, 'statement_misread', 'the statement line was read wrongly by the clerk'), 'not_a_mismatch');
  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, own, pay, 'statement_misread', 'too short'), 'note_required');
  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, own, pay, 'made_up_outcome', 'the statement line was read wrongly by the clerk'), 'check');
  perform t.eq(core.resolve_mismatch(tn, own, pay, 'bank_corrected', 'The bank confirmed in writing it posted the wrong amount and corrected it.'), 'bank_corrected', 'the owner resolves it');
  perform t.eq((select state from core.payments where id = pay), 'CONFIRMATION_MISMATCH', 'the payment is still a mismatch, never turned into paid');
  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, own, pay, 'bank_corrected', 'The bank confirmed in writing it posted the wrong amount and corrected it.'), 'already_resolved');
  perform t.expect_error('delete from core.payment_mismatch_resolutions', 'append_only');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.mismatch_resolved'), 'the resolution is in the audit trail');
  perform t.expect_error(format('select core.resolve_mismatch(%L,%L,%L,%L,%L)', tn, own, own_pay, 'statement_misread', 'The statement line was read wrongly by the clerk here.'), 'separation_of_duties');
end $$;
rollback;
