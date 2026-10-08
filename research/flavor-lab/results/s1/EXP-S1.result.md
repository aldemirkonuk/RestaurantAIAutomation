# EXP-S1 result (opened once, 2026-10-08T13:53:01Z)

**Verdict: PASS** (executor's, from the committed block; `python -m flavorlab decide docs/prereg/EXP-S1.md
results/s1/test_predictions.v1.csv --record results/decisions/EXP-S1.json` -> "decision record matches the rule").

| Rung | Test Spearman | Skill vs L0t | p one-sided | Bonferroni LB | Verdict | Dev OOF skill |
|---|---|---|---|---|---|---|
| L0t (baseline) | 0.5605 | | | | | |
| L1g | 0.5708 | 0.0103 | 0.1920 | -0.0148 | fail | 0.0504 |
| L1r | 0.6414 | 0.0809 | 0.0001 | 0.0439 | pass | 0.0937 |
| L1gr | 0.6219 | 0.0614 | 0.0014 | 0.0172 | pass | 0.1061 |

707 rows, 575 producer groups, 10,000 paired draws, 0 degenerate, Holm at 0.05, margin 0.

## Reading (as pre-registered)
- The prereg said a pass "is expected and licenses nothing downstream by itself"; that holds. Region (L1r) carries
  sugar-rank signal beyond wine type on menu inputs; first grape alone (L1g) does not clear the bar on test.
- Test skills sit below dev for every rung, as the prereg predicted (pooled-OOF L0t inflated dev skill).

## Deviations, disclosed
- **Run commit != prereg commit.** The prereg is at `ad12bb0af`; the run is at `660008de8`, one commit later. A
  first attempt at `ad12bb0af` was refused by attestation before anything opened (run_test wrote its CSV into the
  lab, so the tree read dirty; TEST_LOG holds exactly one S1 open). `660008de8` only moves where the CSV sits during
  the run (temp dir, then copied into results/); rule, rungs, alphas and block are unchanged. Founder yes in pane.
- None other.

## Records
`results/TEST_LOG.jsonl` (open line, prereg_commit ad12bb0af), `results/runs.jsonl` (attested run, code_commit
660008de8, input shas), `results/decisions/EXP-S1.json`, `results/s1/test_predictions.v1.csv`. Uncommitted.
