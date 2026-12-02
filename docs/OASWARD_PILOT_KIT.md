# Pilot kit: a supervised pilot you can repeat

Status: written 2026-12-02. This is a kit, not a promise. It says what a pilot may cover, who must be in the room, what to measure, and when to stop. It does not say Oasward is ready for unsupervised use. It is not.

What a pilot is: one real company, one area (buying to payment), a few weeks, with the founder present. Oasward records and checks. The bank pays. No bank is connected, so every payment shows "Not verified by a bank" until a bank agreement and an end-to-end sandbox test exist.

## 1. Two kinds of company, kept apart

| | Demo company | Pilot (real) company |
|---|---|---|
| Data | Fictional only (section 2) | The customer's real suppliers, people and documents |
| Payment rail | Simulated; references start `SIM-`; no money moves | Manual: a person records the bank reference; the screen says "Not verified by a bank" |
| Malware scan | The simulated engine is allowed | A real engine is required; without one, uploads stay "pending" and cannot be accepted |
| Bank callback | Ignored for demo companies | Not live (no provider yet) |
| Who sees it | Anyone you show it to | Only the customer's seats |

Why they cannot mix: each company is its own tenant in the database with forced row-level security, so one company's rows are invisible to another's seats. The demo flag is fixed when the company is created. A company that already has payments cannot be turned into a demo. A simulated scan or a `SIM-` reference cannot be recorded on a real company (database rule, tested in `db/tests/41` and `db/tests/42`).

Never put real names, real account numbers or real documents into a demo company. Never show a customer another customer's company.

## 2. The fictional demo data set

Use these exact values so every demo looks the same and can be compared with the automated journey (`bash db/journey.sh`).

- Company: "Demo Builders Ltd" (fictional).
- Budget: "Site works 2026", 50,000,000 naira.
- Request: "200 bags of cement for the block works", 1,200,000 naira.
- Supplier: "Delta Cement Ltd", RC 123456 (fictional), bank "Journey Test Bank", account 0123456789 (fictional).
- Quotation: 1,150,000 naira, one quotation only, so the buyer must write why (20 or more characters).
- Delivery: 200 bags, vehicle ABC-123-XY.
- Invoice DC-0001 (account 9999999999, not the verified one) to show an exception and a held payment; invoice DC-0002 (account 0123456789) for the clean path.
- Documents: any small PDF that starts with `%PDF-`. The scanner test string is the standard EICAR test file; it is harmless.

## 3. Seats and permissions (what the journey proved is needed)

The system refuses to let one person do two steps. A pilot company therefore needs more people than founders expect. The automated journey needed these seats; fewer will block a step.

| Step | Who (role) | Must not be |
|---|---|---|
| Request | Site or requester | The approver |
| Approve request | Owner (or director) | The requester |
| Propose supplier | Buyer (procurement) | The verifier |
| Verify supplier | Finance | The proposer |
| Declare any link to the supplier | Buyer and approver | (skipping it blocks the quotation and the order approval) |
| Bank proof upload | A person other than the buyer who proposed the account | The proposer |
| Bank proof review | Auditor or owner | The uploader |
| Verify the bank account | A person with supplier-verify | The proposer |
| Create order | Buyer | The requester |
| Approve order | Owner | The creator |
| Authorise delivery | Owner or another buyer | The order creator |
| Gate log | Site | The authoriser |
| Count evidence | A person other than the gate person and the authoriser | Them |
| Verify count | Auditor or finance | (review of the evidence is separate) |
| Receive goods | Site | Anyone who took another step on this purchase |
| Enter invoice | Finance or buyer | The person who requests payment |
| Match invoice | Auditor or finance | |
| Request payment | Finance | The invoice submitter, the order creator |
| Approve payment | Owner | The requester, order creator, invoice submitter |
| Instruct payment | A seat with payment-instruct | The requester and approver |
| Confirm against the bank statement | Auditor | The instructor |
| Reconcile | Auditor | The requester, approver, instructor, confirmer |

Minimum seats for the full path: owner, one buyer, two finance, two site, two auditors. A smaller company can pilot a smaller path (for example requests, approvals and supplier checks only) rather than fake extra people. Do not share seats to get around this.

## 4. Scope of a pilot

In scope: requests, approvals, supplier checks, quotations, orders, delivery evidence, invoices, payment holds and approvals, bank reference recording, reconciliation, supplier watch, case follow-up, the owner's morning view, the approval limit, evidence scanning.

