# Product capability matrix

Status words: **Tested** = a test in CI exercises it. **Built** = code exists, not exercised end to end. **Planned**. **Unavailable**.

| Area | Capability | Status |
|---|---|---|
| Access | Code plus six-number device step, passkey, lockouts, revocable sessions | Tested |
| Access | Owner recovery key | Built (not tried on a phone) |
| Companies | Invite, register, owner approval, company-scoped seats, CEO-chosen code | Tested |
| Buying | Suppliers, bank-account proof by someone else, requests, approvals, orders, gate, receipt | Tested (database) |
| Payments | Invoice match, approval, held payments, owner release with step-up, confirm, reconcile by different people | Tested (database) |
| Payments | Bank-authenticated confirmation | Unavailable (no bank) |
| Payments | Simulated bank for demo; manual route for real companies | Tested |
| Detection | Supplier flags (shared account, new account, split purchase, near duplicate, repeated amount, links, no quotations) | Tested on labelled set |
| Detection | Insider findings across stock, fuel, trips, payroll, projects, certificates, casual labour, hired equipment | Tested |
| Detection | Explain a flag (bounded, audited, still visible) | Tested (database); screen not run in a browser |
| Detection | Quality report per rule | Tested (database); screen not run in a browser |
| Evidence | Hash, custody, independent verification state | Tested |
| Evidence | Malware scan, reused-image check, trusted timestamp | Unavailable |
| Audit | Chained append-only audit trail | Tested |
| Owner | Morning view, held payments, investigations | Built |
| Offline | Field facts queued; money and holds never queued | Tested (unit); not on real phones |
| Data | Sealed account numbers | Built and ON in production (verified 2026-12-08: 0 plain 10-digit numbers in the account columns checked) |
| Demo | Permanent demo company, cannot move money | Tested |
| Integrations | Accounting, payroll, ERP imports | Unavailable |
| Scale | Subsidiaries and groups | Planned |
| AI | Case summaries, prioritisation | Planned |
