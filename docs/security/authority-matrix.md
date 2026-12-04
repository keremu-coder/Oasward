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
| Open another company's books | Yes; with the consent setting on, only while that company's chief executive has allowed it (recorded in its trail) | No | No | No |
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

## Owner consent gate (founder decision: shared install)

The founder chose a shared install, so the install owner seat must not read a customer company on its own. This is built, and switched on with `MAVREN_OWNER_CONSENT=required`. It is **off by default**, so a group that owns its companies behaves exactly as before. Turn it on in production only when unrelated customers share the install, and only after the checks listed in the handover.

With it on:
- The owner can open a company only while that company's chief executive has allowed it, for 1 to 72 hours. The owner cannot allow it, and no other seat can.
- The grant is written in the company's own audit trail before it takes effect; taking it back is also written.
- The chief executive can take it back at any moment. The owner is moved to the home book on the owner's very next request (every request checks), and again when the time simply runs out.
- A company that has not allowed it shows in the owner's list by name only: no counts, no figures.
- If the permission record cannot be read, that counts as no permission.
- The owner's own home book is never gated. One company's permission opens no other company.

Tests: `lib/owner.consent.test.ts` (3 tests: off-by-default, grant/expiry/removal, revoke and company separation). The existing visit-recording test still holds.

What it does not do: platform staff reading customer counts still go only through the support route (migrations 044 to 049). The company's name stays on the owner's list because the owner adds it.

## Not covered here

Ownership transfer between people, and deleting a whole company with its evidence, have no written rule in code yet. Company closure also needs the founder's retention decision.
