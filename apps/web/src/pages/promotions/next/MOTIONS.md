# PromotionsNext — motions, canonical

Every figure here is a measured price or a labelled estimate, never a live
meter, so no price counts up: `about $31` appears at its value (ADR 0020).

| what moves | helper | fires |
|---|---|---|
| the page body | `useArrive` | once, when the read answers |
| offer rows | `useReflow` | a scope, a filter or a put-away changes the list: rows slide to their new places |
| the scope pill | `SlidingPill` | the choice changes |
| Filters, "Worth not known", "No gain shown", "Cannot be graded", "Put away for the house", the worth's explanation | `Collapse`, `Why` | opened or closed by hand |
| Put away, Bring back, Restore | `ActButton` | busy while the server thinks; the menu closes only on its yes; a refusal shakes and is said in place |
| group counts | `Figure` | the count changes |
| row hover and focus | `--dur-hover` ground tint | |
| the offer's sheet, the hero's menu | built into `Sheet` and `Popover` | |

## Deliberate non-motions

- **A dismissed offer leaves only once the server confirms it** and the query
  refetches, never optimistically. "Put away for the house" is what makes it
  recoverable, not a transition implying it.
- **An offer does not grow or shrink between tiers.** A re-ranking is not a live
  meter.
- **Loading holds the page's shape**: the scope bar, the best offer and rows at
  their own heights; the foot is drawn with the list, never pushed by it.
- **`prefers-reduced-motion`** turns every row above off.
