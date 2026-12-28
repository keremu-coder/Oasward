-- Oasward core, step 78: row-level security on core.step_up_spend_ctx. (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Finding (read-only check of production, 23 Dec 2026): the table that lets a payment-freeze step-up be spent (migration 073) has row-level security
-- off. Nobody but its owner can read or write it today, because every login has all rights revoked, so this is not an open door: it is a second
-- lock that is missing. If a later migration or a mistaken GRANT ever gave a login SELECT, every row (transaction id, action) would be visible.
--
-- Fix: ENABLE row-level security with NO policy. Not FORCE.
--   * The owner (oasward_core) is exempt from RLS unless it is forced, and the only code that touches the table is security-definer functions owned by
--     oasward_core (set_payment_freeze, step_up_action_guard), so they work exactly as before.
--   * Every other role gets zero rows even if someone grants it rights later: deny by default, the same shape as the other 13 deny-all tables.
--   * No policy is created, so there is nothing broad to misuse. FORCE would make the owner's own functions see zero rows and would switch the
--     freeze step-up off; test 98 proves that, so this migration must never be changed to FORCE.
-- Apply as ONE transaction after 073:  psql -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f 078_step_up_spend_ctx_rls.sql
-- Reverse with db/core/rollback/078_step_up_spend_ctx_rls.down.sql.

do $precondition$
begin
  if to_regclass('core.step_up_spend_ctx') is null then
    raise exception 'migration_078_needs_073: core.step_up_spend_ctx is missing. Nothing was changed.';
  end if;
end $precondition$;

alter table core.step_up_spend_ctx enable row level security;
