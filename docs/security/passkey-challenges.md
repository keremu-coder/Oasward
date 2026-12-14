# Stage B: passkey challenges are answered once

## What was wrong
A face or fingerprint challenge travels in a sealed cookie that stays valid for ten minutes. Nothing recorded that it had been answered. A cookie and answer captured in that time could be sent again, and two copies sent together would both be examined. The same was true for the recovery challenge and for adding the device kept away from the house.

## What changed (`lib/door.server.ts`)
- `consumeChallenge(challenge)`: the first caller to present a challenge gets true, everyone after gets false, however close behind. Marks (a hash of the challenge, never the challenge) are kept in a new sealed record `challenges.json` for 20 minutes, longer than the cookie lives, then dropped. A record that cannot be read throws, so the request fails closed.
- Used in `faceCheck` (sign-in and registration), `recoverSeat` and `awaySave`, after the cookie's purpose, person and challenge are checked and before the answer is examined. A challenge is used up even when its answer then fails, so the person starts the step again.
- `faceCheck` and `recoverSeat` also refuse a cookie whose person is not the owner.
- `counterMoved`: after the library verifies an answer, the key's use counter must have moved forward. A key that always reports zero stays allowed. A counter that went back is refused and logged as `passkey_counter_rollback` (no person, no credential).
- The new record is created by the app on first use. No schema change, no production migration.

## Tests (`lib/passkey.challenge.test.ts`, 8)
First use accepted and second refused; ten at once give exactly one; remembered past the cookie's life then forgotten; unreadable record fails closed; counter table (forward, zero-zero, same, back, reset to zero, not a number); face route replay refused, wrong purpose, wrong person, expired and no cookie refused; six concurrent answers with one cookie give one examined and five refused; recovery route wrong purpose and replay.

## Not covered (said plainly)
- The WebAuthn library's own checks (signature, origin, relying party, user verification) were not run: this sandbox has a stand-in for the library and no real authenticator. No passkey security claim is made. The counter check is also tested only as a function, not through a real answer.
- A successful sign-in or registration through a real device is untested.
- Typecheck, lint, build, DB tests and CI did not run.
