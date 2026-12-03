begin;

do $$
declare
  token_hash bytea := decode(repeat('11', 32), 'hex');
  challenge_hash bytea := decode(repeat('22', 32), 'hex');
  session_hash bytea := decode(repeat('33', 32), 'hex');
  bad_hash bytea := decode(repeat('44', 32), 'hex');
  invite uuid;
  invite_row record;
  invite_info record;
  registered record;
  login_row record;
  session_row record;
  login_result record;
begin
  perform t.ok(not has_function_privilege('oasward_app', 'core.create_support_operator_invite(text,text,bytea,integer,uuid)', 'EXECUTE'),
    'ordinary app cannot invite platform support operators');
  perform t.ok(has_function_privilege('oasward_support_admin', 'core.create_support_operator_invite(text,text,bytea,integer,uuid)', 'EXECUTE'),
    'separate support administrator can issue invitations');
  perform t.ok(has_function_privilege('oasward_support_auth', 'core.read_support_invite(bytea)', 'EXECUTE'),
    'support auth role can resolve an invitation through its token hash');
  perform t.ok(not has_function_privilege('oasward_app', 'core.read_support_invite(bytea)', 'EXECUTE'),
    'ordinary application cannot inspect staff invitations');

  perform t.ok(has_function_privilege('oasward_support_auth', 'core.begin_support_login(bytea)', 'EXECUTE'),
    'separate support auth role can begin staff passkey login');
  perform t.ok(not has_function_privilege('oasward_auth', 'core.begin_support_login(bytea)', 'EXECUTE'),
    'customer authentication role cannot begin staff login');
  perform t.ok(not has_table_privilege('oasward_support_auth', 'core.support_operator_credentials', 'SELECT')
    and not has_table_privilege('oasward_support_auth', 'core.support_operator_invites', 'SELECT')
    and not has_table_privilege('oasward_support_auth', 'core.support_auth_challenges', 'SELECT'),
    'support auth runtime cannot read credential, invitation or challenge tables directly');
  perform t.ok(has_function_privilege('oasward_support_auth', 'core.take_support_auth_attempt(bytea,integer,integer)', 'EXECUTE'),
    'support auth role can use the database-backed rate limiter');
  perform t.ok(not has_function_privilege('oasward_app', 'core.take_support_auth_attempt(bytea,integer,integer)', 'EXECUTE'),
    'ordinary application cannot consume or reset staff auth rate limits');
  perform t.eq(core.take_support_auth_attempt(decode(repeat('ab', 32), 'hex'), 2, 600), true,
    'first authentication attempt is within limit');
  perform t.eq(core.take_support_auth_attempt(decode(repeat('ab', 32), 'hex'), 2, 600), true,
    'second authentication attempt is within limit');
  perform t.eq(core.take_support_auth_attempt(decode(repeat('ab', 32), 'hex'), 2, 600), false,
    'third authentication attempt is rate limited');

  perform t.ok(not has_table_privilege('oasward_app', 'core.support_operator_credentials', 'SELECT'),
    'ordinary application cannot read staff passkeys');

  invite := core.create_support_operator_invite(
    '  Operator.Test@Example.Invalid ', 'Test Operator', token_hash, 24, null
  );
  select * into invite_info from core.read_support_invite(token_hash);
  perform t.eq(invite_info.invite_id, invite, 'invitation metadata is returned only for the exact token hash');
  perform t.eq(invite_info.email, 'operator.test@example.invalid', 'invitation lookup returns normalized email');
  perform t.eq(invite_info.display_name, 'Test Operator', 'invitation lookup returns the approved display name');
  select * into invite_row from core.begin_support_registration(token_hash, challenge_hash);
  perform t.eq(invite_row.invite_id, invite, 'registration starts only for the exact active invite');
  perform t.eq(invite_row.email, 'operator.test@example.invalid', 'email is normalized before registration');
  perform t.eq(invite_row.display_name, 'Test Operator', 'invited display name is fixed by the invitation');

  select * into registered from core.complete_support_registration(
    token_hash, invite_row.challenge_id, challenge_hash, 'credential-test-001',
    decode(repeat('55', 65), 'hex'), 0, array['internal'], session_hash
  );
  perform t.ok(registered.operator_id is not null and registered.session_id is not null,
    'verified invite completion creates operator, passkey and session together');
  perform t.eq(registered.display_name, 'Test Operator', 'registered identity keeps invited display name');
  perform t.eq(registered.email, 'operator.test@example.invalid', 'registration returns the verified operator email without table access');

  perform t.expect_error(
    format('select * from core.complete_support_registration(%L,%L,%L,%L,%L,%s,%L,%L)',
      token_hash, invite_row.challenge_id, challenge_hash, 'credential-test-replay',
      decode(repeat('66', 65), 'hex'), 0, array['internal'], decode(repeat('77', 32), 'hex')),
    'support_invite_invalid_or_used'
  );

  select * into login_row from core.begin_support_login(bad_hash);
  perform t.ok(login_row.challenge_id is not null, 'login starts without asking for an email address');
  select * into session_row from core.get_support_credential(login_row.challenge_id, bad_hash, 'credential-test-001');
  perform t.eq(session_row.operator_id, registered.operator_id, 'discoverable credential resolves its own operator');
  perform t.eq(session_row.sign_count, 0::bigint, 'credential lookup supplies the stored authenticator counter');

  select * into login_result from core.complete_support_login(
    login_row.challenge_id, bad_hash, 'credential-test-001', 1, decode(repeat('88', 32), 'hex')
  );
  perform t.ok(login_result.session_id is not null, 'verified passkey assertion creates a server-side session');
  perform t.eq(login_result.email, 'operator.test@example.invalid', 'login returns verified operator email through the auth function');

  select * into session_row from core.read_support_session(login_result.session_id, decode(repeat('88', 32), 'hex'));
  perform t.eq(session_row.operator_id, registered.operator_id, 'session token hash resolves only its matching operator');
  perform t.ok(not exists(select 1 from core.read_support_session(login_result.session_id, decode(repeat('99', 32), 'hex'))),
    'wrong session token hash reveals no session');

  perform t.expect_error(
    format('select * from core.complete_support_login(%L,%L,%L,%s,%L)',
      login_row.challenge_id, bad_hash, 'credential-test-001', 2, decode(repeat('aa', 32), 'hex')),
    'support_challenge_invalid_or_used'
  );

  perform t.eq(core.revoke_support_session(login_result.session_id, decode(repeat('88', 32), 'hex')), true,
    'a matching session can be revoked');
  perform t.ok(not exists(select 1 from core.read_support_session(login_result.session_id, decode(repeat('88', 32), 'hex'))),
    'revoked session cannot be read');

  update core.support_operators set status = 'suspended' where id = registered.operator_id;
  perform t.ok(not exists(select 1 from core.support_operator_sessions where operator_id = registered.operator_id and revoked_at is null),
    'suspending an operator revokes every active session');

  perform t.expect_error('delete from core.support_operator_credentials', 'append_only');
  perform t.expect_error('delete from core.support_operator_invites', 'append_only');
  perform t.expect_error('delete from core.support_auth_challenges', 'append_only');
end $$;

rollback;
