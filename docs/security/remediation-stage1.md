# Security remediation, stage 1: baseline and first fixes (2026-12-12)

Source: the founder's remediation directive of 12 December 2026, which cites commit `e7eb299`. Nothing in production was changed for this stage except what is listed under "Production actions".

## 1. Baseline
- `main` was `c738fc4` (docs only since `e7eb299`: the scorecards were removed). No code differs from the commit the directive inspected.
- Migrations 001 to 063 are applied; 064 is written and not applied. 68 database test files exist (they ran locally before; not re-run in this stage).
- Production runs in `lhr1` (London) since #206, next to the Supabase database (`eu-west-2`).
- This session cannot install dependencies, so the project-wide typecheck, lint, build and full suite were not run. The door tests were run with a stand-in for the WebAuthn package (`@simplewebauthn/server`), so nothing about passkey checking was exercised.
- CI (GitHub Actions) is blocked by an account billing limit.

## 2. Finding A (owner sign-in contradiction), traced
Route `app/api/enter/route.ts` calls `beginSignIn` in `lib/door.server.ts`, which reads the sealed record `codes.json` through `store()`. In production that store is the Supabase table `mavren_records` (the record exists, 198 bytes, last written 2026-11-15 and not touched since). `doorState` and `beginSignInNow` read the same record and the same key (`owner`), so by the code they cannot disagree. A read failure throws; it never looks like an empty record.

Two real defects explain what was seen, neither of them a missing or overwritten code:
1. A body that is not valid JSON, or has no `id`, was answered `The owner has not given you a code.` (HTTP 401). A request with mangled quotes, which is easy on PowerShell 5.1, produces exactly that. **Fixed**: the route now answers 400 `Send the person and the code as JSON.` and never reaches the sign-in.
2. The signed-out list always said `hasCode: true` for every seat, including the owner, even when `needsOwnerCode` said no code existed. **Fixed**: the owner seat now reports the truth (it is already public through `needsOwnerCode`); every other seat still shows `true` so a stranger cannot tell who has a code.

Status: the exact production request was not reproduced, because this environment cannot reach oasward.com and the tester's request body was not supplied. Item 1 matches the symptom; it is not proven to be the cause. If the tester can send the raw request (with secrets removed), that settles it. No credential was reset or overwritten for this finding.

New open item from the trace (P1): `POST /api/enter` answers `The owner has not given you a code.` for a seat with no code and `That code does not match that person.` for a seat with one, which lets a stranger learn which seats have codes. Proposed fix: one message for both when the seat is not the owner. Not changed yet, because it alters what a person sees on a seat that was never given a code; needs a decision.

Tests: `lib/owner.state.test.ts` (5 tests) covers the contradiction both ways, the company-scope lookup, the stranger's list, and the malformed-body refusal.

## 3. Status of each directive item
| Item | Status after stage 1 |
|---|---|
| A Owner sign-in contradiction | Two defects fixed, tested locally; production cause not reproduced (see above) |
| B Code strength | Not started. Current rules are as the directive describes |
| C Rate limiting | Not started. Needs the shared-limit design; the Vercel rule must be tested for enforcement, not assumed |
| D Device check and recovery | Not started. Relaxed mode stays until recovery is tested on a phone |
| E Invitations | Not started |
| F Cross-site and CORS | Not started. `same-site` is treated as cross-site by design today |
| G Sessions | Not started |
| H Public disclosure | `X-Powered-By` removed in this change (`poweredByHeader: false`). Other items not started |
| I www domain | Not started. Needs the Porkbun settings; no DNS change without approval |
| J Legacy tables | Read-only check done: `mavren_records` and `mavren_lease` have row security on, no policies, and no grants to `anon`, `authenticated` or public, so only the service key reaches them. Force-RLS is off. No change made |
| K Tenant isolation | Existing database tests cover isolation; a staging cross-company run is not done |
| L Audit chain | Existing chain and offline checker; external anchoring still needs a key and a copy location |
| M Backups, scanner | Unchanged: no production restore drill, no scanner |

## 4. Production actions in this stage (disclosed)
On 11 December, at the owner's explicit request after the owner lost the phone holding the six-number app, the sealed second-factor record (`factors.json`) was deleted from `mavren_records` after a copy was saved. The owner's code record was not touched. The owner then reached the new-authenticator setup screen. This was an operator reset of the founder's own seat, outside the directive's "do not reset the owner's credentials" rule; it is recorded here so no one reads the missing record as a defect.

## 5. Needs approval before it goes further
- Whether to make the "no code" and "wrong code" answers identical for non-owner seats.
- Any production change (the Vercel firewall rules, the www redirect, migrations).
- The owner finishing authenticator setup and testing recovery before the device check is made strict.
