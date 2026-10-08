# EXP-S1: Does identity beat type on stated sugar, from menu inputs?

> **DRAFT, not committed.** `open_test` refuses a pre-registration that is not committed as it stands, so
> committing this file is the act that lets the test open. That needs the founder's yes (ADR 0263 ruling 30:
> "It needs its own pre-registration yes"). Drafted 2026-10-08 by the flavor-lab executor.

## Target

S1: whether a wine's identity as a menu shows it (first grape, first region) predicts its stated residual sugar
better than its wine type alone. Design: `docs/evidence/routes/judge.md` section 3; ruling 30 (ADR 0263).

## Hypothesis

At least one identity rung ranks the test wines by stated sugar better than the type-only baseline: its
Spearman skill over L0t is above 0 under the decision rule below. The judge expected "probably a fail or a
marginal pass"; dev (below) points the other way, and dev chose the rungs' alphas, so dev is optimistic.
A fail is still decisive: no route that only restates grape and region would win, and effort moves to measured
inputs.

## Labels

- Card `sommbench_wfc`: real, `published_table`, CC BY-NC 4.0, eval-only (ruling 11). Field: stated sugar in g/l,
  present on all 1,000 rows. No derived label, so no validation report is needed.
- The card carries no sha256 of its own; its bytes are pinned by the source pin in `flavorlab/sources.py`
  (`wfc-test.parquet`, sha256 `557811f53f9a9dccc6896381c00c7b803fa12f737da7d24ad7db9ce09fe2822c`), which the run
  attestation records (`input_shas.sommbench_wfc.basis = "source_pin"`). The split manifest and the C-menu mask
  are hashed as they are read and recorded as `input_shas["file:splits/..."]`; a missing one refuses the run.
- Scored as `log1p(sugar)`. Spearman is rank-only, so the log changes no Spearman value; it is kept so the rungs
  average on a sensible scale.

## Split

- Split `wfc_producer_v1`, sha256 `d381532e03136e68a8b2e7a372985b5442e065fb1d61399f48c01bcff75063f9`
  (seed 20261002, producer groups). This opens its **test** partition: 707 rows, 575 producer groups.
- The rungs are fitted on all 293 dev rows (247 producer groups) and never see a test row's sugar.

## Contenders and baselines

All are shrinkage means of `log1p(sugar)`, fitted on dev (`flavorlab/s1.py`, class `Rungs`):
- **L0t (baseline):** the wine-type mean. judge.md section 3 says "per-type median or majority"; the mean of
  `log1p(sugar)` is used so every rung shares one estimator. Spearman sees only the order of the type values, and on
  dev the mean and the median order the types the same way, so L0t's dev Spearman is identical (0.5973 in-sample).
- **L1g:** type -> first stated grape, shrunk to the type mean with alpha 1.
- **L1r:** type -> first stated region, shrunk to the type mean with alpha 1.
- **L1gr:** L0t + (L1g - L0t) + (L1r - L0t), grape and region as additive main effects.

The alphas were chosen out-of-fold on dev from {1, 3, 10, 30} (GroupKFold 5 by producer) and are frozen in code as
`s1.ALPHA_FROZEN`. Both landed on 1, the grid's lower edge; no smaller value was tried, and none will be before the
test opens.

## Mappings

- Inputs are C-menu: mask `wfc_cmenu_mask_v1`, sha256 `4b1d00d5b9adbad451cf9df2d603d0e4ced7b7b5fce6f072a5788dadcd5e93b8`.
  A rung sees a row's grape or region only where the mask shows it; an unseen, or a training-unseen, cell falls back
  to its type mean, and an unseen type to the dev overall mean.
- Grape and region are the first listed value, stripped and lower-cased. Type is always visible.

## Primary metric

Spearman correlation between each rung's prediction and `log1p(stated sugar)` over the 707 test rows.

## Decision number

- Rule `paired_cluster_bootstrap` (`flavorlab/decide.py`): 10,000 draws of whole producer groups, seed 20261002;
  every draw scores all four rungs on the same rows. Skill = Spearman(contender) - Spearman(L0t).
