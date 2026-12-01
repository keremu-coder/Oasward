-- Test 42: an uploaded file is quarantined until a recorded scan says clean; failure never means safe; infected stays infected.
begin;
do $$
declare a jsonb := t.company('Scan'); d jsonb := t.company('ScanDemo'); tn uuid := (a->>'tenant')::uuid; dt uuid := (d->>'tenant')::uuid;
  own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; aud uuid := (a->>'auditor')::uuid; sysid uuid := (a->>'system')::uuid; emp uuid := (a->>'employee')::uuid;
  e1 uuid; e2 uuid; e3 uuid; e4 uuid; ex uuid; n int; st text;
begin
  perform core.use_tenant(tn);
  e1 := core.submit_evidence(tn, fin, null, 'invoice', 'INV-S1', 'external_document', 'pdf', 'sealed:' || gen_random_uuid(), sha256('s1'::bytea), now(), null, '', 'c');
  ex := core.submit_evidence(tn, fin, null, 'invoice', 'INV-S0', 'external_document', 'pdf', 's3://e/ref.pdf', sha256('s0'::bytea), now(), null, '', 'c');
  perform t.eq((select scan_state from core.evidence_objects where id = e1), 'pending', 'an uploaded file starts pending');
  perform t.eq((select scan_state from core.evidence_objects where id = ex), 'not_applicable', 'a reference with no stored file is not applicable');

  -- the gate: pending cannot move forward
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,%L,%L,null)', tn, e1, sysid, 'VALIDATED', 'ok'), 'evidence_not_scanned');
  perform core.advance_evidence(tn, ex, sysid, 'VALIDATED', 'ok', null);
  perform t.eq((select state from core.evidence_objects where id = ex), 'VALIDATED', 'a file-less reference is not blocked');
  -- rejecting is always allowed
  e4 := core.submit_evidence(tn, fin, null, 'invoice', 'INV-S4', 'external_document', 'pdf', 'sealed:' || gen_random_uuid(), sha256('s4'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, e4, aud, 'REJECTED', 'not wanted', null);
  perform t.eq((select state from core.evidence_objects where id = e4), 'REJECTED', 'a quarantined file can be rejected');

  -- nobody can write the scan result by hand
  perform t.expect_error(format('update core.evidence_objects set scan_state = ''clean'' where id = %L', e1), 'scan_only_by_record_scan');

  -- a failed scan is not a clean scan
  perform t.eq(core.record_scan(tn, e1, 'failed', 'clamav', '1.4', 'engine did not answer'), 'failed', 'a failed scan is recorded as failed');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,%L,%L,null)', tn, e1, sysid, 'VALIDATED', 'ok'), 'evidence_not_scanned');

  -- a clean scan opens the gate
  perform t.eq(core.record_scan(tn, e1, 'clean', 'clamav', '1.4', 'no signature matched'), 'clean', 'clean');
  perform core.advance_evidence(tn, e1, sysid, 'VALIDATED', 'ok', null);
  perform t.eq((select state from core.evidence_objects where id = e1), 'VALIDATED', 'a clean file can be validated');
  -- a later scan that fails does not undo the clean scan; one that finds something does
  perform t.eq(core.record_scan(tn, e1, 'failed', 'clamav', '1.4', 'timeout'), 'clean', 'a later failed scan keeps the earlier clean result');
  perform t.eq(core.record_scan(tn, e1, 'infected', 'clamav', '1.5', 'Eicar-Test-Signature'), 'infected', 'a later scan that finds a virus wins');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,%L,%L,null)', tn, e1, aud, 'INDEPENDENTLY_VERIFIED', 'ok'), 'evidence_not_scanned');
  perform t.expect_error(format('select core.record_scan(%L,%L,%L,%L,null,null)', tn, e1, 'clean', 'clamav'), 'infected_stays_infected');

  -- infected on first scan
  e2 := core.submit_evidence(tn, fin, null, 'invoice', 'INV-S2', 'external_document', 'pdf', 'sealed:' || gen_random_uuid(), sha256('s2'::bytea), now(), null, '', 'c');
  perform t.eq(core.record_scan(tn, e2, 'infected', 'clamav', '1.4', 'Eicar-Test-Signature'), 'infected', 'infected on first scan');
  perform t.expect_error(format('select core.advance_evidence(%L,%L,%L,%L,%L,null)', tn, e2, sysid, 'VALIDATED', 'ok'), 'evidence_not_scanned');

  -- bad input and the simulated engine
  perform t.expect_error(format('select core.record_scan(%L,%L,%L,%L,null,null)', tn, e2, 'safe', 'clamav'), 'bad_verdict');
  perform t.expect_error(format('select core.record_scan(%L,%L,%L,null,null,null)', tn, e2, 'clean'), 'engine_required');
  perform t.expect_error(format('select core.record_scan(%L,%L,%L,%L,null,null)', tn, ex, 'clean', 'clamav'), 'scan_not_applicable');
  e3 := core.submit_evidence(tn, fin, null, 'invoice', 'INV-S3', 'external_document', 'pdf', 'sealed:' || gen_random_uuid(), sha256('s3'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.record_scan(%L,%L,%L,%L,null,null)', tn, e3, 'clean', 'simulated'), 'simulated_scan_on_real_company');
  perform t.eq((select scan_state from core.evidence_objects where id = e3), 'pending', 'a refused scan changed nothing');

  -- a demo company may use the simulated engine
  perform core.mark_demo(dt);
  perform core.use_tenant(dt);
  e3 := core.submit_evidence(dt, (d->>'finance')::uuid, null, 'invoice', 'INV-D1', 'external_document', 'pdf', 'sealed:' || gen_random_uuid(), sha256('d1'::bytea), now(), null, '', 'c');
  perform t.eq(core.record_scan(dt, e3, 'clean', 'simulated', null, 'demonstration scan'), 'clean', 'a demo company can use the simulated scan');
  perform core.use_tenant(tn);

  -- who may ask for a re-scan list
  perform t.expect_error(format('select * from core.files_to_scan(%L,%L)', tn, emp), 'permission_denied');
  perform t.expect_error(format('select * from core.files_to_scan(%L,%L)', tn, fin), 'permission_denied');
  select count(*) into n from core.files_to_scan(tn, aud);
  perform t.eq(n, 1, 'one file still waits for a scan (the rejected one does not count)');
end $$;
rollback;
