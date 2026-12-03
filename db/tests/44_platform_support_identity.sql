begin;

do $$
declare
  fixture jsonb := t.company('Platform support identity');
  tn uuid := (fixture->>'tenant')::uuid;
  own uuid := (fixture->>'owner')::uuid;
  step uuid;
  grant_id uuid;
  summary_grant_id uuid;
  operator_id uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  token_hash bytea := decode(repeat('ab', 32), 'hex');
  result boolean;
begin
  perform core.use_tenant(tn);

  perform t.ok(
    not has_function_privilege('oasward_app', 'core.record_support_access(uuid,text,text,text,text)', 'EXECUTE'),
    'ordinary app cannot call the legacy caller-named staff audit function'
  );
  perform t.ok(
    not has_function_privilege('oasward_app', 'core.authorize_support_access(uuid,uuid,uuid,bytea,uuid,text,text,text)', 'EXECUTE'),
    'ordinary app cannot assert an Oasward support identity'
  );
  perform t.ok(
    has_function_privilege('oasward_support', 'core.authorize_support_access(uuid,uuid,uuid,bytea,uuid,text,text,text)', 'EXECUTE'),
    'only the separately provisioned support role can call the authorization gate'
  );
  perform t.ok(
    not pg_has_role('oasward_app', 'oasward_support', 'MEMBER'),
    'ordinary app is not a member of the support role'
  );
  perform t.ok(
    not has_table_privilege('oasward_app', 'core.support_operators', 'SELECT')
      and not has_table_privilege('oasward_app', 'core.support_operator_sessions', 'SELECT'),
    'ordinary app cannot read support identity or session records'
  );
  perform t.ok(
    not has_table_privilege('oasward_support', 'core.support_operators', 'SELECT')
      and not has_table_privilege('oasward_support', 'core.support_operator_sessions', 'SELECT'),
    'support runtime cannot read identity tables directly'
  );

  insert into core.support_operators (id, email, display_name)
  values (operator_id, 'support.test@example.invalid', 'Support Test Operator');

  insert into core.support_operator_sessions
    (id, operator_id, token_hash, authenticated_at, expires_at)
  values
    (session_id, operator_id, token_hash, now(), now() + interval '1 hour');

  step := core.record_step_up(tn, own, 'totp');
  grant_id := core.grant_support_access(
    tn, own, 'diagnostics', 'Test the restricted support identity boundary', 2, step, 'support-test'
  );
  perform t.ok(grant_id is not null, 'customer owner consent is created through the existing authority flow');

  result := core.authorize_support_access(
    tn, operator_id, session_id, token_hash, grant_id, 'diagnostics',
    'Investigate the reported dashboard loading problem', 'support-test-allow'
  );
  perform t.eq(result, true, 'active operator, fresh session and active owner grant allow the scoped access');

  result := core.authorize_support_access(
    tn, operator_id, session_id, decode(repeat('cd', 32), 'hex'), grant_id, 'diagnostics',
    'Investigate the reported dashboard loading problem', 'support-test-wrong-token'
  );
  perform t.eq(result, false, 'a wrong session token hash is denied');

  result := core.authorize_support_access(
    tn, operator_id, session_id, token_hash, grant_id, 'raw_records',
    'Investigate the reported dashboard loading problem', 'support-test-bad-scope'
  );
  perform t.eq(result, false, 'unsupported scopes are denied');

  step := core.record_step_up(tn, own, 'totp');
  summary_grant_id := core.grant_support_access(
    tn, own, 'read_summary', 'Test operator suspension enforcement', 2, step, 'support-test'
  );

  perform core.revoke_support_access(tn, own, grant_id, 'support-test-revoke');
  result := core.authorize_support_access(
    tn, operator_id, session_id, token_hash, grant_id, 'diagnostics',
    'Investigate the reported dashboard loading problem', 'support-test-revoked-grant'
  );
  perform t.eq(result, false, 'revoked customer consent denies the next support access');

  update core.support_operators set status = 'suspended' where id = operator_id;
  result := core.authorize_support_access(
    tn, operator_id, session_id, token_hash, summary_grant_id, 'read_summary',
    'Investigate the reported dashboard loading problem', 'support-test-suspended'
  );
  perform t.eq(result, false, 'suspended operators are denied');

  perform t.ok(
    exists (select 1 from core.audit_events where tenant_id = tn and action = 'support.access_authorized'),
    'successful support authorization is audited'
  );
  perform t.ok(
    (select count(*) >= 3 from core.audit_events where tenant_id = tn and action = 'support.access_denied'),
    'denied support attempts are audited'
  );
  perform t.expect_error('delete from core.support_operators', 'append_only');
  perform t.expect_error('delete from core.support_operator_sessions', 'append_only');
end $$;

rollback;
