-- Reversal of migration 078. NOT a migration: outside db/core/*.sql so the test runner never applies it. Run by a person, as the table owner or a
-- superuser, as one transaction. Turns row-level security (and any FORCE) off again; nothing else changes. Safe to run twice.
begin;
set local lock_timeout = '5s';
alter table core.step_up_spend_ctx no force row level security;
alter table core.step_up_spend_ctx disable row level security;
commit;
