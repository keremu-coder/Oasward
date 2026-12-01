# Known limitations

Plainly, as of 2026-12-01.

1. **No bank is connected.** Payment confirmation is typed from a statement and shown as "Not verified by a bank". Demo companies use a simulated bank.
2. **Detection is rule-based and small.** Nine supplier flags plus insider findings across other areas; tested on 6 labelled fraud patterns and 4 look-alikes. Real accuracy is unknown until real cases are closed. Two look-alikes still flag (rent, sister companies) but can now be explained.
3. **Collusion is only partly detected.** Shared accounts, split purchases and repeated amounts are seen. A relationship map across people, suppliers, approvals and overrides does not exist.
4. **Evidence:** a file hash proves a file did not change after upload, not that it is true. No malware scan, no reused-photo check, no trusted timestamp.
5. **The split-purchase rule uses a fixed NGN 1,000,000 limit**, not the company's own policy.
6. **Inline styles are still allowed by the content security policy** (scripts are not).
7. **No edge rate limit confirmed and no dependency scan confirmed.**
8. **Account numbers are not yet sealed in production.**
9. **Device check is relaxed in production.**
10. **No browser end-to-end test**, no accessibility test, no load test at enterprise volume, no real-phone offline test.
11. **No AI features.** Nothing here uses AI to judge people; any future AI feature needs its own safeguards first.
12. **One currency base per company in the split rule;** foreign amounts are judged through recorded exchange rates that a second person confirms.
13. **Support, onboarding and offboarding are manual.**
