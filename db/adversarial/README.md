# Adversarial workflow tests

Attack scenarios against the database rules, run on a throwaway database (never production):

    PGHOST=/tmp PGPORT=55433 PGUSER=postgres db/adversarial/run.sh

Covers: supplier bank-detail changes, payment request/approve/instruct/send, critical-hold release and owner override,
procurement (requisition to invoice), stock and fuel, payroll and pay changes, projects and hired-equipment claims,
evidence, investigations, audit-chain tampering, and two sessions racing for the same action.

How to read the result:
- A scenario passes only if it is refused **with the expected reason**. A refusal for a different reason is a failure.
- `GAP:` scenarios are documented weaknesses that are NOT blocked today. The suite stays green while they are open and
  prints "known_gaps_closed" when one is fixed (then remove the `GAP:` prefix so it is guarded from then on).
- Scenarios marked UNTESTED were refused by an earlier check (usually a role), so the branch they aim at was not reached.
- "Colluding" scenarios where every person holds a valid role are expected to be ALLOWED: the database cannot tell them
  apart from honest work. They exist to show what only detection or an outside check can catch.
- This is a test of database rules. It is not a measure of fraud detection quality, and it is not a penetration test.
