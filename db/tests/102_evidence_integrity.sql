-- Test 102 (migration 081, R-03): evidence integrity. Direct database attempts, application-role attempts, privilege escalation, replay, reuse, coordinated insiders.
begin;
create function t.ev(a jsonb, p_by uuid, p_type text, p_ref text, p_tag text, p_etype text default 'physical_measurement') returns uuid
language plpgsql as $$
begin
  return core.submit_evidence((a->>'tenant')::uuid, p_by, null, p_type, p_ref, p_etype, 'fixture', 's3://e/' || p_tag, sha256(p_tag::bytea), now(), null, '', 'c');
end $$;
create function t.ev_accepted(a jsonb, p_by uuid, p_type text, p_ref text, p_tag text, p_etype text default 'physical_measurement') returns uuid
language plpgsql as $$
declare tn uuid := (a->>'tenant')::uuid; e uuid := t.ev(a, p_by, p_type, p_ref, p_tag, p_etype);
begin
  perform core.advance_evidence(tn, e, (a->>'system')::uuid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, e, (a->>'owner')::uuid, 'ACCEPTED', null, null);
  return e;
end $$;
do $$
declare a jsonb := t.company('EvInt'); b jsonb := t.company('EvIntOther'); tn uuid; tb uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid; emp uuid; sysid uuid;
  e1 uuid; e2 uuid; e3 uuid; e4 uuid; r uuid; item uuid; item2 uuid; w uuid; cs uuid; n int; cnt uuid; s uuid; acct uuid; acct2 uuid; ev uuid; h bytea;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid; emp := (a->>'employee')::uuid; sysid := (a->>'system')::uuid; tb := (b->>'tenant')::uuid;
  perform core.use_tenant(tn);

  -- 1 + 4. the same file for the same subject, whatever the other details say
  e1 := t.ev(a, fin, 'delivery', 'subj-1', 'file-A');
  perform t.expect_error(format('select core.submit_evidence(%L,%L,null,''delivery'',''subj-1'',''inspection'',''other source'',''s3://e/other-path'',sha256(''file-A''::bytea),now()-interval ''3 days'',''phone-9'',''a different note'',null)', tn, fin), 'evidence_duplicate');
  perform t.expect_error(format('insert into core.evidence_objects (tenant_id,subject_type,subject_ref,evidence_type,source_identity,submitted_by,storage_ref,sha256) values (%L,''delivery'',''subj-1'',''inspection'',''x'',%L,''s3://e/direct'',sha256(''file-A''::bytea))', tn, aud), 'evidence_duplicate');
  perform t.expect_error(format('select core.submit_evidence(%L,%L,null,''delivery'',''subj-1'',''physical_measurement'',''x'',''s3://e/file-A-2'',sha256(''file-A''::bytea),now(),null,'''',null)', tn, dir), 'evidence_duplicate');
  -- a rejected copy may be tried again with the same file, but that is recorded and must be ruled on
  e2 := t.ev(a, fin, 'delivery', 'subj-2', 'file-B');
  perform core.advance_evidence(tn, e2, aud, 'REJECTED', 'wrong photo', null);
  e3 := core.submit_evidence(tn, fin, null, 'delivery', 'subj-2', 'physical_measurement', 'retry', 's3://e/file-B-retry', sha256('file-B'::bytea), now(), null, '', 'c');
  perform t.eq((select kind from core.evidence_reuse where evidence_id = e3 and prior_id = e2), 'after_rejection', 'a retry of a rejected file is linked');

  -- 2. future-dated evidence and forged times
  perform t.expect_error(format('select core.submit_evidence(%L,%L,null,''delivery'',''subj-3'',''physical_measurement'',''x'',''s3://e/f1'',sha256(''f1''::bytea),now()+interval ''10 days'',null,'''',null)', tn, fin), 'evidence_future_dated');
  perform t.expect_error(format('select core.submit_evidence(%L,%L,null,''delivery'',''subj-3'',''physical_measurement'',''x'',''s3://e/f1'',sha256(''f1''::bytea),now()+interval ''6 minutes'',null,'''',null)', tn, fin), 'evidence_future_dated');
  perform t.ok(core.submit_evidence(tn, fin, null, 'delivery', 'subj-3', 'physical_measurement', 'x', 's3://e/f2', sha256('f2'::bytea), now() + interval '2 minutes', null, '', 'c') is not null, 'a clock a little fast is tolerated');
  insert into core.evidence_objects (tenant_id, subject_type, subject_ref, evidence_type, source_identity, submitted_by, storage_ref, sha256, captured_at, created_at)
    values (tn, 'delivery', 'subj-4', 'inspection', 'x', fin, 's3://e/f4', sha256('f4'::bytea), now() - interval '30 days', now() - interval '30 days') returning id into e4;
  perform t.ok((select captured_at >= now() and created_at >= now() from core.evidence_objects where id = e4), 'a forged capture time is replaced by the server clock');
  insert into core.evidence_custody (tenant_id, evidence_id, action, actor, at) values (tn, e4, 'accessed', aud, now() - interval '30 days');
  perform t.ok((select max(at) >= now() from core.evidence_custody where evidence_id = e4 and action = 'accessed'), 'a forged custody time is replaced by the server clock');

  -- 3 + 10. altering, concealing, deleting
  perform t.expect_error(format('update core.evidence_objects set sha256 = sha256(''forged''::bytea) where id = %L', e1), 'evidence_immutable');
  perform t.expect_error(format('update core.evidence_objects set storage_ref = ''s3://e/swapped'' where id = %L', e1), 'evidence_immutable');
  perform t.expect_error(format('update core.evidence_objects set known_limitations = ''none'' where id = %L', e1), 'evidence_immutable');
  perform t.expect_error(format('update core.evidence_objects set state = ''ACCEPTED'' where id = %L', e1), 'evidence_state_direct');
  perform t.expect_error('delete from core.evidence_objects', 'append_only');
  perform t.expect_error('truncate core.evidence_objects cascade', 'append_only');
  perform t.expect_error('truncate core.evidence_custody', 'append_only');
  perform t.expect_error('update core.evidence_custody set detail = ''x''', 'append_only');
  perform t.expect_error('delete from core.evidence_custody', 'append_only');
  r := t.ev_accepted(a, fin, 'delivery', 'subj-5', 'file-C');
  perform t.expect_error(format('update core.evidence_objects set state = ''SUBMITTED'' where id = %L', r), 'evidence_state_direct');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''REJECTED'',''hide it'',null)', tn, r, own), 'accepted_evidence_is_not_rejected');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''VALIDATED'',''again'',null)', tn, r, sysid), 'bad_transition');
  -- even with the switch set by hand the step must be a legal one
  perform set_config('core.evidence_step', 'on', true);
  perform t.expect_error(format('update core.evidence_objects set state = ''SUBMITTED'' where id = %L', r), 'evidence_bad_transition');
  perform t.expect_error(format('update core.evidence_objects set state = ''ACCEPTED'' where id = %L', e1), 'evidence_bad_transition');
  perform set_config('core.evidence_step', 'off', true);

  -- application role: no direct writes, and the switch does not help it
  set local role oasward_app;
  perform t.expect_error(format('update core.evidence_objects set state = ''ACCEPTED'' where id = %L', e1), 'permission denied');
  perform set_config('core.evidence_step', 'on', true);
  perform t.expect_error(format('update core.evidence_objects set state = ''ACCEPTED'' where id = %L', e1), 'permission denied');
  perform set_config('core.evidence_ruling', 'on', true);
  perform t.expect_error('update core.evidence_reuse set state = ''LEGITIMATE''', 'permission denied');
  perform t.expect_error('insert into core.evidence_uses (tenant_id, evidence_id, purpose, used_for_type, used_for_ref) values (gen_random_uuid(), gen_random_uuid(), ''x'', ''x'', ''x'')', 'permission denied');
  perform t.expect_error('insert into core.evidence_supersessions (tenant_id, old_id, new_id, old_state, reason, by_identity) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ''x'', ''long enough reason'', gen_random_uuid())', 'permission denied');
  perform t.expect_error('delete from core.evidence_objects', 'permission denied');
  perform t.expect_error('truncate core.evidence_objects', 'permission denied');
  perform t.ok(not pg_has_role('oasward_app', 'oasward_core', 'member') and not pg_has_role('oasward_app', 'oasward_core', 'usage'), 'the application role cannot become the table owner');
  perform t.expect_error(format('select core.evidence_state_guard()'), 'permission denied for function');
  reset role;

  -- 5 + 6. one person controlling stages
  e1 := t.ev(a, fin, 'delivery', 'subj-6', 'file-D');
  perform core.advance_evidence(tn, e1, aud, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e1, aud, 'INDEPENDENTLY_VERIFIED', 'the check is one person', null);
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, aud), 'stage_separation');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, fin), 'permission_denied');
  e2 := t.ev(a, own, 'delivery', 'subj-7', 'file-E');
  perform core.advance_evidence(tn, e2, aud, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e2, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e2, own), 'independence_required');
  perform core.advance_evidence(tn, e1, own, 'ACCEPTED', null, null);
  perform t.eq((select state from core.evidence_objects where id = e1), 'ACCEPTED', 'a second person accepts');

  -- stock count: the submitter, or the accepter, cannot use the evidence to count
  item := core.create_stock_item(tn, sto, 'Cement', 'bag', 'c'); item2 := core.create_stock_item(tn, sto, 'Sand', 'tonne', 'c');
  e1 := t.ev_accepted(a, fin, 'stock_item', item::text, 'file-F');
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,10,%L,null)', tn, aud, item2, e1), 'count_evidence_required');
  perform t.expect_error(format('insert into core.stock_counts (tenant_id,item_id,counted_qty,system_qty,counted_by,evidence_id,state) values (%L,%L,5,0,%L,%L,''COUNTED'')', tn, item2, aud, e1), 'evidence_wrong_subject');
  perform t.expect_error(format('insert into core.stock_counts (tenant_id,item_id,counted_qty,system_qty,counted_by,evidence_id,state) values (%L,%L,5,0,%L,%L,''COUNTED'')', tn, item, fin, e1), 'independence_required');
  perform t.expect_error(format('insert into core.stock_counts (tenant_id,item_id,counted_qty,system_qty,counted_by,evidence_id,state) values (%L,%L,5,0,%L,%L,''COUNTED'')', tn, item, own, e1), 'independence_required');
  -- replay: the count goes through once; the same evidence cannot back a second count, even after an interrupted attempt
  begin
    perform core.record_stock_count(tn, aud, item, 0, e1, 'c');
    raise exception 'ROLLBACK_ME';
  exception when others then
    if sqlerrm <> 'ROLLBACK_ME' then raise; end if;
  end;
  perform t.eq((select count(*)::int from core.evidence_uses where evidence_id = e1), 0, 'an interrupted use leaves no trace');
  cnt := core.record_stock_count(tn, aud, item, 0, e1, 'c');
  perform t.eq((select count(*)::int from core.evidence_uses where evidence_id = e1 and purpose = 'stock_count'), 1, 'the use is recorded once');
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,0,%L,null)', tn, aud, item, e1), 'evidence_already_used');

  -- bank account: evidence about another account, and the supplier's own people
  s := core.propose_supplier(tn, proc, 'Okoro Supplies', 'RC-9', null, 'c'); perform core.verify_supplier(tn, fin, s, 'c');
  acct := core.propose_bank_account(tn, proc, s, 'Zenith', '1012345678', 'OKORO SUPPLIES', 'c');
  acct2 := core.propose_bank_account(tn, proc, s, 'GTB', '2012345678', 'OKORO SUPPLIES', 'c');
  e1 := t.ev_accepted(a, fin, 'supplier_bank_account', acct::text, 'file-G', 'bank_confirmation');
  perform t.expect_error(format('update core.supplier_bank_accounts set status = ''verified'', verified_by = %L, verification_evidence = %L where id = %L', aud, e1, acct2), 'evidence_wrong_subject');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, fin, acct, e1), 'independence_required');
  perform t.expect_error(format('select core.verify_bank_account(%L,%L,%L,%L,null)', tn, own, acct, e1), 'independence_required');
  perform core.verify_bank_account(tn, aud, acct, e1, 'c');
  perform t.eq((select status from core.supplier_bank_accounts where id = acct), 'verified', 'an independent verifier still verifies');

  -- 1 (other subject) + 7: reuse of one file for another subject needs a ruling by a third person
  e1 := t.ev(a, fin, 'delivery', 'subj-A', 'shared-file');
  e2 := t.ev(a, fin, 'delivery', 'subj-B', 'shared-file');
  perform t.eq((select count(*)::int from core.evidence_reuse where evidence_id = e2 and prior_id = e1 and kind = 'other_subject' and state = 'OPEN'), 1, 'reuse across subjects is linked, not refused');
  perform t.eq((select count(*)::int from core.audit_events where action = 'evidence.reuse_flagged' and target_id = e2::text), 1, 'the owner can see it in the audit trail');
  perform core.advance_evidence(tn, e2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e2, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e2, own), 'evidence_reuse_unresolved');
  select id into r from core.evidence_reuse where evidence_id = e2;
  perform t.expect_error(format('select core.rule_evidence_reuse(%L,%L,%L,''legitimate'',''the same bank letter covers both accounts'',null)', tn, fin, r), 'permission_denied');
  perform t.expect_error(format('select core.rule_evidence_reuse(%L,%L,%L,''legitimate'',''the same bank letter covers both accounts'',null)', tn, aud, r), 'separation_of_duties');
  perform t.expect_error(format('select core.rule_evidence_reuse(%L,%L,%L,''legitimate'',''short'',null)', tn, own, r), 'reason_required');
  perform t.expect_error(format('select core.rule_evidence_reuse(%L,%L,%L,''maybe'',''the same bank letter covers both accounts'',null)', tn, own, r), 'bad_ruling');
  perform core.rule_evidence_reuse(tn, own, r, 'legitimate', 'one letter from the bank lists both delivery tickets', 'c');
  perform t.expect_error(format('select core.rule_evidence_reuse(%L,%L,%L,''suspect'',''changed my mind about this one'',null)', tn, own, r), 'ruling_final');
  perform t.expect_error(format('update core.evidence_reuse set state = ''OPEN'', ruled_by = null, ruled_at = null where id = %L', r), 'append_only');
  perform core.advance_evidence(tn, e2, own, 'ACCEPTED', null, null);
  perform t.eq((select state from core.evidence_objects where id = e2), 'ACCEPTED', 'accepted after a legitimate ruling');
  -- a suspect ruling keeps it from ever being accepted
  e3 := t.ev(a, fin, 'delivery', 'subj-C', 'shared-file');
  perform core.advance_evidence(tn, e3, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e3, aud, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform core.rule_evidence_reuse(tn, own, (select id from core.evidence_reuse where evidence_id = e3 and prior_id = e1), 'suspect', 'the same photo was already used for another delivery', 'c');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e3, own), 'evidence_reuse_unresolved');
  perform t.ok(exists (select 1 from core.audit_events where action = 'evidence.reuse_suspect' and target_id = e3::text), 'a suspect ruling is in the audit trail');
  -- the hash is not proof: the first record, which is only the original, is not penalised
  perform core.advance_evidence(tn, e1, sysid, 'VALIDATED', 'ok', null);
  perform t.eq((select state from core.evidence_objects where id = e1), 'VALIDATED', 'the original record continues');

  -- cross-company: the same file in another company is invisible and unflagged
  perform core.use_tenant(tb);
  perform t.ev(b, (b->>'finance')::uuid, 'delivery', 'subj-A', 'shared-file');
  perform t.eq((select count(*)::int from core.evidence_reuse where tenant_id = tb), 0, 'no link across companies');
  perform core.use_tenant(tn);
  perform t.eq((select count(*)::int from core.evidence_reuse where tenant_id = tn and evidence_id in (select id from core.evidence_objects where tenant_id = tn and subject_type = 'delivery' and subject_ref = 'subj-A')), 0, 'nothing leaked into this company either');

  -- 9. evidence arriving after an investigation opened on its subject
  w := gen_random_uuid();
  cs := core.open_case(tn, aud, 'manual', 'stock_item', item2, 'Sand quantities look wrong', 'checking the sand counts this week', 'c');
  e1 := t.ev(a, sto, 'stock_item', item2::text, 'late-count');
  perform t.eq((select case_id from core.evidence_case_marks where evidence_id = e1), cs, 'it is marked with the case');
  perform t.ok(exists (select 1 from core.audit_events where action = 'evidence.submitted_during_case' and target_id = e1::text), 'and in the audit trail');
  perform core.advance_evidence(tn, e1, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e1, dir, 'INDEPENDENTLY_VERIFIED', 'ok', null);
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, aud), 'owner_acceptance_required');
  perform core.advance_evidence(tn, e1, own, 'ACCEPTED', null, null);
  perform t.eq((select state from core.evidence_objects where id = e1), 'ACCEPTED', 'the owner may accept it');
  perform core.add_case_note(tn, aud, cs, 'counted the sand again with the storekeeper present', null, 'c');
  perform core.add_case_note(tn, aud, cs, 'the delivery note was in tonnes, the shelf in bags', null, 'c');
  perform core.close_case(tn, own, cs, 'explained', 'the sand was a unit mix-up, corrected', 'c');
  e2 := t.ev(a, sto, 'stock_item', item2::text, 'after-case');
  perform t.eq((select count(*)::int from core.evidence_case_marks where evidence_id = e2), 0, 'nothing is marked once the case is closed');

  -- 10. replace, never overwrite
  e1 := t.ev_accepted(a, fin, 'stock_item', item::text, 'orig-count');
  e2 := t.ev(a, sto, 'stock_item', item::text, 'new-count');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the first photo was blurred'',null)', tn, aud, e1, e2), 'owner_authority_required');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''short'',null)', tn, own, e1, e2), 'reason_required');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the first photo was blurred'',null)', tn, own, e1, t.ev(a, fin, 'stock_item', item2::text, 'other-subject')), 'subject_mismatch');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the first photo was blurred'',null)', tn, fin, e1, e2), 'permission_denied');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the first photo was blurred'',null)', tn, sto, e1, e2), 'permission_denied');
  perform core.supersede_evidence(tn, own, e1, e2, 'the first photo was blurred and unreadable', 'c');
  perform t.eq((select state from core.evidence_objects where id = e1), 'ACCEPTED', 'the old record stays, as it was');
  perform t.ok(exists (select 1 from core.audit_events where action = 'evidence.superseded' and target_id = e1::text and payload->>'old_state' = 'ACCEPTED'), 'the replacement is in the audit trail with the old state');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the first photo was blurred again'',null)', tn, own, e1, e2), 'already_superseded');
  perform t.expect_error(format('select core.record_stock_count(%L,%L,%L,0,%L,null)', tn, aud, item, e1), 'evidence_superseded');
  -- replacement while still in review: the old record stops moving
  e1 := t.ev(a, fin, 'stock_item', item2::text, 'review-old');
  perform core.advance_evidence(tn, e1, sysid, 'VALIDATED', 'ok', null);
  e2 := t.ev(a, sto, 'stock_item', item2::text, 'review-new');
  perform core.supersede_evidence(tn, aud, e1, e2, 'the first file was replaced by a clearer one', 'c');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''INDEPENDENTLY_VERIFIED'',''late'',null)', tn, e1, dir), 'evidence_superseded');
  perform t.eq((select state from core.evidence_objects where id = e1), 'VALIDATED', 'a replaced record does not move on');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''the same file is no replacement'',null)', tn, aud, e2, e2), 'same_file');
  perform t.ok(exists (select 1 from core.evidence_custody where evidence_id = e1 and detail like 'superseded by%'), 'custody keeps the replacement note');

  -- the person who submitted the replacement cannot declare it the replacement
  e4 := t.ev(a, fin, 'stock_item', item2::text, 'review-old-2');
  e3 := t.ev(a, own, 'stock_item', item2::text, 'owner-new');
  perform t.expect_error(format('select core.supersede_evidence(%L,%L,%L,%L,''owner swaps in own file'',null)', tn, own, e4, e3), 'separation_of_duties');

  -- the discovery function lists reused files for the owner
  perform t.ok((select count(*) from core.evidence_hash_reuse(tn) where records >= 2) >= 1, 'reused files can be listed');

  -- coordinated insiders: submitter + checker together still cannot accept their own evidence
  e1 := t.ev(a, fin, 'delivery', 'collusion-1', 'collude');
  perform core.advance_evidence(tn, e1, aud, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, e1, aud, 'INDEPENDENTLY_VERIFIED', 'colleague asked', null);
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, aud), 'stage_separation');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, fin), 'permission_denied');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,''ACCEPTED'',null,null)', tn, e1, dir), 'permission_denied');
  -- row guards, now that every table holds rows
  perform t.expect_error('update core.evidence_uses set purpose = ''x''', 'append_only');
  perform t.expect_error('delete from core.evidence_uses', 'append_only');
  perform t.expect_error('delete from core.evidence_supersessions', 'append_only');
  perform t.expect_error('update core.evidence_supersessions set reason = ''rewritten history''', 'append_only');
  perform t.expect_error('delete from core.evidence_reuse', 'append_only');
  perform t.expect_error('delete from core.evidence_case_marks', 'append_only');
  perform t.expect_error('update core.evidence_case_marks set case_id = gen_random_uuid()', 'append_only');
  perform t.ok(exists (select 1 from core.evidence_scans) or exists (select 1 from pg_trigger where tgrelid = 'core.evidence_scans'::regclass and tgname = 'evidence_scans_no_change'), 'scan rows are append-only');
  perform t.ok(core.verify_audit_chain(tn) is null, 'audit chain intact');
end $$;
rollback;
select 'ok 102_evidence_integrity' as result;
