# Re-verification of scorecard claims

> Historical: a re-check done on 2026-12-02. Its scores and counts are out of date; `OASWARD_FINAL_SCORECARD.md` is the current view.

2026-12-02. Every claim in `OASWARD_FINAL_SCORECARD.md` that can be checked here was checked again, not copied. "Local" means run in the build sandbox today. The sandbox lacks two packages (a passkey library, esbuild), so a few tests cannot run here; CI installs them.

| Claim | How checked today | Result |
|---|---|---|
| 43 database test runs pass | `bash db/test.sh` on a fresh Postgres 16 | 43 ok, 0 not ok |
| Unit tests pass | `npx tsx --test "lib/**/*.test.ts"` | 366 run, 364 pass, 2 fail (passkey stub, esbuild missing: sandbox only) |
| New-work tests pass | policy, classify, bank callback, scan, route sweep tests | 26 of 26 |
| Route sweep: no route succeeds without sign-in | `lib/routes.sweep.test.ts`; journey step 8 (no cookie 401, forged cookie 401) | Passes |
| Cross-site writes refused | Journey step 8 | Passes (403 or 400) |
| Production has all 42 migrations | `supabase_migrations.schema_migrations` count on production | 42 |
| Forced row-level security | Production catalogue query | 67 of 71 core tables forced; 4 unforced tables are unreachable by the app logins (privilege check: no select, insert or update) |
| App login is not a superuser and cannot bypass RLS | `pg_roles` on production | Not superuser, no bypass |
| No quarantined legacy files in production | Count of `legacy_unscanned` | 0 |
| Production holds no payments | Count | 0 (nothing real has run through production) |
| Nonce CSP enforced | `middleware.ts` | Per-request nonce, `strict-dynamic`; `style-src` still has `unsafe-inline` (as stated) |
| One person cannot do two payment steps | Database tests plus journey (self-request, self-approve, self-instruct, self-confirm, self-reconcile all refused) | Passes |
| Held payment cannot be approved until the owner decides | Journey, owner six-number release with accepted evidence | Passes |
| Infected file cannot be opened, accepted or re-scanned clean | Journey step 9 and `db/tests/42` | Passes |
| Scanner down never means clean | Journey step 10 | Passes |
| Audit chain intact after a full journey | `verifyChain` in journey step 7 | Passes |
| Detection: 6 of 6 fraud patterns, 2 of 4 look-alikes | `db/tests/38` | Passes (builder-written scenarios) |

## Claims that were wrong or weaker than stated
1. Document review (accepting an uploaded file) always failed in production because the code locked a row the app login may not lock. Every earlier test used fakes or superusers, so none noticed. This weakens earlier statements that supplier bank accounts could be verified from the app. Fixed in #132; the journey now covers it.
2. "Browser smoke test" and "route sweep" said nothing about signed-in behaviour. They still do not. The journey covers signed-in server behaviour, not screens.
3. The scorecard rows for scanning, labels, the approval limit and the callback said "not built". They are now built; scores were not raised because none has met a real engine, bank, user or customer.

## Not re-verified (cannot be from here)
Vercel firewall rules, Dependabot, the owner's phone recovery, Face ID, the strict device check, a real backup restore, any real bank, real-phone offline use, accessibility, load, penetration resistance.

## Scores
No score went up. No score went down because the old scores already assumed these were untested. Average stays 3.8 of 10.
