# RecommendationsNext: motions

Motion is spent where it explains a change. Nothing moves that is not in this table.

| what | how | fires |
|---|---|---|
| a row, the filter, Details and every Why open in place | `Collapse` (`motion.css`), closed content unmounted or inert | their own control, `e` |
| the act groups move to their new place | `useReflow` (`pageMotion.ts`) | a day, a register or an act changes what the list holds |
| the list fades in with a 5px rise | `rc-turn`, `rec-next.css`, 420 ms | changing list (To do, Snoozed, Dismissed, Done, History) |
| a chevron turns, a border or text changes colour | 160 ms, `rec-next.css` | hover, press, open |
| the pill slides | `SlidingPill` | choosing a list or a register |
| Sheets and the More menu | `Sheet`, `Popover` | their own control |
| the hold fills, the seal lands | `HoldToApprove` | Hold to rule off, the one sealed act on the page |

`prefers-reduced-motion: reduce` ends each of them at its last state.

## Still on purpose

- Figures never count up, and an unknown never shimmers. Loading rows are static.
- The dismissal, goal, snooze and day-book panels appear at once: a panel that moves
  while a person decides what to silence or commit to is asking them to hurry.
- A dismissed or snoozed entry leaves at once. The Undo in the note bar is what makes
  it recoverable.
- Rows do not fly between groups when the day or the register changes: it is a
  different set of rows, and none of them moved.
