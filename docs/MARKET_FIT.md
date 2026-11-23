# Market fit: how insider loss shows up in Nigerian businesses (2026-11-23)

Built from public reporting only. Figures are the sources' own; check before quoting to a customer.

## What the sources say
- CPPE (Feb 2026): MSMEs lose an estimated N5 to N10 trillion a year to employee fraud and workplace corruption. Methods named: revenue diversion, payroll manipulation, procurement inflation and kickbacks, inventory theft, ghost workers, unauthorised discounts or write-offs. Riskiest: retail and wholesale trade, small manufacturing, distribution, hospitality, transport, agribusiness, field services (cash, stock, weak paperwork, thin supervision). MSME margins often under 15%, so 5 to 10% lost can erase profit.
- ThisDay (29 Jun 2026): hotels, restaurants, retail, logistics, beauty. Staff open an account in a name close to the employer's and bring a personal POS; "network failure" followed by a transfer to a personal account; staff using the employer's resources for private work; a guard and customers colluding for years. Owners say police action and courts are slow and costly, and that cameras and reconciliation are impractical for small firms.
- BusinessDay (real estate fraud): procurement fraud usually involves collusion between staff and vendors (inflated prices, kickbacks); site materials taken; senior staff pressing drivers to submit false maintenance requests. Recommended: segregation of duties, audits, safe whistleblowing, analytics.
- Fleets: fuel siphoning and diverted loads are regular news (drivers arraigned, a truck driver arrested for diverting 10,000 litres).
- Aba traders: coverage found was about market levies, security and apprentices. I found no solid published figures on staff theft in Aba markets. Treat Aba as interviews-needed, not research-proven.

## Where Oasward fits today (honest matrix)
| Loss | Covered? | How |
|---|---|---|
| Procurement inflation, vendor kickbacks, look-alike vendors, split bills | Yes | Vendor checks, price ceilings, same-goods-split flag, held payments |
| Payroll and casual-labour padding, ghost workers | Yes | Crews: confirmed in person, sheet approved by someone else, account-match flags |
| Hired equipment paid above what was certified | Yes | Hire certification, cap, no double count |
| False repair or maintenance bills | Partly | Needs the second person's count at the gate; no photo proof of the job yet |
| One person starting and finishing a payment | Yes | Separation of duties, held releases, owner line |
| Stock taken from the store | Partly | Gate counts and stock movements for goods bought; no stock take or heat-number ledger |
| Fuel siphoning | Not yet | Fuel screen is for bills, not tank readings |
| Cash and POS takings diverted at the till | NO | Oasward watches money going OUT. Do not claim this in a pitch. |
| Staff using company resources for side work | No | |

## What changed in the product because of this
- Setup now has a plain "how loss shows up here" line per sector and a suggested owner line.
- Owner lines now include N1m, N5m and N10m (they started at N20m, which no Aba shop or hotel would use).
- Added sectors: Market trading (shops and stalls), Retail and supermarkets.

## Not done, and needs a decision
- The database large-release delay (policy large_release_minor, default N20m) still defaults to N20m for every company. A shop with a N1m line needs it lowered per company at onboarding.
- Till-side (revenue) controls: a different product. Honest options: partner, or a later phase. Hotels and shops will ask.
- Seat names (Site, Gate counter, Second counter) are yard words; shops and hotels need Shop manager, Storekeeper, Night auditor style labels.
- Talk to 5 real owners per sector (Aba, hotel, logistics) before building more.
