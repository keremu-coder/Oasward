begin;
do $$
declare a jsonb := t.company('Delta'); tn uuid; own uuid; e uuid; e2 uuid; h uuid; hash bytea := sha256('delivery ticket 1042'::bytea); n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid;
  perform core.use_tenant(tn);

  -- A storekeeper submits a count. It is a declaration, and a declaration is not independent proof.
  e := core.submit_evidence(tn, (a->>'storekeeper')::uuid, null, 'invoice', 'PW-0902', 'declaration', 'storekeeper keyboard', 's3://evidence/tkt-1042.jpg', hash, now(), null, 'typed by the submitter', 'c1');
  perform t.eq((select state from core.evidence_objects where id = e), 'SUBMITTED', 'starts submitted');
  perform t.ok(exists (select 1 from core.evidence_custody where evidence_id = e and action = 'submitted'), 'custody starts');
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''ACCEPTED'', null, null)', tn, e, (a->>'auditor')::uuid), 'bad_transition');
  perform core.advance_evidence(tn, e, (a->>'auditor')::uuid, 'VALIDATED', 'hash matches the stored file', 'c2');
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''INDEPENDENTLY_VERIFIED'', null, null)', tn, e, (a->>'auditor')::uuid), 'declaration_is_not_independent');
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''VALIDATED'', null, null)', tn, e, (a->>'auditor')::uuid), 'bad_transition');

  -- A physical measurement: the submitter cannot verify or accept their own; a storekeeper cannot accept at all.
  e2 := core.submit_evidence(tn, (a->>'director')::uuid, null, 'invoice', 'PW-0902', 'physical_measurement', 'weighbridge WB-3', 's3://evidence/wb3.json', sha256('wb3'::bytea), now(), 'WB-3', 'scale last calibrated 2026-09', 'c3');
  perform core.advance_evidence(tn, e2, (a->>'system')::uuid, 'VALIDATED', 'automated checks', null);
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''INDEPENDENTLY_VERIFIED'', null, null)', tn, e2, (a->>'director')::uuid), 'independence_required');
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''INDEPENDENTLY_VERIFIED'', null, null)', tn, e2, (a->>'storekeeper')::uuid), 'permission_denied');
  perform core.advance_evidence(tn, e2, (a->>'auditor')::uuid, 'INDEPENDENTLY_VERIFIED', 'second weighing agreed', null);
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''ACCEPTED'', null, null)', tn, e2, (a->>'director')::uuid), 'permission_denied');
  perform core.advance_evidence(tn, e2, (a->>'auditor')::uuid, 'ACCEPTED', null, null);
  perform t.eq((select state from core.evidence_objects where id = e2), 'ACCEPTED', 'accepted by someone independent');
  perform t.expect_error(format('select core.advance_evidence(%L, %L, %L, ''REJECTED'', null, null)', tn, e2, (a->>'auditor')::uuid), 'accepted_evidence_is_not_rejected');
  perform t.eq((select count(*) from core.evidence_custody where evidence_id = e2)::int, 4, 'custody has submitted, validated, verified, accepted');

  -- Access is recorded and needs a reason and a role that may look.
  perform core.record_evidence_access(tn, e2, (a->>'auditor')::uuid, 'quarterly review', 'c9');
  perform t.expect_error(format('select core.record_evidence_access(%L, %L, %L, ''curious'', null)', tn, e2, (a->>'employee')::uuid), 'permission_denied');
  perform t.ok(exists (select 1 from core.evidence_custody where evidence_id = e2 and action = 'accessed' and actor = (a->>'auditor')::uuid), 'access is in the custody record');

  -- The content cannot change or vanish: not even for a writer that bypasses the functions.
  perform t.expect_error(format('update core.evidence_objects set sha256 = sha256(''forged''::bytea) where id = %L', e2), 'evidence_immutable');
  perform t.expect_error(format('update core.evidence_objects set storage_ref = ''s3://other'' where id = %L', e2), 'evidence_immutable');
  perform t.expect_error(format('update core.evidence_objects set submitted_by = %L where id = %L', own, e2), 'evidence_immutable');
  perform t.expect_error(format('delete from core.evidence_objects where id = %L', e2), 'append_only');
  perform t.expect_error('delete from core.evidence_custody', 'append_only');
  perform t.expect_error('update core.evidence_custody set actor = actor', 'append_only');
  perform t.expect_error(format('select core.submit_evidence(%L, %L, null, ''invoice'', ''X'', ''declaration'', ''src'', ''ref'', ''\x1234''::bytea, now(), null, null, null)', tn, (a->>'finance')::uuid), 'check constraint');

  -- Evidence unlocks a hold's release when it is accepted for the same subject and type.
  h := t.hold(a, 120000000, array['physical_measurement'], 'PW-0902');
  perform core.release_hold(tn, h, own, 'release', 'Weighbridge reading accepted by the auditor', t.stepup(a, own), 'ev-release-1', false, null);
  perform t.eq((select state from core.critical_holds where id = h), 'RELEASED_BY_OWNER', 'accepted evidence satisfied the condition');
  -- A declaration of the same type name on a different subject does not.
  h := t.hold(a, 120000000, array['physical_measurement'], 'OTHER-1');
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Wrong subject should not count'', %L, ''ev-release-2'', false, null)', tn, h, own, t.stepup(a, own)), 'policy_conditions_unmet');
end $$;
rollback;
