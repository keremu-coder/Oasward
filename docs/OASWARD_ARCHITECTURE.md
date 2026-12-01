# Oasward architecture

Checked against source on 2026-12-01.

## Shape of the system
- **App:** Next.js and TypeScript, deployed on Vercel. Pages live in `app/`, server routes in `app/api/`, server logic in `lib/*.server.ts`.
- **Data:** Postgres on Supabase. The `core` schema holds the protected records (migrations `db/core/001`–`039`). An older single-ledger store still exists for the first version of the product (see `EXISTING_IMPLEMENTATION_AUDIT.md`).
- **Phone first:** an installable web app with a service worker (`public/sw.js`) so key screens open with no signal. Writes made offline stay on the phone and are sent when the signal returns.

## The door model
Every request comes through one door: a person signs in to a company seat (owner, director, auditor, witness, and so on). Seat, company and permission are decided on the server, never by the browser.
- `seatCore` wraps each core route. It checks the live seat, the permission and that the request comes from the same origin.
- `withTenant` opens a database connection as `oasward_app` and sets the company. Row-level security is forced, so a query cannot see another company's rows even if the app code is wrong.
- `core.has_permission` is the single check for what a seat may do.

## Separation of duties
Money moves in separate steps, each by a different person: request, approval, instruction, submission, confirmation, reconciliation. The database refuses the same person doing two of them. Purchasing has the same split (requisition, quotation, order, receipt, invoice).

## Audit
Audit records are append-only and hash-chained. A changed or removed row breaks the chain and is found by the chain check. A hash proves the record was not altered afterwards; it does not prove the content was true.

## Detection
Rules run in the database and write flags that a person must look at: insider flags, supplier flags (nine rules), and case outcomes (confirmed, explained, no action). An owner can explain a known false positive; the flag stays visible, is marked, and expires. `/detection-quality` shows how the rules did against labelled scenarios.

## Bank rail
`lib/rail.ts` has three providers behind one interface: simulated (demo only, `SIM-` references), manual (real company, marked "Not verified by a bank"), and live (waits for a bank agreement). Database guards stop a real company using a simulated reference and a demo company using a real one. See `BANK_RAIL.md`.

## Edge and browser security
`middleware.ts` sets a per-request nonce and an enforced content security policy; other headers are in `next.config.ts`. Inline styles are still allowed. A CI job builds the app and loads public pages in Chromium.

## Not in this architecture yet
Live bank confirmation, evidence malware scanning, account-number encryption (built, waiting for the key), an AI assistant (none exists). See `OASWARD_RECONCILED_GAP_REGISTER.md`.
