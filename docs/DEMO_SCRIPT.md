# Oasward demo script: one purchase, request to reconciled payment

Shell company. Seats: Owner (CEO), Finance, Procurement, Site A, Site B, Counter, Witness.
Nobody may do two steps on the same purchase where the system forbids it. No money moves.

1. Owner: /suppliers, declare "no link" to the supplier (needed before approving the order).
2. Procurement: /suppliers, propose a supplier (with registration number).
3. Finance: /suppliers, verify the supplier (not the proposer).
4. Procurement: propose the supplier's bank account, upload bank proof.
5. Counter: review and accept the bank proof, then verify the account (different from the proposer).
6. Finance (or Owner): /purchasing, create a budget.
7. Procurement: raise a request to buy. Owner approves it.
8. Procurement: upload three quotations (or give a written reason of 20+ characters).
9. Procurement: /orders, make the order. Owner approves it (owner needed from NGN 1,000,000).
10. Owner: authorize delivery. Site A: record arrival at the gate.
11. Site A or Site B: upload count sheet. Counter: check and accept it, record the verified count.
12. Site B: receive the goods (must differ from Site A).
13. Finance: /payables, record the invoice. Procurement matches it (not the submitter).
14. Finance/Procurement (not the submitter): request payment. If held, Owner releases on /held-payments with six numbers.
15. Owner approves; a third seat instructs; record the bank reference.
16. Counter confirms from the "bank statement" (amount and account). Witness reconciles. Order closes.

Try to break it: approve your own request, receive as the gate person, invoice more than received, change the account. Each is refused in plain words.
