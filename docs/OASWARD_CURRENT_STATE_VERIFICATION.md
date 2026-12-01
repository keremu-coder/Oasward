# Current state verification

Date: 2026-12-01. Method: read the source, ran the tests, read CI results on the last merge. Nothing here comes from memory of earlier work.

## Checked and passing
| Claim | Evidence |
|---|---|
| Core database migrations 001–039 exist and are applied to production (039 of 039 listed as applied) | `db/core/`, migration list |
| Database tests pass on a fresh Postgres on every change | `bash db/test.sh`, CI job "database" (40 files, one is a helper) |
| Unit tests pass | CI job "check"; locally two fail only because one package cannot be installed in this sandbox |
| Every API route refuses an unsigned call except sign-in and register | `lib/routes.sweep.test.ts` |
| Enforced CSP with nonce | `middleware.ts`; checked live on /morning and /payables by the founder |
| Public pages load in Chromium without policy or script errors | CI job "browser", `scripts/smoke.mjs` |
| Detection catches 6 of 6 labelled fraud patterns; flags 2 of 4 legitimate look-alikes | `db/tests/38_detection_quality.sql` |
| Real company cannot submit a payment with a simulated reference | `db/core/036`, test 36 |

## Not verified
- Signed-in journeys in a browser (a purchase from request to reconciliation).
- Edge rate-limit rules in Vercel and Dependabot: the founder says done; the firewall read from here showed none and GitHub settings are unreadable.
- Owner recovery on a real phone; Face ID with the strict device check.
- A real bank, a production restore, a penetration test, accessibility, load.

## Migration state
Repo: 39 files in `db/core`. Production: 39 applied migrations listed by the database (names match files 001–039; 032 and 033 are recorded under their descriptive names). Checked read-only on 2026-12-01; no data was changed.
