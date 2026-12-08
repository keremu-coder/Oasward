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

## Second pass (read-only, 2026-12-08)
| Check | Result |
|-------|--------|
| Storage buckets / storage policies | 0 / 0 (Oasward keeps documents in its own store, not Supabase Storage) |
| Tables published to realtime | 0 |
| Schema `core` USAGE for anon, authenticated, public | none of them. Nothing in `core` can be called through the public API |
| `core` functions executable by anon/authenticated | 18, all trigger or guard helpers, 2 of them definer (`is_demo`, `refuse_demo_payment_step`). They have the default PUBLIC execute right. Not callable without schema USAGE; hygiene fix is to revoke from public in a later migration |
| Definer functions executable by `oasward_app` / `oasward_auth` | 139 / 5 |
| Members of the `oasward_*` roles | only `postgres` |

## Not checked
Connection exposure from outside Supabase (network restrictions), the PostgREST exposed-schema setting (the settings query returned nothing), and a function-by-function review of which of the 139 app-callable definer functions should be callable. These remain for the independent tester.

## Known limits
A database administrator can disable triggers and rewrite history; see R-10 (signed checkpoints are code only, no key yet).
