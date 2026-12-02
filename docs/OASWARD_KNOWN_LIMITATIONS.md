# Known limitations

Plainly, as of 2026-12-02.

1. **No bank is connected.** Payment confirmation is typed from a statement and shown as "Not verified by a bank". Demo companies use a simulated bank.
2. **Detection is rule-based and small.** Nine supplier flags plus insider findings across other areas; tested on 6 labelled fraud patterns and 4 look-alikes. Real accuracy is unknown until real cases are closed. Two look-alikes still flag (rent, sister companies) but can now be explained.
3. **Collusion is only partly detected.** Shared accounts, split purchases and repeated amounts are seen. A relationship map across people, suppliers, approvals and overrides does not exist.
4. **Evidence:** a file hash proves a file did not change after upload, not that it is true. Uploads are quarantined until a malware scan says clean, but no real scan engine is configured yet (the founder must choose and run one), so real uploads wait as "pending". No reused-photo check, no trusted timestamp.
5. **The approval limit is now a company policy** (changes take 24 hours to apply when raised) and detection reads it. Not yet proven with a real customer.
6. **Inline styles are still allowed by the content security policy** (scripts are not).
7. **No edge rate limit confirmed and no dependency scan confirmed.**
8. **Account numbers are not yet sealed in production.**
9. **Device check is relaxed in production.**
10. **Browser coverage is narrow.** CI (`screens` job, 2026-12-02) now signs in as real seats on a phone-sized screen, adds a budget, asks to buy, approves by clicking, opens nine screens, and runs an automated accessibility scan (0 findings on those screens). It is one click path, not the full purchase journey, and automated scanning finds only part of what an accessibility audit would. The full purchase journey is tested at the server level. Still not done: passkey/Face ID in a browser, a real-phone offline test, an independent accessibility audit, load at enterprise volume (the CI check is 400 reads, 20 at a time, on one small runner: p95 216 ms, 0 errors; it says nothing about production scale).
11. **No AI features.** Nothing here uses AI to judge people; any future AI feature needs its own safeguards first.
12. **One currency base per company in the split rule;** foreign amounts are judged through recorded exchange rates that a second person confirms.
13. **Support, onboarding and offboarding are manual.**
14. **A payment confirmation that differs from the instruction stays a mismatch for good; it is never turned into "paid".** The owner can now write down what was found (migration 043, only the owner, not the person who instructed or confirmed it). That is a record, not a fix: money questions are still settled with the bank by hand. Only the database and route refusals are tested; the screen form was not clicked, and a real mismatch has not been resolved end to end.
15. **An approver must declare any link to a supplier before approving its order,** and the buyer before a quotation is recorded. Correct, but unexpected for new users; onboarding must say so.
16. **Classification labels** ("Needs review" and similar) are the builder's judgement, not measured accuracy.
17. **A bank callback route exists but no bank is connected;** its field names are assumed and it has never been called by a real provider or a sandbox.
