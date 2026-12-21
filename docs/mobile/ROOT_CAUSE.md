# Mobile layout: root-cause report (Phase 1)

Branch: `mobile-shell-rework`, based on `main` at `e08b1ee`.
Method: source read of the shell, the four owner tabs and `app/globals.css`. The 42-second iPhone recording and the four-screen design preview named in the brief were **not attached** to the request, so nothing below is matched against them. Every cause is shown from the code.

## Where things live

| Part | File |
|---|---|
| Root layout, viewport meta | `app/layout.tsx` |
| Owner desk: header, tab state, all views | `app/desk.tsx` (one component, ~2,900 lines) |
| Home, More, bottom bar (`Dock`) | `app/home.tsx` |
| Decide | `app/decide.tsx` |
| Bills | `app/desk.tsx`, `view === "holds"` |
| Styles | `app/globals.css` (1,300 lines, many later blocks override earlier ones) |

## Findings

1. **Inactive tabs are not mounted.** Each tab is rendered with `view === "x" ? … : null`, so content cannot be left mounted underneath. But all four tabs share **one scroller, the document**.

2. **Tab switch jumps and shows the old offset for a frame.** `desk.tsx` runs `window.scrollTo(0, 0)` in a `useEffect` on every view change. `useEffect` runs *after* paint, so the new tab is first painted at the previous tab's scroll offset (part of the new tab, or empty space below a short tab, is shown), then snaps to the top. Returning to a tab always loses its place. `history.scrollRestoration` is left on `auto` while the desk pushes `#view` entries, so the phone's Back can also restore a stale offset.

3. **Bottom bar clearance is hard-coded in five places.** The bar is `position: fixed` and floats `12px` above the safe area. The space under content is guessed separately: `.shell` `96px`, `.shell.has-dock` `calc(104px + safe-area)`, the mobile rule `max(96px, 80px + safe-area)`, `.decide-actions` sticky at `bottom: calc(92px + safe-area)`, `.net-update` at `96px`. None is tied to the bar's real height. With larger system text, a badge, or a two-line label the bar grows and covers the last control.

4. **`100vh` on iOS Safari.** `body { min-height: 100vh }`. On iOS, `100vh` is the height with the toolbars *collapsed*, so with toolbars expanded the page is taller than the screen and short tabs scroll a little, then settle when the toolbar collapses: the "jump". Only the splash uses `svh/dvh`.

5. **Press-to-shrink on large surfaces.** `button:active { transform: scale(0.97) }` applies to every button, including full-width More rows and Home cards. On a phone a scroll gesture that starts on a row briefly activates it, so the whole card shrinks and grows back while scrolling. This reads as the page zooming.

6. **Horizontal overflow paths.** `.nav` and `.chips` use negative margins (`-4px`, `-16px`) with `overflow-x: auto`; nothing clips the page itself, so a wide row can widen the document and Safari allows sideways drag.

7. **More is a stack of large cards.** 14 destinations, each a card with `min-height: 92px`, `22px` padding, a glass gradient, a shadow and a full sentence (about 1,600px tall on an iPhone 11 Pro). Three headings in caps, no icons.

8. **No common page-title area.** Home draws its own context header, Decide and Bills draw different ones, More uses a small caps label. The shell header (brand, name, Leave) is the same everywhere; the area below it is not.

Checked and not a cause: viewport meta (`width=device-width, initial-scale=1, viewport-fit=cover`, no `maximum-scale`, so pinch zoom stays available), `text-size-adjust: 100%` is set, form controls are 16px (no iOS focus zoom).

## Fix plan

- One shell: header, page title area, content, and a bottom bar that sits in its own measured space. The bar's height is measured and published as `--dock-space`; every bottom clearance uses it.
- Per-tab scroll memory, applied in a layout effect before paint; `history.scrollRestoration = "manual"`.
- `min-height: 100svh` with `100vh` fallback; `overflow-x: clip` on the page.
- No scale-on-press for large rows and cards.
- More rebuilt as grouped, icon lists with short labels. All 14 destinations kept.

## Confirmed against the recording (added after the 42-second recording and design previews arrived)

| Seen in the recording | Cause in the code | Fixed by |
|---|---|---|
| Content and the "Day" switch visible under and around the floating bar | Bar floats 12px above the safe area; theme switch rendered after the page with no clearance (finding 3) | Bar anchored to the foot; measured `--dock-space` on the page end |
| Page jumps as Safari's toolbar collapses; tabs open part-way down | `100vh` (finding 4); scroll set after paint (finding 2) | `100svh`; per-tab scroll set before paint |
| "‹ Back" under the header on Home, Bills and More; "‹ Home" on Decide | Trail Back drawn on every view; Decide's own Back | Not drawn on the four bar tabs; still shown on screens opened from More |
| Bills: seven tall "0" tiles, filter row cut off at the right edge | Tile grid; chips scroll sideways with negative margins (finding 6) | Two-source split plus compact list; filters wrap |
| More: one tall card per destination | Finding 7 | Grouped one-line lists with icons |
| 9. (new) Header under the notch when added to the home screen | `viewport-fit=cover`, status bar `black-translucent`, no top safe-area padding | `padding-top: max(18px, safe-area + 8px)` |
