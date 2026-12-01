# Red-team review

2026-12-01. A source review from the point of view of a dishonest insider and an outside attacker. It is a code review plus the tests that exist. It is not a penetration test and does not replace one (gap G10).

## Probes and results
| Probe | Result |
|---|---|
| Call every API route with no sign-in | Refused everywhere except sign-in and register (`routes.sweep.test.ts`) |
| One person doing two steps of a payment | Refused by the database (separation tests) |
| Read another company's rows through a bug in app code | Forced row-level security under `oasward_app`; tests in `db/tests` |
| Forge a bank callback | Signature is HMAC-SHA256 over timestamp and body, compared in constant time, 5-minute window. **No replay record yet**: a captured callback could be sent again inside the window. The webhook route does not exist, so nothing is exposed today. Replay protection (store seen references) must be built with the route |
| Guess sign-in codes in parallel | Attempts are queued one at a time per person so the miss count is correct (`exclusive`). **No edge or IP rate limit verified** (G17) |
| Upload a hostile file as evidence | Only PDF, JPG, PNG; type and first bytes must match; 2.5 MB limit; served with `nosniff`; file name stripped to safe characters. **No malware scan** (G9) |
| Inject script into a page | One `dangerouslySetInnerHTML`, for the fixed theme script, with a nonce; enforced CSP blocks other inline script |
| Put XML or markup in a supplier name to attack the bank file | `pain.001` text is XML-escaped |
| Put a spreadsheet formula in a supplier name or narration | **Found and fixed in this pass**: the CSV pay file now writes such text with a leading apostrophe. Test added in `lib/bank.test.ts` |
| Hide a flag | Flags cannot be deleted; an explanation marks a flag, owner only, and it still shows and expires |
| Edit the audit trail | Append-only, hash-chained; the check finds changes. It cannot show the original was true |

## Attacks this review could not rule out
1. An owner who is themselves the fraudster. The product records and separates others; it cannot stop a sole owner with full authority. Owner authority rules limit this but do not remove it.
2. Collusion of two people who hold the two required steps. Detection rules look for patterns, not for intent; measured on 10 labelled scenarios only.
3. A stolen unlocked phone of a signed-in seat. Device check is relaxed in production (G6).
4. Supply-chain compromise of a dependency. No scan verified (G17).

## Decisions for the founder
- Build replay protection before any live bank callback goes in.
- Choose a penetration tester before the first company with real money.
