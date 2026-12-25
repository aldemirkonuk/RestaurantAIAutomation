# DashboardNext — motion map

The per-page motion inventory the founder asked for. Every motion below uses
the ADR-0042/sketch-083 tokens from `@/lib/mudavym` (or the CSS equivalent of
the same curve) and collapses to its end state under `prefers-reduced-motion`
— via the `animate()` wrapper for WAAPI motions and the `@media` guard in
`dashboard-next.css` for CSS transitions. Nothing on this page moves that is
not in this table.

| Motion id / name | Where it fires on this page | Curve |
|---|---|---|
| `arrive` — the page's parts, once | The four blocks (Needs you, Today, the month, the week and lately) in reading order on mount | `useArrive`: `settle` · 6px rise · 36ms apart |
| `cal-arrive` — staggered arrival | Every real day cell, on each month's first paint | `cubic-bezier(.16,1,.3,1)` · 320ms per cell · opacity + 6px rise · delay decays from 12ms |
| `figure` — a figure that changes | The figures of the Today card, the staff home's counts and Running low's stock: still when first shown, the digits that changed roll when a later read brings another value; an unknown (em dash) never rolls | `Figure` · `--dur-settle` `--ease-house` |
| `day-open` — opening in place | The day panel under the month; an order opening to its hold; a task's "More"; every "How this works" | `Collapse` · height by `grid-template-rows`, content fades after it |
| `reflow` — the gap closes | An order approved or a task done leaves its list, and the rows under it travel up | `useReflow`: `settle` · transform only |
| `tab-pill` | The Needs you tabs | `SlidingPill` · transform |
| `row-swipe` — staff home | A running-low row follows the finger to the right and springs back; past 72px it opens the count | live, then `tuck`; no travel under reduced motion |
| `day-scrub` — scrub the day (sig-d lineage) | The tape strip inside the day detail: one bar per day of the month; dragging (or arrow keys) moves the selected day under the needle and every figure/section snaps to that day | **un-eased on purpose** — live `pointermove`, no easing, no interpolation between days: the samples are per-day and easing between them would fabricate data |
| `hold-pour` — hold-to-approve fill | The `HoldToApprove` control inside an expanded "Waiting on you" row; on the ONE card in the **One-tap actions** rail panel whose act is real — a delivery confirmation — while the operator holds; and (added 2026-09-05, later the same day) on a hand-written note in the **`die` arm of `note_close_control`**, which is 20% of houses. It was on every card until the first real action landed, then rationed to a write that leaves the page, and the founder then asked for the note to be tried both ways: *"lets try both, 80 percent simple 20 percent signature"* (ADR 0127). **The same motion, deliberately, for two different weights of act** — which is the objection the experiment is measuring, not an oversight | `linear` · 620ms (`pour`) — the operator is timing it against their own thumb; release retreats on `tuck` (spring 380/32, ~300ms) |
| `seal-stamp` — the seal lands | Inside `HoldToApprove` when the hold completes and the server-bound write is committed: an order approval, or (2026-09-05) a delivery the gateway booked into stock after redeeming the seal minted when the hold began. It never lands on a mint that failed — `HoldToApprove` returns to rest and says "The seal could not be issued — nothing sent." **On the note's `die` arm the same stamp lands over NO seal at all** — no `onChallenge` is passed, nothing is minted and nothing is redeemed — so the card carries the distinction in words instead: *"this stamp is not a seal and approves nothing"* [changed 2026-10-01: DASH-W24 — was *"this die is a gesture rather than a seal"*; same distinction, house words]. At rest the two are indistinguishable; that is the measured cost, recorded in ADR 0116's 2026-09-05 status line | `stamp` sampled spring (500/26, ~11% overshoot) · 360ms — the only motion on the page allowed to overshoot |
| `ink-micro` — micro-states | Hover/focus borders and text colour on KPI tiles, calendar cells, queue rows, links, the Close button, and the one-tap panel's controls; nothing moves more than 2px | `ink` — `cubic-bezier(.16,1,.3,1)` · 160ms (CSS `.dn-ink`) |
| `arriving` — skeleton, then content | Needs you, This week, Running low, Lately and the staff home: still bars of the rows' own height, then the content fades in where they stood. A bar means "in flight"; "unknown" is the em dash | `Arriving` / `mdv-handed` · `--dur-fade` |
| `act-answer` — an act answers where it was pressed | "Mark it done", "Undo", saving and removing a one-tap action, every "Try again": busy, then a tick once the gateway answered, or the refusal | `ActButton` / `useAct` |

## Deliberate non-motions

- **Unknowns do not animate.** An em dash appears instantly and never counts,
  rolls, eases, or shimmers — a skeleton means "in flight", a dash means
  "failed/unknown", and the two are never the same element.
- **Month navigation does not slide.** The new month's cells re-run
  `cal-arrive`; there is no carousel motion between months.
- **Scrubbed figures do not tween.** See `day-scrub` — the tape head is
  honest about the resolution of the data under it.
- **A card whose act is not built has no motion at all.** Its control is disabled and
  the sentence above it says why; a disabled control that animates is a control that
  looks pressable.
- **The one-tap panel's dashed cards never pulse.** An action the house raised
  and did not carry out must look *inert*. It gets the `settle` expansion and
  the `ink` micro-states like everything else on the rail, and no motion of its
  own; the only thing that moves on that card is the fill under the die, and
  only while a person's thumb is on it.
- **Reduced motion**: every row above lands on its end state with zero
  duration; the settle expansions and ink transitions are disabled in CSS,
  and WAAPI motions collapse via `animate()`'s reduced-motion branch. Skeleton
  bars are still in every mode.
