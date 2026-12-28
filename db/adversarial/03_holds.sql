do $$
declare a jsonb := (select v from t.fx where k='A'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid;
  fin uuid := (a->>'finance')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid; adm uuid := (a->>'admin')::uuid;
  h uuid; h2 uuid; su uuid; su_dir uuid; own2 uuid; su2 uuid; su_old uuid;
begin
  perform core.use_tenant(tn);
  select hold_id into h from core.payments where state='HELD' and hold_id is not null limit 1;
  perform t.ok(h is not null, 'a held payment exists');
  h2 := t.hold(a, 120000000, '{}', 'PW-H2');
  perform core.use_tenant(tn);
  su := t.stepup(a, own);
  perform t.attack('hold release','finance (not owner) tries to release a critical hold','owner_authority_required', format('select core.release_hold(%L,%L,%L,''release'',''I know the supplier personally'',%L,''idem-0000001'',false,null)', tn, h, fin, su));
  perform t.attack('hold release','director tries to release a critical hold','owner_authority_required', format('select core.release_hold(%L,%L,%L,''release'',''I know the supplier personally'',%L,''idem-0000002'',false,null)', tn, h, dir, su));
  perform t.attack('hold release','admin tries to reject a critical hold','owner_authority_required', format('select core.release_hold(%L,%L,%L,''reject'',''I do not like the supplier'',%L,''idem-0000003'',false,null)', tn, h, adm, su));
  perform t.attack('hold release','owner without any fresh authentication (null step-up)','fresh_authentication_required', format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',null,''idem-0000004'',false,null)', tn, h, own));
  su_dir := t.stepup(a, dir);
  perform t.attack('hold release','owner uses the DIRECTOR''s fresh authentication','fresh_authentication_required', format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',%L,''idem-0000005'',false,null)', tn, h, own, su_dir));
  perform t.attack('hold release','owner uses a random uuid as step-up','fresh_authentication_required', format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',gen_random_uuid(),''idem-0000006'',false,null)', tn, h, own));
  perform t.attack('hold release','owner releases with a reason that is too short','reason_required', format('select core.release_hold(%L,%L,%L,''release'',''ok'',%L,''idem-0000007'',false,null)', tn, h, own, su));
  perform t.attack('hold release','owner releases with a too-short idempotency key','idempotency_key_required', format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',%L,''k'',false,null)', tn, h, own, su));
  perform t.attack('hold release','owner releases but required evidence is not accepted','policy_conditions_unmet', format('select core.release_hold(%L,%L,%L,''release'',''supplier confirmed by phone'',%L,''idem-0000008'',false,null)', tn, h, own, su));
  perform t.attack('hold release','owner override flag set (skips evidence policy?)','ALLOWED', format('select core.release_hold(%L,%L,%L,''release'',''owner override for this payment'',%L,''idem-0000009'',true,null)', tn, h, own, su), null, true);
  insert into t.results(workflow,scenario,expect,actual,verdict) select 'hold release','state of hold after owner override release request','info', state, 'INFO' from core.critical_holds where id=h;
  perform t.attack('hold release','reuse the same step-up for a second decision','fresh_authentication_required', format('select core.release_hold(%L,%L,%L,''release'',''changed my mind about it'',%L,''idem-0000010'',false,null)', tn, h2, own, su));
  perform t.attack('hold release','replay the first idempotency key with the opposite decision','idempotency_key_reused', format('select core.release_hold(%L,%L,%L,''reject'',''changed my mind about it'',%L,''idem-0000009'',false,null)', tn, h, own, t.stepup(a, own)));
  insert into t.results(workflow,scenario,expect,actual,verdict) select 'hold release','override release leaves an audit record flagged override','1 row', count(*)::text||' row', case when count(*)=1 then 'PASS' else 'FAIL' end from core.audit_events where action='hold.release.override';
  perform t.attack('hold release','direct UPDATE of hold state to RELEASED as app role','permission denied', format('update core.critical_holds set state=''RELEASED'' where id=%L', h), 'oasward_app');
  perform t.attack('hold release','direct UPDATE of an open hold to RELEASED as superuser','owner_authority_required', format('update core.critical_holds set state=''RELEASED_BY_OWNER'' where id=%L', h2));
  perform t.attack('hold release','direct UPDATE of the hold amount','hold_immutable', format('update core.critical_holds set amount_minor=1 where id=%L', h));
  perform t.attack('hold release','delete hold row as app role','permission denied', format('delete from core.critical_holds where id=%L', h), 'oasward_app');
  perform t.attack('hold release','employee creates a hold on any subject (nuisance)','permission_denied: hold.create', format('select core.create_hold(%L,%L,null,''invoice'',''X-1'',100,''NGN'',''critical'',''nuisance hold'',''{}'',null)', tn, (a->>'employee')::uuid));
exception when others then
  insert into t.results(workflow,scenario,expect,actual,verdict) values ('hold release','script error (see message)','n/a', sqlerrm, 'ERROR');
end $$;
