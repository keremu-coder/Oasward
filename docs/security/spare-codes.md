# Stage B: spare (paper) codes

## What was wrong
Spare codes were 8 hex characters (32 bits) hashed with plain SHA-256 and no salt. Anyone who obtained the stored hashes could recover a code in seconds by trying every one of the 4.3 billion possibilities. The hashes also sit in the sealed setup cookie shown to the person during setup.

## What changed
- New spare codes (`strongSpareCode`, `lib/totp.ts`) are 16 characters from a 32-symbol alphabet with no look-alikes (80 bits), written as four groups of four, for example `ABCD-EFGH-JKLM-NPQR`.
- They are kept with the project's existing password-style hash (`hashSecretCode` in `lib/codehash.ts`: scrypt, random 16-byte salt). Used when setup makes the eight codes (first sign-in, owner recovery, owner re-enrolment).
- `codeMatches` accepts both kinds. A typed value that cannot be a strong code (for example six numbers) is refused before any slow hash, so a sign-in with the wrong numbers does not cost eight scrypt runs.
- Single use is unchanged: a used code is removed from the list at once (tested through the real sign-in route).
- Per-person lockout on wrong spare codes is unchanged.

## Existing codes are NOT invalidated
Codes made before this change keep their old hash and still verify exactly as before (tested). Nothing was migrated, no production record was changed, and no one's current paper codes stop working. The recovery key (25 characters, about 125 bits) and invitation codes keep their hash; they already have enough entropy.

## Migration plan (needs the owner's approval before it is done)
An old code can only be replaced when its owner asks for a new set, because the plain code is not stored and cannot be upgraded in place. Plan, in order:
1. Merge this change. New setups and recoveries get strong codes. Old codes keep working.
2. Add a "make new spare codes" action behind the six numbers (not built here, to keep this change small).
3. When the owner chooses, run it for each person who holds old codes. Each person writes the new set on paper and destroys the old one.
4. After every person has done so (or after a date the owner picks), remove support for the old hash in a later change.
Rollback: the old matching path is still in the code, so nothing needs to be undone.

## Tests (`lib/spare.codes.test.ts`, 7)
Format and uniqueness of 2000 codes; salted hash (two hashes of one code differ, the code is not inside); matches however typed, refuses wrong, other or shorter codes; old-format codes still verify and never cross-match; recovery key and invitation style codes still match; six numbers against eight strong hashes (160 refusals) under 100 ms; setup through the real routes gives eight new-format codes, one works once at sign-in, the same one is refused afterwards, and the next one still works.

## Not covered
- A real person writing the code on paper and typing it from a phone.
- Typecheck, lint, build, DB tests and CI did not run.
