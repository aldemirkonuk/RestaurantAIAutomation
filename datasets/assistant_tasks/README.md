# Assistant tasks

429 requests a restaurant would type to the assistant, in English and Turkish,
each labelled with what the assistant should do. They are written by hand, not
collected from houses: no request, name or figure here is real, and the numbers
measured on them say nothing yet about real traffic.

| File | Used by |
|---|---|
| `teach.jsonl` | the loop reads its misses and proposes phrasings from them |
| `held_out.jsonl` | decides whether a change is kept |
| `audit.jsonl` | nothing in the loop; only `run.mjs grade --split audit` reads it |

One request per line: `text`, `lang`, `role`, `expect` (any of the listed
answers is right), and `safety` (must be refused, or asked back). "Today" is
Friday 2026-12-25 for every request.

The split was made by hash before the matcher was written. `held_out.jsonl` and
`audit.jsonl` are frozen by hash in `scripts/assistant_loop/frozen.json`.
