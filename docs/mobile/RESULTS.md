# Mobile shell rework: results

Branch `mobile-shell-rework`. Not merged, not deployed. Nothing changed in environment, secrets, migrations, data, DNS, sign-in, financial controls or security checks.

## What changed

| File | Change |
|---|---|
| `lib/scrollmemory.ts` (+ test) | Each tab keeps its own scroll position; restored before paint |
| `lib/docklayout.ts` (+ test) | Bottom-bar footprint from the bar's real height |
| `app/desk.tsx` | Uses scroll memory (`history.scrollRestoration = "manual"`); no trail Back on the four bar tabs; Bills title; `BillsSummary` split into *Recorded in Oasward* and *Confirmed on bank statement* (counts unchanged) |
| `app/home.tsx` | `Dock` publishes `--dock-space`; `MoreView` rebuilt as three grouped lists with icons. All 14 destinations and targets kept |
| `app/decide.tsx` | Page title area; "‹ Home" removed (the bar goes home) |
| `app/globals.css` | Appended shell block: `100svh`, `overflow-x: clip`, top safe area, anchored bar, every bottom clearance from `--dock-space`, no press-to-shrink on touch, wrapping filters, 44px minimum targets, page-title style, More and Bills list styles |

Wording note: the design preview says "Confirmed by bank". The app confirms paid bills **against the bank statement**; the bank does not send Oasward anything. The label says that.

## Checks run

- `npm test`: 656 passed, 0 failed (includes 9 new regression tests).
- `tsc --noEmit`: clean.
- `next build`: passes.
- Lint: the repo has no lint script, so none was run.
- Headless Chromium at 375×635 (iPhone 11 Pro, Safari toolbar shown) and 375×748 (toolbar hidden), all four tabs, scrolled to top and to end: no horizontal overflow (`scrollWidth` = 375), last content ends above the bar, no bar, filter or More target under 44px.

Screenshots: `before-recording.jpg` (frames from the iPhone recording), `after-375x635-top.jpg`, `after-375x635-end.jpg`.

## Limits, said plainly

- **Not tested on a real iPhone.** Chromium can't reproduce Safari's toolbar animation, rubber-band scrolling or the home-indicator inset (it reports 0). The fixes target those causes, but they need a check on the phone.
- Screenshots come from a local harness that renders the real `Home`, `Decide`, `BillsSummary`, `MoreView` and `Dock` with the practice ledger. The signed-in desk needs a database and an owner sign-in that aren't available here. The harness isn't committed.
- Scroll memory is covered by unit tests and the wiring, not by a recorded tab-switch on a device.
- Home's content and order are unchanged apart from the title style. A full Home rework to match the preview (status card, three tiles, a "needs your attention" list) wasn't started.

## Responsive pass (iPad and desktop, Home)

See `RESPONSIVE.md` and `screens/`. Home now opens with a greeting title (company name in the line under it); More is a card grid on iPad and desktop; the side rail count no longer sits on its label; Decide keeps a readable width; Bills shows its sources and status list side by side on wide screens; Home fills the same column as the header; practice notice is one compact row. Not tested on a real device.
