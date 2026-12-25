# CommunicationsNext — motions, canonical

Five motions from `src/lib/mudavym/motion.ts`, two of them the page's own and
three inherited from the overlay and hold primitives. The verdict's "too much text" critique
applies to movement too: a page about correspondence should read like a
well-kept book, not perform.

| id | token | curve · ms | fires |
|---|---|---|---|
| `cm-ink` | `ink` | HOUSE · 160ms | row + rail-button hover/focus — one paper step, nothing translates |
| `cmp-pick` | `ink` | HOUSE · 160ms | a recipient, a template or an engine sentence taking hover/focus inside the composer — the same one paper step, so a picker in a sheet moves like a row on the page |
| `mdv-sheet-tuck` | `tuck` | spring · 300ms | the composer and the letter library arriving from the right; owned by `components/mudavym/Sheet.tsx` (ADR 0112), listed here because this page is where it fires |
| `mdv-panel-settle` | `settle` | HOUSE · 320ms | the trust ask and the add-vendor ask arriving as centred panels (ADR 0160 §113, sketch 113 frame 4c); owned by `components/mudavym/Sheet.tsx` (ADR 0112) |
| `mdv-hold-pour` | `pour` | linear · 620ms | the "Hold to trust" press filling while held, then the seal; owned by `components/mudavym/HoldToApprove.tsx`. Trust is a security act, so it takes the hold; *adding a vendor* and *untrusting* are plain buttons and do not move |

`cm-row-settle` retired 2026-11-07 with the conversation book: Mail's rows open by
address and do not expand in place.

Deliberate non-motions, and why each one stays still:

- **Glance figures do not tally.** They are counts of record. When one changes
  under the reader it turns once (`Figure`) and the new value is exact from the
  first frame; a first read turns nothing.
- **The seal is not on this page's Send.** `HoldToApprove`'s `pour` → `stamp`
  ceremony fires only when the sender is the Mudavym subdomain (ADR 0118 D2),
  which is not provisioned, so nobody sees it today. The house's own mailbox
  gets a plain button; the house rations the seal on purpose.
- **The undo countdown ticks, it does not animate.** It is a number re-read from
  the server's own `dispatchAt` once a second. Giving a two-minute window a
  progress bar would make a letter's departure feel like a process being
  watched rather than a decision that can still be reversed.
- **A queued letter's chip does not pulse.** Same reasoning as the draft chip
  below, one step further: a letter that draws attention to itself while it is
  still recallable reads as one that is already going.
- **Draft chips never pulse** — a draft that draws attention to itself starts to
  look like activity, and prc-02 exists to prevent exactly that.
- **A refusal's words do not shake, flash or slide.** They appear in place. The
  button that was pressed answers once (`ActButton`): busy, a tick only after the
  server answered, or one 3 px nudge on a refusal, and its label is back.
- **"To send" lands in one piece.** Its three reads are waited for together over
  rows of the same shape, and what is below comes after them, so nothing drops.
  A request or a draft that leaves lets the rows under it settle up (`useReflow`).

- **Mail moves by opacity only** (`mail-motion.tsx`): arrival settles, rows fade in, chips fade out.
- **A folded letter unfolds in place** (`MailThread.tsx`, r108 g9): an unfolded body takes `mail-fade-in` (`--dur-hover`), opacity only; no height or translate animation, no fold-back animation, and nothing at all under reduced motion. Folding, not scrolling, puts the newest letter near the top.
- **A house note fades in** (`MailThreadNotes.tsx`, r110 mail-gap g5): a note that arrives after the thread was drawn takes `.mail-note-in`, the `mail-fade-in` keyframes (opacity 0 to 1) over `--dur-hover` on `--ease-house`. Notes already on the page when it is drawn do not animate. A deleted note leaves at once with no exit motion, and nothing moves under reduced motion.
- **"Also write to the others" chips appear by opacity** (`Compose/AlsoToField.tsx`, r112 mail-gap g1): the chips row takes `mail-fade-in` `--dur-hover` when the switch is turned on; it leaves at once when turned off, a removed chip leaves at once, and nothing moves under reduced motion. The row holds 28 px while on.
- **"Seen by" fills a held slot** (`SeenByLine.tsx`, r112 mail-gap g2): the line under a thread's title holds 18 px from first paint, so it moves nothing. Words there at first paint do not animate; words that arrive or change later take `mail-fade-in` (`--dur-hover`), opacity only; nothing moves under reduced motion. No presence pulse.
- **"N new letters below" appears by opacity** (`MailThread.tsx`, r108 g11): `mail-fade-in` (`--dur-hover`); no slide, no exit fade, nothing under reduced motion. Its jump is one instant `scrollIntoView` (`behavior: 'auto'`), never smooth.
- **Chosen people leave by opacity** (`MailChoose.tsx`, r114 mail-gap g4): after "No reply needed" in Choose, the chosen rows take `.mail-leave`, `mail-fade-out` `--dur-fade` on `--ease-exit`, then drop together in one commit; nothing animates height, the list is read again only after they leave, and under reduced motion they drop at once. The bar and the "N people need no reply · Undo" line share one 28 px slot held from first paint in Waiting; the Undo line takes `mail-fade-in` (`--dur-hover`).
- **"Remind me if no answer" does not move** (`Compose/RemindField.tsx`, r112 mail-gap g3): a native select, drawn by the platform. **Due reminders fade in** (`RemindersDue.tsx`): the block takes `mail-fade-in` (`--dur-hover`) only when the read lands after the view was drawn (r113 g8: the No answer chip warms the read, and the people placeholder stays up until it settles, so block and list paint together); a dropped row leaves at once; nothing under reduced motion.
- **A file shown in Mail swaps, never slides** (`FilePreview.tsx`, r113 mail-gap g6): a picture or PDF opens in the shared Sheet, whose entrance is Sheet's own; previous / next replace the file at once, with no slide, fade or carousel; closing has no exit motion; nothing of its own to stop under reduced motion.
- **"Who they are" fills a held slot** (`MailPersonCard.tsx`, r113 mail-gap g1): the block under a person's h2 holds its usual height from first paint (`personCardReservePx`, by kind and role). An answer there when the h2 paints does not animate; one that lands later takes `mail-fade-in` (`--dur-hover`), opacity only; nothing exits, nothing under reduced motion.

`prefers-reduced-motion` is honoured everywhere: `.cmp-pick` drops its
transition, and the sheet renders at its end state with nothing scheduled at all
(`Sheet.tsx` skips `animate()` rather than collapsing it).
