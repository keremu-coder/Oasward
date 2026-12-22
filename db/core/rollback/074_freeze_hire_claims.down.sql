-- Reversal of migration 074 (hire-claim freeze guard). NOT a migration: it is outside db/core/*.sql so the test runner never applies it.
-- Run only by a person, as the migration owner or a superuser, as one transaction. Removes exactly: trigger hire_claim_freeze_guard on
-- core.hire_claims and function core.hire_claim_freeze_guard(). Nothing else, and no data. After it, approving a hire claim is no longer
-- stopped by the payment freeze (every other freeze guard is untouched).
begin;
set local lock_timeout = '5s';
drop trigger if exists hire_claim_freeze_guard on core.hire_claims;
drop function if exists core.hire_claim_freeze_guard();
commit;
