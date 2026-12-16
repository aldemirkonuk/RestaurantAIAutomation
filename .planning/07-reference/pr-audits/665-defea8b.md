<!-- pr-audit-gate: pr=665 sha=defea8b1b27ea0556ab2391ac9d29fe61391d647 verdict=BLOCK -->
## PR audit gate (ADR 0090): **BLOCK** at defea8b1b

**Roles.** The Opus planner wrote the plan and made the final call. Two Sonnet reviewers checked independently, one for correctness, regression and decision compliance and one for adversarial and security risks.

**Reviewers.** Both returned **APPROVE**.
- Every item from the 5fa6d3b BLOCK is fixed in the code. TTL 0 or -2 now gives a 60 s fence, the test is renamed, and the ADR 0260 change is one appended row.
- Tests: 30/30. Claims: 983/983. The row's verify exits 1 on main.
- These mutations are caught: dropping 0, dropping -2, short fence 60→3600 and 60→61, day fence 86400→3600, `ttl+60`→`ttl`, `nx=False`, and adding -1 to the tuple.

**Final call: OVERTURNED → BLOCK.** The record overstates its own check.
- The corrected `resolved` row F126-ONE-CAP-NOTICE-PER-PAUSE says "the verify now pins all three branches". The PR body says it pins "0/-2: 60".
- The verify matches each value only as a prefix substring. The planner ran the row's own verify against mutated copies of the file:

| Mutation | verify exit |
|---|---|
| head as-is | 0 |
| 0/-2 branch → `ex = 60 * 60 * 24` (a day) | **0** |
| `ex = 86400` appended after `ex = 60` | **0** |
| `elif ttl is None: ex = 60` before `else` | **0** |
| 0 dropped from the tuple | 1 |

The first mutant restores exactly the defect this PR fixes, and writing a day as `60*60*24` is idiomatic. The required Python tests catch the value mutants, so this is not a code defect. It is a register row that claims more than its check enforces, the same pattern as the #417 overturn.

**Required before a fresh gate.** This BLOCK is permanent for defea8b1b.
1. Make the verify pin the whole branch block as one contiguous normalised string, from the `if ttl is not None and int(ttl) > 0:` line through the `redis.set(fence_key, "1", nx=True, ex=ex)` line. It must exit 1 on all three mutants above and on the mutations already listed.
2. Reword ADR 0260 :129 and the PR body so that 60 s is tied to the TTL Redis returns. Redis rounds as (ms+500)/1000, so TTL 0 means under about half a second left, and a counter with 0.5–0.99 s left gets 61 s. That row is not merged yet, so it can still be edited.
3. Optional: add a test that None, or a TTL below -2, holds a day.

**Notes, not blocking.** `>=0` is an equivalent mutant. The `incr`/`expire` pipeline is not atomic and the stale-notice path both pre-date this PR. Production `ttl()` comes from redis.asyncio and returns an int, so the None guard is defensive.

**Not checked.** Live Redis TTL rounding (Redis semantics were assumed). The full orchestrator suite was not re-run here; CI is green. The planner did not run pytest on the mutants itself.
