# ReceivingNext — motion map

Per-page motion inventory for `/receiving` (Mudavym redesign). Every motion
below runs on a token from `lib/mudavym/motion.ts` (sketch 083's vocabulary,
sampled springs included). Reduced motion collapses every entry to its end
state (the `animate()` wrapper and each component's own reduced path); the
hold-to-approve gesture becomes a two-step press-to-arm / press-to-confirm.

| # | motion id | name | where it fires | curve · duration |
|---|-----------|------|----------------|------------------|
| 1 | `receiving.risk.tally` | The at-risk and recovered figures arrive | `RcManagerQueue` (total at risk) and `RcOwnerLedger` (recovered) via `RcTally` — a figure changes while the page is open. Never on first paint; never from an em dash (knowledge arriving is not a value changing). | `tally` — overdamped spring `linear(…)` · 840ms |
| 2 | `receiving.tab.slide` | The chosen tab's pill travels | `SlidingPill`, twice: Arriving · To decide · Credits, and the outcome filter in `RcManagerQueue`. | `settle` — house curve · 320ms |
| 3 | `receiving.row.settle` | A row opens | `Collapse` under a queue row, a credit draft, the late orders and "Show N more"; the chevron turns −45°→45° beside it. | `settle` — cubic-bezier(0.16,1,0.3,1) · 320ms (chevron 280ms) |
| 4 | `receiving.credit.pour` | Hold-to-send fill | `RcCreditDrafts`/`DraftCard` — the `HoldToApprove` die on a drafted-unsent credit request, wired to the REAL `open → requested` transition. | `pour` — **linear** · 620ms (the operator is timing it against their own thumb) |
| 5 | `receiving.credit.tuck` | Early release retreat | Same die — the fill retreats and the status line states what did **not** happen ("Released at N% — nothing sent"). | `tuck` — near-critically-damped spring · 300ms |
| 6 | `receiving.credit.stamp` | The seal lands on a sent request | `HoldToApprove` completion in `DraftCard`: the pressed Seal lands (scale 0.8→1). The **only** motion in the system allowed to overshoot (~11%). A gateway refusal resets the die with the refusal stated in place — still drafted, nothing sent. | `stamp` — spring `linear(…)` w/ overshoot · 360ms |
| 7 | `receiving.list.arrive` | The deliveries arrive once, and vendor groups travel when the filter reorders them | `useArrive` in `RcStaffLane`, `useReflow` in `RcManagerQueue`. | the shared helpers' own timing |
| 8 | `receiving.outbox.pin` | Nothing vanishes; the drop becomes a pin | `RcOutboxRail`/`PinnedDrop` — a receipt `flushDoorOutbox` permanently dropped (4xx, or 8 attempts — the `dropped` count, a subset of `failed`; the `if (permanent || m.retryCount + 1 >= MAX_ATTEMPTS)` branch of `flushDoorOutbox`, lib/doorOutbox.ts) arrives in the rail: it travels in on `turn`, then lands on the house `stamp` (inv-09's spec, verbatim). Only a drop pinned THIS session moves; one restored from storage was already landed when you walked in. It stays until a person unpins it. | `turn` 420ms, then `stamp` at reduced amplitude (scale 0.97→1) · 360ms |
| 9 | `receiving.micro.press` | Pressable things answer | Hover and pressed states of every button, row and delivery card: colour, and a scale no smaller than 0.96. | house curve · 120–140ms |

Deliberate non-motions on this page:

- **The queue item that stops existing gets no animation** (inv-09's rule: the
  absence is the defect, and animating it would dress it up). The drop's whole
  motion budget is spent on the PIN arriving, never on the item leaving.
- **No shake, no bouncing checkmarks, no skeleton shimmer** — loading is the
  still, pale card where the row will be, an unknown is an em dash, a refusal is a
  stated fact in place.
- **The staff hand-off does not animate a transition** — it navigates to the
  door flow immediately; a porter next to a double-parked truck is not an
  audience.
