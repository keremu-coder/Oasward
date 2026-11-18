begin;
do $$
declare
  a jsonb := t.company('Support'); tn uuid; own uuid; s uuid; g uuid; n int;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid;
  perform core.use_tenant(tn);
  perform t.ok(not core.support_access_active(tn, 'read_summary'), 'nothing is open at the start');
  perform t.expect_error(format('select core.record_support_access(%L, ''read_summary'', ''Ada at Oasward'', ''looked at counts'', null)', tn), 'no_open_grant');

  -- Only an owner can allow it. No other role, even finance or admin.
  s := t.stepup(a, (a->>'admin')::uuid);
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''read_summary'', ''Customer asked for help with a stuck bill'', 2, %L, null)', tn, (a->>'admin')::uuid, s), 'owner_authority_required');
  -- Fresh authentication is required, and a stale or someone else's one does not count.
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''read_summary'', ''Customer asked for help with a stuck bill'', 2, gen_random_uuid(), null)', tn, own), 'fresh_authentication_required');
  s := t.stepup(a, own);
  -- Bad inputs: too long, no scope for raw records, no reason.
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''read_summary'', ''Customer asked for help with a stuck bill'', 48, %L, null)', tn, own, s), 'duration_refused');
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''raw_records'', ''Customer asked for help with a stuck bill'', 2, %L, null)', tn, own, s), 'support_grants_scope_check');
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''read_summary'', ''help'', 2, %L, null)', tn, own, s), 'support_grants_reason_check');

  s := t.stepup(a, own);
  g := core.grant_support_access(tn, own, 'read_summary', 'Customer asked for help with a stuck bill', 2, s, 'c1');
  perform t.ok(core.support_access_active(tn, 'read_summary'), 'grant is open');
  perform t.ok(not core.support_access_active(tn, 'diagnostics'), 'a different scope is not open');
  -- The authentication was used up.
  perform t.expect_error(format('select core.grant_support_access(%L, %L, ''diagnostics'', ''Customer asked for help with a stuck bill'', 2, %L, null)', tn, own, s), 'fresh_authentication_required');

  -- Every use is written down, with who at Oasward and what they looked at.
  perform core.record_support_access(tn, 'read_summary', 'Ada at Oasward', 'looked at bill counts', 'c2');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action = 'support.accessed' and payload->>'staff' = 'Ada at Oasward'), 1, 'access audited');
  perform t.expect_error(format('select core.record_support_access(%L, ''read_summary'', '' '', ''x'', null)', tn), 'staff_required');

  -- The grant cannot be edited or deleted, only revoked.
  perform t.expect_error(format('update core.support_grants set expires_at = expires_at + interval ''1 hour'' where id = %L', g), 'grant_immutable');
  perform t.expect_error(format('delete from core.support_grants where id = %L', g), 'append_only');
  perform t.expect_error(format('select core.revoke_support_access(%L, %L, %L, null)', tn, (a->>'finance')::uuid, g), 'owner_authority_required');

  -- Revoking ends it at once, and it stays ended.
  perform core.revoke_support_access(tn, own, g, 'c3');
  perform t.ok(not core.support_access_active(tn, 'read_summary'), 'revoked at once');
  perform t.expect_error(format('select core.record_support_access(%L, ''read_summary'', ''Ada at Oasward'', ''again'', null)', tn), 'no_open_grant');
  perform core.revoke_support_access(tn, own, g, 'c4');
  perform t.expect_error(format('update core.support_grants set revoked_at = null, revoked_by = null where id = %L', g), 'grant_closed');
  perform t.eq((select state from core.list_support_grants(tn) limit 1), 'revoked', 'listed as revoked');

  -- Expiry ends it by itself. The test moves the clock by editing the row with the guard off, as the database owner only.
  s := t.stepup(a, own);
  g := core.grant_support_access(tn, own, 'diagnostics', 'Customer asked for help with a stuck bill', 1, s, 'c5');
  perform t.ok(core.support_access_active(tn, 'diagnostics'), 'second grant open');
  alter table core.support_grants disable trigger support_grants_guard;
  update core.support_grants set starts_at = now() - interval '3 hours', expires_at = now() - interval '2 hours' where id = g;
  alter table core.support_grants enable trigger support_grants_guard;
  perform t.ok(not core.support_access_active(tn, 'diagnostics'), 'expired by itself');
  perform t.eq((select state from core.list_support_grants(tn) where id = g), 'expired', 'listed as expired');

  perform t.ok(core.verify_audit_chain(tn) is null, 'audit chain intact');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action in ('support.granted', 'support.revoked', 'support.accessed')), 4, 'two grants, one use and one revoke are audited, and the repeat revoke adds nothing');
end $$;
rollback;

-- Another company can neither see nor use this company's grant.
begin;
do $$
declare a jsonb := t.company('SupA'); b jsonb := t.company('SupB'); s uuid; g uuid;
begin
  perform core.use_tenant((a->>'tenant')::uuid);
  s := t.stepup(a, (a->>'owner')::uuid);
  g := core.grant_support_access((a->>'tenant')::uuid, (a->>'owner')::uuid, 'read_summary', 'Customer asked for help with a stuck bill', 2, s, null);
  perform core.use_tenant((b->>'tenant')::uuid);
  perform t.ok(not core.support_access_active((b->>'tenant')::uuid, 'read_summary'), 'B has no grant from A');
  perform t.eq((select count(*)::int from core.list_support_grants((b->>'tenant')::uuid)), 0, 'B lists none');
  perform t.expect_error(format('select core.revoke_support_access(%L, %L, %L, null)', (b->>'tenant')::uuid, (b->>'owner')::uuid, g), 'grant_not_found');
  perform t.expect_error(format('select core.support_access_active(%L, ''read_summary'')', (a->>'tenant')::uuid), 'tenant_context_mismatch');
end $$;
rollback;
