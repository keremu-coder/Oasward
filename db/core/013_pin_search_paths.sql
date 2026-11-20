-- Oasward core, step 13: pin the search path of every core helper and guard function (Supabase security advisor, 17 warnings),
-- and stop anonymous or signed-in web users from calling the platform's own rls_auto_enable() helper through the public API.
-- A function with no pinned search path can be tricked into using a look-alike object placed earlier on the path.

set role oasward_core;

alter function core.refuse_change() set search_path = core, pg_temp;
alter function core.money_ok(bigint, text) set search_path = core, pg_temp;
alter function core.audit_hash(core.audit_events) set search_path = core, pg_temp;
alter function core.audit_before_insert() set search_path = core, pg_temp;
alter function core.evidence_guard() set search_path = core, pg_temp;
alter function core.hold_guard() set search_path = core, pg_temp;
alter function core.log(uuid, uuid, text, text, text, jsonb, text, uuid[]) set search_path = core, pg_temp;
alter function core.emit(uuid, text, text, jsonb) set search_path = core, pg_temp;
alter function core.need_context(uuid) set search_path = core, pg_temp;
alter function core.use_tenant(uuid) set search_path = core, pg_temp;
alter function core.current_tenant() set search_path = core, pg_temp;
alter function core.support_grant_guard() set search_path = core, pg_temp;
alter function core.requisition_guard() set search_path = core, pg_temp;
alter function core.role_for_seat(text) set search_path = core, pg_temp;
alter function core.delivery_guard() set search_path = core, pg_temp;
alter function core.payment_guard() set search_path = core, pg_temp;
alter function core.order_guard() set search_path = core, pg_temp;

reset role;

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
