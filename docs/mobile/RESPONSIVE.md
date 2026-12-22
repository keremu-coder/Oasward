# Responsive design: how the layout changes between phone, tablet and desktop

Not a stretched phone screen. Each size class changes the arrangement, not only the width. Screenshots: `docs/mobile/screens/`.

| | Phone (under 768px) | iPad portrait (768–999px) | iPad landscape and desktop (1000px and up) |
|---|---|---|---|
| Navigation | Bottom bar anchored to the foot, safe-area aware, height measured into `--dock-space` | The same bottom bar, its four items kept together in the middle (not spread across 820px) | Side rail on the left; the Decide count sits at the end of its row |
| Page column | Full width, 16px margins | Full width, wider margins | Centred in the room beside the rail, up to 1500px (so 1920px is not lopsided) |
| Home | Greeting title; protection card with tight check rows; 2-column tiles with 3-line notes | 3-column tiles; checks in two columns | Tiles 3-wide at 1000–1299px, 6-wide from 1300px; records and activity in two columns |
| Decide | One card, actions bar above the bottom bar | Readable column (880px max) | Same readable column; the page does not stretch one card to 1400px |
| Bills | Two-source split, then the status list, stacked | Stacked, wider | Split and status list side by side |
| More | Three grouped lists, one line per destination | Cards in a 2-column grid | Cards in a 3-column grid, grouped |
| Targets | 44px (touch) | 44px (touch) | 44px for the same controls with a mouse |

Shared on every size: one scroller (the page), `100svh`, no horizontal overflow, per-tab scroll memory, no scale-on-press.

## What was checked

A harness drives the **real signed-in shell** (`Desk`) in headless Chromium. The sign-in, ledger and freeze APIs are answered by the harness (a practice book for long content, an empty live company for short content), because the real desk needs a database and an owner passkey. For 7 viewports × 4 tabs × 2 books it records: horizontal overflow, elements outside the viewport, controls under 44px, and whether the last content ends above the bottom bar. Result: **0 overflow, 0 clipped, 0 small targets, 0 content under the bar (56 tab views)**.

Viewports: iPhone 11 Pro 375×635 (Safari toolbar shown) and 375×812; iPad portrait 820×1180; iPad landscape 1180×820; desktop 1280×800, 1440×900, 1920×1080. Dark theme. The harness is not committed.

## Not proved

- **Chromium emulation is not Safari.** It does not reproduce Safari's toolbar animation, rubber-band scrolling, the home-indicator inset (reported as 0 here), or iPad Safari's own behaviour. **No real iPhone, iPad or desktop Safari testing was done.**
- Light theme was not screenshotted for every size.
- Tab-switch scroll memory was checked in the harness and by unit tests, not by a recording on a device.
- GitHub CI is blocked by billing; the results are local.
