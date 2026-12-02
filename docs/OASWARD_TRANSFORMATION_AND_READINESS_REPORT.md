# Transformation and readiness report

2026-12-02 (updated). This report says what the product can do today, what has been proven, and what stands between it and a real customer. It does not give a 10/10 rating; the final scorecard counts only what tests have run.

## What changed in this pass
- The bank rail is complete up to the bank itself: simulated for demos, manual for real companies, a live adapter ready for an agreement.
- Detection now has a measured quality report, two more fraud rules, and a way for the owner to explain a known false positive.
- Security: every route is swept for sign-in, the content security policy is enforced with a nonce, and a browser test runs in CI.
- Documents for a buyer, a pilot, onboarding, offboarding, security review and honest limits.
- The demo company reads as a company, and states plainly that every bank step is simulated.

## Added since 2026-12-01 (PRs #128 to #132)
- The approval limit is a company policy, not a fixed number; detection reads it.
- Findings carry labels; uploaded files are quarantined until a recorded malware scan says clean (no real engine has run yet).
- A bank callback route exists with signature, replay window and idempotency, tested with fakes and not live.
- A signed-in purchase journey now runs in CI through the real route handlers and a real Postgres. It found a production bug: reviewing an uploaded document always failed, so a supplier bank account could not be verified from the app. Fixed in #132.
- A pilot kit (`OASWARD_PILOT_KIT.md`) and a re-verification of the scorecard (`OASWARD_SCORECARD_REVERIFICATION.md`).
- Scores did not change: the new work is tested at the server level only, and the new controls have not met a real engine, bank or customer.

## Ready now
A supervised demonstration, and a supervised pilot with one company for one month, using the manual rail, provided the founder register P0 items are done and checked.

## Not ready for
Unsupervised use with real money at a company that expects bank-confirmed payments, until a bank agreement exists. Enterprise sale, until a penetration test, accessibility check and load test are done.

## Biggest risks
1. No bank-authenticated confirmation. The product can record and separate duties; it cannot prove the bank paid.
2. Account numbers are stored plain until the key is saved.
3. Owner recovery and the strict device check are untested on a phone.
4. Detection is tested on 10 labelled scenarios. That is a start, not accuracy.
5. Rate limit and dependency scanning are unverified.
6. Untested screens: the journey proves the server, not what a person sees. The bug found above had survived all earlier tests, so other screen-level faults may exist.
7. Payment mismatch has no recovery step; there is no export or closure tool.

## Next steps, in order
1. You: save the sealing key and say "key saved"; test owner recovery on a phone; confirm the Vercel rules and Dependabot with screenshots.
2. You: choose and run a malware engine, then an EICAR test; start the bank conversation; choose a penetration tester; find a pilot customer.
3. Me: signed-in browser click-through of the screens, mismatch recovery, export and closure.
