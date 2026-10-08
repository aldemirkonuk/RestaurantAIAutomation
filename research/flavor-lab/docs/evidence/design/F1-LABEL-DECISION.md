# F1 label decision (M1, judge, 2026-10-03)

> Evidence copy (2026-10-03): written by the F1 judge of workflow `wf_e5cae580-f60` in session 6051ef, copied here from its scratch path the same day. **Not decided**: the label change is a founder fork (CLAUDE.md §0.1), asked 2026-10-03. Nothing in `wfc.py` or `m0.py` has changed. [Updated 2026-10-03: the founder delegated the fork ("you decide, you have only objective, to thrive for our best results use any info as any given circumstance"), and the session adopted this label as ADR 0263 ruling 22. The code it implies is being built in `wfc.py`, `m0.py` and `baselines.py`; the v1 file and its sha stay unchanged.]

Status: this is the judge's ruling for the M1 pre-registration. It is **not yet decided**. It replaces the pre-registered
card `wfc_eu_band_still_v1` (LAB-PROGRAM.md:452, :467), so CLAUDE.md §0.1 makes it a fork for the founder and the
ADR 0163 owner. The parent session must file it in OPEN-DECISIONS before the pre-registration SHA. I wrote no repo file.

Shortcut, disclosed: `scratchpad/wfc-dev-only.csv` does not exist (`find /private/tmp/claude-501 -iname 'wfc-dev-only*'`
returned nothing, 2026-10-03). I re-ran nothing on dev rows. My [measured] numbers come from a 104-row white+rosé joint
rebuilt from `results/m0/wfc_label_validation.v1.json` plus researcher 1's sugar-by-band table. Rows at ≤4 g/l were set
to 3, the 3 medium-sweet rows to 25 and the sweet row to 60; no class depends on those guesses.

## Decision

**Construct.** F1 is the Reg. (EU) 2019/33 Annex III Part B term of a still wine. That means white, red or rosé, with
dessert/fortified left out. It has 3 scored classes: dry / medium dry / sweet+ (medium sweet or sweet).

**Label rule (card `wfc_eu_term_still_v2`), one rule for every still type:**
1. S = the scored classes the law allows for stated integer sugar x. This assumes nearest rounding (true sugar lies in
   [x−0.5, x+0.5]) and total acidity ≥ 3.5 g/l. The table is: x ≤ 5 {dry}; 6–9 {dry, medium dry}; 10–13 {medium dry};
   14–18 {medium dry, sweet+}; x ≥ 19 {sweet+}.
2. If S holds one class, the label is that class, whatever Alko says. The basis is `sugar`, or `sugar_override` when
   Alko's band disagrees.
3. If S holds two classes and Alko's scored band is in S, the label is Alko's band. The basis is `alko`.
4. Otherwise there is no label. The row leaves the primary metric as `excluded` and is counted and reported.

**Rows in scope.** Test still wines that have a v2 label. P8 still runs on every test still wine, because it cannot know
which rows are scored.

**Primary scoring, unchanged from §10.5–10.6.** Under C-menu:
- Δ_F1 = BA(P8 with fallback) − BA(B*_F1) on in-scope rows. BA is the mean recall over the scored classes present.
- Inference is a paired cluster bootstrap over producer groups, 10,000 resamples, one-sided p = share of Δ* ≤ 0.
- Holm runs across F1–F4 at α 0.05. GO still needs ≥ 2 of 4 fields.
- P8's emitted Part B term maps to these classes, with medium sweet and sweet merged. A coarsened output counts only if
  both ends map to one scored class. Otherwise it is an abstention, and B*'s prediction is scored.

**B*_F1 pool.** These are selected by producer-grouped out-of-fold BA on the dev v2 rows, with C-menu masking:
- L0;
- L0t, argmax and balanced;
- L1, argmax and balanced, at α ∈ {1, 3, 10, 30}. This is what `flavorlab/baselines.py:93-94` already does;
- **L-title.** A regex frozen on dev maps the sweetness terms in a title to a class. A title with no match falls back to
  the dev-best non-title variant. A term with a legal meaning (trocken, halbtrocken, lieblich, süß, and Part B terms in
  any language) maps to that meaning. Any other term (Kabinett, Spätlese, Auslese, passito, late harvest, …) maps by dev
  majority if it occurs on ≥ 3 dev rows, and is otherwise unused.

