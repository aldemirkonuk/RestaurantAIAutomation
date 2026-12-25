# Motions used — `/settings`

These pages use only the shared kit's motion. None of it carries a fact.

| where | what moves | ms |
|---|---|---|
| a row that opens (`components/settings/HouseList.tsx`) | the body unfolds through the shared `Collapse`; the chevron turns | the kit's |
| rows, buttons, the search field | background and border colour under a pointer; a button sinks to 0.98 when pressed | 140-160 |
| letting AI send on its own | the shared `HoldToApprove`: a linear pour the thumb can time, a tuck back on early release, a stamp only when it completes | 620 / ~300 / 360 |

**What does not move.** A figure never counts up: it is a standing fact, and it may be unknown. A register that
answers late does not fade in, because a failure would then arrive looking like a success. A refusal does not
animate; it stays true until something changes.

**Where the hold appears.** Only on granting autonomy. Taking it back, removing a member and stopping an invite are
two plain taps: undoing a mistake must stay the cheap direction.

`prefers-reduced-motion: reduce` drops every transition here.
