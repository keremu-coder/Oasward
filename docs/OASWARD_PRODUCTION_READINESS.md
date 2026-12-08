# Production readiness (honest status, 2026-12-08)

**Verdict: supervised demonstration only. Not ready for unrestricted deployment to real customers.**

Ready in some form: restricted database logins, forced RLS on tenant tables, sealed account numbers, hash-chained audit log, separation of duties on payments, cumulative approval control (052, live), name-match and photo controls in the app.

Blocks before real customer money or data:
1. Device check strict (needs your Face ID and recovery test first).
2. Owner-consent gate decision for shared installs.
3. Pending migrations applied in order with your approval.
4. Malware scanner so real documents can be accepted.
5. Restore drill in a separate project, with recovery time and data-loss limits written down.
6. Independent penetration test.
7. Bank integration: none is live; uncertain transfers must never be resent blindly (054 helps once a rail exists).
8. Signed audit checkpoints with a key and off-database copies.

Detection: synthetic results only. Never promise zero false positives or perfect detection.