Out of scope until proven separately: stock, fuel, payroll, assets and crews in a live customer; any real-time bank confirmation; paying money from inside Oasward; use by people who have not been onboarded; more than one company per pilot.

## 5. Known limits to say out loud before starting

Read `OASWARD_KNOWN_LIMITATIONS.md` to the customer. In particular:

- No bank is connected. A confirmation is typed from the statement by a person, so it is only as good as that person's check.
- The malware scanner needs a real engine (ClamAV or a vendor service) that the founder chooses and runs. Until then real uploads wait as "pending". The stand-in scanner used in tests is not an engine.
- The classification labels (for example "Needs review") are the builder's judgement, not a measured accuracy.
- A bank confirmation whose amount or account differs stays a mismatch and is never counted as paid. The owner can record what was found, but settling it with the bank is by hand (section 8).
- No independent penetration test and no independent accessibility audit has been done. Automated scans found no problems on the screens tested; load has only been checked at a small scale on a CI runner.
- The full purchase journey is tested at the server level. The browser test covers one click path (budget, request, approval) and nine screens.
- Face ID and fingerprint steps were not exercised by the automated journey.

## 6. Day one checklist

1. Written pilot terms signed (lawyer review pending: founder action).
2. Customer told: Oasward records and checks; the bank pays.
3. Company registered, CAC number checked by the owner, company started (`REGISTRATION.md`).
4. Every seat created, each with its own code and phone step. Owner's six numbers and Face ID working on the owner's own phone.
5. Owner recovery key made and kept offline.
6. A scan engine configured, or the customer told that uploads will wait.
7. Approval limit set (default is the built-in limit; raises take 24 hours to apply).
8. Export test: the owner downloads the company's records (the export route) once on day one, and the founder checks that the file opens and holds the pilot's purchases. This proves exit works before it is needed.
9. Founder has the incident contacts (section 8) in hand.

## 7. Success criteria (agree numbers with the customer before day one)

These are counts and times, never percentages of "fraud prevented".

- Purchases that completed every step, with evidence at each step: target agreed per customer (for example 10 in 30 days).
- Steps refused for separation of duties, each with a plain reason: all explained to the people involved.
- Payments held, and for each the owner's decision and reason.
- Findings opened and how each case closed: confirmed, explained or no action.
- Findings open for 14 days or more: target zero.
- Request-to-payment time, before versus during.
- Uploads blocked or left pending by the scanner, and how long each waited.
- Support requests from the customer, and how long each took.
- Any difference between what Oasward showed and what the bank statement showed: target zero, and every one investigated.
- Customer's own answer at the end, in writing: would they continue.

Not measured, so not promised: accuracy percentage, fraud prevented, return on investment.

## 8. Incident and recovery

Use `OASWARD_INCIDENT_RESPONSE.md` and `OASWARD_BACKUP_AND_RECOVERY.md`. Pilot specifics:

| Event | First action | Who |
|---|---|---|
| Suspected stolen sign-in | Owner retires the seat; change codes; read the audit trail for that seat | Owner and founder |
| Payment confirmation mismatch | Stop work on that payment; compare with the bank statement; record the finding as a case; do not re-enter the confirmation | Founder, owner |
| Infected upload | The file is already kept aside and cannot be opened; ask the sender for a clean copy; open a case | Founder |
| Scanner down | Uploads wait as pending; fix the engine; use the re-scan | Founder |
| Wrong amount or account sent by the bank | The bank is the authority; tell the bank; record a case | Owner |
| Database or hosting outage | Tell the customer; no payment is made on Oasward's word alone, so work continues on paper; restore as in the recovery doc | Founder |
| Data request or complaint from a person | Follow the data-protection position once the lawyer has signed it off | Founder |

Every incident gets a dated written note: what happened, what was checked, what changed.

## 9. Onboarding and exit

Onboarding: `OASWARD_CUSTOMER_ONBOARDING.md`. Exit: `OASWARD_CUSTOMER_OFFBOARDING.md`. At exit the owner downloads the company's records (export route) and the founder retires the seats (there is no company-closure function yet), seats are retired, and the offboarding steps are followed. The customer decides to continue, change or stop, in writing.

## 10. Repeating the kit

Before each new pilot: run `bash db/journey.sh` (or read the last CI run of the `database` job) and the full test commands in `OASWARD_TESTING_AND_ACCEPTANCE.md`; confirm the founder action register has nothing at P0 that touches this customer; run the demo company once end to end; then begin section 6.
