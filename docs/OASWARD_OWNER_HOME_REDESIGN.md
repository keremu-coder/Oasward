# Owner Home redesign – report (2026-12-15)

## What changed (the real screen)
`app/home.tsx` `Home` (shown by `app/desk.tsx` for the chairman) was rebuilt. Navigation (`Dock`, `MoreView`), routes, the Decide view and the freeze action in `desk.tsx` are unchanged. Data model: `lib/ownerhome.ts` (pure, 8 tests). Styles: `.oh-*` block at the end of `app/globals.css`, built on the existing tokens so the light and night rooms both apply.

Sections: company and role context with threat level; protection status; six overview figures; "Needs your decision" (severity, amount, who asked, site, evidence, waiting time, required authority, action); "Findings to check"; recent activity; payment freeze control.

## Honest data rules (tested in `lib/ownerhome.test.ts`)
- Two sources, never added together: the bills ledger the owner already decides on, and the records summary (`/api/core/morning`) when the company has one.
- Zero is shown as a meaningful zero with the word "None". A records view that is loading, failed or not set up shows "Loading", "Unavailable" or "Not set up", never zero.
- "All clear" appears only when every check shown has run and found nothing. If the records failed: "Some checks have not completed". While loading: "Checking".
- Severity is always a word plus a symbol (Critical, Review), never colour alone.
- Findings use the existing neutral wording; nothing is turned into an accusation.
- The records fetch uses the signed-in session's own company; figures are cleared while another company loads.

## Freeze control
Now a distinct control with a confirmation dialog (alertdialog, focus moved in, Escape closes, focus returns). It states scope (this company only), what stops, that it does not recall a payment already sent or made outside Oasward, who may use it, and that it uses the current session with no fresh sign-in or written reason (the backend has neither). It calls the same `onFreeze` as before; the owner-only check and the ledger rule are untouched. No frontend-only freeze was added.

## Verified (locally, in a browser harness rendering the real `Home` with the real stylesheet and mocked fetch)
- 5 scenarios (busy, critical records, clear, failed, loading, frozen, new) at 1920x1080, 1440x900, 1366x768, 768x1024, 390x844, and extra widths 320-412: no horizontal scroll, no clipped boxes, no text under 12px, no console errors at the final run.
- Freeze dialog: opens, focus on Cancel, Escape closes and returns focus, confirming flips the status to "Freeze active" and the headline to "Every payment is frozen".
- Screenshots in `docs/ui-evidence/`.
- `lib/ownerhome.test.ts` 8 pass; `centre` 10 pass; `ledger` 25 pass.

## Not verified / not done (be clear about these)
- Not run in the real Next app (packages cannot be installed here): the harness uses the real component and CSS but a stand-in for the `crypto` module and a mocked `fetch`. The real `/api/core/morning` response was not exercised.
- Typecheck, lint, build and the full test suite were not run. `lib/screens.test.ts` cannot run here (missing `esbuild` module) and fails identically on `main`.
- No automated accessibility audit; keyboard and focus checked by hand for the dialog only. Contrast was not measured.
- Navigation was not restructured (Investigations, Operations, Reports groups, expandable groups). The existing four-item dock is unchanged.
- Not built: charts, site filter, company switcher inside Home, role-limited variants (non-owner seats do not see this screen today), a real first-use guided state for a brand-new company (it shows the honest empty states only), "money sent today" and reconciliation figures (available in the records summary, not yet shown), stock approvals / asset write-offs / supplier bank-change decisions beyond what the records summary lists.
- The decisions list shows the first five and links to the existing Decide view; the records items link to existing pages.
- No production setting, database record, migration or deployment was changed.

## Follow-up (2026-12-15): remove repetition between tabs
Owner feedback: Home repeated what Decide and Bills already show. Changes:
- **Home** keeps only what no other tab has: protection status, overview figures, one "bills need your answer" line that opens Decide, decisions waiting in the records (payroll, orders, projects, hires; links), findings from the records, recent activity, freeze. The per-bill decision cards were removed from Home.
- **Decide** shows the same severity word and facts (asked by, evidence, waiting, authority) on the bill card. Pay, Refuse and Later behave as before.
- **Bills** has a status summary strip with words and symbols, and each bill states plainly what its status means. In a live company a released bill reads "Released, not confirmed paid" until the bank statement confirms it (`lib/billstatus.ts`, 4 tests); it is no longer shown as simply "Released".
- Verified in the browser harness (Home, Decide, Bills practice and live) at 1440, 390 and 320 px: no sideways scroll, no clipped text, no console errors. Not run in the real app.
