# Motions used — `/profile`

These pages use only the shared kit's motion. None of it carries a fact.

| where | what moves | ms |
|---|---|---|
| a row that opens (`components/settings/HouseList.tsx`) | the body unfolds through the shared `Collapse`; the chevron turns | the kit's |
| rows, buttons, the search field | background and border colour under a pointer; a button sinks to 0.98 when pressed | 140-160 |
| the page | the kit's one arrival, once | the kit's |
| deleting the account; the two card holds; Charge this first and Remove | the shared `HoldToApprove`: a linear pour the thumb can time, a tuck back on early release, a stamp only when it completes | 620 / ~300 / 360 |

**What does not move.** A figure never counts up: it is a standing fact, and it may be unknown. A register that
answers late does not fade in, because a failure would then arrive looking like a success. A refusal does not
animate; it stays true until something changes.

**Where the hold appears.** Only where the server redeems a one-time seal (ADR 0110), plus deleting the account,
which cannot be undone and has no server to ask.

`prefers-reduced-motion: reduce` drops every transition here.
