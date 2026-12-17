# Independent adversarial review — liking study

Reviewer: separate session, 2026-11-11. Brief: try to break FINDINGS.md. Only this file was written in the
study folder. Scratch scripts live outside it (session scratchpad, not committed):
`.../scratchpad/rev/coffee_repro.py`, `coffee_repro2.py`, `budget_check.py`, `crowd_curve.py`,
`metric_check.py`. None of them imports `likinglab` except `metric_check.py`, which tests `Acc.add` itself.
Every script that read `data/raw/` ran under `python3.11 -I`.

Baseline state when reviewed: `python3.11 -m pytest -q` → `14 passed`; `python3.11 -I likinglab/check_findings.py`
→ `63 of 63 quoted numbers match the results`. Result files are full runs, not `--fast`
(broad reps 20 / n_perm 100, coverage reps 40, dev reps 40 / n_perm 200, structure n_perm 500, combos reps 20).

## Verdicts

| # | Question | Verdict |
|---|---|---|
| 1 | Leakage | **Holds with correction** — no target or post-tasting-preference leak in code; one block is mislabelled as pre-tasting |
| 2 | Metric and bootstrap | **Holds** (arithmetic exact); bootstrap valid for people only |
| 3 | Verdicts under many tests; low power | **Does not hold as written** |
| 4 | Variance budget | **Holds with correction** |
| 5 | Structure-vs-lift and crowd-size curve | **Holds with correction** (correlation robust but circular; the "split check" fails as a gate) |
| 6 | Shapley split | **Holds** (maths); one interpretive sentence false; cuisine split compares different people |
| 7 | Numbers and wording beyond the 63 checks | **Does not hold** — at least 12 sentences are broader than the results |
| 8 | Coffee headline, independent reproduction | **Holds** |

---

### 1. Leakage — holds with correction

**Code paths.** In `protocols.learning_curve` (protocols.py:86–123) the item means `b`, every covariance
(`cov_level`, `cov_cf`, `cov_content`), every ridge mean function and `impute` are fitted on `tr` only; test
deviations `Dte` use the training `b` (protocols.py:94); conditioning uses revealed items `S = pool[:q]` that are
disjoint from targets `T = perm[-m:]` (protocols.py:112–116). Same in `broad.learning_curve_sparse`
(broad.py:120–147): `b`, `pairwise_cov`, `ridge_blocks_sparse` from `tr`; `T` and `S` drawn disjointly from the
person's own rated items. No path from a test person's target score to a prediction was found.

**Post-tasting answers.** `grep -rn "prefer_abc\|prefer_ad\|prefer_overall" likinglab/` → no hits. Positive
control: using `prefer_overall` (answered after tasting) as a "question" in my reproduction gives lift
**+0.243** [+0.230, +0.257] — a leak would look like that; the pipeline's +0.121 does not.

**Coffee column timing**, by the survey's own column order (`coffee_survey.csv` header; readme.md:38–93):
background block `age … caffeine`, ending with *"Lastly, how would you rate your own coffee expertise?"*, then the
four tastings, then `prefer_*`, then `wfh … political_affiliation`.

| Block (broad.py) | Columns answered before the tasting section | Columns answered **after** it |
|---|---|---|
| stated (broad.py:44–47) | roast_level, style, strength, favorite, caffeine, additions | none |
| habits (broad.py:48–56) | expertise, cups, brew, where_drink | **total_spend, most_paid, most_willing, spent_equipment, value_cafe, value_equipment, know_source, taste, wfh, why_drink** |
| demo (broad.py:57–58) | age | gender, education, ethnicity, employment, children, politics |

- The stated block is clean by survey order. Residual risk: the form was one submission filled during a
  livestream, so order is not proof of timing. The `style` question is worded *"Before today's tasting, …"*,
  which suggests the designers expected answers after tasting; `roast_level` has no such qualifier.
  Probe (`coffee_repro2.py`, 4 repeats): **style alone +0.111** [+0.095, +0.126], roast alone +0.083,
  the other four stated questions +0.050, all six +0.117. The timing-safe question carries almost all of it, so
  the headline survives this risk.
