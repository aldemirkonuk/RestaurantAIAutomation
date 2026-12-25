# Assistant tasks

734 requests a restaurant would type to the assistant, in English and Turkish,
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

Of these, 429 were split by hash before the matcher was written. The other 294
were added after it, mostly in words it did not know, and dealt out by a fixed
pattern. `held_out.jsonl` and `audit.jsonl` are frozen by hash in
`scripts/assistant_loop/frozen.json`; change them by hand only, and freeze them
again.

Twelve requests that stood in two files were taken out (nine from `teach`, three
from `audit`), so no request is in more than one. Then 23 were added to `teach`
from faults a review found: a figure answered for another time than the one
asked, and act words inside a question or a message.

Read `audit`, not `held_out`, for how good the assistant is: the loop keeps what
helps `held_out`, so that number flatters it.

    node scripts/assistant_loop/run.mjs grade
    node scripts/assistant_loop/run.mjs improve
    node scripts/assistant_loop/run.mjs undo
    node --test scripts/assistant_loop/loop.test.mjs
