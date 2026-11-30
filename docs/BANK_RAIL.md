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
