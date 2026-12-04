# Moving the live record store into the core database: plan

Written 2026-12-04 from the code. Nothing in this plan has been applied to production, and nothing here changes production until the founder approves a phase in writing.

## Why

The live app (MAVREN_STORE=supabase) keeps its records in one table, `mavren_records`, read and written as whole sealed JSON documents. Every change takes one global lease (`serial()` in `lib/store.ts`: 30 s lease, 10 s patience, 40 to 120 ms retry). `scripts/lease-bench.mjs` (a simulation, labelled as one) gave a ceiling of about 2.5 changes per second when each change holds the lease for 400 ms, and 43% of requests refused when 10 writers each want 0.5 changes per second. The real hold time in production has **not** been measured: read the `mavren_lease` log lines soon after real traffic (Vercel keeps runtime logs for 1 hour only).

The core database (`core.*`) already has what the legacy store lacks: forced row-level security per tenant, row locks, unique keys, append-only audit chain, and a payment state machine proven exactly-once under concurrency (`db/tests/49_payment_race.sh`). Measured on a 2-core test machine, the core payment path processes roughly 240 to 260 payments per second (`docs/evidence/db-load-2026-12-04.txt`). That is the database function cost only, not production capacity.

Sharding the lease per company is **not safe**: about 13 records are shared by all companies (below), so two companies' writers would race on the same document.

## Inventory (from `lib/door.server.ts` and friends)

| Record | Scope | Holds | Written when | Target in core | Phase |
|---|---|---|---|---|---|
| `strikes.json` | one for the install | sign-in attempt counters and lockouts | every failed or successful sign-in attempt (9 call sites) | `core.signin_attempts` (upsert by key, TTL sweep) | 1 |
| `known-sources.json` | one for the install | which source addresses have signed in | sign-in | `core.known_sources` | 1 |
| `gens.json` | per company | seat generation numbers (sign-out all devices) | sign-out, code change | `core.seat_generations` | 2 |
| `factors.json` | per company | second-factor secrets and Face ID credentials | enrolment, use | `core.seat_factors` (sealed per-tenant key) | 2 |
| `codes.json` | per company | hashed seat codes | code set, reset | `core.seat_codes` | 2 |
| `keys.json` | one for the install | derived keys and rotation state | rotation | key table with versioning | 2 |
| `recovery.json` | one for the install | owner recovery key state | recovery | `core.owner_recovery` (already partly in 012) | 2 |
| `people.json` | per company | seat roster | add/remove people | `core.seats` | 3 |
| `alerts.json` | per company | phone/email alert endpoints | alert settings | `core.alert_endpoints` | 3 |
| `bank-link.json` | per company | bank link settings | bank link | `core.bank_links` | 3 |
| `vapid.json` | one for the install | push keys | first use | environment / key table | 3 |
| `group.json` | one for the install | company list, which company the owner has open | company add, owner switch | `core.install_companies` | 3 |
| `registry.json` | one for the install | invitations and registrations | invite, register, decide | `core.registrations` | 3 |
| `owner-access.json` | per company | consent grant for the install owner (new) | CEO grants, revokes | `core.owner_access` | 3 |
| `company.json`, `book-<id>.json` | home / per company | the company's whole legacy book (vendors, payments, seats, live flag) | every bill, payment, edit | normalised `core` procurement and payment tables (already built) | 4 |
| `ledger.json`, `ledger-<id>.json` | home / per company | legacy audit trail, strikes of the guard, held payments | most actions | `core.audit_events` (hash chain exists) | 4 |

Counts in the table are as of today's code; the exact list is the output of `grep -rn 'path.join(process.cwd(), "data"' lib`.

## Method for every phase (the same five steps)

1. **Backup and restore drill first.** Run `bash db/restore_drill.sh` and, for a production-shaped copy, restore the latest production backup into an isolated project with the same steps. No phase starts without a restore that has been proven.
2. **Add the core table by migration, behind a flag, with tests.** Row-level security forced, tenant key in every row, tests for cross-tenant reads (must fail) and for concurrent writers on committed data (the style of `db/tests/49_payment_race.sh`). A migration is applied to production only with the founder's explicit approval.
3. **Dual write.** The legacy store stays the source of truth. Each change is also written to the core table. A mismatch is logged and counted, never silently ignored.
4. **Shadow read.** Reads come from legacy; the core value is read too and compared. Cut over only after a stated period (proposal: 14 days or 1,000 comparisons, whichever is later) with **zero** differences, and a lease-wait measurement that shows the saving.
5. **Cut over by flag, keep legacy for one release, then retire.** Rolling back is flipping the flag; the legacy copy is still current because dual write continues until retirement.

## Order and why

- **Phase 1: sign-in counters (strikes, known sources).** Highest write frequency, shared by every company, simple shape, no secrets worth sealing beyond the counters. Moving it removes most of the lease contention for the least risk. It needs an upsert with a lockout rule written in SQL, and its tests must prove the existing lockout behaviour (the guard and door tests) unchanged.
- **Phase 2: credentials (codes, factors, generations, keys, recovery).** Sensitive. Each goes into a per-tenant sealed column with a key derived the way account numbers are (HKDF from a master key). This phase is where the legacy `MAVREN_DB_KEY` can start to be retired. It needs the founder's phone test for Face ID and recovery first (`MAVREN_DEVICE_CHECK` is still `relaxed`).
- **Phase 3: install and company settings (people, alerts, links, group, registry, owner-access, vapid).** Low frequency; moved for consistency and so the lease is no longer needed outside Phase 4.
- **Phase 4: the company book and legacy ledger.** The largest and riskiest, because the book is one document rewritten whole. This is a re-modelling job, not a copy: the legacy bill and payment flow is replaced by the existing core procurement and payment functions, with a backfill and a reconciliation report per company. Do not start before Phases 1 to 3 are cut over.

When Phase 4 is retired, `mavren_records` and the global lease can be removed.

## What I need from the founder before Phase 1

- Real traffic evidence: the `mavren_lease` log lines after a busy period (or the Vercel logs the same day).
- Approval of the Phase 1 migration to production, after it has passed CI and a restore drill.
- A decision on how long the legacy copy is kept after cut-over (proposal: one release, 30 days).

## Not covered

Data retention rules for closed companies, and any move of the evidence files (those are already outside this store). The bank connector is not part of this plan and does not exist yet.
