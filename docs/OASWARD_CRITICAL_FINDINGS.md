# Critical findings (2026-12-09)

Open items that block "ready globally". Each needs more than code.

1. **No outside copy of the audit chain.** Needs a signing key generated offline and a place for receipts. Owner: founder. Never paste the key in chat.
2. **Restore never rehearsed on production-like infrastructure.** Needs a second Supabase project. Owner: founder.
3. **No independent penetration test or external audit.** Nothing here claims one was done.
4. **No pilot customer, so no real-data measurement** of detection or controls.
5. **No malware scanner configured** for uploads.
6. **No on-call person, error webhook, uptime monitor or security contact.** Hooks exist (`instrumentation.ts`, `/api/health`).
7. **Legal and privacy review (Nigeria)** not done; no DPIA, registration decision or processor agreements.
8. **Mobile device check not strict** until Face ID and recovery are tested on the founder's phone.
9. **Legacy store** still outside tenant isolation (8 legacy rows; narrow login needs approval).
10. **CI is blocked** by a GitHub billing limit; PRs #194 merged and #195/#196 pending without CI evidence.
11. **Bank rail** untested against a real provider or sandbox.
