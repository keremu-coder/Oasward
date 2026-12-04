-- Oasward core, step 49: a scheduled cleanup that the app's staff sign-in login can run, and nothing else.
-- Not applied to production. Additive to 044-048.
-- sweep_support_auth stays runnable by the support administrator role only (test 46 holds that). This wrapper takes no input,
-- does exactly the same cleanup (expired invitations recorded once, used or old challenges and rate-limit rows removed, nothing else),
-- and returns only counts. Running it more often than needed changes nothing.

set role oasward_core;
set search_path = core, pg_temp;

create function core.sweep_support_auth_scheduled() returns table(challenges_removed integer, rate_limits_removed integer, invites_expired integer)
language sql security definer set search_path = core, pg_temp as $$
  select * from core.sweep_support_auth();
$$;

revoke all on function core.sweep_support_auth_scheduled() from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
grant execute on function core.sweep_support_auth_scheduled() to oasward_support_auth;

reset role;
