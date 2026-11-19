# Oasward implementation roadmap and record

This is the master record. It says what is done, what is not, and what comes next. It is updated at the end of every milestone, and a status here is never higher than what was actually run and inspected.

Status words: COMPLETED AND VERIFIED, PARTIALLY IMPLEMENTED, NOT STARTED, BLOCKED, REQUIRES EXTERNAL CREDENTIALS, REQUIRES CUSTOMER OR LEGAL APPROVAL, REQUIRES INDEPENDENT SECURITY VALIDATION.

## Order of work (dependency order, from the directive)

| Phase | Scope | Status |
|---|---|---|
| 0 | Forensic audit of the real repository | PARTIALLY IMPLEMENTED. First audit written (`EXISTING_IMPLEMENTATION_AUDIT.md`). API inventory done. Mobile and every UI screen not yet audited. |
| 1 | Enterprise foundation | PARTIALLY IMPLEMENTED. Milestone M1 below: the database foundation is built and proven on Postgres 16. It is not yet connected to the running app. |
| 2 | Procurement and financial control (the first full workflow) | NOT STARTED |
| 3 | Physical operations (inventory, assets, fuel, logistics) | NOT STARTED |
| 4 | Workforce, payroll, projects | NOT STARTED |
| 5 | Intelligence and investigation | NOT STARTED |
| 6 | Enterprise deployment (cloud, dedicated, private, SSO, DR) | NOT STARTED |
| 7 | Customer readiness | NOT STARTED |

Rule for this build: no dashboard work until the database, authorization, evidence and enforcement foundation is proven and wired in.

## Milestone M1 (2026-11-17/18): the foundation, proven in the database

COMPLETED AND VERIFIED (database level only, local Postgres 16.15, 6 test files, 9 deliberate breakages all caught):
- Structured, tenant-scoped schema `core`: organizations, legal entities, identities, memberships, owner authorities, step-up events, critical holds, hold decisions, evidence objects, evidence custody, audit events, audit checkpoints, outbox events.
- Money as whole minor units (`bigint`) with a three-letter currency code. No floating-point column exists in `core` (tested).
- Row-level security on every tenant table: a request that has not named its tenant sees nothing (tested as the restricted app role).
- The app role cannot insert, update or delete anything directly. Every change goes through a function (tested).
- Owner authority is a legal record, not a role. No role holds `hold.release` or `authority.grant`. An administrator cannot grant owner authority to anyone, including themselves. A company is never left without an owner authority (tested).
- Critical hold release: needs an active owner authority, one fresh authentication (single use, five minutes), a reason of 10+ characters, an atomic state change, a decision record, an audit event and an outbox event in the same transaction. Retries are idempotent. Two simultaneous decisions on one hold produce exactly one winner (tested with real concurrent sessions).
- Evidence: submitted, validated, independently verified, accepted. A declaration can never become independent proof. The submitter cannot verify or accept their own evidence. Content fields cannot change; nothing is deleted; custody and access are recorded (tested).
- Audit: append-only (update, delete and truncate refused), hash-linked per tenant, written inside the same transaction as the change. A privileged operator who switches the guard off and edits or deletes history is detected by `core.verify_audit_chain` (tested). Forty concurrent writers on one tenant keep one unbroken chain (tested).

Files: `db/core/001_foundation.sql`, `db/test.sh`, `db/tests/*`, this folder's documents, a CI job that runs the database tests.

NOT DONE in M1, and said plainly:
- REQUIRES INDEPENDENT SECURITY VALIDATION: none of this has had an outside review.
- The running app does not use `core` yet. Production uses the legacy sealed-record store. Nothing was applied to the production database in M1.
- The database cannot verify a passkey. The auth service must call `record_step_up` only after it verified one. That bridge is not built.
- Row-level security does not protect against the Supabase service key (it bypasses RLS). It protects a connection made as the restricted `oasward_app` role. See decision D1.
- Audit checkpoints are stored and compared, but the signing key and signer are not built (D3).

