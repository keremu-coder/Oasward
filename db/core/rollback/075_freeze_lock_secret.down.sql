-- Reversal of migration 075. NOT a migration: outside db/core/*.sql so the test runner never applies it. Run only by a person, as the migration
-- owner or a superuser, as one transaction. Restores the original public lock formula and removes core.freeze_lock_secret. No other change.
-- The same note applies as when applying: a freeze or payment step in the middle of running keeps the key it started with.
begin;
set local lock_timeout = '5s';
create or replace function core.freeze_lock_key(p_tenant uuid) returns bigint
language sql immutable set search_path = core, pg_temp
as $$ select hashtextextended('payment_freeze:' || p_tenant::text, 0) $$;
drop table core.freeze_lock_secret;
commit;
