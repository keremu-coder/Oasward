begin;
do $$
declare
  o jsonb; o2 jsonb; tn uuid; own uuid; s uuid; r jsonb; r2 jsonb; n int; st text;
begin
  -- The same live-book company always maps to the same core company.
  o := core.legacy_org('home', 'Oasward Practice', 'The owner', 'c1');
  o2 := core.legacy_org('home', 'Oasward Practice', 'The owner', 'c2');
  perform t.eq(o2, o, 'same key, same company');
  perform t.eq((select count(*)::int from core.legacy_orgs), 1, 'one mapping row');
  tn := (o->>'tenant_id')::uuid; own := (o->>'owner_identity_id')::uuid;
  perform core.use_tenant(tn);

  -- A decision needs a fresh authentication, like any other.
  perform t.expect_error(format('select core.shadow_decide(%L,%L,''p-1'',250000000,''NGN'',''Cement bill'',''release'',''Owner released after checking'',gen_random_uuid(),null)', tn, own), 'fresh_authentication_required');

  s := t.stepup(jsonb_build_object('tenant', tn), own);
  r := core.shadow_decide(tn, own, 'p-1', 250000000, 'NGN', 'Cement bill', 'release', 'Owner released after checking', s, 'c3');
  perform t.eq(r->>'state', 'RELEASED_BY_OWNER', 'mirrored release');
  perform t.eq(r->>'replayed', 'false', 'first time is not a replay');

  -- Sending the same decision again changes nothing.
  s := t.stepup(jsonb_build_object('tenant', tn), own);
  r2 := core.shadow_decide(tn, own, 'p-1', 250000000, 'NGN', 'Cement bill', 'release', 'Owner released after checking', s, 'c4');
  perform t.eq(r2->>'replayed', 'true', 'repeat is a replay');
  perform t.eq((select count(*)::int from core.critical_holds where tenant_id = tn), 1, 'one hold for one payment');
  perform t.eq((select count(*)::int from core.hold_decisions where tenant_id = tn), 1, 'one decision');

  -- A rejection of another payment is mirrored too, and reconciliation shows both.
  s := t.stepup(jsonb_build_object('tenant', tn), own);
  perform core.shadow_decide(tn, own, 'p-2', 90000000, 'NGN', 'Pipe bill', 'reject', 'Price is double the last bill', s, 'c5');
  perform t.eq((select state from core.shadow_state(tn) where payment = 'p-1'), 'RELEASED_BY_OWNER', 'state p-1');
  perform t.eq((select state from core.shadow_state(tn) where payment = 'p-2'), 'REJECTED_BY_OWNER', 'state p-2');

  -- The audit chain covers the mirrored decisions and is unbroken.
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain intact after mirroring');
  perform t.ok((select count(*) from core.audit_events where tenant_id = tn and action in ('hold.release', 'hold.reject')) = 2, 'both decisions audited');

  -- A bad amount is refused by the money rule.
  s := t.stepup(jsonb_build_object('tenant', tn), own);
  perform t.expect_error(format('select core.shadow_decide(%L,%L,''p-3'',0,''NGN'',''Zero bill'',''release'',''Owner released after checking'',%L,null)', tn, own, s), 'critical_holds_check');
end $$;
rollback;

-- The app role can call the mirror functions and nothing else about the mapping.
begin;
set local role oasward_app;
do $$
begin
  perform t.expect_error('select count(*) from core.legacy_orgs', 'permission denied');
  perform t.expect_error('select count(*) from core.legacy_links', 'permission denied');
  perform t.expect_error('insert into core.legacy_orgs (legacy_key, tenant_id, owner_identity) values (''x'', gen_random_uuid(), gen_random_uuid())', 'permission denied');
end $$;
rollback;

-- Another company cannot read or reuse this company's mirror.
begin;
do $$
declare a jsonb; b jsonb; ta uuid; oa uuid; tb uuid; s uuid;
begin
  a := core.legacy_org('co-aaaaaaaa', 'Alpha', 'Alpha Owner', null);
  b := core.legacy_org('co-bbbbbbbb', 'Bravo', 'Bravo Owner', null);
  ta := (a->>'tenant_id')::uuid; oa := (a->>'owner_identity_id')::uuid; tb := (b->>'tenant_id')::uuid;
  perform core.use_tenant(ta);
  s := t.stepup(jsonb_build_object('tenant', ta), oa);
  perform core.shadow_decide(ta, oa, 'p-1', 100000, 'NGN', 'Alpha bill', 'release', 'Owner released after checking', s, null);
  perform core.use_tenant(tb);
  perform t.eq((select count(*)::int from core.shadow_state(tb)), 0, 'Bravo sees none of Alpha');
  perform t.expect_error(format('select core.shadow_state(%L)', ta), 'tenant_context_mismatch');
end $$;
rollback;
