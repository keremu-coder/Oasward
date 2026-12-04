begin;

do $$
declare op uuid := gen_random_uuid(); inv uuid; swept record; again record;
begin
  perform t.ok(has_function_privilege('oasward_support_auth', 'core.sweep_support_auth_scheduled()', 'EXECUTE'), 'the staff sign-in login can run the scheduled cleanup');
  perform t.ok(not has_function_privilege('oasward_support_auth', 'core.sweep_support_auth()', 'EXECUTE'), 'it still cannot run the original cleanup directly');
  perform t.ok(not has_function_privilege('oasward_app', 'core.sweep_support_auth_scheduled()', 'EXECUTE')
    and not has_function_privilege('oasward_auth', 'core.sweep_support_auth_scheduled()', 'EXECUTE')
    and not has_function_privilege('oasward_support', 'core.sweep_support_auth_scheduled()', 'EXECUTE')
    and not has_function_privilege('oasward_support_admin', 'core.sweep_support_auth_scheduled()', 'EXECUTE'), 'no customer login and no other staff role can run it');

  insert into core.support_operators(id, email, display_name) values (op, 'sweep.sched@example.invalid', 'Sweep Sched');
  inv := core.create_support_operator_invite('sweep.old@example.invalid', 'Sweep Old', decode(repeat('ee', 32), 'hex'), 1, op);
  update core.support_operator_invites set expires_at = now() - interval '1 minute' where id = inv;
  insert into core.support_auth_rate_limits(key_hash, window_started_at, attempts, updated_at)
  values (decode(repeat('ef', 32), 'hex'), now() - interval '2 days', 1, now() - interval '2 days');

  select * into swept from core.sweep_support_auth_scheduled();
  perform t.eq(swept.invites_expired, 1, 'the scheduled cleanup records the expired invitation');
  perform t.ok(swept.rate_limits_removed >= 1, 'and removes old rate-limit rows');
  select * into again from core.sweep_support_auth_scheduled();
  perform t.eq(again.invites_expired, 0, 'running it again changes nothing');
  perform t.eq((select count(*)::int from core.support_operator_invites where id = inv), 1, 'invitations themselves are never deleted');
end $$;

rollback;
