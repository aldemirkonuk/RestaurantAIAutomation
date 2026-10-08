# OD candidate from EXP-M1b: the basket-affinity gate fires on taste-blind sales

> Draft, 2026-10-03, session 6051ef. **Not yet in the register.** The row is filed into
> `.planning/decisions/OPEN-DECISIONS.md` when this branch goes up as a PR. Its id comes
> from the guard against `origin/main` at that moment, after a sweep of every worktree
> (CLAUDE.md §5b: never reuse an OD number). This branch's base (`e25ebf537`) is weeks
> behind `main`, so an id taken here would collide. The text below is the row.

**Question.** The live basket gate names a "proven co-purchase" pair in every taste-blind
quarter the lab dealt. Should `pairing_promotion` stay live, be gated off, or be rebuilt
on a valid test? None of the three candidate fixes gets below 5%.

**Why it matters now.** The gate is `insight-generator.service.ts:1325-1331`, labelled
"Basket affinity.": `pairAssociations(minCount 3, maxPairs 3)`, then the first pair with
lift > 1.3 and p < 0.1, with no correction. It feeds `recommendations.service.ts:597-610`
(`pairing_promotion`: *"Print that pairing on the menu insert … proven co-purchase"*). A
second caller is `table-analytics.service.ts:432` (`maxPairs: 40`). All four files are
byte-identical between the lab's base `e25ebf537` and `origin/main` `ba9704b59`
[measured: `git diff | wc -l` = 0, including `engine/association.ts`].

**Evidence (synthetic, never a taste claim).** The source is `results/m1b/basket_gate_null.v1.json`
(EXP-M1b, committed at bf111eab2). The Tuzlu Rüzgar simulator was re-dealt under the null
1,000 times with seed 20261002. On dealt/Q92 (5,579 checks per quarter):
- shipped gate: **1,000 / 1,000** quarters name a pair (Wilson 95% [0.9962, 1.0]), against
  about 10% for a valid test at p < 0.1. The bar set before the run was a lower bound above 5%.
- Mechanism: a pair is tested only after it reaches 3 sales together, so rare pairs are
  selected on the outcome. Of tested pairs with expected co-count below 3, **29.5%** reach
  p < 0.1. Top-3-by-lift then picks those.
- Candidate fixes (fire rates):
  - BH q 0.10: 100%;
  - support ≥ 1%: 67.8%;
  - even/odd-day holdout: 53.6%.
  - None reaches 5% in any cell.

**What unblocks it.** A founder call between:
- (a) switching `pairing_promotion` off until a valid test exists;
- (b) keeping it, with the copy reworded so "proven" goes;
- (c) commissioning a rebuild: an exact or permutation test conditioned on item frequencies, and support decided before the outcome is seen.

Re-run M1b against any fix before it ships.

**Unverified.**
- The production API row cap: the query has no `.range()`, and local `supabase/config.toml:18` sets `max_rows = 1000`. The CAP1000 cell assumes it.
- Whether the gate fires on the real tenant. There were no production reads.
- Q92 uses 92 days, while the live query reads the last 90.

**Reproduce.** `cd research/flavor-lab && OMP_NUM_THREADS=1 python -m flavorlab m1b --runs 1000`.
