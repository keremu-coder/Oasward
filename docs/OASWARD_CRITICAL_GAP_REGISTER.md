# Critical gap register (investor red-team mission)

Started 2026-12-02. This register is built finding by finding. A row is only "Closed" when a test or a check shows it. Items not yet examined are listed as such, not guessed.

## Version

- The adviser cites commit `bc3cfa4`. It exists: it is the merge of PR #134 (mismatch resolution and owner export). Main has moved on since (PRs #135, #136, #137). Findings below were checked against main at the time of each check; the production settings were read by name from Vercel (values of secrets were not read).

## Findings examined so far

| ID | Adviser claim | Evidence | Reproduced? | Severity | Status | Founder involvement |
|---|---|---|---|---|---|---|
| C-TLS | The database link silently skips certificate verification | `sslFor()` in `lib/core.server.ts` used `rejectUnauthorized:false` when no CA was set. Production does have `OASWARD_CORE_CA` (Supabase root CA) set, so production was verifying. | In code: yes. In production: no. | P1 (a deploy that lost the variable would have run unverified, silently) | **Closed in code**, PR #137: production without a CA now refuses to connect; only `OASWARD_CORE_ALLOW_UNVERIFIED=yes` overrides. 4 tests. | None. Do not remove `OASWARD_CORE_CA`. |
| C-ACCT | Account numbers are stored in plain text | Sealing code exists (`lib/accounts.server.ts`) but `OASWARD_ACCOUNT_KEY` is not among the production variables. | Yes: sealing is off in production. | P0 for a real customer; low today only because no real customer data is held | **Open.** Waiting on the founder to make and save the key offline (never pasted here), then an authorised backfill. | Make and keep the key; say "key saved"; authorise the backfill |
| C-OWNER-AUTH | Owner sign-in is relaxed in production | `MAVREN_DEVICE_CHECK=relaxed` is set for production and preview, with the comment "TEMPORARY... must be strict before launch". | Yes | P0 before any real customer | **Open.** Needs Face ID working on the owner's phone and a second-device recovery path tested first; switching early could lock the owner out. | Test Face ID and recovery, then approve the change |
| C-LEGACY-KEY | The legacy store uses a broad database key | `MAVREN_DB_KEY` is set in production; `lib/store.ts` uses it for the people/codes store. | Yes | P1 (the core business records already use the restricted login; the legacy store holds people and codes) | **Open.** Needs a phased move of the legacy store into `core` behind the restricted login. Plan to be written; no production change without authorisation. | Approve phases; no key rotation without approval |
| C-LOCK | A global lock (`serial()` / `mavren_acquire`) is a bottleneck | `serial()` in `lib/store.ts`; `mavren_acquire` RPC in `db/mavren.sql`. Wrapped around purchasing POST and other routes. | Yes, in code. Effect on throughput not measured. | P1 for scale; not a safety problem (it errs towards slow) | **Open.** To measure with a concurrency test, then replace with per-record or per-company transactions where the database already guarantees correctness. | None |
| C-OWNER-SCOPE | Platform operator and customer owner authority are not clearly separated | `isOwner()` in `lib/door.server.ts` is true only for the install owner (id `owner`), who acts across companies; a company's chief executive is tied to one company. The adviser's warning against simply changing this to `role === "chairman"` is right: that would give every company's chairman cross-company reach. | Partly: the install owner does have cross-company reach by design. Written rules for support access, recovery, deletion and ownership transfer are not yet in the code or docs. | P0 for multi-customer operation | **Open.** Needs a design: separate platform-operator actions (audited, time-limited, customer-visible) from customer-owner actions. Not changed yet. | Decide the support-access and recovery policy |
| C-IP | Rate limiting trusts `X-Forwarded-For` | `lib/door.server.ts` takes the first `x-forwarded-for` value. On Vercel the platform sets this header, which limits the risk there; behind any other proxy a caller could pick their own. | In code: yes. Exploitable on Vercel: believed no, not tested. | P2 | **Open.** Make the trusted-proxy rule explicit and test it. | Verify Vercel rate-limit rules (screenshot) |

## Not yet examined (no claim made)

Payment exactly-once and outbox; evidence object storage and delivery origin; per-tenant bank adapters; multi-currency; Nigerian tax rules; supplier verification sources; subscription billing; ERP integrations; POS and cash control; mobile readiness; legal register. Each will get a row with the same fields when examined.

## Rules followed

No production migration, key rotation, or live setting change has been made in this mission. Production variables were listed by name only.
