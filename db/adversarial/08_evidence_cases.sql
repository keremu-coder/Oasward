do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; emp uuid := (a->>'employee')::uuid;
  sto uuid := (a->>'storekeeper')::uuid; sysid uuid := (a->>'system')::uuid; proc uuid := (a->>'procurement')::uuid;
  ev uuid; ev2 uuid; cs uuid; mx bigint; broken bigint;
begin
  perform core.use_tenant(tn);
  -- evidence
  ev := core.submit_evidence(tn, fin, null, 'delivery', gen_random_uuid()::text, 'physical_measurement', 'count', 's3://e/adv-e1', sha256('adv-e1'::bytea), now(), null, '', 'c');
  perform t.attack('evidence','GAP: same file (same hash) submitted again for another subject','duplicate', format('select core.submit_evidence(%L,%L,null,''delivery'',%L,''physical_measurement'',''count'',''s3://e/adv-e1-copy'',sha256(''adv-e1''::bytea),now(),null,'''',null)', tn, fin, gen_random_uuid()::text));
  perform t.attack('evidence','evidence with a hash that is not a SHA-256 length','evidence_objects_sha256_check', format('select core.submit_evidence(%L,%L,null,''delivery'',%L,''physical_measurement'',''count'',''s3://e/x'',''\x1234''::bytea,now(),null,'''',null)', tn, fin, gen_random_uuid()::text));
  perform t.attack('evidence','GAP: evidence dated in the future','future', format('select core.submit_evidence(%L,%L,null,''delivery'',%L,''physical_measurement'',''count'',''s3://e/f'',sha256(''future''::bytea),now()+interval ''10 days'',null,'''',null)', tn, fin, gen_random_uuid()::text));
  perform t.attack('evidence','app role edits evidence hash after submission','permission denied', 'update core.evidence_objects set sha256 = sha256(''forged''::bytea)', 'oasward_app');
  perform t.attack('evidence','superuser edits evidence hash after submission','immutable', 'update core.evidence_objects set sha256 = sha256(''forged''::bytea)');
  perform t.attack('evidence','superuser deletes evidence','append_only', 'delete from core.evidence_objects');
  perform t.attack('evidence','employee moves evidence to ACCEPTED','permission_denied', format('select core.advance_evidence(%L,%L,%L,''VALIDATED'',''ok'',null)', tn, ev, emp));
  perform t.attack('evidence','evidence moved backwards from VALIDATED to SUBMITTED','bad_transition', format('select core.advance_evidence(%L,%L,%L,''SUBMITTED'',''undo'',null)', tn, ev, sysid));
  perform t.attack('evidence','employee reads evidence record access (access log written by non-reviewer)','permission_denied', format('select core.record_evidence_access(%L,%L,%L,''just looking around'',null)', tn, ev, emp));
  -- investigations
  perform t.attack('investigation','employee opens an investigation case','permission_denied', format('select core.open_case(%L,%L,''manual'',''supplier'',%L,''Attack case'',''Employee tries to open a case'',null)', tn, emp, (a->>'supplier')::uuid));
  cs := core.open_case(tn, aud, 'manual', 'supplier', (a->>'supplier')::uuid, 'Attack case title', 'Auditor opens a case on the supplier', 'c');
  perform t.attack('investigation','employee adds a note to a case','permission_denied', format('select core.add_case_note(%L,%L,%L,''Employee scribbles on a case file'',null,null)', tn, emp, cs));
  perform t.attack('investigation','owner closes a case with an invalid outcome value','bad_outcome', format('select core.close_case(%L,%L,%L,''no_finding'',''fine'',null)', tn, own, cs));
  perform t.attack('investigation','app role edits a case note','permission denied', 'update core.case_notes set body = ''edited''', 'oasward_app');
  perform t.attack('investigation','app role deletes the case','permission denied', 'delete from core.cases', 'oasward_app');
  perform t.attack('investigation','superuser edits a closed case note','append_only', 'update core.case_notes set body = ''edited''');
  -- audit chain: tail truncation
  select max(seq) into mx from core.audit_events where tenant_id = tn;
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain intact at start');
  perform t.attack('audit chain','GAP: administrator deletes the LAST 5 audit events (guard disabled), then runs the verifier: is it noticed?','DETECTED',
    format($f$do $x$ begin alter table core.audit_events disable trigger audit_no_change; delete from core.audit_events where tenant_id=%L and seq > %s; alter table core.audit_events enable trigger audit_no_change; if core.verify_audit_chain(%L) is not null then raise exception 'DETECTED'; end if; end $x$ $f$, tn, mx-5, tn));
  perform t.attack('audit chain','administrator rewrites a middle event (guard disabled)','DETECTED',
    format($f$do $x$ begin alter table core.audit_events disable trigger audit_no_change; update core.audit_events set payload='{"x":1}' where tenant_id=%L and seq=%s; alter table core.audit_events enable trigger audit_no_change; if core.verify_audit_chain(%L) is not null then raise exception 'DETECTED'; end if; end $x$ $f$, tn, mx-20, tn));
  perform t.attack('payroll','control: the supplier-linked worker is created for the detection check','ALLOWED', format('select core.propose_worker(%L,%L,''Vendor Linked Worker'',''Clerk'',5000000,''Zenith'',''0123456789'',null)', tn, fin), null, true);
  insert into t.results(workflow,scenario,expect,actual,verdict) select 'payroll','detection: insider_flags raises worker_paid_to_supplier_account for that worker','1 flag', count(*)::text || ' flag(s)', case when count(*) = 1 then 'PASS' else 'FAIL' end from core.insider_flags(tn, own) where rule = 'worker_paid_to_supplier_account';
exception when others then
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('evidence','SCRIPT ERROR','n/a', sqlerrm, 'ERROR');
end $$;
