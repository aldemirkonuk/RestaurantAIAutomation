# ReceiptsNext — motions, canonical

Four motions from `src/lib/mudavym/motion.ts`. The founder named the first:
*"especially with the motions we're going to add… a swipe-up confirm."*

| id | token | curve · ms | fires |
|---|---|---|---|
| `rc-swipe-confirm` | `pour` (fill) + `tuck` (return) | linear 620ms · tuck-spring 300ms | the SwipeToConfirm ceremony: the fill tracks the finger 1:1 during drag; the keyboard hold fills at the pour rate, LINEAR — a countdown never eases; early release tucks back |
| `rc-swipe-seal` | `stamp` (seal) + a 1.6s opacity pulse (wait sign) | spring 360ms · ease-in-out 1600ms, repeating | the swipe completing: the house's pressed Seal lands in the handle on `stamp`, the one motion allowed to overshoot (the same landing as HoldToApprove); if the answer takes over 400ms, a thin seal line under "Confirming…" breathes until it comes. It marks the GESTURE and the WAIT, never the verification; nothing spins or counts; reduced motion shows both still (walk-through W21, 2026-10-01) |
| `rc-doc-settle` | `settle` | HOUSE · 320ms | the selected document's panel settling open |
| `rc-ink` | `ink` | HOUSE · 160ms | queue-row and control hover/focus — one paper step, nothing translates |
| `rc-close-month` | HoldToApprove `pour` fill at 700ms + `stamp` seal | linear 700ms (scaleX only) · spring 360ms | the owner's "Close <Month>" hold on the Verified lane (r112 invoices-r112-1): the fill is a transform; under reduced motion it is press-then-press and nothing animates; the closed month's words swap in place and the row leaves on refetch with no exit animation |
| `rc-under-cost-rows` | WAAPI enter, house curve | cubic-bezier(0.16, 1, 0.3, 1) 180ms, 30ms stagger over the first 3 | the under-cost row's buttons opening on See (r115 invoices-r115-6): each 44 px row enters translateY -4 to 0 and opacity 0 to 1; entry only, they close with no exit; the figures snap (arithmetic never animates); reduced motion animates nothing, no opacity either. `ReceiptsUnderCost.test.tsx` pins both |
| `rc-split-sheet` | the shared `Sheet` (`mdv-sheet-tuck`, `mdv-sheet-tuck-bottom` in the phone form) | `tuck` · 300ms, as every Sheet | the "Split into papers" sheet on an unverified PDF paper (r114 invoices-7). It is `components/mudavym/Sheet` (ADR 0112), so its enter, its close, its focus and its scroll lock are the primitive's own and nothing here re-derives them; the cut toggles and the per-part words swap in place; under reduced motion nothing animates. `SplitSheet.test.tsx` pins that it is the shared dialog and that nothing animates under reduced motion |

Deliberate non-motions: tie-out changes after an edit swap TEXT, never
animate — arithmetic moving smoothly would imply continuity a correction does
not have; the no-paperwork strip never pulses (it is standing fact, not an
alarm), and since r112 it is one fixed 44 px line whose rows open on Show
(r112 g6: each enters translateY -4 to 0 and opacity 0 to 1 over 180 ms, house curve,
staggered 30 ms over 3 rows; the chevron turns 0 to 180 degrees over 180 ms) and
close with no exit; reduced motion is instant, no opacity either (walk F9: a first visit's landing
rows shifted the queue 354 px); verified documents leave the queue on refetch, without an exit
flourish.

A split line's parts (`rc-split-part`, r111 invoices-r111-g5) do not move:
each part row is a fixed 44 px added under the paper line, so the card grows
by exactly 44 px per part with no height tween, no fade, and no exit when a
part is removed or the split is undone. Reduced motion has nothing to stop.
`LineSplit.test.tsx` pins it with and without `prefers-reduced-motion`.
