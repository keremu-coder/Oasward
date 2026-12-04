# Who may act on what (authority matrix)

Written 2026-12-04 from the code (`lib/door.server.ts`, `app/api/*`). It states what the code does today, not a promise. Tests that hold it: `lib/ceo.seat.test.ts`, `lib/company.add.test.ts`, `lib/account.erase.test.ts`, and for platform staff `db/tests/44` to `48`.

## The four kinds of person

| Who | How they are known | Reach |
|---|---|---|
| **Install owner** (seat id `owner`) | Code, phone and the house device. | Every company on the install. This is the only seat that can add a company, move between companies, make the recovery key, link the bank, run the core checks, or make a support report. |
| **Company chief executive** (seat id `ceo`) | Own code, own phone, own device, set at registration. | One company only. Owner rights inside it. Cannot reach the install, other companies, the registrations list, or the owner's code. |
| **Other seats** (finance, procurement, storekeeper and so on) | Code. | One company, one role. |
| **Oasward platform staff** (support operators) | Passkey, sealed staff session, separate from every customer seat. | No customer data by default. With the company's own permission: counts only, through `core.support_company_summary`. Every attempt is written to that company's audit trail. |

## Who may do what

| Action | Install owner | Company CEO | Other seats | Platform staff |
|---|---|---|---|---|
| Add a company to the install | Yes | No | No | No |
| Open another company's books | Yes (now recorded in that company's trail) | No | No | No |
| Read own company's books | Yes | Yes | By role | No |
| Change the owner's code | Yes | No | No | No |
| Reset the CEO's code | Yes (company record says so) | Own code only | No | No |
| Give codes to people | Yes | Own company | No | No |
| Erase the company copy (offboarding) | Yes | No (refused, tested) | No | No |
| Make, replace or cancel the recovery key | Yes, with code retyped | No | No | No |
| Add the device kept away from the house | Yes | No | No | No |
| Link the bank | Yes | No | No | No |
| Run core checks, support report | Yes | No | No | No |
| Read customer counts | n/a | n/a | n/a | Only with the company's grant, fresh passkey, and a stated reason |
| Invite or suspend platform staff | n/a | n/a | n/a | Active staff only |

## What changed with this assignment

When the install owner moves into a company that is not their own home book, that company's own audit trail now gets the line "The install owner opened this company's books." The company's chief executive can read it. If the line cannot be written, the company is not opened. Asking to open a company that is already open adds nothing. Opening the home book writes nothing.

## The decision this document cannot make for you

The install owner reads every company on the install and the customer's own permission is not asked. That is correct for a holding group that owns its companies. It is not correct if the install owner is Oasward itself and the companies are unrelated customers, because then it bypasses the consent gate built in migrations 044 to 048.

Two ways to settle it, both for the founder:
1. **One install per customer group.** The owner seat belongs to the customer. Oasward staff use only the consent-gated staff route.
2. **Shared install, with the owner seat held by Oasward.** Then opening a customer company must need that customer's grant, like the staff route does. That is a larger change and needs its own plan and tests.

Until one is chosen, the owner's visits are at least recorded in each company's trail.

## Not covered here

Ownership transfer between people, and deleting a whole company with its evidence, have no written rule in code yet. Company closure also needs the founder's retention decision.
