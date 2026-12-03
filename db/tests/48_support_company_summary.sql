begin;

do $$
declare
  a jsonb := t.company('Gate company A');
  b jsonb := t.company('Gate company B');
  ta uuid := (a->>'tenant')::uuid; oa uuid := (a->>'owner')::uuid;
  tb uuid := (b->>'tenant')::uuid;
  op uuid := gen_random_uuid(); op2 uuid := gen_random_uuid();
  s uuid := gen_random_uuid(); s_old uuid := gen_random_uuid();
  th bytea := decode(repeat('ab', 32), 'hex'); th2 bytea := decode(repeat('cd', 32), 'hex');
  step uuid; got jsonb; denied_before bigint; keys text;
begin
  perform t.ok(has_function_privilege('oasward_support_auth', 'core.support_company_summary(uuid,uuid,bytea,text,text,text)', 'EXECUTE'), 'the staff login can call the gated read');
  perform t.ok(not has_function_privilege('oasward_app', 'core.support_company_summary(uuid,uuid,bytea,text,text,text)', 'EXECUTE')
    and not has_function_privilege('oasward_auth', 'core.support_company_summary(uuid,uuid,bytea,text,text,text)', 'EXECUTE')
    and not has_function_privilege('oasward_support_admin', 'core.support_company_summary(uuid,uuid,bytea,text,text,text)', 'EXECUTE'), 'no customer login and no other staff role can call it');

  insert into core.support_operators(id, email, display_name) values (op, 'gate.one@example.invalid', 'Gate One'), (op2, 'gate.two@example.invalid', 'Gate Two');
  insert into core.support_operator_sessions(id, operator_id, token_hash, authenticated_at, expires_at) values (s, op, th, now(), now() + interval '1 hour');
  insert into core.support_operator_sessions(id, operator_id, token_hash, authenticated_at, expires_at) values (s_old, op2, th2, now() - interval '11 minutes', now() + interval '1 hour');

  -- No customer permission: nothing is returned, and the refusal is recorded.
  perform core.use_tenant(ta);
  select count(*) into denied_before from core.audit_events where tenant_id = ta and action = 'support.access_denied';
  got := core.support_company_summary(ta, s, th, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'with no customer permission the read returns nothing');
  perform core.use_tenant(ta);
  perform t.ok((select count(*) from core.audit_events where tenant_id = ta and action = 'support.access_denied') = denied_before + 1, 'the refusal is written to the company audit trail');

  -- Customer permission for company A only.
  perform core.use_tenant(ta);
  step := core.record_step_up(ta, oa, 'totp');
  perform core.grant_support_access(ta, oa, 'diagnostics', 'Look at the slow dashboard report', 2, step, 'gate-test');

  got := core.support_company_summary(ta, s, th, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is not null and got->>'scope' = 'diagnostics', 'with permission, a fresh session gets the diagnostics counts');
  perform t.eq((got->>'audit_chain_intact')::boolean, true, 'the audit chain check is reported');
  select string_agg(k, ',' order by k) into keys from jsonb_object_keys(got) k;
  perform t.eq(keys, 'audit_chain_intact,audit_events,open_holds,scope', 'only counts and yes/no answers are returned');
  perform core.use_tenant(ta);
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = ta and action = 'support.access_authorized'), 'the allowed read is audited');

  -- The diagnostics permission does not open the other scope.
  got := core.support_company_summary(ta, s, th, 'read_summary', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'a diagnostics permission does not open read_summary');

  -- Another company is not opened by company A's permission.
  got := core.support_company_summary(tb, s, th, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'company A permission does not open company B');

  -- Bad session, stale session, bad scope, short purpose, unknown company.
  got := core.support_company_summary(ta, s, th2, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'a wrong session token reads nothing');
  got := core.support_company_summary(ta, s_old, th2, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'a session older than ten minutes reads nothing');
  got := core.support_company_summary(ta, s, th, 'raw_records', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'an unknown scope reads nothing');
  got := core.support_company_summary(ta, s, th, 'diagnostics', 'x', 'gate-test');
  perform t.ok(got is null, 'a missing purpose reads nothing');
  got := core.support_company_summary(gen_random_uuid(), s, th, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'an unknown company reads nothing');

  -- Revoking the permission closes the door at once.
  perform core.use_tenant(ta);
  perform core.revoke_support_access(ta, oa, (select id from core.support_grants where tenant_id = ta limit 1), 'gate-test');
  got := core.support_company_summary(ta, s, th, 'diagnostics', 'Customer reported a slow dashboard', 'gate-test');
  perform t.ok(got is null, 'after the owner revokes, the read returns nothing');

  -- Read summary after a new permission; a suspended operator is refused.
  perform core.use_tenant(ta);
  step := core.record_step_up(ta, oa, 'totp');
  perform core.grant_support_access(ta, oa, 'read_summary', 'Look at the account summary', 2, step, 'gate-test');
  got := core.support_company_summary(ta, s, th, 'read_summary', 'Customer asked for an account summary', 'gate-test');
  select string_agg(k, ',' order by k) into keys from jsonb_object_keys(got) k;
  perform t.eq(keys, 'active_members,holds_by_state,scope', 'read_summary returns counts only');
  update core.support_operators set status = 'suspended' where id = op;
  got := core.support_company_summary(ta, s, th, 'read_summary', 'Customer asked for an account summary', 'gate-test');
  perform t.ok(got is null, 'a suspended operator reads nothing');
end $$;

rollback;
