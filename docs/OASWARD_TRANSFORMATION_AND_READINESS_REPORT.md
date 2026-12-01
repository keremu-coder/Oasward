# Transformation and readiness report

2026-12-01. This report says what the product can do today, what has been proven, and what stands between it and a real customer. It does not give a 10/10 rating; the final scorecard counts only what tests have run.

## What changed in this pass
- The bank rail is complete up to the bank itself: simulated for demos, manual for real companies, a live adapter ready for an agreement.
- Detection now has a measured quality report, two more fraud rules, and a way for the owner to explain a known false positive.
- Security: every route is swept for sign-in, the content security policy is enforced with a nonce, and a browser test runs in CI.
- Documents for a buyer, a pilot, onboarding, offboarding, security review and honest limits.
- The demo company reads as a company, and states plainly that every bank step is simulated.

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

## Next steps, in order
1. You: save the sealing key and say "key saved"; test owner recovery on a phone; confirm the Vercel rules and Dependabot with screenshots.
2. Me: red-team review, then a scorecard from tests that ran.
3. Me: signed-in browser journey test, configurable approval limit, finding labels.
4. You: bank conversation; choose a penetration tester.
