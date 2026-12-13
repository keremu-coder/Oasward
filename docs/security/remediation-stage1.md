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

Third change, approved by the owner on 12 December: for anyone but the owner, a sign-in that fails because the seat does not exist, has no code, has a wrong code, or names an unknown company now returns the same sentence, `That person and code do not match.`, with the same status (401) and body. The reason (`seat_unknown`, `no_code`, `wrong_code`, `company_unknown`) goes to the server log as one JSON line with the seat name only when it is a real seat; the typed code, an unknown seat name and the source address are never logged. Every path now does one password-hash check (a spare hash when there is no stored code), so a seat with no code does not answer faster than one with a code. Failed attempts on a real seat, with or without a code, are counted the same way. The owner seat keeps its plain sentences, because whether the owner has a code is already public (`needsOwnerCode`). Left as is: a name that is on the public seat list is still known to exist, and an unknown seat is not locked after repeated misses.

Tests: `lib/owner.state.test.ts` (9 tests): the owner state before and after a code exists; the company-scope lookup; the stranger's list; five malformed bodies (not JSON, empty object, empty id, missing code, `null`) refused with 400; a well-formed body with a wrong code refused with 401; missing seat, seat without a code, wrong code and unknown company give one identical message and identical route status and body; the right code still signs in; the log carries reasons and no typed code, unknown seat name or source address.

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

## 4. Production actions (disclosed)
On 11 December the owner lost the phone that held the six-number app and asked the engineer, in writing in this conversation, to get them back into their own owner seat ("solve mine and get me in", after the engineer had described an operator reset and the owner had asked for it). The engineer first listed the stored records by name and size only, saved a copy of the encrypted second-factor record, then deleted that one record (`factors.json`) from `mavren_records`. The owner's code record was not read, changed or deleted. The owner then reached the new-authenticator setup screen. This was an authorised operator reset of the founder's own seat, a deliberate exception to the directive's "do not reset the owner's credentials" rule. No other production record was changed. This stage only read production metadata afterwards (record names, sizes, versions and update times; row-security and grant settings on the two legacy tables). This pull request changes no data. A pushed branch gets a Vercel preview build, which is not a production deployment.

## 5. Needs approval before it goes further
- Whether to make the "no code" and "wrong code" answers identical for non-owner seats.
- Any production change (the Vercel firewall rules, the www redirect, migrations).
- The owner finishing authenticator setup and testing recovery before the device check is made strict.

## 6. Checks that did not run
GitHub Actions has not run on this branch (account billing limit). Not run anywhere for this change: the project typecheck, lint, the production build, the full unit suite, the database test suite (`bash db/test.sh`, not affected by this change), the browser and accessibility jobs, the dependency audit and the secret-scan job. What did run, locally: the tests listed in section 2 and these existing door and route tests: `seats`, `account.erase`, `guard.door`, `counter.door`, `store.door`, `rotate.door`, `door`, `codehash`, `source`, `routes.sweep`, `routes.authority` (all passed), with a stand-in for the passkey package. Passkey sign-in and enrolment were not exercised and nothing here verifies passkey security.

## Stage A — session-generation logout defect (separate PR)

**Root cause.** `endSignIn` opened the signed, unexpired seat cookie but never compared the cookie's generation `v` with the seat's current generation, then bumped the account-wide generation. A cookie that had already been ended or revoked (and was still inside its signed lifetime) could therefore be replayed to keep ending the person's newer sign-ins.

**Fix.** `endSignIn` now bumps only through `bumpGenIfCurrent`, which, inside the per-scope `exclusive` lock, bumps only if the cookie's `v` equals the current generation. It also requires the cookie's company to match a company held by this door. Revocation by code change, staff removal and other `bumpGen` callers is unchanged; revocation was not removed.

**Tests** (`lib/session.logout.test.ts`, 7): normal logout; replayed logout; expired cookie; wrong-secret cookie; concurrent logouts; old cookie after code change and after removal; cross-company isolation.

**Checks that did not run:** project typecheck, lint, build, full suite, DB tests, CI (billing-blocked), and the passkey paths (a stand-in for the WebAuthn library was used; no passkey security claim is made).

## Stage A — sign-in request-body validation (separate PR)

`POST /api/enter` now rejects with 400 and one fixed message ("Send the person and the code as JSON.") any body that is not JSON, not a plain object (null, array, number, string), has a missing, empty, non-string or over-long `id` (max 64) or `code` (max 256), or a `company` that is not absent/null/empty, `"home"`, or the exact form `co-` plus 8 lowercase hex digits. Extra and nested fields are ignored and never read. Only `id`, `code` and `company` are passed on. Malformed requests are refused before any seat lookup, hash check or failure counting.

Tests (`lib/signin.body.test.ts`, 4): malformed bodies (21 variants), wrong-type or wrong-shape company (11 variants), well-formed requests that are not called malformed (unknown seat, wrong code, unknown company, empty/null company), and extra/nested/`__proto__` fields ignored.

Observation for the rate-limiting stage: the existing per-source flood limiter (`lib/flood.ts`) counts every request from a source, including malformed ones, and answered 429 in the test after about 28 requests from one address. How that limiter is shared across serverless instances is reviewed in the rate-limiting change, not here.

Not run: project typecheck, lint, build, full suite, DB tests, CI (billing-blocked); passkey paths use a stand-in and are not verified.

## Authenticator setup: phones whose clock is out

Six-number codes depend on the phone's clock. A phone set by hand, or to the wrong time zone, makes numbers that are right for the key and wrong for the time, and people were locked out of setup without any explanation.

At setup only, after the right owner code and with the sealed setup cookie, numbers that match the key at an offset of 2 to 1920 half-minute steps (up to 16 hours, any time zone) are accepted. The offset is stored with that person's factor record (`offset`, in 30-second steps), and the person is told their clock is out. Sign-in then accepts the usual three steps at the phone's clock as it was at setup, and also at the correct clock, so a later correction of the phone does not lock anyone out. Numbers from another key, from a clock more than 16 hours out, or that are not six digits are still refused and counted as misses.

Security reasoning: the setup step already shows the key to whoever holds the owner code and no factor is enrolled yet, so matching a wider window at that moment gives no new access. At sign-in the number of accepted codes at any moment is at most six (three per clock) instead of three. Per-person lockout is unchanged. Not run: project typecheck, lint, build, CI, a real authenticator app.