## Decisions needed from the founder

- D1 (blocks wiring). Connect the app to Postgres directly as the restricted role `oasward_app` (through the Supabase pooler) instead of the REST service key. Without this, row-level security is decoration. It adds one database driver dependency and one sensitive environment variable. Recommended: yes.
- D2. How the owner's iPhone enters while Face ID is broken. Main now hides Skip unless `MAVREN_DEVICE_CHECK=relaxed`. Options: set `relaxed` for demos only, or register a passkey that uses the device passcode, or use a second device.
- D3. Where the audit-checkpoint signing key lives, so that no Oasward operator holds it: customer-held, a cloud KMS, or an external notary. Recommended for first pilots: a cloud KMS key that Oasward staff cannot export, plus customer-downloadable checkpoints.
- D4. Migration approach for the legacy ledger. Recommended: strangler. New holds, evidence and audit for new flows go to `core`. The legacy ledger keeps running and its decisions are copied in by a dry-run reader. Nothing is deleted until reconciled.

## Carried-over fixes from earlier sessions (none may be lost)

| # | Item | Status |
|---|---|---|
| C1 | Face/fingerprint skip was unconditional | DONE by the founder (commit 76b22a1): Skip shows only when `MAVREN_DEVICE_CHECK=relaxed`. Open: D2. |
| C2 | Rotate demo keys (data, session, setup) | DONE 2026-11-17. All five stored records re-sealed under the new key. Live sign-in after rotation not yet confirmed by the founder. |
| C3 | Remove `MAVREN_DATA_KEY_PREVIOUS`, drop backup table, delete the old key file | DONE 2026-11-18 after the founder signed in. The variable's value is blanked (the tool cannot delete variables); founder may delete the empty variable in the Vercel dashboard. Backup table dropped. Local key file shredded. |
| C4 | Turn on `MAVREN_COMPANY_KEYS=on` (per-company keys in the legacy store) | DONE 2026-11-18 (production). New writes use a per-company key; reading accepts old and new records. Existing records stay in the old format until they are next saved. To confirm: after a fresh sign-in the support report should show some records as `opens-v2`. Rollback: set to `off` (a build older than PR #21 could not read v2). |
| C5 | Support mode with owner consent (time-limited, read-only, visible to the owner) so Oasward can help without reading customer data | PARTIALLY IMPLEMENTED 2026-11-18: database part (migration 003, tests 07_support). Owner-only grant with fresh authentication, 1 to 24 hours, scopes `diagnostics` and `read_summary` only (no raw-record scope), revocable at once, expires by itself, every use audited with the staff name. Two deliberate breakages caught. Owner screen built 2026-11-19 (/support-access, POST/GET/DELETE /api/support/access): giving permission needs the owner's six numbers typed at that moment (`confirmOwnerPhone`), recorded as the fresh authentication. NOT built: the support console staff would use; until then a grant only records consent and opens nothing. The `read_summary` scope (totals by status, never names or amounts) is defined but nothing serves it yet. The support report (C6) needs no grant. |
| C6 | Diagnostics button and content-free logs | PARTIALLY IMPLEMENTED 2026-11-18: owner-only support report (button 4 on /core-check, GET /api/support/report): counts, yes/no, record status, build id. A runtime guard refuses any value that is not a plain word or a number, and tests prove names, bill numbers, phone numbers and notes are refused. Content-free logs: audited 2026-11-18 (see LOGGING_POLICY.md). The app has two logging calls, now limited to error codes. Known gap: three thrown errors include an internal payment, vendor or role id, which the platform could log. |
| C7 | Owner recovery key | NOT STARTED |
| C8 | Move the master key into a managed key vault or KMS | NOT STARTED |
| C9 | Duress approval option; second owner or delay on large releases | NOT STARTED (the second-owner rule is a policy on top of `core.owner_authorities`) |
| C10 | Daily bank reconciliation | PARTIALLY IMPLEMENTED in the legacy app: statement paste, debit matching, "account watch" that holds new releases (see audit). Not automatic. No bank feed. |
| C11 | Mono key (`MONO_SECRET_KEY`) and an SMS/WhatsApp provider key (Termii) | REQUIRES EXTERNAL CREDENTIALS |
| C12 | Confirm `alerts@oasward.com` is verified at the mail provider | REQUIRES EXTERNAL CREDENTIALS |
| C13 | Billing | NOT STARTED |
| C14 | Independent security test | REQUIRES INDEPENDENT SECURITY VALIDATION |
| C15 | Restored-backup test | NOT STARTED |
| C16 | Three paid Port Harcourt pilots with naira stopped recorded | NOT STARTED |
| C17 | Shared, privacy-safe vendor-risk record across customers | NOT STARTED (Phase 5) |
| C18 | Retire the old "Today" screen inside Centre | NOT STARTED |
| C19 | Consider turning off Vercel SSO protection for the CEO demo link | NOT STARTED (founder's call) |
| C20 | Discard the stale `os-shell` branch | DONE (the branch no longer exists). About 30 old merged branches remain; harmless. |
| C22 | **Switch `MAVREN_DEVICE_CHECK` back to `strict` before launch and before any real customer data.** It was set to `relaxed` on 2026-11-18 (founder's decision) so the founder's phone, whose Face ID is broken, can sign in for smoke testing. While relaxed, anyone holding the owner code and six numbers can skip the face step. | OPEN, LAUNCH BLOCKER. Real fix: a per-device exception or passcode-based passkey, then strict. |
| C23 | Sign-in setup step: a repeated request should return the same secret, not a new one (the client guard prevents it today). Also review the 8-second timeout on slow 3G. | OPEN, low priority |
| C21 | Collect the founder's phone screenshots of Home, Decide, More and tune spacing and wording | NOT STARTED |

## Next milestone (M2): wire the foundation in

1. Founder decides D1.
2. Add a Postgres connection with the restricted role; a `core` data-access module; tenant context set per request from the session, never from the client.
3. The legacy release path calls `core.record_step_up` after passkey verification and writes holds, decisions and audit into `core` (dual write, dry-run reconciliation, no deletion).
4. Tests that go through the HTTP routes, not only the database (direct API access, cross-tenant, replay).
5. Then Phase 2: the procurement-to-payment workflow on this foundation.

## Progress log

- 2026-11-17: key rotation (previous keys) and per-company key format shipped to the legacy store; demo keys rotated; skip bug found and fixed (superseded by the founder's stricter fix).
- 2026-11-18: M1 foundation built and proven. Documentation started.
- 2026-11-18: founder signed in after rotation; C3 cleanup done. M2 note: the build sandbox cannot reach the npm registry, so the `pg` driver and lockfile must be added from GitHub's build machines (see PR).
- 2026-11-18: M2 step 2 started: `pg` driver added (via GitHub build machine), `lib/core.server.ts` (restricted-role connection, tenant set per transaction, step-up, release, chain check) with tests. Switched OFF until `OASWARD_CORE_URL` is set. Production database not touched yet.
- 2026-11-18: `core` schema APPLIED TO PRODUCTION (migration core_foundation_001). Checked there as the restricted role: no company named means no rows, direct writes refused, step-up refused for the app role; test data rolled back. Roles are nologin until the server logins are created. Module split into app and auth logins (OASWARD_CORE_URL, OASWARD_CORE_AUTH_URL).
- 2026-11-18: logins `oasward_app` and `oasward_auth` created (no superuser, no bypass of row security, connection limits, 15s timeout); connection strings stored as sensitive Vercel variables OASWARD_CORE_URL / OASWARD_CORE_AUTH_URL via the Supabase session pooler (aws-1-eu-west-2). Owner-only check at /api/core/health added. Connection not yet proven from Vercel.
- 2026-11-18: owner confirmed /api/core/health shows both logins reaching `core`. M2 step 3 built, OFF by default (`MAVREN_CORE_MIRROR=on` to enable): migration 002 (live-book company map, `shadow_decide`, `shadow_state`), database tests (06_shadow, one deliberate breakage caught), `lib/shadow.server.ts`, hook after the live ledger save (owner decisions only; never changes the live response; failures logged without content), owner-only /api/core/reconcile (counts and payment ids). Shadow step-up is recorded by the server after the live sign-in, so it is a copy, not independent proof.
- 2026-11-18: mirror switched on in production (MAVREN_CORE_MIRROR=on). First reconcile by the owner: the new decision agrees; one earlier decision (HK-4419) is missing in core, consistent with it predating the mirror. Owner-only backfill (POST /api/core/reconcile) added; copies are labelled as late copies.\n- 2026-11-18: second reconcile: 5 agree, HK-4419 still missing. Cause: the backfill is a POST and the owner had only run the GET. Added /core-check, a page with three buttons (connection, compare, copy missed), so it can be run from a phone.
- 2026-11-18: owner ran the checks on the phone: connection ok; reconcile agree 6, HK-4419 still missing; support report is content-free as designed. Button 3 was refused (HTTP 403, cross-site check) because the site sends Referrer-Policy no-referrer, so a plain form POST is labelled Origin null. The check was left strict; /core-check now uses fetch. The support report flagged the old key as still set because the variable holds the word `retired`, not blank; the flag now counts only a decodable key.
- 2026-11-18: mirror test PASSED on the owner's phone: backfill copied the one missed decision (HK-4419), reconcile shows 8 agree, 0 missing, 0 extra. M2 step 3 closed. C4 switched on.
- 2026-11-18: owner reported that a double tap on sign in makes it slow until a new page is opened. Cause found in the code: the sign-in forms had no guard against sending twice, the second request queued behind the first, and the app's 8-second timeout could fire while the server had already moved on; at the setup step the second request would also issue a different secret. Fixed in the client: one sign-in request at a time, buttons disabled and labelled Working. Not yet confirmed on the phone. Server-side follow-up (C23): make the setup step return the same secret for a repeated request.
- 2026-11-18: `MAVREN_DEVICE_CHECK` set to `relaxed` for smoke testing (C22, launch blocker).
- 2026-11-19: Phase 2, stage P2-A written and tested in the database (migration 004_procurement_a, tests 08_procurement): budgets; supplier proposal and verification (proposer cannot verify, registration number required); supplier bank accounts (a different person verifies, against ACCEPTED independent bank evidence for that exact account, evidence not from the proposer; a new verified account supersedes the old); conflict-of-interest declarations (append-only, valid 365 days, a declared link blocks quoting, ordering and approving); requisitions (nobody approves their own, budget remaining checked); quotations (supplier document required, verified suppliers only); purchase orders (3 valid quotations or a written reason of 20+ characters, creator and requester cannot approve, owner or director above NGN 1,000,000, budget committed under a row lock). Facts of requisitions and orders cannot be edited; deletes refused; every step audited. Two deliberate breakages (self-approval, proposer verifying own bank account) are caught. NOT yet built: delivery, receipt, invoice, three-way match, payment (P2-B/C), API routes and screens (P2-D). APPLIED TO PRODUCTION 2026-11-19 (migration core_procurement_a_004; checked: 8 tables forced row security, app login has no write grants, helper functions not callable by the app).
- 2026-11-19: Phase 2, stage P2-B written and tested in the database (migration 005_procurement_b, tests 09_delivery_invoice): delivery authorization (not by the order's creator, one delivery per order for now), gate entry (vehicle/waybill, not by the authorizer), independent quantity verification (needs ACCEPTED count or inspection evidence for that delivery, not from the gate or authorizer; the gate and authorizer cannot count), goods receipt (only a storekeeper who took no other step on the purchase; a store count that differs from the independent count needs a written reason; stock is posted at the independent count), append-only inventory movements, invoice submission (supplier document, not by the order's creator, duplicate invoice numbers per supplier refused), and the three-way match (order, stock actually posted, invoice; every difference recorded as a reason: goods_not_received, quantity above received or ordered, price above order, amount above order, account differs from the verified account; nobody matches an invoice they submitted). Steps cannot be skipped or reordered. Six deliberate breakages tried: five caught; the sixth (receiver submitting an invoice) is unreachable by role, so it is a backup rule only. NOT yet built: partial deliveries, protection policy evaluation and payment (P2-C), supplier monitoring, API routes and screens (P2-D). Not yet applied to production.
- 2026-11-19: P2-B applied to production (migration core_procurement_b_005; 4 new tables forced row security, app login has no write grants, auth login cannot run the match). Owner confirmed on the phone: support access screen works (grant and end), and the double-tap sign-in fix works. C23 server-side follow-up still open.
- 2026-11-19: Phase 2, stage P2-C written and tested in the database (migration 006_payments, tests 10_payments): protection policy at payment request (invoice that failed the match, supplier account verified within the last 7 days, or amount at or above NGN 5,000,000 -> the payment is HELD behind a critical hold only the owner can release, with fresh six-number step-up; the first two also demand accepted independent confirmation evidence); approval (not the requester, order creator or invoice submitter; owner or director from NGN 1,000,000; refused while the hold is unreleased or rejected); instruction (not the requester or approver; the supplier account is re-checked and copied then, and frozen); bank submission (system step with a unique bank reference); bank confirmation (not the requester, approver or instructor; wrong amount or account is CONFIRMATION_MISMATCH with an alert event, never paid); reconciliation (a different person again; closes the order). Overpaying an order or paying one invoice twice is refused. Eight deliberate breakages tried, all caught. The bank submission is a recorded step only: no money moves, a bank connector (C11) is a later step. NOT yet built: partial deliveries, supplier monitoring, API routes and screens (P2-D). Not yet applied to production.
- 2026-11-19: P2-C applied to production (migration core_payments_006; payments table forced row security, app login has no write grants, auth login cannot confirm payments, table empty).
- 2026-11-19: P2-D first slice written: owner screen /held-payments and /api/core/holds (GET list of payments held for the owner with supplier, amount, reasons and still-missing evidence; POST release or reject, needs fresh six numbers, goes through core.release_hold with the restricted logins, never overrides the policy). Unit tests with fake pools (lib/holds.server.test.ts). NOT yet built: any way to enter budgets, suppliers, requisitions, orders, deliveries, invoices or payments from a screen. Open design question: only the owner exists as a person in `core` today; the other roles (procurement, finance, storekeeper, auditor, director) need a way to map the live-book people to core identities (D5). Until then the held-payments screen will show nothing, because nothing creates payments yet.
- 2026-11-19: P2-D first slice merged and deployed (owner screen /held-payments, /api/core/holds). Decision D5 taken by the owner: option 1, map live-book seats to core identities.
- 2026-11-19: D5 built (migration 007_people, tests 11_people, lib/people.server.ts, /api/core/me). Each live seat gets one identity and one role in `core` the first time it is needed: finance->finance, procurement->procurement, site->storekeeper, counter and witness->auditor, a company-level `system` identity for bank steps. The owner is never made through this door (owner authority only). A seat that changes live role is refused (role_changed), a retired seat loses every permission at once (legacy_retire), same seat id in another company is another person, additions and removals are audited. Four deliberate breakages caught. /api/core/me returns the signed-in seat's permission names. Known gaps: nothing calls legacy_retire yet when a seat is removed from the live book (add to the seat-removal path); live book has no director or separate approver seat, so orders from NGN 1,000,000 and payments from NGN 1,000,000 need the owner; screens for entering procurement records still to build (P2-D next slices).

