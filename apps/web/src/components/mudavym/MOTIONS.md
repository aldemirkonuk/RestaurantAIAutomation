# Motions — the house overlay primitive (ADR 0112)

Three shapes, three motion tokens, all from `lib/mudavym/motion.ts`. Nothing here
introduces a curve; each shape borrows the token whose meaning already matches
what the shape is for.

| id | token | curve / ms | fires |
|---|---|---|---|
| `mdv-sheet-tuck` | `tuck` | spring 380/32 sampled to `linear(…)`, 300ms | a `Sheet` opens — 28px from the right + opacity. `tuck` is "an object that moved under a finger", which is exactly what a record pulled in from the list is. |
| `mdv-panel-settle` | `settle` | `cubic-bezier(0.16, 1, 0.3, 1)`, 320ms | a `Panel` opens — 6px up + opacity. The house curve, because a question arriving is the ordinary case, not a ceremony. |
| `mdv-popover-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)`, 160ms | a `Popover` opens — 4px up + opacity. `ink` is the micro-state token: nothing moves more than a couple of pixels, because the menu belongs to a control that has not moved. |

Deliberate non-motions:

- **No exit that is waited for.** An overlay closes instantly: `onClose` fires
  on the gesture, focus goes home and the page takes the next tap. **Revised
  2026-12-25:** a clean Sheet leaves a picture of itself for 160 ms (`depart`,
  `leavePicture` in `sheetHand.ts`), inert, hidden from a reader, without ids and without a
  scrim, moving 28 px the way it came. The old rule was about time taken from
  the reader, and this takes none; without it a 440 px surface vanished in one
  frame, and nothing said where the record had gone. Panels and popovers still
  close in one frame.
- **No scrim fade.** The scrim appears with its surface. Fading it separately
  reads as two events for one action.
- **No `stamp`.** The seal overshoot is reserved for real commitment
  (`HoldToApprove`). Opening a window is not a commitment.

`prefers-reduced-motion` renders **no animation at all**, not a shorter one: the
panel carries `data-motion="none"` and `animate()` is never called. The test
`Sheet.test.tsx` asserts both the token name and the `none`.

---

## The experience layer (2026-09-06 — sketch 103, accepted; ADR 0112)

Four motions were added and no curve was. Each one borrows a token that already
means what the moment means.

| id | token | curve / ms | fires |
|---|---|---|---|
| `mdv-sheet-tear` | `tuck` | spring 380/32 sampled to `linear(…)`, 300ms | a **dirty** Sheet leaves on Esc, an outside click or a spine jump (1b; the spine joined 2026-09-17) — 28px to the right + opacity (28px down in the phone form), the enter motion run backwards. Clicking Close during the tuck finishes the leave at once rather than starting a second one. It is the one exit that `onClose` waits for: everywhere else the close is at once. A tear is something happening TO the paper, so the reader has to see it happen. `onTear` fires at the gesture; `onClose` when the motion has run. |
| `mdv-panel-lean` | `settle` | `cubic-bezier(0.16, 1, 0.3, 1)`, 320ms | a **dirty** Panel refuses a stray click (1d) — 6px left, 6px right, back. The house curve, because the panel is not going anywhere; it is answering. The sentence in `.mdv-ovl__weight` is the part that must reach everyone — a lean is a movement, and a movement reaches no screen reader. |
| `mdv-sheet-tuck-bottom` | `tuck` | as above, 300ms | a Sheet opens in the **phone form** (F9) — 28px from the bottom edge instead of the right one. Same token, same distance, the axis the form actually moves on. |
| `mdv-bound-ink` / `mdv-stub-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)`, 160ms | "What the seal bound" arrives under a completed hold (1d), and the stub arrives on its row (1b). Both are micro-states on something that has not moved, which is exactly what `ink` is for. |

Deliberate non-motions, added:

- **The height is never eased.** Moving a bottom sheet between peek, half and
  full changes a height class at once. **Revised 2026-12-25:** the sheet itself
  now follows the finger (`transform`, from the grabber or the head) and, on
  release, travels to the nearest height on `tuck`, or closes when it is let go
  low or thrown down. The old worry was a height that lags behind the hand; a
  transform set on the same frame does not lag, and a sheet that stood still
  under a moving thumb read as stuck. A tap on the grabber and the arrow keys
  still step the heights with no motion, and so does everything under reduced
  motion. A dirty sheet that is thrown down tears, as it does on Esc.
  An owner with work out may refuse the close: 120 ms later the sheet travels back
  to its height, so what the work answers never lands below the screen.
