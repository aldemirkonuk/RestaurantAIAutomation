# ReportsNext — motions, canonical

Every motion below is a token from `src/lib/mudavym/motion.ts` (or the CSS
equivalent of the same curve) and collapses to its end state under
`prefers-reduced-motion` — via `animate()`'s reduced-motion branch for the two
WAAPI motions, and via the `@media (prefers-reduced-motion: reduce)` guard in
`reports-next.css` for the CSS transitions. Nothing on this page moves that is
not in this table.

The page's one structural idea is a motion: **the twelve-column grid is the
paper's feint ruling, and it only exists while you are arranging.** Reading is
plain paper; pressing "Arrange the sheet" draws the ruling on `settle`, and
that is the promise that a cutting will land square when you let go of it.

The second pass added two controls per cutting — "Show instead" and "Draw as" —
and **no motion at all**. They appear with the ruling and leave with it; a
select that animated open would be chrome celebrating itself, and swapping a
register is a change of subject, not an arrival.

The fourth pass added the keyboard path — a grip, a placing bar and a ghost —
and, again, **no new motion**. A cutting moved with an arrow key takes the same
`rp-lift` shadow a dragged one takes, because it is the same state; the ghost
appears and disappears with the pick-up, instantly, because it is a MARK on the
paper (this is where the cutting was) and a mark that faded in would read as an
animation of the cutting rather than a note about it. Cuttings do not tween
between grid positions on a keyboard move for the same reason they do not on a
pointer drag: react-grid-layout writes CSS transforms, and adding a transition
to those would put a moving cutting somewhere the announcement says it is not.

