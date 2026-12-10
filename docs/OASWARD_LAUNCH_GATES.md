# Oasward launch gates (single source of truth, dated 2026-12-08)

Status words, used strictly: **Not done** < **Implemented** (code exists) < **Tested** (automated test passes) < **Live** (running in production, checked there) < **Independently verified** (a third party confirmed it). Nothing below is independently verified. Where older documents disagree with this page, this page wins; it is re-dated at every material release.

No control system can promise that no money is ever lost. Oasward is an independent control layer; the bank (or payment provider) remains the payment authority, and only a bank-side control can stop money sent outside Oasward.

| # | Gate | Status today | Who can close it | Next action |
|---|------|--------------|------------------|-------------|
| 1 | Payment control independent of the company's own entries (live bank, signed callbacks, idempotency, uncertain transfer = UNKNOWN until reconciled) | Implemented (simulated rail, manual recording, callbacks, dispatch claim 054 live); **no live bank** | Founder (bank agreement, sandbox) then me | Choose provider; get sandbox; build and test the adapter |
| 2 | Production database matches the repository | **Live**: 001-063 applied 2026-12-08; 29 function definitions matched by md5 | Done | Re-check after every release; smoke-test screens on a phone (founder) |
| 3 | Owner authentication and consent gates | Device check **relaxed**; owner-consent **set in production 2026-12-09** (`required`, shared install); recovery **not tested on a real phone**; grant/revoke **not tried on a live company** | Founder (phone test, one live grant and revoke) | Face ID and recovery test, then `MAVREN_DEVICE_CHECK=strict`; as chief executive of one company, allow the install owner, open it, then take it back |
| 4 | Encryption and key management | Account numbers sealed: **Live** (verified: 0 plain numbers in account columns checked). Keys sit in Vercel, not a managed KMS; legacy key `MAVREN_DB_KEY` cannot reach `core` but reaches the legacy store | Founder (escrow, KMS choice), me (narrow login) | Offline escrow of `OASWARD_ACCOUNT_KEY`; narrow login for legacy store; KMS later |
| 5 | Independent security assurance | Own tests only. CI now has dependency audit, SBOM, secret scan, Dependabot; no penetration test; no branch protection (needs GitHub Pro) | Founder (commission, plan), third party | Commission a pen test with the auditor handoff pack |
| 6 | Audit evidence survives privileged tampering | Implemented: signed checkpoint library (`lib/checkpoint.ts`); **no key, no schedule, no off-database copies**; owner/auditor export with offline check now exists (`/api/core/audit-pack`, `lib/auditpack.ts`) | Founder (where copies go, key), then me | Pick storage; generate key offline; I add the scheduled signer and export with manifest |
| 7 | Evidence safe to accept | Quarantine, hashing, custody: Live. **No malware scanner**; no trusted timestamp; no reused-image check | Founder (scanner vendor), me | Choose scanner; I test clean, infected, timeout, bad-response cases |
| 8 | Detection measured on real, labelled data | Synthetic only (15 of 18 fraud variants, 5 of 9 look-alikes flagged); cumulative approval control (052) live; no collusion graph | Founder (pilot customer, consent), reviewers | Supervised pilot; then graph design |
| 9 | Money correct to the smallest unit globally | Integer minor units in core. `lib/currency.ts` (ISO minor digits 0/2/3/4, exact parse and format, 4 tests) now used by held-payments and approval-limit screens. **Still hard-coded to 100 (naira) in about 12 other screens and in parsing for orders, rates and policy; FX source, rounding policy, fees, taxes not verified** | Me (code), accountants per country | Move the remaining screens to `lib/currency.ts`; accountant review of rounding and FX |
| 10 | End-to-end behaviour in the real UI | CI browser and journey tests exist (purchase journey); no real-phone, offline, accessibility or usability evidence | Founder (devices, users), me | Phone run-through of every screen; observed sessions |
| 11 | Scale and deployment bottlenecks | Legacy store has one global lease; no load test | Me, founder (budget for hosted test) | Move 8 legacy rows to core; load test |
| 12 | Disaster recovery | Provider backup plan and PITR **not confirmed**; **no restore drill**; RPO/RTO not stated | Founder (second Supabase project) | Restore drill into an isolated project; write RPO/RTO from the result |
| 13 | Continuous security operations | No on-call, monitoring or disclosure channel; incident document is a runbook only | Founder (people), me (monitoring hooks) | Name an owner; add error alerts; publish a security contact |
| 14 | Privacy and legal per country | No DPIA, registration decision, DPA or lawyer sign-off; personal-data export built (`GET /api/core/my-data`, local-tested, API only, no screen); lawyer sign-off still missing | Founder, lawyers | Lawyer review for Nigeria first; I build data export |
| 15 | Global product capability | Nigeria-first (NGN, Lagos time, local banks); no ERP/payroll imports, no country packs | Founder, me | Pick the first foreign market with a named customer |
| 16 | Enterprise identity | No SSO, no SCIM; manual onboarding | Me | SAML/OIDC after the first enterprise asks |
| 17 | Commercial validation | No customer or revenue documented | Founder | Scoped, written, supervised pilot |
| 18 | Explicit launch gates, bounded claims | This page; register, matrix, handoff documents written 2026-12-08 | Me | Keep dated; sign off each gate in writing before launch |

## What an investor may be told today
A working control layer with real separation of duties, sealed account data, forced tenant isolation, a hash-chained audit trail, an outside-witness feature, a cumulative approval control, and 63 reviewed database migrations all live. Not told: that it prevents all fraud, that a bank is connected, that it is independently verified, or that it is ready for every country.

## Shortest honest path to a first real customer (Nigeria, supervised)
Gates 3, 7, 12 and 14, plus a written pilot (17), with the bank still the payment authority. Gates 1, 5 and 6 follow for scale.
