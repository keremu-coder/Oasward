# Tenant isolation report (2026-12-08)

Not an independent test. States what exists and what was and was not verified.

## Design
- Each company is a tenant. Tenant tables have forced row-level security with policy `tenant_id = core.current_tenant()`; the tenant is set inside each transaction by `withTenant` (`lib/core.server.ts`).
- Signed-in routes take the company from the signed session (`seatCore`), not from the request body. Public routes (tip, witness) take it from the link secret and fail identically for every wrong guess.
- The app logs in as `oasward_app` (no superuser, no BYPASSRLS). Pre-sign-in work uses `oasward_auth` with five callable functions.
- Platform support staff reach a company only through a time-limited consent grant (migration 003, support tables).

## Verified live (read-only, 2026-12-08)
91 core tables, all with RLS (migration 063 covered the last four; applied 2026-12-08). The `support_*` staff sign-in tables are not tenant-scoped and are not forced. See the database security report.

## Verified in tests
Each feature test creates two companies and checks that one cannot see the other's rows through the real functions (for example tests 57, 62 and 63). Tests run as superuser, so they prove function logic and explicit filters, not RLS itself.

## Sweep test (new)
`db/tests/65_isolation_sweep.sql` runs against the full local schema as the app login `oasward_app`, over every tenant table readable by it: with company A named, no table shows a row of company B; with no company named, no table shows any row; no readable tenant table lacks RLS; the app login holds no direct write right on any tenant table. I proved the test can fail by switching RLS off on one table in a scratch database: it reported that table and stopped. It tests the schema from the repository (001-063 locally), not the live database.

## API guard (new)
`lib/routes.authority.test.ts` (static): every route under `app/api/core` resolves the caller through `seatCore` or `liveSeat(readCookie(...))`, and no other route reads a company or tenant from the body or address (sign-in, staff consent, tip, witness and the install owner's registry are the named exceptions, each with a reason in the test). It reads source text, so it catches a careless edit, not a clever one. The existing `lib/routes.sweep.test.ts` calls every route with no sign-in and requires refusal.

## Not verified
- Forging the tenant setting from outside the app (the server sets it; a tester with a database login would not be using the app).
- Cross-company access through manipulated request bodies, cookies and headers on every API route.
- Shared-install authority: `MAVREN_OWNER_CONSENT` is not set in production (R-03).
- Detail of the legacy store, which is separate from core and sealed with its own keys.
