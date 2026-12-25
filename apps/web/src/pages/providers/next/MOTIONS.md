# ProvidersNext — motions, canonical

The quietest page in the set: a vendor list is a reference, not an arrival.
Curves and helpers come from `lib/mudavym/motion.ts`, `lib/mudavym/pageMotion.ts`
and the page kit (`SlidingPill`, `Why`, `Collapse`).

| what moves | helper | fires |
|---|---|---|
| the page body | `useArrive` | once, when the book and what sorts it (menu supply, scorecard) have answered; after 1.2 s the book is drawn without them |
| waiting | shared skeleton rows at the rows' own height | the foot (usual currencies) is drawn only with the list, so nothing jumps |
| a save, an add, a removal, a retry | `ActButton`, `useAct` | busy while the gateway thinks; the tick only after its yes; a refusal shakes and says why |
| the two group counts | `Figure` | the count changes |
| vendor rows, Roll Call rows | `useReflow` | a scope, a filter or a sort changes the order: rows slide to their new places |
| the scope, view, window and sheet-tab pills | `SlidingPill` | the choice changes |
| "See the N without one", "How this is scored" | `Collapse`, `Why` | opened or closed by hand |
| row hover and focus | `--dur-hover` ground tint | nothing translates or scales |

Deliberate non-motions: open-order counts do not tally (they are counts of
record, not live figures); the sheet's close is instant.

## Terms section (2026-09-04)

**No motion of its own.** The terms register arrives and leaves with the sheet's
`tuck`; nothing inside it animates. A cutoff, a minimum and a payment term are
figures somebody will read off the screen while on the phone to the vendor, and
a value that fades or slides in while being read is a value that is harder to
trust. The editor opens by replacing the buttons in place — no height
transition, because a form that grows under the cursor moves the control the
reader was about to press.
