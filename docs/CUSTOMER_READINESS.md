# Customer readiness (draft, 2026-11-23)

Plain statement of what Oasward does and does not protect today. Written from the built and tested controls, not from hopes. Not legal advice.

## 1. Controls that exist and are tested

Counted from the repo: 31 database migrations in `db/core`, 36 database test files in `db/tests`. Each rule was proven by deliberately breaking it and watching a test fail.

- **Company separation.** Every table has forced row security by company. With no company context a query sees nothing. The app role can only select and execute; it cannot write tables directly.
- **Nobody approves their own work.** Each step (request, certify, approve, release) needs a different person with the right permission.
- **Held payments.** New or changed bank accounts hold a payment. Release needs the owner with fresh sign-in. Large releases (default NGN 20,000,000) wait 24 hours and, with two owners, need a different second owner. Any owner can cancel.
- **Evidence.** Independent verification, custody and access recorded, content immutable.
- **Audit trail.** Append-only, hash-chained; edits or deletions are detected.
- **Money.** Whole kobo, no floating point.
- **Support access.** Owner-granted, 1 to 24 hours, read-only summary scopes, every use recorded.
- **Logs.** Content-free (see LOGGING_POLICY.md).

## 2. Honest limits (say these before the customer finds them)

- No independent security test yet (C14).
- Strict device check is OFF (C22, launch blocker). Turn on before real data.
- Master key is not in a key vault (C8). Signed audit checkpoints not built (D3).
- No live bank feed (C11); reconciliation is by pasted statement.
- Owner recovery key is in the database but not wired to screens (C7).
- Duress approval option not built (C9).
- Backup restore never tried (C15); backup plan unconfirmed.
- Testing shortcuts T1 to T15 in the roadmap must be undone before real customer data.
- The demo company holds fictional data only; real customers go in separate companies.
- We detect and hold; we do not recover stolen money.

## 3. Nigeria Data Protection Act 2023 (NDPA): working notes

Source: secondary summaries (CookieYes, KPMG, PwC, DLA Piper). **A Nigerian data-protection lawyer must confirm every point and the section numbers.**

- Oasward holds employee, vendor and casual-worker names and bank details for customers: personal data. The customer is normally the controller; Oasward is the processor. A written processing agreement is needed.
- Breach: notify the NDPC within 72 hours of becoming aware of a breach likely to pose high risk; tell affected people without delay if risk is high; keep a breach register.
- Controllers or processors "of major importance" must register with the NDPC (thresholds include more than 200 data subjects in six months, ICT services, finance, oil and gas). Oasward may qualify; ask the lawyer. A data protection officer is then required.
- Do a data protection impact assessment before high-risk processing; Oasward's risk scoring of workers is a candidate.
- Automated decisions: people have a right to human review. Oasward flags and holds; humans decide. Keep it that way and say so.
- Cross-border: data is hosted in eu-west-2 (London). Transfers outside Nigeria need adequate protection or a listed basis; record the reason. Put this in the contract.
- Rights: access, correction, erasure, objection, portability. Needs a procedure (see section 5). Erasure conflicts with the append-only audit trail; decide and document how (for example, keep ids, remove names).
- Penalties reported: up to NGN 10 million or 2% of annual gross revenue for major importance; NGN 2 million or 2% otherwise.

## 4. Pilot onboarding checklist

1. Signed pilot agreement and processing agreement; scope and price (decision pending).
2. Lawyer-reviewed privacy notice for the customer's staff and casual workers.
3. Strict device check ON; testing shortcuts undone; separate real company created.
4. Owners named (two if possible), permissions per role, chairs checked for separation of duties.
5. Backup plan confirmed and one restore drill done.
6. Import vendors, projects, budgets; run in observe-only mode for two weeks.
7. Walk the owner through held payments and cancel on a phone.
8. Agree who receives alerts and what happens at 2 a.m.
9. Review of the first findings together after two weeks; record naira stopped (C16).

## 5. Incident and breach outline

1. Contain: revoke sessions, close support grants, rotate keys.
2. Preserve: do not edit; the audit chain is the record. Check chain integrity.
3. Assess: which companies, which data, high risk?
4. Notify: customer at once; NDPC within 72 hours where required; affected people if high risk.
5. Record in the breach register; review, fix, add a test.

Rights requests: confirm identity, find the person across tables, answer within the lawyer-set period, log the request.
