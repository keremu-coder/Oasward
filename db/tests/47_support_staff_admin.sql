begin;

do $$
declare
  a_hash bytea := decode(repeat('e1', 32), 'hex');   -- admin A session token hash
  b_hash bytea := decode(repeat('e2', 32), 'hex');
  stale_hash bytea := decode(repeat('e3', 32), 'hex');
  inv_a bytea := decode(repeat('f1', 32), 'hex');
  inv_b bytea := decode(repeat('f2', 32), 'hex');
  inv_c bytea := decode(repeat('f3', 32), 'hex');
  ch1 bytea := decode(repeat('c1', 32), 'hex');
  ch2 bytea := decode(repeat('c2', 32), 'hex');
  ch3 bytea := decode(repeat('c3', 32), 'hex');
  ch4 bytea := decode(repeat('c4', 32), 'hex');
  ch record; reg record; a_op uuid; a_sess uuid; b_op uuid; b_sess uuid; stale_sess uuid; invite uuid; began record; ov jsonb;
begin
  -- Two staff members exist (A through bootstrap, B invited by A).
  perform core.create_support_operator_invite('a@example.invalid', 'Admin A', inv_a, 24, null);
  select * into ch from core.begin_support_registration(inv_a, ch1);
  select * into reg from core.complete_support_registration(inv_a, ch.challenge_id, ch1, 'cred-47-a1', decode(repeat('11', 65), 'hex'), 0, array['internal'], a_hash);
  a_op := reg.operator_id; a_sess := reg.session_id;

  -- Overview needs a live session.
  perform t.expect_error(format('select core.staff_overview(%L,%L)', gen_random_uuid(), a_hash), 'staff_session_invalid');
  perform t.expect_error(format('select core.staff_overview(%L,%L)', a_sess, b_hash), 'staff_session_invalid');
  ov := core.staff_overview(a_sess, a_hash);
  perform t.eq(jsonb_array_length(ov->'operators'), 1, 'overview lists the one operator');
  perform t.eq((ov->'operators'->0->>'passkeys')::int, 1, 'with one passkey');

  -- Inviting needs a fresh session; a stale one is refused.
  insert into core.support_operator_sessions(operator_id, token_hash, authenticated_at, expires_at)
  values(a_op, stale_hash, now() - interval '30 minutes', now() + interval '6 hours') returning id into stale_sess;
  perform t.expect_error(format('select core.staff_invite(%L,%L,%L,%L,%L,24)', stale_sess, stale_hash, 'b@example.invalid', 'Admin B', inv_b), 'staff_session_stale');
  perform t.ok(core.staff_overview(stale_sess, stale_hash) is not null, 'a stale session can still read the overview');

  invite := core.staff_invite(a_sess, a_hash, 'b@example.invalid', 'Admin B', inv_b, 24);
  perform t.ok(exists (select 1 from core.support_staff_events where kind = 'invite_issued' and target_invite_id = invite and actor_operator_id = a_op), 'invitation is recorded with who issued it');
  perform t.expect_error(format('select core.staff_invite(%L,%L,%L,%L,%L,24)', a_sess, a_hash, 'b@example.invalid', 'Admin B', inv_c), 'support_invite_not_available');
  perform t.eq(jsonb_array_length(core.staff_overview(a_sess, a_hash)->'invites'), 1, 'overview shows the open invitation');

  -- Cancel then re-issue.
  perform t.eq(core.staff_cancel_invite(a_sess, a_hash, invite), true, 'an open invitation can be cancelled');
  perform t.eq(core.staff_cancel_invite(a_sess, a_hash, invite), false, 'a second cancel changes nothing');
  invite := core.staff_invite(a_sess, a_hash, 'b@example.invalid', 'Admin B', inv_c, 24);
  select * into ch from core.begin_support_registration(inv_c, ch2);
  select * into reg from core.complete_support_registration(inv_c, ch.challenge_id, ch2, 'cred-47-b1', decode(repeat('22', 65), 'hex'), 0, array['internal'], b_hash);
  b_op := reg.operator_id; b_sess := reg.session_id;

  -- Status: cannot touch yourself; can suspend another; their sessions close at once; terminal.
  perform t.expect_error(format('select core.staff_set_status(%L,%L,%L,%L)', a_sess, a_hash, a_op, 'suspended'), 'staff_cannot_change_self');
  perform t.expect_error(format('select core.staff_set_status(%L,%L,%L,%L)', a_sess, a_hash, b_op, 'deleted'), 'staff_status_invalid');
  perform t.expect_error(format('select core.staff_set_status(%L,%L,%L,%L)', stale_sess, stale_hash, b_op, 'suspended'), 'staff_session_stale');
  perform t.eq(core.staff_set_status(a_sess, a_hash, b_op, 'suspended'), true, 'another operator can be suspended');
  perform t.eq(core.staff_set_status(a_sess, a_hash, b_op, 'revoked'), false, 'a suspended operator cannot be changed again');
  perform t.expect_error(format('select core.staff_overview(%L,%L)', b_sess, b_hash), 'staff_session_invalid');
  perform t.ok(exists (select 1 from core.support_staff_events where kind = 'operator_suspended' and target_operator_id = b_op and actor_operator_id = a_op), 'the suspension is recorded');
  perform t.expect_error(format('select core.staff_set_status(%L,%L,%L,%L)', b_sess, b_hash, a_op, 'suspended'), 'staff_session_invalid');

  -- Passkeys: add a second, then the last cannot be removed.
  select * into began from core.staff_begin_credential(a_sess, a_hash, ch3);
  perform t.eq(began.operator_id, a_op, 'the new challenge belongs to the signed-in operator');
  perform t.ok('cred-47-a1' = any(began.existing), 'existing passkeys are listed so the device is not enrolled twice');
  perform t.expect_error(format('select core.staff_complete_credential(%L,%L,%L,%L,%L,%L,0,null)', a_sess, a_hash, began.challenge_id, ch4, 'cred-47-a2', decode(repeat('33', 65), 'hex')), 'staff_challenge_invalid');
  perform t.eq(core.staff_complete_credential(a_sess, a_hash, began.challenge_id, ch3, 'cred-47-a2', decode(repeat('33', 65), 'hex'), 0, array['internal']), true, 'a second passkey is added');
  perform t.expect_error(format('select core.staff_complete_credential(%L,%L,%L,%L,%L,%L,0,null)', a_sess, a_hash, began.challenge_id, ch3, 'cred-47-a3', decode(repeat('44', 65), 'hex')), 'staff_challenge_invalid');
  perform t.eq((core.staff_overview(a_sess, a_hash)->'passkeys') is not null and jsonb_array_length(core.staff_overview(a_sess, a_hash)->'passkeys') = 2, true, 'overview shows both passkeys');
  perform t.eq(core.staff_revoke_credential(a_sess, a_hash, 'cred-47-a2'), true, 'one of two passkeys can be removed');
  perform t.expect_error(format('select core.staff_revoke_credential(%L,%L,%L)', a_sess, a_hash, 'cred-47-a1'), 'staff_last_passkey');

  -- A challenge for adding a passkey cannot be used to sign in or to register.
  perform t.expect_error(format('select * from core.complete_support_login(%L,%L,%L,1,%L)', began.challenge_id, ch3, 'cred-47-a1', decode(repeat('e9', 32), 'hex')), 'support_challenge_invalid_or_used');

  -- Grants: the app and customer sign-in roles cannot run any of these; the staff sign-in role can; nobody can run the helper.
  perform t.ok(not has_function_privilege('oasward_app', 'core.staff_invite(uuid,bytea,text,text,bytea,integer)', 'EXECUTE'), 'the app role cannot invite staff');
  perform t.ok(not has_function_privilege('oasward_auth', 'core.staff_set_status(uuid,bytea,uuid,text)', 'EXECUTE'), 'the customer sign-in role cannot suspend staff');
  perform t.ok(has_function_privilege('oasward_support_auth', 'core.staff_overview(uuid,bytea)', 'EXECUTE'), 'the staff sign-in role can read the overview');
  perform t.ok(not has_function_privilege('oasward_support_auth', 'core.support_staff_actor(uuid,bytea,boolean)', 'EXECUTE'), 'nobody can call the session helper directly');
  perform t.ok(not has_table_privilege('oasward_support_auth', 'core.support_staff_events', 'SELECT'), 'no runtime role reads the staff event table');
  perform t.ok((select relrowsecurity from pg_class where oid = 'core.support_staff_events'::regclass), 'row security is on for the staff event table');
  perform t.expect_error(format('delete from core.support_staff_events where actor_operator_id = %L', a_op), 'append_only');
end $$;

rollback;
