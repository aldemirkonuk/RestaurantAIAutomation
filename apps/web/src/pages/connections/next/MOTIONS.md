# Motions used — `/connections`

These pages use only the shared kit's motion. None of it carries a fact.

| where | what moves | ms |
|---|---|---|
| a row that opens (`components/settings/HouseList.tsx`) | the body unfolds through the shared `Collapse`; the chevron turns | the kit's |
| rows, buttons, the search field | background and border colour under a pointer; a button sinks to 0.98 when pressed | 140-160 |
| a sealed act (Charge this first, Remove, Re-consent, Hold to revoke, Hold to stop) | the shared `HoldToApprove`: pour, tuck back on early release, stamp only once a one-time seal was issued | 620 / ~300 / 360 |
| a register anchor | the browser's own smooth scroll, `auto` under reduced motion | - |
| the card panel | `scp-btn-hover`, which travels with `StripeCardPanel` | 160 |

**What does not move.** A figure never counts up: it is a standing fact, and it may be unknown. A register that
answers late does not fade in, because a failure would then arrive looking like a success. A refusal does not
animate; it stays true until something changes.

`prefers-reduced-motion: reduce` drops every transition here.