**Descriptive only, no badges:**
- Δ under strict v1 on all non-dessert still wines, for continuity.
- Δ under a "sugar-identified only" label: steps 1–2 only, with two-class rows excluded. This shows whether the result
  survives without Alko's call inside the windows.
- On excluded rows, P8 and B* exact accuracy under the strict and the lenient resolution.
- Label-count tables only: no-floor, truncation rounding, Alko kept on conflict, and Alko-only white+rosé.
- The §10.5 display-candidacy line, on in-scope emitted cells.

**Memorisation probe add-on.** The probe also asks, with no other context, for Alko's sweetness word for each test wine
(Finnish and English). On in-scope non-dry rows, if probe recall beats B*'s recall by more than 10 pp, F1 carries
"memorised (optimistic)". As with the existing probe, this is a caveat and not a GO exclusion.

**Pre-registration text (verbatim):**
> F1 = the Annex III Part B term of a still wine, scored as dry / medium dry / sweet+. The label is
> `wfc_eu_term_still_v2`: the admissible set from stated integer sugar (nearest rounding, TA ≥ 3.5 g/l per
> Reg. (EU) 1308/2013 Annex VII Part II 1(d)) is ≤5 {D}, 6–9 {D,MD}, 10–13 {MD}, 14–18 {MD,S+}, ≥19 {S+}. A singleton
> set is the label. A two-class set takes Alko's band if it lies in the set; otherwise the row is excluded. The primary
> metric, bootstrap, Holm and GO rule are as in §10.5–10.6. B*_F1 is the dev-best of L0, L0t and L1 (argmax and
> balanced rules, α ∈ {1,3,10,30}) and L-title. Full-set class counts are unknown until test open and are computed once
> by the frozen script. Off-dry reds stated at 6–9 or 14–18 g/l have no F1 evidence and no display candidacy.
> Power line: with test counts ≈ 2.5 × dev (383/35/23, inferred) and B* recalls of 0.60/0.40/0.35, the minimum
> detectable uniform gain at one-sided α 0.0125 and 80% power is 0.074 if P8 is right wherever B* is, and 0.194 if
> errors are independent. The label was chosen after the M0 dev validation and dev-only power simulations, with no P8
> output seen (HANDOFF.md:7 places the pilot after the pre-registration). The v2 card inherits the post-design-peek flag
> (results/TEST_LOG.jsonl line 3, cited by the adversary, not re-read). No F1 label or baseline change is allowed after any P8 output exists, the 20-wine
> pilot included. The P8 prompt asks for the Part B term, never names Alko, and its hash is recorded.

## Why

- The law is unique given (sugar, TA) [cited legislation.gov.uk/eur/2019/33/annex/III/adopted, per researcher 2]. WFC
  has no TA [cited brief; arXiv 2603.12117 lists no TA attribute]. So the truth is set-identified. The only honest
  labels are the identified class, or a real instrument for acidity where the set has two classes.
- The closed-form admissible set matches a brute-force run of the literal rule. The grid was stated 0–60 g/l, both
  roundings, floor 3.5 and 0, TA in 0.05 steps: 0 mismatches [measured: python3.11 heredoc, `adm()` vs `term()`].
- Alko's band lies inside the set on 101/104 white+rosé [measured on the rebuilt joint; matches researchers 1 and 2]. On
  scored classes including reds it is 104/107. Researcher 1's 103/107 counts the 30 g/l red "sweet" as a 4-band miss
  [inferred].
- Strict is outside the legal set on 12/189 dev still rows, and contradicts "Trocken" on 3 titles at 5–7 g/l
  [cited researchers 2 and 3]. Under strict, L1 earns its medium-dry hits from Riesling and Rondinella cells inside the
  4–9 g/l window [cited researcher 3]. That is label noise being learned, not skill.
- Alko resolves only 15 white+rosé dev rows (6–9 and 16 g/l). Those split into 10 dry and 5 medium dry [measured]. The
  dependence on Alko's unverified mechanism is small and named. The sugar-identified-only descriptive bounds it.
