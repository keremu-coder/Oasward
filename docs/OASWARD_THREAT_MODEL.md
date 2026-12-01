# Threat model

Written 2026-11-30 from the source and tests. Not a penetration test. "Defended" means a control exists in code and a test exercised it; it does not mean it cannot be beaten.

| Attacker | Goal | Defence in code | Tested | Remaining risk |
|---|---|---|---|---|
| Outsider, no account | Read or change company data | Every core route needs a live sign-in and a company seat; one test calls every route with no sign-in and fails on any success outside sign-in and register (PR 113) | Yes, in CI | Sign-in routes are open by design; rate limits are per account and per source, not network-wide |
| Outsider, guessing codes | Break in | Six-number device step after the code, escalating lockouts, missed-attempt memory | Yes (unit) | A phished code plus a stolen phone still works; no fraud-network defences |
| Cross-site request | Make a signed-in owner act | Same-origin check on every state-changing route | Yes | `GET /api/bank/back` skips it (read only) |
| Malicious employee | Move money or hide a purchase | Request, approval, instruction, submission, confirmation and reconciliation are different people; critical holds need the owner's fresh six numbers; audit trail is chained | Yes (database tests) | Collusion of the approvers is only partly detected (shared accounts, split purchases, repeated overrides); no relationship graph |
| Colluding procurement and supplier | Fake supplier, inflated price, split purchases | Supplier verification by someone else, shared-account, split-under-limit, near-duplicate, repeated-amount, declared-link flags | Yes, on 6 labelled patterns only | Rules were tuned on the same set; real rate unknown |
| Dishonest supplier | Swap bank details | New account must be verified by a different person; recent-change flag | Yes | Verification is a person's word, not a bank's. No bank callback exists |
| Compromised administrator | Make themselves owner, change recovery | Owner identity is not editable by other roles; owner recovery has a wait and an alert; owner-only actions need step-up | Partly | Recovery never run on a real phone; no alert address by default |
| Compromised owner account | Release holds, empty company | Fresh six numbers per release, reason required, holds and overrides never erased | Yes | A stolen unlocked phone defeats the second step |
| Malicious insider with database access | Edit records | Row-level security forced; audit chain breaks if edited; flag explanations and evidence append-only; account numbers can be sealed | Yes in test databases | Plain account numbers still in production until the sealing key is saved (item 8). The database owner can still disable triggers |
| Stolen device | Use a signed-in session | Sessions can be ended; device check | Partly | Device check is relaxed in production until strict is switched on |
| Manipulated evidence | Reuse or alter a document | SHA-256 at upload, custody history, independent verification state | Yes | A hash proves the file did not change, not that it is true. No malware scan, no duplicate-image check across uploads |
| Offline abuse | Fake a verification offline | Offline queue holds field facts only; money, holds and approvals are never queued | Yes | Not tested on real phones |
| Compromised integration | Forge a bank confirmation | Callback signature check (HMAC, 5 minutes) | Yes (unit) | No callback route yet; no real bank |
| Abusive legitimate access | Owner reads everything | Support access is time-limited and logged | Partly | Not independently reviewed |
| Attacker using AI | Prompt injection | There is no AI feature yet, so no such surface | n/a | Needs design before any AI feature ships |

## Known weaknesses to fix first
1. (Fixed) Scripts now need a per-request value; inline scripts without it are refused. Inline styles are still allowed.
2. No rate limit at the network edge.
3. Dependency and supply-chain scan not run.
4. No external penetration test.
