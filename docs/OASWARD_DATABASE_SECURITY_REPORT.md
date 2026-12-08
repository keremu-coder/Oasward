# Database security report (live, read-only checks, 2026-12-08)

Source: read-only SQL against Supabase project `gizgynlwfbtmjtxppzwl`. Not an independent audit.

## Facts measured
| Check | Result |
|-------|--------|
| Tables in schema `core` | 80 |
| Row-level security on | 76 (the 4 without it are in R-13; migration 063 turns it on, not applied) |
| RLS forced | 68. The 8 non-forced tables with RLS are all platform-staff sign-in tables (`support_*`), which are not tenant-scoped |
| SECURITY DEFINER functions in `core` | 180, **0** without a fixed `search_path` |
| App login roles | `oasward_app`, `oasward_auth`, `oasward_support_auth` can log in; none is superuser; none has BYPASSRLS. `oasward_core` (owner) cannot log in |
| Service role (`MAVREN_DB_KEY`) | no usage on schema `core`, no grants on core tables. Reaches only the legacy store and default schemas |
| anon / authenticated on the 4 RLS-off tables | no grants |

## Not checked
Storage policies, realtime authorization, connection exposure from outside Supabase, PostgREST exposed-schema setting (the setting query returned nothing), function execute grants one by one, role memberships beyond the listed roles. These remain for the independent tester.

## Known limits
A database administrator can disable triggers and rewrite history; see R-10 (signed checkpoints are code only, no key yet).
