# /menu motions, canonical

The page's own CSS spells every value as a house token (`styles/motion.css`); this register
says what each stands for. `menu-motions.test.ts` reads the CSS files and fails if a duration, a curve or a reduced-motion block drifts from it.
Every row below is **none under `prefers-reduced-motion: reduce`** (ADR 0112: no
animation, no opacity fade). No row has an exit animation.

The curve is the house `ink`/`settle` curve, `cubic-bezier(0.16, 1, 0.3, 1)`, in every row but the fold's own room, which opens on the collapse curve.
No menu entry uses `linear` or `ease-in-out`.

| id | token | curve · ms | job | reduced motion |
|---|---|---|---|---|
| `mdv-row-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | a line that arrived after the list was shown (`.mdv-row[data-new='true']`) fades 0 to 1, opacity only. The MenuChanges list (`ul[data-testid='menu-changes-list']`) reuses it with `data-new` and has no CSS of its own; it arrives when the diff has been read, after the first open (r113 menu-r113-g7). | none |
| `mdv-till-cover` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | r113 menu-g1: the list of "What the till says about this menu" (`MenuTillCoverage.tsx`) arrives opacity only through `.mdv-row[data-new='true']` (no CSS of its own). The fold itself opens at once: no height moves and it has no exit. | none |
| `mdv-row-dim` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | a line with a discard pending (`.mdv-row[data-state='pending']`) dims to 0.5 and takes no taps; a line sold out today is struck through, not dimmed. It dims through `.mdv-row`'s own 160ms opacity transition, not a transition of their own. A discarded line leaves at once. | none |
| `mdv-settle` | `settle` | `cubic-bezier(0.16, 1, 0.3, 1)` · 320ms | the sentence that says what choosing a menu did (`.mdv-settle`) rises 6 px and fades in; r113 menu-g2's sentence saying the till-price draft was made (`MenuTillDraft.tsx`) reuses it. | none |
| `mdv-rsrc-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the review's source fold content (`.mdv-rsrc__fold-in`) and the "more look good" list (`.mdv-rink`) arrive opacity only. The fold itself opens at once: detents do not animate, no height or grid row moves. | none |
| `mdv-rsrc-chev` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the fold's chevron (`.mdv-rsrc__chev`) turns; at 900 px and wider it does not turn at all. | none |
| `mdv-rchev` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | the "more look good" chevron (`.mdv-rchev`) turns a quarter. | none |
| `mdv-drop-pages` | `settle` | `cubic-bezier(0.16, 1, 0.3, 1)` · 240ms | a long file's background read (r113 menu-g6): once the server says its page count, the drop zone's kept stage says "Read pages 1-12 of 40" over a 3 px track (`.mdv-drop__bar--pages`, in `components/mudavym/drop-zone.css`, registered there too) whose fill steps by `transform: scaleX(done/total)`, transform only. The kept stage's three dots are not drawn once a number exists; while the count is unknown there is no bar and the dots stay. | none |
| `mdv-fold-chev` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 220ms | the "What changed since" cue's chevron (`.mdv-fold__chev`, `drop-zone.css`, r113 menu-r113-g7) turns rotate 45deg to 225deg on `aria-expanded`; it replaces the old glyph swap. | none |
| `mdv-gbar-line` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 220ms | the guest section bar's one underline (`.mdv-gbar__line`, r113 menu-r113-g4, `menu-guest-bar.css`) moves to the active chip by translateX and scaleX. It follows DOM order, so a right-to-left page moves it the reading way. | none |
| `mdv-page-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)` · 160ms | hover and press on `.menu-page .cl-btn`, `.menu-filter` and a line (`.menu-line__sum`): ground, edge and ink; the arrow of a line or a fold turns (`.menu-chev`, `.menu-fold summary::after`). | none |
| `mdv-fold-room` | the collapse | `cubic-bezier(0.32, 0.72, 0, 1)` · 280ms | a fold (`MenuFold.tsx`, `.menu-fold`) opening: its row grows from 0fr to 1fr. It closes at once and stays a native details, so a jump to a line inside it still opens it. | none |
| `mdv-fold-in` | the collapse | `cubic-bezier(0.16, 1, 0.3, 1)` · 280ms | the words inside that fold (`.menu-fold__in`) fading in with it, opacity only. | none |
| `mdv-act` | `ActButton` | `cubic-bezier(0.16, 1, 0.3, 1)` · 280ms | every button that asks the server (`MenuAct.tsx`): busy, a tick once it answered, one short shake when it was refused. The shared layer's own motion (`styles/motion.css`). | none |

## Deliberate non-motions

- The guest page (`/m/:token`) has one motion, the section bar's underline (`mdv-gbar-line`). The bar's edge fade (r114 menu-7) is a still overlay (the bar colour to transparent, not a mask on the bar), not a motion: no transition, nothing to turn off under reduced motion.
  The printed menu, the guest-link box and the sold-out toggle have no motion, and the bar
  is hidden when printed.
- Under 600 px the cards (`.mdv-cards`) are layout only: no animation or transition.
- The reserved room under the table (`.mdv-reserve`) is a min-height, not an animation.
- No overlay on this page has an exit animation (ADR 0112).