- Rebuilt white+rosé classes are 89/9/6 [measured]. Including researcher 2's reds (64/5/3, 13 reds excluded) gives a dev
  total of 153/14/9 [cited researcher 2].
- Strict vs Alko scored agreement is 84/107 = 0.785; 83/107 = 0.776 is the 4-band figure [cited
  results/m0/wfc_label_validation.v1.json]. Any ADR text must use 0.785 for scored classes.

## Rejected alternatives

- **(2) Strict as primary.** It scores correct legal answers as wrong, and it rewards a sugar-only reader over a reader
  of the law [cited researcher 2's rank-reversal simulation]. It has the most power (MDE 0.044/0.148 [measured,
  analytic]), but that power measures the wrong construct. It is kept as a descriptive, for continuity.
- **(1) Alko band, white+rosé only.** It drops all 85 dev reds and leaves 4 dev sweet+ rows. It scores the EU-impossible
  19 and 20 g/l "medium dry" rows as medium dry. Its MDE is 0.133/0.266 [measured, analytic]. The hybrid dominates it.
- **(3) Set-valued scoring.** A constant beats 1/3 (constant "medium dry" 0.600, constant "dry" 0.624) [cited
  researchers 2 and 3; LAB-PROGRAM.md:186 forbids that]. Its worst-case bound has roughly zero power [cited researcher 2].
- **(4a) Lenient, "driest legal reading".** It asserts the acidity clause always holds. It overwrites Alko's 4
  medium-dry calls at 8–9 g/l, the only acidity evidence there is. It agrees with Alko on 97/104 white+rosé rows,
  against 101 for the hybrid's set [measured].
- **(4b) Binary at an identified boundary.** It throws away the sweet+ class that P8 and ADR 0163 emit, and so changes
  the decision being audited.
- **(4c) Ordinal g/l regression.** P8 emits enums, not g/l [cited ADR 0163 line 1242]. This would change P8's contract.
- **(4d) Sugar-identified only as primary.** It is clean and free of Alko, but discards the acidity evidence and leaves
  ~4 white+rosé medium-dry dev rows [measured]. It is kept as the robustness descriptive.
- **(5) Exact Part B from Alko's price-list acidity (HapotGl).** It is the best construct, but needs a download
  (permission), a terms-of-use check and a vintage match, and its coverage is unknown. It is a separate fork. If it is
  approved before the SHA, it runs as a dev-only check of Alko's window calls. Moving the primary to it needs a new
  ruling before the SHA.

## Attack ledger

| Attack | Resolution |
|---|---|
| Alko's band may be a house sugar cut, not Part B | Partly accepted. The best two-cut rule (dry ≤7, MD ≤24) fits 100/104 and Part B with any single TA fits 97/104 [measured]. But a sugar cut cannot produce the 3/3 split at 9 g/l. Alko now decides only the 15 window rows; the identified-only Δ and the competing-fit table go in the v2 report; option 5 is the verifier |
| Memorisation through Alko's published word | Accepted as a caveat probe (above). Excluding F1 from GO is rejected: a context-free word probe cannot tell memorising Alko from knowing the wine, and §10.5 treats memorisation as a caveat. A GO-blocking rule would have to apply to F1–F4 together, so it is an open item for the program |
| Title terms make a win a regex win | Accepted: L-title joins B*_F1. F2's titles ("Brut") raise the same issue, which is open for F2 and not ruled here |
| F1 underpowered under any valid label | Accepted. The MDE line is pre-registered. A NO-GO on F1 is the honest price of the right construct |
| Red exclusion depends on the outcome and removes off-dry reds | Accepted and disclosed. Excluded rows get descriptive accuracy under both resolutions |
| B* collapses to a constant | Already handled in the code (balanced rule, baselines.py:9-13, 93-94). The §10.4 text must say so |
| Pre-registration changed after looking at dev | Allowed before test open (LAB-PROGRAM.md:180), but it must be declared (text above). It is a founder fork, not decided |
| Adversary simplification: two descriptives (strict, Alko-only) | Changed. Identified-only replaces Alko-only as the second Δ, because it tests the unverified dependency. Alko-only becomes a count table |
| Manski bounds, extra power sims | Dropped, as the adversary proposed |

