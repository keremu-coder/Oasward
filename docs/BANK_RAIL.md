# Bank rail

One seam between Oasward and a bank: `lib/rail.ts`. Payables call it; nothing else talks to a bank.

## Three providers

| Provider | Who gets it | What it does | What the screen says |
|---|---|---|---|
| simulated | demo companies only | Returns a `SIM-` reference and a confirmation, with no money moving | "Simulated bank. No money moves." |
| manual | real companies, until a bank is connected | The person pays at the bank and types the reference | "Not verified by a bank" |
| live | real companies, when `OASWARD_BANK_URL` and `OASWARD_BANK_KEY` are set | Sends the instruction, receives the bank's confirmation | "Confirmed by the bank" only after the bank's own callback |

## Database guards (migration 036)
- A real company cannot reach SUBMITTED with a `SIM-` reference.
- A demo company cannot reach SUBMITTED, CONFIRMED, CONFIRMATION_MISMATCH or RECONCILED with a non-`SIM-` reference.

## Connecting a real bank
1. Set `OASWARD_BANK_URL` and `OASWARD_BANK_KEY` in Vercel.
2. In `liveRail` in `lib/rail.ts`, map the bank's request and response shapes (instruction in, reference out; status/confirmation in).
3. Build the callback route. `callbackValid` already checks HMAC-SHA256 of `${timestamp}.${rawBody}` within 5 minutes; the route that calls it is NOT built yet.
4. Test against the bank's sandbox before any real company uses it.

## Not done
- No real bank is connected. Nothing here has moved real money.
- No webhook route yet.

## Bank callback (built and tested; not connected to any bank)

`POST /api/bank/callback` is the door a bank would use to tell Oasward that a transfer settled. No bank is connected, no provider agreement exists, and no end-to-end test against a provider sandbox has been run. Do not describe bank integration as live until all three exist.

What is built and tested:
- Closed until configured: it answers 503 unless `OASWARD_BANK_CALLBACK_SECRET` (at least 24 characters) and `OASWARD_BANK_PROVIDER` are set.
- Signature: HMAC-SHA256 of `timestamp.body`, compared in constant time. The timestamp must be within 5 minutes. Nothing reaches the database before this passes.
- Provider identity: the body must name the configured provider.
- Replay and idempotency: every event id is stored once per provider, forever (`core.bank_callbacks`). A repeat is answered from the record and applies nothing. The same event id with different content is refused (409).
- Matching: the bank reference must match exactly one payment (`core.bank_reference_index`). No match: 202, retried later. More than one: 409 and never applied.
- Applying: only to a payment still SUBMITTED, through the same `confirm_payment` people use, by the company's active `system` seat. A wrong amount or account is a mismatch, never a payment. A failed or reversed transfer is recorded in the audit trail and raises an event for a person; it changes no payment state.
- Never touches a demo company. If a company has no active `system` seat, the callback is recorded and the payment is left for a person.
- Safe failure: a database error answers 500 with no detail and the bank retries the same event id.

What is assumed and must be replaced when a provider is chosen: the JSON field names (`event_id`, `provider`, `reference`, `status`, `amount_minor`, `account_number`), the header names (`x-oasward-signature`, `x-oasward-timestamp`), the status words, and the signing scheme. Each real bank will differ.

Not covered: bank IP allow-listing, secret rotation, a dashboard for unmatched callbacks, and a test against a real sandbox.