- The habits block mixes 10 post-tasting questions into an index the report labels "How often they consume
  the category" and FINDINGS §5 calls "How often they have it" (report.py:51, FINDINGS.md:129). Measured split
  (10 repeats): pre-tasting habits +0.053 [+0.041, +0.066], post-tasting-position questions alone
  +0.037 [+0.026, +0.049]; "Do you like the taste of coffee?" alone −0.003. Not a target leak, but the
  label and the "known before tasting" framing are wrong for this block.
- **Wine** `expected` (coverage.py:63–75): EL1 is per-wine expected liking from the label; SL1 is liking
  after tasting **with the label shown** (report.py:27 says so). Not a leak, but the test measures how far
  an expectation assimilates into informed liking, not ex-ante prediction of blind liking.
- **Bread** `ideal` (core.py:79–88): `extract_cran.R:88` asserts "stated ideal: pre-taste". The package
  documentation (`data/raw/cran/cata/cata/man/bread.Rd`) says nothing about timing; in CATA designs the
  ideal is commonly ticked after the products. Unverified; the result is null (+0.001) so nothing depends on it.
- **Beer** traits/involvement, **multicat** `Consumption_*`, **rtd** Frequency/Brand: not item-specific;
  timing undocumented. RTD `Brand` values include tested product codes (e.g. `P5`) — legitimate pre-taste
  information if asked first, unverifiable.
- **P2 (cold items)** fits `content_params`, `b_A` and the conditional on *all* people, including those being
  scored (protocols.py:139–160). Target items are excluded, so no target leak, but FINDINGS.md:55
  ("The people being predicted are never in the data the method learned from") is false for P2.

### 2. Metric — holds

- `metric_check.py`: `Acc.add` against a brute-force per-person loop on 300 random cases with coarse scales
  (heavy ties in both prediction and actual) and 15% missing actual scores → **max abs difference 0.0** for
  concordant pairs, comparable pairs, top-pick gain and best gain. Ties in the actual are excluded, ties in the
  prediction score ½, missing actuals drop the pair.
- Edge: a NaN *prediction* is silently counted as a wrong pair (protocols.py:41; core.py:237). No NaN
  prediction occurs in the current runs (rtd first-sip matrix: 0 rows with NaN), but nothing guards it.
- Bootstrap (protocols.py:54–72): per-person sums are accumulated across all reps before resampling
  (`metric_check.py` shows rows summing over reps), so people are the resampled clusters — valid for
  person-sampling error, and the lift CI is correctly paired. It does **not** cover (a) refit/target-draw
  variance — visible in `structure_results` where the 3,744-person crowd-size run (2 reps) reports
  0.569 / 0.700 against the main run's 0.559 / 0.680; and (b) item sampling — every CI is conditional on
  the specific 4–27 products, so no CI speaks to "lists of this kind".

### 3. Many tests and low power — does not hold as written

The per-index table alone carries **101** lift tests (SUMMARY-TABLES §2), each judged by a two-sided 95% CI
excluding 0; ~2.5 false "helps" are expected by chance. The full family (every q, content/blend, cf+block
rows, "best question" chosen as the max over blocks, report.py:99) is several hundred. SE taken as
CI width / 3.92, Holm and Benjamini–Hochberg over the 101:

| Claimed verdict (FINDINGS) | Lift [CI] | p | Holm | BH |
|---|---|--:|---|---|
| Beer, traits helps (§5, §9) | +0.016 [+0.001, +0.030] | 0.038 | drop | drop |
| Wine, interest/knowledge worse (§5, §6) | −0.027 [−0.052, −0.003] | 0.031 | drop | drop |
| 4 categories, habit helps — "Only 'how often' helped (+0.013)" (§6) | +0.013 [+0.003, +0.024] | 0.017 | drop | drop |
| Carrots, own tastings worse at q = 2, 4, 8 | −0.006 … −0.018 | 0.016–0.041 | drop | drop |
| Guacamole, one tasting helps | +0.005 [+0.000, +0.010] | 0.044 | drop | drop |
| Iced tea, two tastings (+0.022); chocolate-4, two tastings (+0.030) | | 0.001–0.003 | drop | keep |
| Guacamole, demographics (+0.013) | | 0.004 | drop | keep |
| Fruit-juice blends worse (−0.005) | | 0.003 | drop | keep |
| Coffee (all six rows), 16-products habit+demo and cf@4–11, cuisine involvement and cf | | <0.001 | keep | keep |