## What remains unverified

- Alko's method. I read none of the alko.fi pages: researcher 1 read the sugar article in a browser, while the
  adversary got HTTP 403 from WebFetch.
- Whether the 3.5 g/l TA floor and the Part B terms apply to non-EU wines sold in Finland, and what Commission
  derogations exist [recalled only].
- WFC's rounding convention. Truncation would make stated 5 → {D,MD} and 13 → {MD,S+} [measured, closed form].
- Test and full-set class counts under v2, and the count of dev titles with sweetness terms. Both are unknown, the second
  because the CSV is missing.
- The dev counts for reds (64/5/3, 13 excluded) are researcher 2's. I could not re-measure them.
- The MDE assumes recalls of 0.60/0.40/0.35, uniform gains, independent producers and test ≈ 2.5 × dev [inferred].
- Whether WFC's sugar figure and Alko's band come from the same vintage.

## Code it implies (not applied)

`flavorlab/wfc.py`
- Docstring: replace the "strict limits are used" paragraph with the v2 rule, keeping v1 as descriptive. Cite
  Reg. 1308/2013 Annex VII Part II 1(d).
- Add `TA_FLOOR_GL = 3.5` and `F1_CLASSES = ("dry", "medium dry", "sweet+")`.
- Add `eu_still_admissible(x, ta_floor=3.5, rounding="nearest") -> frozenset[str]`:
  - Bounds: lo, hi = (max(0, x−.5), x+.5) for nearest, (x, x+1) for truncate, and (x, x) when x is not whole.
  - Classes: dry if lo ≤ 9; medium dry if hi > max(4, floor+2) and lo ≤ 18; sweet+ if hi > max(12, floor+10).
- Add `f1_v2(x, alko_dryness) -> (label | None, basis)`, implementing steps 1–4. Alko is mapped through `F1_SCORED`.
  The basis is one of sugar / sugar_override / alko / excluded_unidentified / excluded_alko_outside.
- In `labels()`:
  - Rename the strict scored column `f1` to `f1_v1`, and add `f1` (v2), `f1_basis`, `f1_admissible` (pipe-joined),
    `f1_sugar_only` (steps 1–2) and `alko_acidity` (raw band).
  - **The stratum (line 90) must use `f1_v1`.** Its values are identical, so `freeze()` re-draws the same
    `wfc_producer_v1`. `splits.py:52-55` raises if it does not.

`flavorlab/m0.py`
- `validation()` line 60: use `f1_v1`. Otherwise the v1 report silently changes meaning.
- `run()`:
  - Write the v1 file from `f1_v1`, renamed to `f1`, so its sha256 is unchanged.
  - Add `wfc_eu_term_still_v2` with columns url, sugar_gl, f1_admissible, f1_basis, f1. Its notes give the lineage
    derived:threshold-from sommbench_wfc.sugar + real:expert alko_dryness, plus the TA floor.
  - Give each card its own `validation=` path (it is hard-coded to REPORT today).
- Add `REPORT_V2 = results/m0/wfc_label_validation.v2.json` and `validation_v2(lab, dev)`, computed on dev only. It
  reports:
  - counts by basis × type, and the kept classes;
  - every white/rosé row at 8–10 and 13–20 g/l (title, sugar, Alko band, Alko acidity band, f1, basis);
  - the competing-fit table (admissible set, best single-TA Part B, best two-cut sugar rule);
  - strict vs v2 crosstabs;
  - counts for no-floor, truncation and Alko-kept-on-conflict.
- `baselines()`: default fields become ("f1", "f2", "f3", "f4"), output goes to `baselines_dev.v2.json`, the v1 file is
  left untouched, and `title` is passed for L-title.
- Also implied, outside these two files:
  - an L-title rung in `baselines.py`;
  - tests in `tests/test_m0_contract.py`: brute force of `eu_still_admissible` against the literal rule, `f1_v2` cases
    (5→dry; 10 + Alko dry→MD override; 9 + Alko MD→MD; 9 with no band→excluded; 19 + Alko MD→sweet+), and a check that
    the v1 file and split sha are unchanged.