| id | token | curve · ms | fires |
|---|---|---|---|
| `rp-arrive` | `settle` | `useArrive`, `lib/mudavym/pageMotion.ts` | "At a glance" arriving, once on mount |
| `rp-rule` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | the twelve-column ruling fading up when Arrange is entered and back down when the sheet is ruled off (`.rp-sheet::before` opacity) |
| `rp-lift` | `tuck` | sampled spring 380/32, `linear(…)` · 300ms (without the injected token, the house settle, 320ms) | a cutting's shadow rising while it is dragged under the finger, **or held from the keyboard** (the `box-shadow` transition lives on those two states only: entering Arrange puts the resting hairline on at once, and letting go snaps it off) (`.rp-cut[data-held='true']` takes the same shadow as `.react-draggable-dragging`). The duration and easing are injected as `--rp-tuck` from the token itself, so the curve on screen IS `tuck` rather than a hand-copied approximation |
| `rp-ink` | `ink` | `cubic-bezier(.16,1,.3,1)` · 160ms | hover/focus micro-states on cuttings (`.rp-cut` border and ground), chips, buttons and links — border, ground and colour only; nothing translates or scales. Also the till's last drawing dimming to 55% opacity while a newly picked window is read (`.rp-standin[data-stale]`); none under reduced motion |
| `rp-working` | `turn` | `cubic-bezier(.32,.72,0,1)`, the shared `Collapse` | "Show the working": the server's own `basis` sentences and, on a card, the figures' notes, opening in place. The folds on "At a glance" and "Compare and filter" are the same component |
| `rp-flat-open` | `ink` | `cubic-bezier(.16,1,.3,1)` · 160ms | every pressable thing (`.rp-btn`, `.rp-mini`, `.rp-chip`, `.rp-step`, `.rp-ov-icon`, `.rp-ov-row`, `.rp-flat-open`): colour, and `scale(.97)` while pressed; no transition and no scale under reduced motion |
| `rp-ov-chev` | `ink` | `cubic-bezier(.16,1,.3,1)` · 160ms | the arrow on a row or a fold of "At a glance" turning as it opens; none under reduced motion |
| `rp-ask` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | the ⌘K palette panel arriving; opacity + 6px from above. **Since 2026-09-04 this is the house `Panel`'s own `settle`** (`components/mudavym/Sheet.tsx`, ADR 0112) — same token, same 6px, run by the primitive rather than by this page's `animate()` call |
| `rp-grow` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms, stagger swept inside 160ms (`min(36ms, 160ms / (N-1))` a bar) | a bar chart's bars rising from the baseline, **once per cutting and drawing** per page session (`rp-draw.ts`: `pending` → `drawn` → `settled`), so the last bar is in by 480ms for any N. A resize, rotate, remount, or switch back to the same drawing paints `settled`, with no animation; `still` under reduced motion. transform only |
| `rp-grow-x` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms, stagger swept inside 160ms (`min(36ms, 160ms / (N-1))` a bar) | ranked bars drawn **across** (r112 g1: `kind` bars, a `rank`, 30 rows or fewer; `.rp-bar--x`) growing from the zero line along x: `scaleX` from `transform-origin: 0% 50%`, or `100% 50%` for a bar below zero, so it runs left from zero. The same `rp-draw` state as `rp-grow` (once per cutting and drawing per page session; a resize or remount paints `settled`), the last bar in by 480ms; `still` and none under reduced motion. transform only |
| `mdv-skel-pulse` | the house wait | `ease-in-out` · 1.6s, repeating | skeleton bars (`.rp-skel`) while a register is genuinely in flight, on the one keyframe every waiting page of the house uses. **Never** shown for an unknown. Still under reduced motion |
| `rp-tip-in` | `--dur-fade` | `cubic-bezier(.16,1,.3,1)` · 120ms | the hover detail (`.rp-tip`) arriving beside the pointer; opacity only. Kept short on purpose: it follows the pointer, so a longer settle would trail it. Nothing under reduced motion |
| `rp-value-in` | `--dur-hover` | `cubic-bezier(.16,1,.3,1)` · 160ms, delay 320ms | a bar's value label (`.rp-bar-value`), and a day out of the ordinary's ring (`.rp-odd`, r115 g2), (on "At a glance", the lead figure, with no delay) appearing once its bar has risen (after `rp-grow`'s 320ms); opacity only; shown at once on a settled drawing and under reduced motion |
| `rp-ruled-in` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | a folded strip's "Ruled off." mark (`.rp-ruled`) arriving at the left of the 72px strip; opacity and transform |
| `rp-seg-thumb` | `settle` | `cubic-bezier(.16,1,.3,1)` · 220ms | the window pill's thumb (`.rp-seg__thumb`) sliding to the picked window; transform only |
| `rp-prior-draw` | `settle` | `cubic-bezier(.16,1,.3,1)` · 480ms | the compare's prior line (`.rp-prior`, dashed) drawing left to right once when compare is switched on, `clip-path: inset(0 100% 0 0)` to `inset(0)`. A refetch or a window re-read keeps the line in place and does not replay it; shown at once under reduced motion |
| `rp-line-draw` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | the measured line or area (`.rp-line`) drawn left to right, `clip-path: inset(0 100% 0 0)` to `inset(0)`, **once per cutting and drawing** per page session on the same `rp-draw` state as `rp-grow`. The dashed part day (`.rp-part`) and a projection (`.rp-proj`) are never drawn: they fade in by `rp-value-in` after it (160ms, delay 320ms). A re-read, resize or remount paints settled; none under reduced motion |
| *(none)* `rp-stack__item` | - | - | the phone till card taking the compare answer's 66px row: **no transition** since r115 (a `height` tween re-laid the page every frame; transform/opacity only). The card snaps to its hold once, on the reader's own press |
| `rp-flat-in` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | full screen (`.rp-flat`, `CuttingFlat.tsx`) arriving over the sheet; opacity + 6px rise, transform and opacity only, once on mount from the sheet (a step mounts the neighbour's layer with `data-stepped`, which does not replay it). Never blocks input; focus is placed at once. Exit is instant (ADR 0112); none under reduced motion, the fade included. Rejected: a View Transition card-to-flat morph (large-area zoom, two charts cross-fading) |
| `rp-glide` | `settle` | `cubic-bezier(.16,1,.3,1)` · 320ms | a card of the phone stack that a sort or a trade of places moved (r113-6, `Sheet.tsx`, WAAPI via `animate()`): `translateY` from where it stood to `none`, a transform only. Only when the ORDER changed (a hold, a resize or a same-order re-render moves nothing). Under reduced motion it is not run at all: the instant swap, no opacity fade in its place. No overlay or exit animation |

## Deliberate non-motions

- **"Fill the screen" adds no motion.** The flat view's button asks the browser
  for its own full screen (`:root:fullscreen .rp-flat`); the browser's switch is not
  ours to animate, and no fade, rise or settle is added around it. The label
  and `aria-pressed` change at once; nothing is left to remove under reduced
  motion.
- **"Just the drawing" adds no motion.** The flat view's toggle (and the `D` key)
  hides the figures, notes and working at once and the drawing takes the room;
  the aria-pressed state changes at once. The slot change is a resize, not a new
  drawing, so the plot stays mounted: `data-draw` stays `settled` and no
  `rp-grow` replays (DD-r99-2). Nothing is left to remove under reduced motion.
- **"What moved it" sweeps once, and a loss falls (r114 g2).** The bridge's bars
  are `rp-grow`, nothing new: one left-to-right sweep inside the same 160 ms
  stagger, once per cutting and drawing. The two ends rise from 0; a gain grows
  upward from the level the bar before it left (`transform-origin` bottom); a
  loss grows DOWNWARD from that level (`.rp-bridge__step--down`, origin at its
  top), so a fall is drawn falling. The transparent bar under each step is its
  footing and is never seen. A compare re-read paints `settled` (no replay), and
  under reduced motion the bars are painted where they are.
- **The legend's hide and show does not animate.** A series hidden from the
  legend is gone at once and a series shown again is painted where it belongs:
  no `rp-grow` for its bars and no `rp-prior-draw` for its dashed line
  (`.rp-prior:has(> [data-again])`), because the reader is reading the same drawing
  again, not watching a new one arrive. The y domain does not rescale either.
- **Nothing animates when the drawing changes.** Switching a register from an
  area to a heat map replaces the drawing outright. A cross-fade would suggest
  the two pictures are the same measurement in transit; they are two readings of
  one register, and the reader asked for the second one.
- **Nothing animates when the subject changes.** A cutting swapped from the wine
  quadrants to the room simply becomes the room, and shows skeletons while its
  register is read. A slide or a flip would dramatise a choice the reader has
  already made.
- **Nothing animates when full screen steps to the next cutting.** Previous, Next
  and the Left and Right keys lay the neighbouring cutting flat in sheet order;
  the dialog it lands on appears at once, without the `rp-flat-in` arrival an
  opening plays (`data-stepped`), and the one it leaves is gone. No slide, no cross-fade, no count on the marker. It is a
  subject change, and the reader pressed the button that named the subject.
- **A cutting laid beside appears at once** (r113 g5, `&beside=`). Picking one
  in "Lay beside" adds its pane in the same frame, and "Nothing" removes it: no
  slide, no split that opens, no fade. It is a subject change the reader named.
  The pane draws through the card's own `rp-draw` key, so a cutting that has
  already risen on its card paints settled, and one that has not yet risen does
  so once, as on the card. Stepping the main cutting leaves the pane where it is.
  Reduced motion: nothing to remove.
- **The keyboard's tooltip moves no differently from the pointer's.** Left and Right
  walk the same `.rp-tip` that hovering moves, so it keeps `rp-tip-in`'s 120 ms
  opacity and, under reduced motion, none. Escape hides it at once; nothing fades
  out (the crosshair goes with it). The polite live line under the plot is read, not shown.
- **Figures of record do not count up.** No `tally` on this page. A figure of
  record is read, not watched — and half the figures in "Figures of record" are
  em dashes, so a ticker would be animating an absence.
- **recharts' own series animation stays off.** Every recharts series carries
  `isAnimationActive={false}`; bars rise and lines draw by CSS, once. Only what
  was measured is drawn: a *projection* that draws itself looks like something
  happening, which is exactly the confusion the dashed forecast run exists to
  prevent, so it only fades in after the line.
- **The heat map does not ramp in.** Its cells are painted at their final
  opacity; a wave across the calendar would read as time passing.
- **The heat map's tip is the plot's tip; its key and focus are still** (r113
  g3). A fine-pointer hover, a tap or the keyboard's focus shows the house
  `.rp-tip` under the cell with `rp-tip-in`'s 120 ms opacity, and under reduced
  motion none. Moving between cells moves the one mounted tip at once, with no
  re-fade and no travel, as the pointer's does on a plot; Escape hides it at
  once. The Less-to-More key and a net-refund day's dashed edge are paint, from
  the first frame. Arrows walk the grid, so `.rp-heat` is in full screen's
  OWN_ARROWS and Left or Right in the grid never steps the view.
  Full screen
  sizes the cells to its slot (r113 g2) and re-sizes them when the slot does: a
  resize, with no ramp, and no transition on the cell size, so the grid is never
  seen between two sizes. Reduced motion: nothing to remove.
- **The seal never takes wax here.** It appears once, pressed **dry**
  (`<Seal pressed color="var(--paper-2)" />`) beside "Ruled off." after the
  arrangement is saved. Arranging your own sheet is a routine, private act;
  the wax die is reserved for committing something to another party.
- **The page does not glide after a moved cutting.** When a keyboard move or a
  trade takes the control in hand off screen, the page goes to it at once
  (`behavior: 'instant'`; the root is `scroll-smooth`). The cards themselves
  change places in one painted frame. Nothing is left to remove under reduced
  motion.
- **The ghost does not pulse, and the placing bar does not slide.** Both are
  present exactly while a cutting is held. A pulsing outline would compete with
  the live region for the reader's attention at the moment they are listening to
  it, and a bar that slid in would delay the first arrow key behind an animation.
- **Cuttings do not stagger in.** A report is a reference you return to, not an
  arrival — and eight blocks cascading would fight the ruling's stillness.
- **A stretch is marked, not drawn in.** "Read a stretch" (r108 g3) lays the
  seal tint behind the days under the pointer (or Shift and the arrow keys) and says them in the reserved
  20 px line below the drawing. The band follows the pointer 1:1 and has no
  transition in or out, and the readout swaps its words outright: a band that
  eased after the finger would mark days the reader has already left, and a
  line that faded would read as the figure still being worked out.
- **A zoom replaces the drawing; it does not travel to it.** Full screen's
  "Draw only these N days" (r110 g1) draws the marked stretch alone and "All
  365 days" (or Escape, with no stretch marked) draws the whole window again.
  Both swap the drawing outright and paint it `settled`, so `rp-grow` does not
  replay, and there is no x-domain tween: a bar that widened on its way in
  would be a measurement in transit. The button and the chip live in a 44 px
  row reserved under every full-screen till drawing, so offering one moves
  nothing. Reduced motion: nothing to remove.
- **A step along the window replaces the drawing; the band does not slide.**
  Zoomed full screen offers "‹ Earlier N days" and "Later N days ›" (r113 g4;
  Grafana's time-range pan), which move the span by its own length. Like a zoom,
  the step swaps the drawing outright and paints it `settled`, with no `rp-grow`
  replay, and the 6 px overview track's band jumps to its new place: a band that
  slid would show days the reader never asked for. Reduced motion: nothing to
  remove.
- **A goal's schedule tick does not rise.** Goals drawn as bullet bars (r110
  g3) carry a 2 px tick where the schedule says each goal should be by now,
  and a dashed rule at 100 for the target. `rp-grow` lifts the bars only; the
  tick and the rule are marks on the paper, painted where they are from the
  first frame, so a bar rising past its tick reads as the bar, never the
  schedule, moving. Reduced motion: nothing to remove.
- **A table sort re-orders at once.** A sortable Table drawing (r112 g3) puts its
  rows in the new order in the same frame as the press: no FLIP, no slide, no
  highlight that fades. A sort is a subject change the reader asked for, and a
  row that travelled would be read as a figure changing. Reduced motion:
  nothing to remove.
- **Cards that trade places glide; a table's rows do not.** On the phone stack a
  sort or a trade of places (r113-6) moves each displaced card from where it
  stood on the house settle (`rp-glide`), because a card that jumps 48 px reads as a
  different card. A table's own rows (the sort above) still re-order at once. A
  cell's bar is a 4 px strip under its figure on a zero-based scale.
- **A cell's bar does not grow.** Bars inside a table's numeric cells (r112 g4)
  are marks on the paper, painted at their final width from the first frame, like
  a goal's schedule tick: no `rp-grow`, and a sort moves the row, bar and figure
  together at once. Reduced motion: nothing to remove.
- **A running total draws once.** The till's "Running total" (r114 g3) is
  a line, so it is drawn once by `rp-line-draw`: no `rp-grow`, no sweep. Its compared prior is the same `.rp-prior` dashed
  line and draws once by `rp-prior-draw` when compare is switched on; a re-read
  does not replay it. Switching Takings and Checks swaps the line outright, and so
  does today's dashed part point. Reduced motion: the prior is shown at once.
- **Across or upright is a layout, never a turn.** A ranking of 30 rows or fewer
  is drawn across (`rp-grow-x`); the same ranking in full screen with more rows is
  drawn upright. Each drawing arrives as itself: no rotation, no tween between the
  two, and the keyboard walk (Up and Down, or Left and Right) moves the tip as
  the pointer does, with `rp-tip-in` only.
- **Reduced motion**: the ruling, the lift, the ink states and the working
  expansion have their transitions removed outright; the skeleton pulse stops
  and the static bar remains; the two WAAPI motions land on their end state
  with zero duration.