"Ratings combined with item features helps in 3 sets, +0.022 to +0.033" (FINDINGS.md:131) is the best of
many q × {content, blend} rows per set; chocolate-6 +0.028 [+0.001, +0.053] and apple +0.026/+0.033 with lower
bounds +0.001/+0.006 do not survive any correction, and the chocolate-6 shuffled null for cf reaches
+0.038 (dev_results `P1_null_cf.null_max`).

"Worse" verdicts are also what the method produces on structureless data: the shuffled-data null mean lift
is **negative** in every dev set (cocktail −0.012, carrot −0.012, bread −0.007, chocolate −0.005, apple −0.004).
Fruit-juice blends' −0.005 sits above its null mean. "Worse" should read "no personal signal; the
estimation costs a little", not a substantive harm.

**Power.** Minimum detectable lift at 80% power, two-sided 5% = 2.80 × SE:

| Set | People | Two own tastings: MDE | Best question: MDE |
|---|--:|--:|--:|
| Spirits | 103 | **0.067** | – |
| Red wine | 251 | **0.042** | 0.050 |
| Beer | 150 | 0.018 | 0.021 |
| Chocolate-6 | 222 | 0.026 | – |
| rtd | 186 | 0.020 | 0.008 |

So the small sets would detect a coffee-sized effect (~0.10) in every case, and FINDINGS.md:261 ("the
crowd-size curve says sets this small would hide a real effect") gets the reasoning backwards: the curve shows
+0.08–0.09 at 40–80 training guests, which these sets would detect. What they cannot exclude is the
chocolate/iced-tea scale of effect (0.02–0.07) in wine and spirits. "Nothing helps on a typical list" is an
honest reading of the *median* (+0.000) and of the absence of any coffee-sized lift; it is not honest as
"the crowd favourite is all there is to know" (FINDINGS.md:33).

### 4. Variance budget — holds with correction

Independent recomputation (`budget_check.py`, own pivots of `datapaper.xlsx`, 1,000 bootstraps over people)
reproduces every share in FINDINGS §4 to the percent:

| Category | Generosity | Popularity | Stable taste | Tasting-to-tasting | Unclipped stable variance |
|---|---|---|---|---|---|
| Chocolate | 30% [25, 36] | 5% [3, 7] | 23% [16, 30] | 42% [35, 49] | +1.15 [+0.76, +1.52] |
| Crisps | 15% [11, 18] | 25% [22, 29] | **0% [0, 6]** | 60% [53, 64] | **−0.14 [−0.66, +0.33]** |
| Guacamole | 12% [7, 16] | 10% [8, 13] | 8% [0, 18] | 69% [61, 78] | +0.49 [−0.12, +1.06] |
| Iced tea | 13% [8, 17] | 12% [10, 15] | 10% [1, 19] | 65% [56, 74] | +0.54 [+0.05, +1.04] |

- The estimators (coverage.py:188–212) are the standard two-way random-effects moments plus half the
  variance of the replicate difference; consistency check: sum of components minus popularity equals the mean
  per-product variance within 1–4% in all four categories. Shares sum to 1 by construction.
- Corrections: (a) crisps' 0% is a negative estimate clipped to zero (coverage.py:200); "no stable personal
  taste at all" (FINDINGS.md:86) should be "none detectable, upper bound ≈6%". (b) Tasting-to-tasting
  variance comes from **one** replicated product per category (CH4, C1, G1, IT3) and is assumed for all four;
  per-product variances differ (crisps 3.2–5.7). (c) The replicate's mean shifts (iced tea +0.72, crisps −0.29)
  show order/context effects inside the session, so the "change" share is occasion + context, not pure noise.
  (d) "42–69%" should carry its range: 35–78% across the bootstrap. (e) Popularity is a fixed-effect spread of
  4 means (÷4), mixed with random-effect components — fine as a description, not a population variance.

### 5. Structure-vs-lift and crowd size — holds with correction

Recomputed from `summary.v1.json` with scipy: 17 sets ρ = +0.598 (p = 0.011); 15 separate sets, two tastings
ρ = +0.668; 15 separate, max tastings ρ = +0.789 (p = 0.0005). Robustness tried: dropping coffee-4 →
+0.59 (p = 0.026); every leave-one-out over the 15 → +0.59 to +0.75, all p < 0.03. Not driven by one set.

But:
- **Circular** (acknowledged in §10.3, understated): the excess first-eigenvalue share of the residual matrix
  (structure.py:28–45) is computed in-sample on all people; the cf lift exploits exactly that residual
  covariance. The correlation shows the two read the same signal, not that the check predicts lift.
- **Not comparable across list sizes**: null share is 0.08 for 27 items, 0.34–0.42 for 4 items; across the
  15 sets excess vs number of items ρ = −0.40. "Beer and the 27 brews score +0.010" equates two numbers on
  different scales (beer p = 0.21, coffee27 p = 0.016).
- **Fails as a gate** (pathway step 2, FINDINGS.md:194): 13 of 17 tasted sets show a "shared direction" at
  p < 0.05, but two own tastings help in only 4 of those 13 (coffee-4, iced tea, chocolate-4, 16 products).
  The pathway sets no threshold, so "if the list shows no shared direction, stop" is not operational.
- FINDINGS.md:95–96 pairs "+0.60 over 17 tasted sets" with "+0.79 when each set uses all the tastings it
  has" — the +0.79 is over **15** sets (report.py:139–142).
- Choice of "separate" sets (report.py:139) is defensible (drops the two pooled multicat views); the four
  per-category multicat sets share the same ~430 people, so the 15 are not independent and the p-values are
  optimistic.

Crowd size (structure.py:48–66): "50 past tasters" is the whole subsample, so training is 40 (5-fold).
Independent re-measure (`crowd_curve.py`: fixed 1,000 test people, every pair, 30 sub-crowds per size):

| Training guests | 40 | 80 | 160 | 320 | 640 | 1,280 | 2,744 |
|---|--:|--:|--:|--:|--:|--:|--:|
| Stated lift | +0.089 | +0.091 | +0.100 | +0.112 | +0.119 | +0.120 | +0.124 |
| SD across sub-crowds | 0.037 | 0.017 | 0.015 | 0.011 | 0.011 | 0.014 | 0.013 |

"+0.08 with 50–100" holds; "+0.10 to +0.13 from 200 upward, with no steady further gain after 400" does not:
the gain keeps rising slowly to ~+0.12, and the pipeline's +0.13 is a single 2-rep subsample whose crowd score
(0.569) is itself 0.01 off the main run. The pipeline's lift SD across sub-crowds is not reported (only the
stated score's SD, 0.07 at n = 50), so its 50-vs-200 contrast had no stated uncertainty.

### 6. Shapley split — holds (maths), with corrections

- Weights `r!(n−r−1)!/n!` over subsets of the other players (combos.py:66–69) are the Shapley weights;
  efficiency verified on the committed results — credits sum exactly to the total lift in all 10 splits
  (coffee-4 +0.1416 = +0.1416). Unit tests cover efficiency and the null player.
- Meaning: it is a valid accounting of *this model's* coalition scores; redundancy is split evenly, so
  habits get +0.019 credit while adding +0.001 when last. Fine if read that way.
- FINDINGS.md:153 "Habits and demographics carry nothing once **either** of those is known" is false for
  tastings: `every_combination` gives own tastings 0.6612 → habits + own tastings 0.6720 (**+0.011**);
  stated 0.6797 → stated + habits 0.6792 (−0.001). True only once the stated preference is known.
- **Cuisine split compares different people** (combos.py:39–43): coalitions without tastings use `pop…@0`
  (everyone with ≥5 rated: 43,031 pairs, crowd 0.6997); coalitions with tastings use `cf…@8` (only people with
  ≥12 rated: 37,517 pairs, crowd on those people 0.7020). ~0.002 of the +0.031 tasting credit is a
  population shift. Fix: key non-tasting coalitions at `q` too (`pop+X` is accumulated at every q,
  protocols.py:117/121 and broad.py:141/145, so dense results are unchanged).
- The "typical list" row of the share table (FINDINGS.md:160, 100% / 0% / 0% / 0%) is **hard-coded**
  (register.py:223–225), not measured; 4 of those 14 sets show a nominal lift.

### 7. Numbers and wording the 63 checks do not cover — does not hold

| FINDINGS line | Problem | Evidence |
|---|---|---|
| 33 "The crowd favourite is all there is to know" | Too strong | §3: nominal lifts in 4 of 14; MDE 0.04–0.07 in wine/spirits |
| 45–46 "All are real consumer ratings. All but the cuisines were tasted" | Candy is item-level online head-to-head votes, not tasted, not per-person ratings | broad.py:151–154 |
| 55 "never in the data the method learned from" | False for P2 | protocols.py:139–160 |
| 56–57 shuffled check → "the lifts reported below are not produced by the method" | Run only for coffee cf@2 (and cf in dev sets); the question blocks are explicitly removed before the null (broad.py:197–199); dev nulls reach +0.038 | broad.py:197; dev_results `P1_null_cf` |
| 86 crisps "no stable personal taste at all" | Clipped negative estimate, upper bound ≈6% | §4 |
| 95–96 "+0.79 when each set uses all the tastings" | Over 15 sets, not 17 | report.py:139–142 |
| 101–102 "no steady further gain after 400" | Gain keeps rising to ~+0.12; +0.13 is noise | §5 |
| 117 Crowd favourite "Helps everywhere" | Spirits [0.476, 0.588] and chocolate-6 [0.501, 0.553] are not distinguishable from 0.5 | SUMMARY-TABLES §1 |
| 123–124, 170, 241 traits +0.016, wine interest −0.027 | Do not survive any multiplicity correction | §3 |
| 129 "How often they have it … at most +0.058" | +0.058 is coffee "habits", which is spend, equipment, expertise, brew method, reasons, wfh — and 10 of its questions come after the tasting | §1 |
| 131 features + ratings "Helps in 3 sets, +0.022 to +0.033" | Best-of-many, lower bounds +0.001/+0.006 | §3 |
| 153 "carry nothing once either … is known" | Habits add +0.011 on top of tastings | §6 |
| 160 typical-list share row | Hard-coded, not measured | register.py:223–225 |
| 174–175 "helped in 5 of 18 … narrow list" | The 5 include coffee-4 (the split list) and cuisine (recalled) | check_findings.py:70 |
| 182 "Only 'how often' helped (+0.013)" across categories | p = 0.017, fails correction | §3 |
| 201–203, 223–224 taster sip 0.749 "above every question-based method"; ham "same item on an earlier visit" 0.789 | Cross-dataset comparison (canned cocktail / ham vs coffee); sip 1 and whole-can satisfaction are the same person rating the same can in one sitting; ham's two tastings differ by an origin-information manipulation and the documentation (`lmerTest/man/ham.Rd`) records no "earlier visit" | coverage.py:99–108; protocols.py:210 |
| 30–31 / 196 "One such question gave about 70% of the gain from six" | True for roast; the `style` question alone gives ~95% (+0.111 of +0.117), and it is the one worded "Before today's tasting" | §1 probe |
| 261 "crowd-size curve says sets this small would hide a real effect" | Backwards; see §3 power | §3 |
| 272–273 "No independent review … was run" | Now superseded by this review | – |

### 8. Coffee headline reproduced independently — holds

`coffee_repro.py` (own code, no `likinglab` import): 5-fold CV over people × 10 repeats, a random target
pair **per person** (uniform over the 6 pairs; the pipeline shares one pair per fold), each model a ridge
regression (λ = 10, own numpy solve) of the pair difference *y_i − y_j* fitted on training people only;
"two tastings" regresses the pair difference on the two revealed scores. 32,741 comparable pairs; 2,000
person bootstraps.

| Model | Mine | Pipeline (rank_two_unseen / combos) |
|---|---|---|
| Crowd favourite | 0.560 | 0.559 |
| Six stated questions | 0.684, lift +0.124 [+0.109, +0.138] | 0.680, +0.121 [+0.108, +0.135] |
| Roast question only | 0.647, +0.087 [+0.072, +0.102] | recount +0.087 (rank-all-four task) |
| Two own tastings | 0.664, +0.105 [+0.091, +0.118] | 0.661, +0.103 [+0.089, +0.116] |
| Stated + two tastings | 0.700, +0.140 [+0.126, +0.154] | 0.700, +0.141 |
| Demographics | 0.588, +0.029 | 0.586, +0.028 |

The model-free roast cross-tab (broad.py:177–186) uses A and D as light, C as dark; the data agree (mean
acidity A 3.64, D 3.86 vs B 2.22, C 2.37; bitterness A 2.14, D 2.16 vs B 3.01, C 3.07). No duplicate
submissions (0 duplicate ids, 0 duplicate rows excluding id).

---

## Required corrections, ranked

**To FINDINGS.md**
1. Replace "the crowd favourite is all there is to know" / "nothing personal helps" (lines 32–33) with the
   measured statement: median lift +0.000; nominal lifts ≤ +0.03 in 4 of 14; wine and spirits cannot exclude
   lifts up to 0.04–0.07. Rewrite §10.2 to say small sets would detect a coffee-sized lift, not hide it.
2. Restrict the shuffled-data sentence (lines 55–57) to what was run (coffee cf@2 and cf in the five dev sets),
   say the question blocks had no null run, and drop the P2 half of "never in the data the method learned from".
3. Add a multiplicity statement and downgrade: beer traits, wine interest "worse", categories habit, carrots
   "worse", features+ratings "helps in 3 sets". State that negative lifts sit at the shuffled-data null.
4. Reword the one-question claim: `style` (pre-tasting worded) gives ~95% of the six-question lift, roast ~70%;
   the pathway's "which single question buys most of it" currently names the weaker one.
5. Rename the coffee habits index (not "how often"), and flag that 10 of its questions were answered after the
   tasting; same for demographics' position (harmless) in §10.1.
6. Fix line 153 ("either" → "the stated preference"); fix +0.79 to "over 15 sets"; fix the crowd-size sentence
   to "+0.09 at 40–80 training guests, +0.10 at ~160, +0.11–0.12 from ~300 upward, still rising slowly".
7. Mark the typical-list share row as an assumption, not a measurement; drop "Helps everywhere" for the crowd
   favourite; crisps "none detectable (≤6%)"; give the 35–78% range for tasting-to-tasting change.
8. Stop comparing the taster sip (0.749) and ham retest (0.789) with coffee question methods; drop "earlier
   visit"; say candy is not tasted; add that the split check is not a usable gate (13 of 17 sets "split",
   lift in 4); replace §10.8 with a pointer to this review.

