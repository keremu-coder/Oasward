# P0: shared rate limiting for the sign-in routes

## What was wrong
- `lib/flood.ts` counts requests in memory, per server instance. On Vercel several instances run at once and each starts at zero, so an attacker spread across instances gets a multiple of the limit. The file itself says the host firewall is the fence that spans instances.
- Failed-attempt locks (`strikes.json`) are already shared: they live in the sealed record store and are written under the global lease. They are per person and per source, and are not touched here.
- The support passkey routes already count in the core database (`core.take_support_auth_attempt`). Not touched here.

## What changed
- `lib/ratelimit.ts`: a shared counter used for sign-in **writes** (POST/PUT/DELETE; GET is never counted) on `/api/enter`, `/enter/factor`, `/enter/recover` and `/enter/recovery`, `/enter/face`, `/enter/claim`, `/enter/seat|people|away`, `/api/register`, `/api/registry`, `/api/adopt` and `/api/support/access`. Each group is counted separately per source. Limit: 30 per 60 s per group per source, the same number the in-memory stranger limit already uses. Over the limit: 429, `retry-after: 60`, one fixed sentence.
- Source: unchanged `sourceOf` (x-real-ip, else the last x-forwarded-for entry the proxy appended). Anything earlier in a caller-written header is ignored. The key is a SHA-256 of group and source, so no address or person is stored.
- `lib/store.ts`: `Store.hit()` (optional). `SupabaseStore.hit` calls `public.mavren_rate_hit`. `serial()` runs the in-memory guard first (unchanged), then the shared count, before taking the global lease. The global lease is not changed or replaced.
- `db/mavren_ratelimit.sql`: one table (`mavren_rate`, RLS on, no grants to anon/authenticated/public) and one atomic function. **Not applied to production. Applying it needs the owner's explicit approval.**
- Until the SQL is applied, the shared call fails, a one-line `shared_rate_unavailable` warning is logged (no address) and the request falls back to the existing per-instance guard. So merging the code first changes nothing for users. After the SQL is applied it starts counting at once. If the database is unreachable later, the request is not refused for that reason alone; the lease call would fail on its own.

## Known limits (not hidden)
- Fixed window: a burst can reach up to twice the limit across a window boundary.
- Many people behind one shared address (an office) share a count. 30 a minute per group is about ten simultaneous sign-ins.
- Distributed attackers with many addresses are not stopped by a per-source count. Per-person locks and the firewall remain the other fences.
- Seats that do not exist are still not locked after repeated misses (P1, unchanged). The recognised-source aggregate-lock exception in `lockedFor` is unchanged.
- No firewall rule was added or changed.

## Verification (local, synthetic data)
- `lib/ratelimit.test.ts`, 8 tests: route grouping, limit holds across instances (in-memory reset each time, 30 pass and 10 refused of 40), 429 shape, groups and sources independent, caller-written forwarding header cannot dodge the count, unreachable count falls back without refusing and never logs the address, `serial()` refuses before the handler runs and leaves other routes alone, `SupabaseStore.hit` request and error shape. Existing store.supabase (9), store.door, flood (7), seats, owner.state, signin.body, routes.authority tests pass.
- SQL on a throwaway local Postgres 16 with the project's `db/mavren.sql`: applies twice cleanly; 30 hits count 1..30, the 31st returns 31; another key starts at 1; a window older than 60 s resets to 1; bad key or window is rejected; RLS on; anon has no execute and no table access, service_role has execute; 8 parallel sessions x 25 hits on one key gave exactly 200.
- Not run: project typecheck, lint, build, full suite, `bash db/test.sh`, CI (billing-blocked), any test against the real Supabase project, any load test on Vercel. Passkey paths use a stand-in.

## To enable (needs owner approval)
Apply `db/mavren_ratelimit.sql` to the production Supabase project once, then watch the logs for `shared_rate_unavailable` (should stop) and 429s. Rollback: `drop function public.mavren_rate_hit(text,int); drop table public.mavren_rate;` — the app then falls back to the per-instance guard.
