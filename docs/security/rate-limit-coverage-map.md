# Rate-limit coverage map (Phase 1D, 2026-12-14)

Read from the code on `main` at `f36256a`. Nothing here was tested against the live site. Status words: **covered** (a limit exists in code and has a test or was read), **partly** (limit exists but is per server instance or coarse), **gap** (no limit in the app), **n/a**.

## The fences that exist

1. `lib/flood.ts` `floodGuard`: per source (hashed address the host proxy reported), per **server instance**. 30 a minute for a caller without a seat cookie, 600 for one with a seat cookie. Runs before the shared record lease, inside `serial()` and `seatCore()`.
2. `lib/ratelimit.ts` (PR #211, **not merged**, SQL `db/mavren_ratelimit.sql` **not applied**): shared count in the database, 30 a minute per group per source, sign-in family only.
3. `core.take_support_auth_attempt` (migration already applied): database count for staff sign-in, enrolment, staff reads and passkey changes.
4. Per-person strike lockouts in `lib/door.server.ts` (wrong-code counters; unknown names deliberately not counted, accepted risk).

Because fence 1 is per instance, its real limit is "30 x number of warm instances". Only fence 2 and 3 hold across instances. The Vercel firewall rule suggested in `stage-d-headers-and-disclosure.md` is a founder/approval item and is not applied.

## Map

| Area | Routes | Fence today | Status | Gap / next step |
|---|---|---|---|---|
| Owner and person sign-in, second factor, recovery, passkey | `/api/enter`, `/enter/factor`, `/enter/recover(y)`, `/enter/face`, `/enter/claim`, `/enter/seat|people|away` | 1 + strikes; 2 after #211 and SQL approval | partly | Merge #211 and approve SQL |
| Registration, registry, adopt | `/api/register`, `/api/registry`, `/api/adopt` | 1; 2 after #211 | partly | same |
| Anonymous tips | `/api/tip`, `/api/core/tips` | 1 (inside `serial`), strangers get 30 a minute per instance; generic answer for bad links | partly | Add tip group to shared limiter with a tighter cap (suggest 10 a minute per source); body size cap check |
| Public witness links | `/api/witness`, `/api/core/witness` | 1 | partly | Add witness group to shared limiter; per-link attempt cap in DB so one link cannot be guessed across instances |
| Evidence upload / open / rescan | `/api/core/evidence` | 1 via `seatCore`; 2.5 MB cap; file checks (PR #223) | partly | Per-person upload cap per hour in DB; rescan cap |
| Supplier verification / bank account verify | `/api/core/suppliers`, evidence `PUT verifyAccount` | 1 via `seatCore`; requires signed-in seat | partly | Per-person daily cap on verification attempts |
| Payment requests, approvals, sending | `/api/core/payables` | 1 via `seatCore` (600 a minute signed in); separation of duties and holds enforced in DB | partly | Per-person cap on payment requests per hour (a burst is itself a fraud signal; raise as alert) |
| Owner decisions (holds, policy, payroll, investigations) | `/api/core/holds`, `/policy`, `/payroll`, `/investigations` | 1 via `seatCore`; owner-only in DB | partly | Same per-person cap idea; not urgent |
| Staff / support sign-in and reads | `/api/support-auth/*`, `/api/support/access`, `/api/support/report` | 3 (database, applied) for login/enrol/staff reads | covered for auth; `support/report` is a signed-in owner GET | none urgent |
| Expensive document operations | `/api/core/audit-pack`, `/api/core/export`, `/api/certificate` | `seatCore` or seat check; audit-pack and export have **no** extra cap | gap | Cap exports per company per hour; run in background later |
| Bank link | `/api/bank`, `/api/bank/back`, `/api/bank/callback` | owner seat for POST; callback is an external webhook | gap on callback | Callback must verify the provider signature before any work; not verified in this phase because no live provider exists. Do not enable real bank until done |
| Alerts, company settings | `/api/alert`, `/api/company` | seat checks; no `serial()` | gap (low) | Wrap in the same flood guard |
| Health, cron | `/api/health`, `/api/core/health`, `/api/cron/support-sweep` | none | n/a for health; cron should require its secret (check before enabling) | confirm cron secret check |

## What is not logged

Limiters key on a hash of the source address. They do not store passwords, codes, tokens, account numbers or document contents. The `signin_refused` log line carries a reason only.

## Honest status

No row is "verified complete". The limits are code that was read or unit tested locally; no load or abuse test was run, and the live site was unreachable from the build environment.