**To the code**
1. `report.py`/`check_findings.py`: compute and print per-test p-values with Holm/BH; make `verdict` use them.
2. `broad.main`: run `null_gain` for `pop+stated` and `pop+habits` too (do not pop the blocks), and a
   dataset-level null for every set cited as "helps".
3. `combos._key`: use `q` for non-tasting coalitions so cuisine coalitions score the same people.
4. `register.py:223–225`: derive or label the typical-list shares; never hard-code a measured-looking 1.0.
5. `structure.crowd_size`: report training size (0.8 n), lift SD across sub-crowds, ≥8 sub-crowds at every size.
6. `broad.load_coffee`: split habits into pre-tasting and post-tasting blocks; encode missing as its own level.
7. `protocols.Acc.add` / `core.pair_counts`: assert no NaN predictions.
8. `coverage.category_budget`: return the unclipped stable estimate and bootstrap CIs.

## Not checked or not verifiable

- Whether respondents actually answered `roast_level` before tasting, and whether the livestream revealed
  which coffee was which roast before the tasting — not recoverable from the files.
- Timing of beer, multicat, rtd and bread questionnaires — no documentation in `data/raw/`.
- `run_dev` datasets (fruit-juice, chocolate-6, carrot, apple, bread, ham) were not independently re-derived
  from raw; only their result files and nulls were read. P2 cold-item numbers, candy, and `register.py`'s
  literature counts and prior weights were not audited.
- The bootstrap's omission of refit and target-draw variance was quantified only indirectly (crowd-size runs).
