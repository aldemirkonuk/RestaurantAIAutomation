# ReceivingNext — motion map

Per-page motion inventory for `/receiving` (Mudavym redesign). Every motion
below runs on a token from `lib/mudavym/motion.ts` (sketch 083's vocabulary,
sampled springs included). Reduced motion collapses every entry to its end
state (the `animate()` wrapper and each component's own reduced path); the
hold-to-approve gesture becomes a two-step press-to-arm / press-to-confirm.

| # | motion id | name | where it fires | curve · duration |
|---|-----------|------|----------------|------------------|
| 1 | `receiving.risk.figure` | The at-risk and recovered figures change | `RcManagerQueue` (total at risk) and `RcOwnerLedger` (recovered) via the shared `Figure`: the exact new value stands from the first frame and the old one leaves. Never on first paint; never from an em dash (knowledge arriving is not a value changing). | `--dur-pill`, `--dur-hover` |
| 2 | `receiving.tab.slide` | The chosen tab's pill travels | `SlidingPill`, twice: Arriving · To decide · Credits, and the outcome filter in `RcManagerQueue`. | `settle` — house curve · 320ms |
| 3 | `receiving.row.settle` | A row opens | `Collapse` under a queue row, a credit draft, the late orders and "Show N more"; the chevron turns −45°→45° beside it. | `settle` — cubic-bezier(0.16,1,0.3,1) · 320ms (chevron 280ms) |
| 4 | `receiving.credit.pour` | Hold-to-send fill | `RcCreditDrafts`/`DraftCard` — the `HoldToApprove` die on a drafted-unsent credit request, wired to the REAL `open → requested` transition. | `pour` — **linear** · 620ms (the operator is timing it against their own thumb) |
| 5 | `receiving.credit.tuck` | Early release retreat | Same die — the fill retreats and the status line states what did **not** happen ("Released at N% — nothing sent"). | `tuck` — near-critically-damped spring · 300ms |
| 6 | `receiving.credit.stamp` | The seal lands on a sent request | `HoldToApprove` completion in `DraftCard`: the pressed Seal lands (scale 0.8→1). The **only** motion in the system allowed to overshoot (~11%). A gateway refusal resets the die with the refusal stated in place — still drafted, nothing sent. | `stamp` — spring `linear(…)` w/ overshoot · 360ms |
| 7 | `receiving.list.arrive` | The deliveries arrive once; vendor groups, drafts and late orders travel when one leaves or the filter reorders them; rows past "Show N more" arrive in order | `useArrive` in `RcStaffLane`, `useReflow` in `RcManagerQueue`, `RcCreditDrafts` and `RcArrivalAsks`, `.mdv-arrive`. | the shared helpers' own timing |
| 8 | `receiving.outbox.pin` | Nothing vanishes; the drop becomes a pin | `RcOutboxRail`/`PinnedDrop` — a receipt `flushDoorOutbox` permanently dropped (4xx, or 8 attempts — the `dropped` count, a subset of `failed`; the `if (permanent || m.retryCount + 1 >= MAX_ATTEMPTS)` branch of `flushDoorOutbox`, lib/doorOutbox.ts) arrives in the rail: it travels in on `settle`, then lands on the house `stamp` (inv-09's spec, verbatim). Only a drop pinned THIS session moves; one restored from storage was already landed when you walked in. It stays until a person unpins it. | `settle` 320ms, then `stamp` at reduced amplitude (scale 0.97→1) · 360ms |
| 9 | `receiving.micro.press` | Pressable things answer | Hover and pressed states of every button, row and delivery card: colour, and the shared press to 0.98. | `--dur-hover`, `--dur-press` |
| 10 | `receiving.act.answer` | A press answers on the button | `PressAct` (shared `ActButton` + `useAct`): Not yet, Sync now, Send again, every Try again and Show older. Busy while the request is out, a tick once the server answered, one shake for a refusal; the reason is the sentence beside it. | the shared button's own timing |

Deliberate non-motions on this page:

- **The queue item that stops existing gets no animation** (inv-09's rule: the
  absence is the defect, and animating it would dress it up). The drop's whole
  motion budget is spent on the PIN arriving, never on the item leaving.
- **No bouncing checkmarks, no skeleton shimmer** — loading is the
  still, pale card where the row will be, an unknown is an em dash, a refusal is a
  stated fact in place.
- **The staff hand-off does not animate a transition** — it navigates to the
  door flow immediately; a porter next to a double-parked truck is not an
  audience.
- **Nothing that has been read is pushed down.** The late orders, the outbox, the
  day line and the money wait for the list above them (`useSettled`, 0.6 s for the
  deliveries, 2.5 s for what is below), so they appear in place instead of moving.