- One-sided p = (1 + #draws with skill <= 0) / (draws + 1). Margin 0.
- A contender **passes** when Holm at family alpha 0.05 rejects it. EXP-S1 **passes** when at least one does.
- The verdict is the executor's, read from the block below. `run_test` writes the test predictions to
  `results/s1/test_predictions.v1.csv`, runs the rule on that file as re-read, and stores
  `results/decisions/EXP-S1.json` with the sha256 of this file and of the CSV; neither is ever rewritten.
  `python -m flavorlab decide docs/prereg/EXP-S1.md results/s1/test_predictions.v1.csv --record
  results/decisions/EXP-S1.json` re-runs the rule and fails on any differing byte, verdict or number.
- How the bar was set (judge.md section 3 and ruling 30; set as the coordinator's call under the founder's
  delegation of 2026-10-07, asked again and delegated on 2026-10-08):
  - Power: 100 test-sized resamples (575 producer groups) of dev out-of-fold predictions, each judged by this rule:
    every contender passed in 100 of 100, at alpha 0.05 and at 0.10 (`results/s1/dev_ladder.v1.json`, "power").
    Each simulated decision used 1,000 draws, not the rule's 10,000, to keep the run short; at 100/100 the
    draw count does not change the reading. It is optimistic, because dev rows also chose the alphas.
  - Cost: a false pass would steer effort toward identity-only routes for sugar; a false fail would drop a cheap
    rung. With power saturated, the stricter alpha (0.05) costs almost nothing, so it is used.
  - Margin 0 follows the judge's rule ("skill CI lower bound must be above 0"). The dev Bonferroni lower bounds
    were 0.015 (L1g), 0.043 (L1r) and 0.042 (L1gr). A positive margin was rejected: no product use names a
    minimum Spearman gain, and a margin read off those dev bounds would be tuned on dev.
  - What a result means: judge.md names an action only for a fail (effort moves to measured inputs). A pass is
    expected and licenses nothing downstream by itself; a fail is the informative outcome.
  - Dev skill is inflated. Out-of-fold L0t pools five fold fits of a type-constant predictor, which scrambles the
    order inside a type: 0.512 out-of-fold against 0.597 for one fit on all of dev. The test fits L0t once, so its
    baseline sits nearer 0.597 and the true test skill may be smaller than the dev skills above.

## Multiplicity

Holm over the three contenders (L1g, L1r, L1gr) at family alpha 0.05. EXP-S1 is its own family; it is not part of
the value track's q = 0.10 family (ruling 24). No secondary metric is decision-bearing: judge.md's F3 acidity
balanced accuracy ("panel key") is **not** run in this pre-registration.

## Already seen

From `results/TEST_LOG.jsonl` (every line naming `sommbench_wfc`):
- 2026-10-02 design pass: type x label crosstabs and EU-band class counts on all 1,000 rows, no model.
- 2026-10-02 M0, before the split was frozen: head(3) (3 titles with labels), value counts of
  type/dryness/acidity/body/country, **`describe()` of sugar on all 1,000 rows**, grape and region fill rates on all
  1,000 rows, the producer-group count (822) and the share of non-integer sugar values (0). No model.
Since then:
- The routes research (2026-10-05) quotes dev counts only (judge.md: "9 sweet+ rows in dev").
- This draft's dev run used the test partition's producer-group count (575, a structural count from the split
  manifest) to size the power resamples. No test sugar value was read for it.
- `tests/test_s1.py` permutes test rows' sugar and asserts the dev report is unchanged; it reports nothing about
  those values.
- The split itself (`wfc_producer_v1`, frozen 2026-10-02) was stratified on every row's sugar band, test rows
  included (`flavorlab/wfc.py`, `flavorlab/m0.py`): the band mix of dev and test was balanced by construction. No
  sugar value was read for this pre-registration through it.
The sugar `describe()` is the one prior look at the test's label distribution. It was taken over all rows with no
model and no rung; it is disclosed, not hidden.

## Stop rules

- The test opens once, through `s1.run_test`, which goes through `evaluate()`. It is refused before opening when
  the lab tree is dirty, an input is unpinned, this file is not committed as it stands, or the block below does not
  match the run (`s1.block_matches_run`: target, split, label card, C-menu inputs, metric, baseline, analysis code,
  contenders). The rule's own number is computed before the test is logged as opened, so a refusal or a raise
  anywhere before that consumes nothing.
- No re-run: a second open is refused unless flagged adaptive, and then every number carries
  "reused test, adaptive".
- A degenerate run (more than 1% of draws with an undefined Spearman) is refused by the executor and reported as
  such, not re-drawn.

## Analysis code

`flavorlab/s1.py`, function `run_test(prereg)`, at the commit that holds this file; the run record carries that
commit in `code_commit` and refuses `+dirty`. Rungs: `s1.Rungs`; alphas: `s1.ALPHA_FROZEN`; rule:
`flavorlab/decide.py`. Dev evidence: `python -m flavorlab s1-dev` -> `results/s1/dev_ladder.v1.json`.
Split sha256 d381532e03136e68a8b2e7a372985b5442e065fb1d61399f48c01bcff75063f9.

```prereg
{"prereg_id": "EXP-S1", "target": "S1", "split_id": "wfc_producer_v1",
 "split_sha256": "d381532e03136e68a8b2e7a372985b5442e065fb1d61399f48c01bcff75063f9",
 "partition": "test", "label_card": "sommbench_wfc", "inputs": "C-menu", "primary_metric": "spearman",
 "baseline": "L0t", "contenders": ["L1g", "L1r", "L1gr"],
 "decision": {"rule": "paired_cluster_bootstrap", "n_boot": 10000, "seed": 20261002, "alpha": 0.05,
              "multiplicity": "holm", "margin": 0.0},
 "analysis_code": {"module": "flavorlab.s1", "function": "run_test"}}
```
