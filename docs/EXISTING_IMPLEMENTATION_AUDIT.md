# Existing implementation audit (Phase 0, first pass)

Method: source read and test runs on `main` at the time of writing. A statement here is either something the code does, or it says it was not verified. README claims were not treated as proof. Not yet audited: the mobile projects, every UI screen, `lib/world.ts`, `lib/yard.ts`, `lib/books.ts`, `lib/nigeria.ts`, `lib/offer.ts`, deployment configuration beyond environment variables.

Baseline: 173 tests pass locally (with the webauthn package replaced by a stub, because the sandbox could not download it); CI is the compile gate and was green on the latest merges. `npm run build` was not run locally.

## How the system is built

- Next.js 15 / React 19 / TypeScript. Application state is one large ledger document per company, kept as an AES-256-GCM sealed record in a key-value table (`mavren_records`: name, body, version). A second table holds one global lease.
- The browser posts the whole ledger back. The server loads the stored ledger, and `authorChange(prev, next, role, ...)` (lib/ledger.ts) decides which differences this role may make; everything else is discarded or refused. This is real server-side authorization by diff, not a UI convention.
- Sign-in: owner code, then six numbers (TOTP), then a passkey step; counters sign in with a code; seat cookies carry a generation number that is bumped to revoke.

## Classification

| Area | Status | Evidence and limits |
|---|---|---|
| Server-side role rules for ledger changes | Fully implemented, tested (ledger.test, author.test, holes.test). Not independently validated. | `authorChange` runs on every POST. Rules are by role, held in one 2,900-line module. |
| Separation of duties on payment release | Partially implemented | Roles gate who may release or seal; thresholds (`line`, `pace`, `deputySeal`). No per-transaction maker/checker identity rule beyond roles. |
| Independent receiving (gate count) | Implemented as a rule | A count by someone not on the owner's list does not count; a typed name is not a count. Counters are people with codes, not devices. No authenticated device readings. |
| Supplier checks | Partially implemented | Vendor frozen/confirmed flags and kin checks in the ledger. No CAC or tax verification, no ownership data, no bank-account ownership check. |
| Shared bank-account, duplicate and split detection | Partially implemented | Present in ledger rules and tests. Quality on real data unmeasured (no real data yet). |
| Bank statement import and "account watch" | Implemented but dependent on manual procedure | `parseStatement`, `coverMap`, `outsideLines` in lib/bank.ts; with watch on, a debit that is not a released bill holds new releases until the owner files what the bank said. The owner must paste the statement. |
| Bank feed (Mono) | Requires external credentials | Code path exists (feed.server.ts, /api/bank). `MONO_SECRET_KEY` is not set in production. Not exercised against the real provider. |
| Payment instruction file | Implemented | `payFilePain` (ISO 20022 pain.001) and CSV. Whether a bank accepts the file is untested. No submission, no confirmation. |
| Bank-side enforcement of holds | Not implemented | Oasward does not stop a payment made outside it. It can only detect and hold future releases. |
| Money representation | Partially implemented | Whole-naira integers in JavaScript numbers; kobo are refused rather than carried. Six currencies. Not integer minor units. |
| Audit trail | Partially implemented | Hash-linked trail inside the ledger document (lib/chain.ts). Detects edits within the document. A privileged operator who can rewrite the whole record can rewrite the chain. No external anchor. |
| Evidence | Partially implemented | Proof records (quantity, note) inside the ledger. No file evidence, no hashes of files, no custody history. |
| Encryption at rest | Implemented | AES-256-GCM, a single master key (now rotatable via previous keys; optional per-company key derivation, off by default). Master key lives in Vercel settings. |
| Session and device controls | Partially implemented | Generation-based revocation; owner passkey step; IndexedDB device PIN lock. No step-up on each critical release. |
| Concurrency | Implemented with a scaling limit | One global lease: all writes for all companies run one at a time. Fine for pilots; a ceiling for scale. |
| Tenancy | Partially implemented | Company scope is a suffix on the record name. One owner identity can hold several companies. The legacy suite has isolation-related tests that were not reviewed in this pass; there is no database-enforced isolation. |
| Notifications | Dependent on external credentials | Email path exists; sender domain verification unconfirmed; no SMS or WhatsApp key. |
| Offline | Implemented, not audited in detail | A yard outbox (`syncOutbox`, lib/yard.ts) with its own test; device PIN lock in lib/devicelock.ts. |
| Natural-language assistant | Not implemented | |
| Eight engines beyond procurement and payment | Not implemented | Inventory, fuel, workforce, projects, external fraud: no code. |

## API routes (16) and how they authenticate

`ledger` (GET/POST/PUT), `bank`, `bank/back`, `alert`, `company`, `certificate` call `liveSeat` themselves. `account`, `adopt`, `enter/people`, `enter/seat`, `enter/away`, `enter/recover` delegate authentication to `door.server` helpers that take the request. All mutating routes call `refuseCrossSite`; `bank/back` is a GET redirect that checks the owner seat and a signed ticket cookie. Direct-API tests for every route are not complete: this is a gap (see Testing).

## Defects and risks found so far

1. The whole ledger is accepted as one document per save. A bug in any one rule family can affect any other; the surface is large.
2. Money is not in minor units. Fine for naira whole units, wrong for a global product.
3. The audit chain does not defend against the operator.
4. The single master key in Vercel settings is the root of confidentiality. Rotation is now safe; vault/KMS is not done.
5. Owner passkey step can be bypassed when `MAVREN_DEVICE_CHECK=relaxed` (intentional, for demos). Production is `strict`.
6. Row-level security is not used at all in production; the app uses the service key.
7. No file-evidence store; nothing proves a photo or ticket existed when claimed.

## Backlog ranking (financial risk, security risk, dependency, effort)

1. Foundation wired in (M2): holds, evidence, audit in `core`; step-up bridge.
2. Direct-API authorization test suite for every route.
3. Procurement-to-payment workflow on `core`.
4. Key vault / KMS and signed checkpoints.
5. Bank-side enforcement partner path (payment provider that can require a signed release).
6. Evidence storage with file hashes.
7. Physical-operations engines after a pilot shows which hurts most.