- **The spine does not animate.** A level appearing on the breadcrumb is a fact
  about where you are, and a fact that slides in asks to be watched.
- **The refusal does not animate.** "Three sheets are open" is an answer, not an
  alarm; it appears where the reader is already looking.

`prefers-reduced-motion` renders none of the four. The tear closes at once, the
lean speaks without moving, and the read-back and the stub are simply there —
the end state, never a shorter version of it. `housePolicy.test.tsx` asserts
that every `animate()` call in the primitive family is handed one of the seven
tokens and never a `{ easing, ms }` literal, and — since 2026-09-17, by
rendering them rather than by reading their source — that under reduced motion
the open, the tear, the lean, the stub and the seal call `Element.animate`
zero times, including the seal's `stamp`.

---

## The page's own width (2026-09-06 — sketch 103 · 1a)

Not a motion, but it belongs beside them because it is the other half of what a
Sheet does to a page. While a Sheet is open the primitive sets, on every
`.mudavym` **page** root (never on the overlay's own root):

    data-sheet-open="overlay" | "compress"     ← the sheet's `layout` prop
    --sheet-width: 440px | 640px | 0px         ← 640 for a `wide` sheet; 0 in the phone form

The primitive edits no page. A page that wants 1a's compression writes its own
rule and opts in by asking the sheet for `layout="compress"`:

    .mudavym[data-sheet-open='compress'] .my-list { padding-right: var(--sheet-width); }

A page with no such rule renders exactly as it did. Both hooks are counted like
the scroll lock — with two sheets open the topmost one sets the width — and
both are removed when the last Sheet closes. A page root that mounts while a
sheet is already open is painted when it arrives (a `MutationObserver` that
lives only while a sheet is open).

**The scrim follows the layout (2026-09-17, interim while OD-123 is open).** A
Sheet with `layout="compress"` paints no scrim; any other Sheet keeps the dim
it always had. The first cut turned the scrim off for every Sheet, which left
the fourteen live Sheet callers — none of them `compress` — over a fully lit
page that the still-present scrim kept unscrollable and unclickable. `scrim`
still overrides either way.

---

## The house header (2026-09-04)

`HouseHeader` adds no new curve. Everything in the bar is a colour or a border
crossing `ink` (`cubic-bezier(0.16, 1, 0.3, 1)`, 160ms) — chrome that animates
is chrome you look at, and the bar's job is to be looked *past*.

| id | token | curve / ms | fires |
|---|---|---|---|
| `mdv-hdr-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)`, 160ms | hover on the mark, the search trigger, any of the ~~four~~ three right-hand controls **[2026-10-01: the theme menu left the header — founder, page walk-through DASH-W23]** — background and border only, no movement. |
| `mdv-hdr-hairline` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)`, 160ms | the bottom hairline appears once the page has scrolled more than 4px under it. It is a fact (there is something above), not a flourish, and it is the bar's only state. |
| the ~~four~~ three popovers | `ink` | (the primitive's) | the bell, the branch switcher~~, the theme menu~~ and the account menu all open the house `Popover`, so they inherit `mdv-popover-ink` above rather than defining anything. **[2026-10-01: the theme menu was deleted; the ground is chosen on `/profile` — founder, page walk-through DASH-W23.]** |

Deliberate non-motions:

- **The bar never moves.** No slide-in on mount, no shrink on scroll. A header
  that resizes as you read re-flows the page under it.
- **No badge animation.** A new unread count appears; it does not pulse. The
  bell is a register, and a register that flashes is asking to be believed.

`prefers-reduced-motion` drops every transition in `house-header.css` (the
`@media (prefers-reduced-motion: reduce)` block sets `transition: none`), and
the popovers' own reduced-motion behaviour is the primitive's, unchanged.

---

## The house day strip (2026-09-04)

`DayStrip` adds no new curve either, and it deliberately adds no movement at
all: a month of thirty-one cells that shifts under the pointer is a month you
cannot read. Everything is a colour or a border crossing `ink`
(`cubic-bezier(0.16, 1, 0.3, 1)`, 160ms).

| id | token | curve / ms | fires |
|---|---|---|---|
| `mdv-ds-ink` | `ink` | `cubic-bezier(0.16, 1, 0.3, 1)`, 160ms | hover and selection on a day, and hover on the two month controls — background, border and colour only, no movement. |

Deliberate non-motions:

- **Nothing tallies.** A day's mark is a count, and a count that counts itself
  up asks to be watched rather than read. The bars appear at their height.
- **No month transition.** Walking to the previous month replaces the cells; it
  does not slide them. A strip that animates its own contents makes the reader
  wait to find out what changed, and what changed is *everything*.
- **No hatch animation.** The hatch is the component's one load-bearing claim
  ("this day was read and held nothing"); drawing attention to it with motion
  would make an honest absence look like an alert.

The page that owns a mark owns that mark's motion — `/recommendations` draws
bars into the cell slot and gives them none either.
`prefers-reduced-motion` drops every transition in `day-strip.css`.

## The file drop zone's read stages (registered r113, 2026-12-07)

`DropZone` (`drop-zone.css`) says where a read stands. Recorded as the CSS has it;
only the pages bar is new (r113 menu-g6).

| id | token | curve / ms | fires |
|---|---|---|---|
| `mdv-drop-send` | (none) | `linear`, 160ms | Sending: the upload bar (`.mdv-drop__bar i`) follows the bytes sent, `transform: scaleX` only. |
| `mdv-drop-dots` | (none) | `ease-in-out`, 1.2 s, infinite | Kept, reading: three dots (`.mdv-drop__dots i`) pulse in opacity, 160 ms apart, while the server reads and has said no page count. |
| `mdv-drop-pages` | `settle` | house, 220ms | Kept, reading, with a count: "Read pages 1-12 of 40" over a 3 px track (`.mdv-drop__bar--pages i`), `transform: scaleX(done/total)`; the dots are not drawn. No count, no bar. |

`prefers-reduced-motion` drops every one of them: no transition on either bar
(each step is drawn at once), no pulse (the dots stand at 0.7 while there is no
count, and are not drawn once there is one), and no stage crossfade.

---

## One vocabulary (2026-12-25)

`styles/motion.css` (`--ease-*`, `--dur-*`) and `lib/mudavym/motion.ts` hold the
same numbers; `motionVocabulary.test.ts` fails when they part, or when a shared
stylesheet writes a curve or a duration of its own. Nothing is longer than
320 ms except a shared-element move or a drawing (520 ms at most). Exceptions,
both true progress: the skeleton's pulse and the arc of a request that is out.

| what | token | fires |
|---|---|---|
| room crossfade | `--dur-pill` house | A room opened before in this sitting: View Transitions on the page alone, the new page laid over the old with a 12 px shift from the side it lies on in the rail. The header, rail, setup strip, counter and doors are never captured. `::view-transition` takes no pointer, so a tap reaches the page. |
| room arrival | `enter` | A first visit, a room that took over 24 ms to draw in its last crossfade, or a browser without that API: the page's top-level blocks fade in with the same shift. A page holding a fixed bar, or one of over 300 elements, only fades. |
| room skeleton | (none), after 180 ms | The page's code is not here yet; drawn at once, a fade would start on an empty page. The old page steps back to 60 % first. |
| rail mark | `tuck` | The seal's bar slides to the chosen room. |
| `Arriving`, `Skeleton*` | `--dur-hover` after 120 ms | Skeletons in the shape and size of what comes; content fades in over the same place. |
| `Figure` | `--dur-pill` | A number that changed: the old one leaves as the new one comes, up for more, down for less. The true value is in the page from the first frame; no value between is ever shown. First show is still. |
| `mdv-drawn`, `mdv-bar`, `mdv-reveal` | `--dur-draw` | A line, a bar, a chart: drawn once, on arrival. |
| `ActButton`, `useAct`, toasts | tick `--dur-draw`, shake `--dur-collapse` | Busy (arc), done (tick drawn once, 1.6 s), refused (one 3 px shake; the reason stays in words). |
| `AllClear` | `--dur-draw` | The counter's last waiting act is done, seen to happen in this sitting, on a complete answered zero only. |
| empty-state and error drawings | `--dur-draw` | Drawn once. |

Still not in motion: the counter's numbers, the ground change, anything on a
timer. The drop zone's edge breathes once, not for ever.
