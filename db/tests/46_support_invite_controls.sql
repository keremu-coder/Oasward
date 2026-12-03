begin;

do $$
declare
  h1 bytea := decode(repeat('a1', 32), 'hex');
  h2 bytea := decode(repeat('a2', 32), 'hex');
  h3 bytea := decode(repeat('a3', 32), 'hex');
  h4 bytea := decode(repeat('a4', 32), 'hex');
  boot uuid; second uuid; third uuid; op uuid; sess record; reg record; ch record; swept record;
begin
  -- Bootstrap: the very first invitation has no inviter, and is recorded as such.
  boot := core.create_support_operator_invite('first.admin@example.invalid', 'First Admin', h1, 24, null);
  perform t.eq((select kind from core.support_invite_events where invite_id = boot), 'bootstrap_issued', 'first invitation is recorded as the bootstrap');
  perform t.expect_error(format('select core.create_support_operator_invite(%L,%L,%L,24,null)', 'other@example.invalid', 'Other Person', h2), 'support_invite_not_available');

  -- Accept it so an operator exists.
  select * into ch from core.begin_support_registration(h1, decode(repeat('b1', 32), 'hex'));
  select * into reg from core.complete_support_registration(h1, ch.challenge_id, decode(repeat('b1', 32), 'hex'), 'cred-46-001', decode(repeat('55', 65), 'hex'), 0, array['internal'], decode(repeat('c1', 32), 'hex'));
  op := reg.operator_id;
  perform t.ok(exists (select 1 from core.support_invite_events where invite_id = boot and kind = 'accepted'), 'acceptance is recorded by the database');

  -- After the first operator exists, an invitation without an inviter is refused, and so is an unknown or inactive inviter.
  perform t.expect_error(format('select core.create_support_operator_invite(%L,%L,%L,24,null)', 'late@example.invalid', 'Late Person', h2), 'support_inviter_required');
  perform t.expect_error(format('select core.create_support_operator_invite(%L,%L,%L,24,%L)', 'late@example.invalid', 'Late Person', h2, gen_random_uuid()), 'support_inviter_inactive');

  -- An active operator can invite; existing staff and open invitations give the same generic error.
  second := core.create_support_operator_invite('second@example.invalid', 'Second Person', h2, 24, op);
  perform t.eq((select kind from core.support_invite_events where invite_id = second), 'issued', 'later invitations are recorded as issued by the operator');
  perform t.eq((select actor_operator_id from core.support_invite_events where invite_id = second), op, 'the issuing operator is recorded');
  perform t.expect_error(format('select core.create_support_operator_invite(%L,%L,%L,24,%L)', 'first.admin@example.invalid', 'First Admin', h3, op), 'support_invite_not_available');
  perform t.expect_error(format('select core.create_support_operator_invite(%L,%L,%L,24,%L)', 'second@example.invalid', 'Second Person', h3, op), 'support_invite_not_available');

  -- Cancellation: only an active operator, only an open invitation, and the cancelled one cannot be used.
  perform t.expect_error(format('select core.cancel_support_operator_invite(%L,%L)', second, gen_random_uuid()), 'support_inviter_inactive');
  perform t.eq(core.cancel_support_operator_invite(second, op), true, 'an open invitation can be cancelled');
  perform t.eq(core.cancel_support_operator_invite(second, op), false, 'cancelling twice changes nothing');
  perform t.ok(exists (select 1 from core.support_invite_events where invite_id = second and kind = 'cancelled'), 'cancellation is recorded');
  perform t.ok(not exists (select 1 from core.begin_support_registration(h2, decode(repeat('b2', 32), 'hex'))), 'a cancelled invitation cannot start registration');

  -- An invitation left to expire is recorded once by the sweep; used challenges and old rate-limit rows are cleaned.
  third := core.create_support_operator_invite('third@example.invalid', 'Third Person', h4, 1, op);
  update core.support_operator_invites set expires_at = now() - interval '1 minute' where id = third;
  insert into core.support_auth_rate_limits(key_hash, window_started_at, attempts, updated_at) values(decode(repeat('d1', 32), 'hex'), now() - interval '3 days', 1, now() - interval '3 days');
  select * into swept from core.sweep_support_auth();
  perform t.eq(swept.invites_expired, 1, 'the sweep records one expired invitation');
  perform t.ok(swept.rate_limits_removed >= 1, 'the sweep removes old rate-limit rows');
  select * into swept from core.sweep_support_auth();
  perform t.eq(swept.invites_expired, 0, 'expiry is recorded only once');
  perform t.ok(exists (select 1 from core.support_operator_invites where id = third), 'invitations themselves are never deleted');

  -- An expiry can be shortened but never extended, and a consumed invitation cannot change.
  perform t.expect_error(format('update core.support_operator_invites set expires_at = now() + interval %L where id = %L', '30 days', third), 'expiry cannot be extended');
  perform t.expect_error(format('update core.support_operator_invites set expires_at = now() - interval %L where id = %L', '1 hour', boot), 'invite_consumed');

  -- The trail cannot be changed.
  perform t.expect_error(format('update core.support_invite_events set kind = %L where invite_id = %L', 'issued', boot), 'append_only');
  perform t.expect_error(format('delete from core.support_invite_events where invite_id = %L', boot), 'append_only');

  -- Grants: only the support administrator role may issue, cancel or sweep; nobody has the trail table.
  perform t.ok(not has_function_privilege('oasward_app', 'core.cancel_support_operator_invite(uuid,uuid)', 'EXECUTE'), 'ordinary app cannot cancel staff invitations');
  perform t.ok(not has_function_privilege('oasward_support_auth', 'core.sweep_support_auth()', 'EXECUTE'), 'the sign-in role cannot run the cleanup');
  perform t.ok(has_function_privilege('oasward_support_admin', 'core.sweep_support_auth()', 'EXECUTE'), 'the support administrator role can run the cleanup');
  perform t.ok(not has_table_privilege('oasward_support_admin', 'core.support_invite_events', 'SELECT') and not has_table_privilege('oasward_app', 'core.support_invite_events', 'SELECT'), 'no runtime role reads the trail table directly');
  perform t.ok((select bool_and(relrowsecurity) from pg_class where relnamespace = 'core'::regnamespace and relkind = 'r' and relname in ('support_operators','support_operator_sessions','support_operator_credentials','support_operator_invites','support_auth_challenges','support_auth_rate_limits','support_invite_events')), 'row security is on for every staff table');
  perform t.ok(not has_function_privilege('oasward_app', 'core.close_support_sessions_on_operator_status()', 'EXECUTE'), 'the session-closing trigger function is not executable by the app');
end $$;

rollback;
