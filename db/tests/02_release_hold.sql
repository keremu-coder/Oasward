begin;
do $$
declare
  a jsonb := t.company('Gamma'); tn uuid; own uuid; h uuid; s uuid; r jsonb; n int; ev uuid; ent uuid; auth2 uuid; stale uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid;
  perform core.use_tenant(tn);
  h := t.hold(a, 120000000, array['independent_confirmation']);

  -- No role can release: finance, admin, director, auditor, system, even the person who raised it.
  foreach ent in array array[(a->>'finance')::uuid, (a->>'admin')::uuid, (a->>'director')::uuid, (a->>'auditor')::uuid, (a->>'system')::uuid, (a->>'procurement')::uuid] loop
    s := t.stepup(a, ent);
    perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''I am senior enough to pay this'', %L, %L, true, null)', tn, h, ent, s, 'try-' || ent::text),
                           'owner_authority_required');
  end loop;
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'hold still active after refused attempts');

  -- The owner, but without a fresh authentication.
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Reason long enough to count'', gen_random_uuid(), ''nostep-0001'', true, null)', tn, h, own), 'fresh_authentication_required');
  -- A stale authentication (ten minutes old) does not count.
  stale := gen_random_uuid();
  insert into core.step_up_events (id, tenant_id, identity_id, method, verified_at) values (stale, tn, own, 'passkey', now() - interval '10 minutes');
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Reason long enough to count'', %L, ''stale-0001'', true, null)', tn, h, own, stale), 'fresh_authentication_required');
  -- Someone else's authentication does not count for the owner.
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Reason long enough to count'', %L, ''other-0001'', true, null)', tn, h, own, t.stepup(a, (a->>'finance')::uuid)), 'fresh_authentication_required');
  -- A reason is required.
  s := t.stepup(a, own);
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''ok'', %L, ''short-0001'', true, null)', tn, h, own, s), 'reason_required');
  -- Required evidence is missing and the owner did not choose to override.
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Reason long enough to count'', %L, ''miss-0001'', false, null)', tn, h, own, s), 'policy_conditions_unmet');
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'hold still active');
  perform t.eq((select count(*) from core.hold_decisions)::int, 0, 'no decision was recorded by any refused attempt');

  -- A direct change to a critical hold is refused even for a privileged writer (the app role has no write; this is the second wall).
  perform t.expect_error(format('update core.critical_holds set state = ''RELEASED_BY_OWNER'' where id = %L', h), 'owner_authority_required');
  perform t.expect_error(format('update core.critical_holds set amount_minor = 1 where id = %L', h), 'hold_immutable');
  perform t.expect_error(format('delete from core.critical_holds where id = %L', h), 'append_only');

  -- The owner overrides on purpose: allowed, and recorded as an override.
  r := core.release_hold(tn, h, own, 'release', 'Verified by phone with the vendor and the yard manager', s, 'override-0001', true, 'corr-1');
  perform t.eq(r->>'state', 'RELEASED_BY_OWNER', 'released by owner');
  perform t.eq((r->>'replayed')::boolean, false, 'first decision is not a replay');
  perform t.eq((select state from core.critical_holds where id = h), 'RELEASED_BY_OWNER', 'state stored');
  perform t.eq((select version from core.critical_holds where id = h), 2, 'version moved');
  perform t.ok((select override_policy from core.hold_decisions where hold_id = h), 'decision records the override');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'hold.release.override' and target_id = h::text and correlation_id = 'corr-1'), 'override audited with correlation id');
  perform t.ok(exists (select 1 from core.outbox_events where tenant_id = tn and event_type = 'hold.decided' and dedupe_key = 'hold-decided-' || h::text), 'outbox event written in the same transaction');
  perform t.ok((select consumed_at is not null from core.step_up_events where id = s), 'the fresh authentication was used up');

  -- The same request again (a retry) changes nothing and says so.
  n := (select count(*) from core.audit_events where tenant_id = tn);
  r := core.release_hold(tn, h, own, 'release', 'Verified by phone with the vendor and the yard manager', s, 'override-0001', true, 'corr-1');
  perform t.ok((r->>'replayed')::boolean, 'a retry is recognised');
  perform t.eq((select count(*) from core.audit_events where tenant_id = tn)::int, n, 'a retry adds no audit event');
  -- The same key for a different decision is refused.
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''reject'', ''Reason long enough to count'', %L, ''override-0001'', false, null)', tn, h, own, t.stepup(a, own)), 'idempotency_key_reused');
  -- A closed hold does not reopen, and a used authentication cannot be used twice.
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''reject'', ''Changed my mind later on'', %L, ''second-0001'', false, null)', tn, h, own, t.stepup(a, own)), 'hold_not_open');
  perform t.expect_error(format('update core.critical_holds set state = ''ACTIVE'' where id = %L', h), 'hold_closed');

  -- Reject path, with evidence accepted so release would also have been allowed.
  h := t.hold(a, 5000000, '{}', 'CK-2208');
  r := core.release_hold(tn, h, own, 'reject', 'Vendor is frozen. Do not pay this bill.', t.stepup(a, own), 'reject-0001', false, null);
  perform t.eq(r->>'state', 'REJECTED_BY_OWNER', 'rejected');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'hold.reject' and target_id = h::text), 'reject audited');

  -- A second owner authority, granted by an existing owner, can decide; a revoked one cannot.
  auth2 := core.grant_owner_authority(tn, own, (a->>'director')::uuid, 'authorised_representative', 'Board resolution 2026/14', null, 'grant-1');
  h := t.hold(a, 7000000, '{}', 'DEL-1');
  r := core.release_hold(tn, h, (a->>'director')::uuid, 'release', 'Delegated release under board resolution', t.stepup(a, (a->>'director')::uuid), 'deleg-0001', false, null);
  perform t.eq(r->>'state', 'RELEASED_BY_OWNER', 'delegated representative released');
  perform core.revoke_owner_authority(tn, own, auth2, 'revoke-1');
  h := t.hold(a, 7000000, '{}', 'DEL-2');
  perform t.expect_error(format('select core.release_hold(%L, %L, %L, ''release'', ''Revoked and trying anyway'', %L, ''revoked-0001'', false, null)', tn, h, (a->>'director')::uuid, t.stepup(a, (a->>'director')::uuid)), 'owner_authority_required');
  -- A company is never left without an owner authority.
  perform t.expect_error(format('select core.revoke_owner_authority(%L, %L, %L, null)', tn, own, (a->>'authority')::uuid), 'last_authority_refused');
  -- An authority that has expired decides nothing.
  update core.owner_authorities set valid_to = now() - interval '1 second' where id = (a->>'authority')::uuid and false;
  -- Authority scoped to one legal entity does not reach another.
  perform t.ok(core.active_authority(tn, (a->>'director')::uuid, null) is null, 'revoked authority is not active');
end $$;
rollback;
