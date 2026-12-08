-- 063: turn on row-level security for four core tables that had it off (audit finding R-13).
-- Live check on 2026-12-08: only the owner role oasward_core holds privileges on these tables, and anon/authenticated have none, so nothing was exposed.
-- This is defence in depth: with RLS on and no policy, any role that is ever granted access by mistake sees no rows.
-- It is deliberately NOT forced. Every function that reads these tables is SECURITY DEFINER and runs as the owner, which is exempt unless RLS is forced.
set role oasward_core;
set search_path = core, pg_temp;

alter table role_permissions enable row level security;
alter table legacy_orgs enable row level security;
alter table bank_reference_index enable row level security;
alter table bank_callbacks enable row level security;

reset role;
