-- Oasward core, step 75: the lock that orders payment releases against a freeze can no longer be taken by the application login. (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Problem: a release takes a SHARED advisory lock for the company and the freeze takes the EXCLUSIVE one, so a release and a freeze cannot interleave.
-- The lock key was hashtextextended('payment_freeze:' || tenant, 0): a public formula. The application login can call pg_advisory_lock() with that
-- key itself, hold it, and then (a) the owner's freeze waits behind it and (b) every payment step that needs the shared lock waits behind the owner's
-- queued exclusive request. A company that is trying to freeze payments during an incident can be stalled by anything that holds the app login.
--
-- Fix: the key also depends on a random secret kept in a table that only the owner role of these functions can read. The app login cannot compute
-- the key, so it cannot take that lock. Nothing else about the freeze changes: same functions, same guards, same step-up rules.
--
-- Stated plainly: this stops a caller from holding the freeze lock. It does not stop an attacker who can already run SQL as the table owner or a
-- superuser, and it does not stop a caller from taking other locks that make the database slow in general.
-- Applying it while a payment step or a freeze is in the middle of running: that one transaction keeps the old key, so for its length it does not
-- exclude a transaction that uses the new one. Apply in a quiet moment.
--
-- Apply as ONE transaction, after 071 and 073:  psql -v ON_ERROR_STOP=1 --single-transaction -f 075_freeze_lock_secret.sql
-- Reverse with db/core/rollback/075_freeze_lock_secret.down.sql.

do $precondition$
begin
  perform set_config('lock_timeout', '5s', true);
  if to_regprocedure('core.freeze_lock_key(uuid)') is null or to_regclass('core.payment_freezes') is null then
    raise exception 'migration_075_needs_071: the payment freeze (migration 071) is not present. Nothing was changed.';
  end if;
  if to_regclass('core.freeze_lock_secret') is not null then
    raise exception 'migration_075_already_applied: core.freeze_lock_secret exists. Nothing was changed.';
  end if;
end
$precondition$;

set role oasward_core;
set search_path = core, pg_temp;

create table freeze_lock_secret (
  only_row boolean primary key default true check (only_row),
  secret text not null default (gen_random_uuid()::text || gen_random_uuid()::text)
);
insert into freeze_lock_secret default values;
create trigger freeze_lock_secret_fixed before update or delete on freeze_lock_secret for each row execute function core.refuse_change();

create or replace function core.freeze_lock_key(p_tenant uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$ select hashtextextended((select s.secret from freeze_lock_secret s) || ':payment_freeze:' || p_tenant::text, 0) $$;

reset role;
revoke all on core.freeze_lock_secret from public, oasward_app, oasward_auth;
revoke all on function core.freeze_lock_key(uuid) from public;
