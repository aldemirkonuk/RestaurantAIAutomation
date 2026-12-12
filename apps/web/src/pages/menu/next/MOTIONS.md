# /menu motions, canonical

Values are recorded here, not changed: this register was written from the CSS as
`feat/r111-menu-review-motion` (#2812) leaves it. `menu-motions.test.ts` reads the three
CSS files and fails if a duration, a curve or a reduced-motion block drifts from it.
Every row below is **none under `prefers-reduced-motion: reduce`** (ADR 0112: no
animation, no opacity fade). No row has an exit animation.

The curve is the house `ink`/`settle` curve, `cubic-bezier(0.16, 1, 0.3, 1)`, in every row.
No menu entry uses `linear` or `ease-in-out`.

| id | token | curve · ms | job | reduced motion |
|---|---|---|---|---|
| `mdv-row-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | a line that arrived after the list was shown (`.mdv-row[data-new='true']`) fades 0 to 1, opacity only. The MenuChanges list (feat/r111-menu-changed-web) reuses it with `data-new` and has no CSS of its own. | none |
| `mdv-row-dim` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | a line with a discard pending (`.mdv-row[data-state='pending']`) dims to 0.5 and takes no taps, and a line sold out today (`.mdv-row[data-sold-out='true']`, from r112 menu-g1) dims to 0.55 and stays usable. Both dim through `.mdv-row`'s own 160ms opacity transition, not a transition of their own. A discarded line leaves at once. | none |
| `mdv-settle` | `settle` | `cubic-bezier(0.16, 1, 0.3, 1)` · 320ms | the sentence that says what choosing a menu did (`.mdv-settle`) rises 6 px and fades in. | none |
| `mdv-rsrc-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the review's source fold content (`.mdv-rsrc__fold-in`) and the "more look good" list (`.mdv-rink`) arrive opacity only. The fold itself opens at once: detents do not animate, no height or grid row moves. | none |
| `mdv-rsrc-chev` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the fold's chevron (`.mdv-rsrc__chev`) turns; at 900 px and wider it does not turn at all. | none |
| `mdv-rchev` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the "more look good" chevron (`.mdv-rchev`) turns a quarter. | none |
| `mdv-gbar-line` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 200ms | the guest section bar's one underline (`.mdv-gbar__line`, r113 menu-r113-g4, `menu-guest-bar.css`) moves to the active chip by translateX and scaleX. It follows DOM order, so a right-to-left page moves it the reading way. | none |

## Deliberate non-motions

- The guest page (`/m/:token`) has one motion, the section bar's underline (`mdv-gbar-line`). The bar's edge fade (r114 menu-7) is a still overlay (the bar colour to transparent, not a mask on the bar), not a motion: no transition, nothing to turn off under reduced motion.
  The printed menu, the guest-link box and the sold-out toggle have no motion, and the bar
  is hidden when printed.
- Under 600 px the cards (`.mdv-cards`) are layout only: no animation or transition.
- The reserved room under the table (`.mdv-reserve`) is a min-height, not an animation.
- No overlay on this page has an exit animation (ADR 0112).
