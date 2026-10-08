# Flavor Lab: the synthesized research program (judge's version)

> Evidence copy (2026-10-02): written by the lab's design workflow in session 6051ef and copied here unchanged except for bracketed corrections. Scratchpad paths inside it were session-local and no longer exist. The decision it led to is ADR 0263 (rulings 10-16).

Status: design only, 2026-10-02. It feeds the lab charter ADR and is not itself a decision.
Inputs: P-product-first.md, P-ground-truth-first.md, P-simulation-first.md, six attack
verdicts, phase-0 maps A–H and Z, ADR 0163 on origin/main e25ebf537, plus judge measurements
(listed in §13). Nothing in the repo was changed.

## For the founder (plain words)

**What the lab predicts.** It starts with a wine as a menu actually names it: name, producer and colour, sometimes region or grape. From that it predicts the wine's style: how sweet, how acidic, how full-bodied, and later tannin and aroma families. It also predicts which wines are closest in style, so a substitute can be suggested. Beer and whisky come next, then the basic tastes of a food. Pairing at dish level waits until Mudavym knows its dishes (A15).

**How.** Every prediction is checked against real labels from outside sources, never against our own LLM output:
- first, the Finnish monopoly Alko's stated sugar plus its sweetness, acidity and body bands;
- later, the Nordic monopolies' taste clocks, a human wine-similarity study, a beer panel and a Dutch food panel.

Each check is scored against simple baselines (colour only, grape lookup) on frozen splits that are opened once.

**What Mudavym gets.**
1. Within days, ADR 0163's planned wine-trait inference (P8) gets its first real accuracy number per field, with a yes or no on whether each field can ever honestly show as "estimated".
2. Within days, a measured false-alarm rate for the live "print this pairing on the menu insert" rule. That rule fires on noise today.
3. Later, if each piece earns it: a substitute ranker (one of the three inputs OD-164 lacks), beer and whisky lookups, and food taste estimates with error bars for internal use.

No real house stocks wine yet. Nothing reaches a page without ADR 0163's human checks.

---

## 0. Verdict: backbone and grafts

The backbone is **ground-truth-first**. It is the only program whose validity survived. Its product fatal was that M1 audited zero production rows with a model nobody will run. This program fixes that by re-aiming M1 at ADR 0163's P8 inference and by naming exactly what M1 measures. Grafts:

| From | Kept | Why it survived |
|---|---|---|
| product-first | Decision anchoring (D-map); pre-registered stop rules where "the identity rule wins" is a first-class result; a dataset card per dataset; an `evaluate()` origin guard proven by a mutation test; M1b basket-gate null | Both reviewers named these as the parts worth keeping |
| simulation-first | The mandatory shortcut and popularity rows ("never report a pairing score without them"); U5 null-basket FDR test, moved into M1; simulation confined to instrument tests | Both reviewers named these; they are the only sim uses with a known true null |
| ground-truth-first | Real-label inventory; WFC as a frozen external holdout; the loader guard; a one-open test log; the FWP shortcut finding; Schreurs beer panel; per-split licence manifests | Validity verdict: survives |

Not taken, with reasons in §12:
- product-first's substitution-first M1, which was predetermined by a missing price column;
- simulation-first's simulator-led order, whose pairing reality check cannot validate anything and which inverts the founder's order;
- every use of SommBench FWP as a pairing yardstick.

---

## 1. Targets

### 1.1 Decision → target map (what is real today)

| # | Mudavym decision | Consumer today | Target | Honest status |
|---|---|---|---|---|
| D-A | Which descriptive fields ADR 0163 P8 may publish as "estimated", and how coarse | ADR 0163 (Proposed), before its own 200-wine P8 pilot | **T-W0** | Real decision, open now. This is M1's customer |
| D-B | Whether the live basket-lift gate (`insight-generator.service.ts:1326-1331` → `pairing_promotion`, `recommendations.service.ts:602`) can be trusted | Live rule | **I-1** | Real decision, open now. Routed as an OD candidate; the lab changes no product code |
| D-C | Substitute when a wine is out, short-shipped or above market (OD-164) | None. OD-164 is a FUTURE idea, "No UI slot is reserved" | **T-W2** | The result is a research note on 1 of OD-164's 3 inputs (neighbour set). Sell-through and market price stay missing |
| D-D | Idle stock: "adjacent wines" | Only `revenue_concentration` (`recommendations.service.ts:539`) needs similarity. `dead_stock_capital` already names wines, `weekday_gap` needs no taste, `weekly_demand_slide` is pairing | T-W2 (same ranker) | Secondary; no separate work |
| D-E | List additions (fit, cannibalisation) | None | none | Needs sell-through from a real house. Not a target |
| D-F | Dish-wine pairing | None. A15 defers dish identity | T-P1 (category level only) | Research only, conditional (§3.5) |
| D-G | Studio review of inferred cells (the enabler) | `/studio/queue`, which admits developer and review_admin only (App.tsx:253-256) | none (sampling design only) | The lab designs the blind gold slice; it does not supply gold |

Up-front fact: no real house stocks a wine (WIF:61). 161 of the 173 stocked wines sit in Sim houses. Every lab gain lands on ADR 0163 and on research evidence, not on a live customer page.

### 1.2 Target definitions

- **T-W0: P8 inference audit (wine, M1).**
  - Score ADR 0163 P8 as written: enum outputs (WSET SAT levels; EU 2019/33 sweetness bands), 1 Opus 5 + 2 Sonnet 5, emit at ≥2 of 3, else coarsen or omit.
  - Inputs are identity only, at decision-time missingness. Fields: still-wine sweetness band, sparkling dosage, acidity (non-red), body.
  - The result is evidence for the 0163 lock. It is not G6 gold and not a display licence.
- **T-W1: lab trait model (wine, M2).**
  - A non-LLM ladder predicting the same enums. Where real labels exist (Nordic clocks), it adds tannin, red acidity and fullness.
  - The candidate product path is a lookup or model emitting 0163 cells. That needs a 0163 amendment for its provenance kind, because `rule_inferred`'s loader is Stage 2.
- **T-W2: within-type style similarity (wine, M3).** Rank same-type wines in house-sized pools (~20 candidates) by style closeness, for D-C/D-D.
- **T-D1: beer traits (M4).** Predict panel attributes from style, ABV and brewery on Schreurs 2024 (and monopoly beer clocks, if accessible).
- **T-D2: whisky (M4).** Wishart distillery lookup, non-gating.
- **T-F1: food basic tastes (M5).** SVT panel sweet/sour/bitter/umami/salt/fat from composition (FNDDS/NEVO), with conformal intervals. Internal only.
- **T-P1: category pairing (M6, conditional).** Wine → food-category suitability on monopoly food symbols, only if their assigner is verified as human.
- **I-1: basket-gate null calibration (instrument, M1).** False-positive rate of the live gate on taste-blind baskets.
- **I-2: harness planted-effect tests (instrument, M0).** Pipeline correctness only.

### 1.3 Not worth predicting now (and why)

| Item | Why not |
|---|---|
| Wine quality, points, "equal quality" | Critic scores are attributive and never inferred (ADR 0163). Quality equivalence is fork F6 |
| Tasting notes, ABV, prices, blend % | Attributive under ADR 0163; never inferred |
| Dish-level pairing scores | No dish identity (A15). The one open expert set (FWP) cannot measure pairing (§2.3) |
| Sell-through, list-fit | Simulation-only data (Z §2); needs a real house |
| Vintage substitution (T-W2v) | The program's own analysis expected a constant; no reference noise level exists |
| Coffee, cocktails, sake | No home on main; `cocktail_ingredients` has 0 rows; POST /cocktails returns 500 (Z C6) |
| Rakı | The deployment's main non-wine drink, but no real labelled source was found. Recorded as a gap, not a target |
| Notes→vector from WE critic text as the product model | NC-SA plus all-rights-reserved upstream; ADR 0163 rejects WE; MNAR labels (§12 R12) |
| `heat_spice` / alcohol warmth from stated ABV | A deterministic transform of a stated cell, not a prediction. Never scored as one |

---

## 2. Ground truth per target

### 2.1 One vocabulary for datasets; ADR 0163's vocabulary for product cells

**Dataset origin** (on every card):
- `real:stated` (a producer or retailer published value, e.g. sugar g/l);
- `real:expert` (retailer or critic band);
- `real:panel` (trained sensory panel);
- `real:perception` (lay similarity task);
- `real:consumer` (ratings);
- `derived:<method>-from:<parent>` (needs a validation report before it can be a test label);
- `synthetic:sim` (generator version + seed);
- `synthetic:llm` (model id + prompt hash + run id).

**Licence class:** `open`, `share_alike`, `non_commercial`, `no_derivatives`, `tos_limited`, `unknown`, `internal`.

`product_eligible` is computed from lineage: true only if every training parent is `open` or `share_alike` (obligations met), unless fork F2 rules otherwise. Evaluation use of any class is allowed (founder ruling 2), always tagged.

Product cells keep ADR 0163's vocabulary: stated / sourced / recalled / inferred / rule_inferred / legacy_unattributed. The lab proposes **no** second provenance vocabulary (product-first P-4 rejected, §12). The lab's dataset tags describe datasets only.

### 2.2 Inventory

| ID | Dataset | Origin | Licence (tag) | n | Role | Status |
|---|---|---|---|---|---|---|
| GT-W1 | SommBench WFC (all 1,000 URLs on alko.fi) | sugar g/l `real:stated` via programmatic parse; dryness, acidity and body `real:expert` via parse | CC BY-NC 4.0 (`non_commercial`); Alko upstream terms unverified | 1,000 | **M1 holdout, eval only** | In scratch probe; judge-measured |
| GT-W2 | Vinmonopolet taste clocks | `real:expert` (panel for core range, importer-set otherwise; a flag is needed) | unverified (F4) | unverified | T-W1 train/test, T-W2 secondary | Access unverified |
| GT-W3 | Systembolaget clocks + food symbols | `real:expert`, assigner unverified | unverified; third-party mirror of an undocumented API | unverified | T-W1, T-P1 | Access unverified |
| GT-W4 | WineSensed napping | `real:perception` (256 lay Danish tasters, 108 wines, 5 per session) | CC BY-NC-ND + Vivino ToS §6 (`no_derivatives`, `tos_limited`) | ~1k co-presented pairs | T-W2 eval only, within-type | Fork F3 |
| GT-W5 | Zenodo 1213610 | `real:panel`, 16 reds, 33 descriptors | verify | 16 | Illustration, non-gating | |
| GT-W6 | UCI Wine Quality | `real:panel` quality + `real:stated` chemistry | CC BY 4.0 (`open`) | 6,497 | Harness smoke test, non-blocking | Downloaded to scratch |
| GT-W7 | Wine Enthusiast 130k | `real:expert` critic notes + points | CC BY-NC-SA (Kaggle), upstream all-rights-reserved | 130k | Not scheduled (§12 R12) | |
| GT-W8 | X-Wines | ratings `real:consumer`; Body/Acidity platform labels of unknown origin | CC0 (`open`), upstream unnamed and Vivino-shaped | 100k wines / 21M ratings | T-W2 secondary, non-gating, price-uncontrolled; Body/Acidity never truth | |
| GT-L1 | Menu corpus, 27 real US lists [correction 2026-10-02: 26 lists; the 27th file in the directory is manifest.json — results/m0/menu_fillrates.v1.json] (`datasets/menu_corpus/extracted`) | `real:stated` (printed list lines) | internal (scraped menus; terms per source) | 4,822 entries | Decision-time missingness; list-population join slice | Judge-measured |
| GT-D1 | Schreurs 2024 beer | `real:panel` | CC BY 4.0 (`open`) | 250 | T-D1 | |
| GT-D2 | Whisky Classified (Wishart) | `real:expert` | verify | 86 | Lookup, non-gating (<100) | |
| GT-F1 | SVT Dutch taste DB | `real:panel` (0–100) | CC BY-SA (`share_alike`) | 627 | T-F1 | Touched in design |
| GT-F2 | USDA FNDDS / FDC; NEVO | `real:stated` composition | public domain / CC0; NEVO verify | | T-F1 features (ADR 0048 BOM) | |
| GT-P1 | SommBench FWP | `real:expert` (1 sommelier) | CC BY-NC | 1,000 | **Not a yardstick.** Published shortcut finding only | Touched in design |
| SIM-1 | Tuzlu Rüzgar gen.py, `service.py` | `synthetic:sim`, taste-blind | internal | 5,579 checks / 92 days | I-1 null only | Hash and copy from the ephemeral scratch first |
| LLM-1 | Repo `datasets/menu_corpus/enriched/enriched.json` | `synthetic:llm` | internal | 4,499 entries | Incumbent contender only; never truth | |

### 2.3 Not ground truth, ever (features or findings at most, always tagged)

- **Every Mudavym wine profile** (Haiku backfill, template, in-session Opus) and anything an LLM wrote.
- **Simulator output.**
- **X-Wines Body/Acidity**, until its upstream is known. If it is Vivino, it is word-frequency output from reviews.
- **WineDataset.csv style buckets** (licence unknown, possibly templated).
- **Sakenowa axes** (text-mining output).
- **BeerAdvocate/RateBeer aspects.** They are quality ratings, not intensities; the host also asked for removal.
- **The 3 Studio approvals.** They are identity facts, not taste (Z §2). The taste gold set today is **0**.
- **FWP labels as pairing truth.** Every one of the 482 recipes carries a single label (209 yes, 273 no, 0 mixed); 459 of 461 wines do too.
- **Monopoly food symbols**, until their assigner is verified as human.

### 2.4 Pre-touch declaration (goes into the M1 pre-registration verbatim)

WFC, FWP and SVT were opened and measured during design, before any split existed:
- designers and attackers fitted classifiers on all of FWP and computed baselines on all of SVT;
- the judge computed WFC type×label crosstabs and EU-band class counts on all 1,000 rows (no model).

Consequences:
- Every later number on these sets carries a `post-design-peek` flag.
- Splits are drawn by seed before any model runs.
- The M1 mapping tables (§10.4) were written by someone who has seen the label marginals; that is declared.
- FWP is retired, so it gets no further opens.

---

## 3. Method

### 3.1 The evaluation contract (`research/flavor-lab/`, lab branch)

1. **Cards.** Every dataset has a card: origin, generator, source URL, version hash, licence class, ToS note, seed, parents, and a validation report if derived. `check-registry` fails on a missing parent or on laundering (a synthetic parent under a real or derived claim).

2. **Guard (scope defined; fixes SV-S5).** `evaluate()` refuses a test **label** set whose lineage contains `synthetic:*` or `llm`, or a `derived:*` set without a validation report.
   - Test **features** of any origin are allowed but must be declared in the run record. A run that uses an LLM-derived feature is reported as "LLM-assisted".
   - `--instrument-test` permits synthetic sets only for I-1/I-2, and writes to a separate results table rendered under "Instrument tests (synthetic)".
   - A mutation test deletes the guard, and the suite must then fail.

3. **Splits.** Seeded, frozen and hashed before any model runs. Grouped by producer, stratified by type × label. A test-touch log allows **one open per target**.
   - An opened test partition is marked `consumed`.
   - A later milestone needs a fresh holdout, or must print "reused test, adaptive" beside the number.

4. **Pre-registration.** The hypothesis, primary metric, baseline, decision number and mapping tables are committed before the test opens. The commit SHA goes into EXPERIMENTS.md and onto the artifact.

5. **Selection and multiplicity.**
   - Rungs, thresholds and mappings are chosen on dev or calib only. The test confirms once.
   - Each decision has **one primary metric**. Fields inside one decision form a family under **Holm** (α = 0.05).
   - Everything else is descriptive, with no "pass" badges.
   - "Win" always means a Holm-adjusted one-sided interval that excludes 0. When a gain is above the margin but the CI includes 0, the result is "not shown"; keep the simpler rung.

6. **Metrics.**
   - No within-±1-band metric anywhere, because a constant passes it: on WFC a constant is within ±1 for 1.00 of body, 0.99 of acidity and 0.915 of dryness.
   - Exact accuracy uses a Wilson interval. Balanced accuracy and macro-F1 use a **cluster bootstrap** by producer, never Wilson.
   - Skill = paired cluster-bootstrap difference against the best dev-selected baseline.
   - Spearman is reported within type only.
   - ECE is reported with a bootstrap CI and never as a point gate.
   - Wilson sample thresholds are computed exactly, not rounded. For example, 246 at 85% gives LB 0.7996, which is a fail.

7. **Floors are relative.** An absolute floor (ADR 0163's inferred floor of 0.80) is reported only together with skill > 0 over the baseline **on the same cells**. Among WFC's 714 labelled non-red, non-dessert wines, a constant "dry" scores 0.888, so it clears a bare 0.80 Wilson floor.

8. **Calibration** uses three disjoint parts: train, calib (fit isotonic or conformal) and test (score). Nothing is calibrated and scored on the same rows.

9. **Cross-fitting.** Any predicted trait fed into another target (similarity, pairing) is produced out-of-fold. Test items never get in-sample traits.

10. **No database client.** The lab reads repo files and public data only, and makes no production queries.

11. **The ≥100 rule, applied consistently.** A gate needs ≥100 independent units (wines, producers or foods). Smaller sets are reported as non-gating: Wishart 86, Zenodo 16, SVT dishes 70, and any WineSensed within-type subset below 100 wines.

### 3.2 The model ladder (every trait target)

| Rung | Model | Fitted on |
|---|---|---|
| L0 | Overall majority | dev/train |
| L0t | Majority within type | dev/train |
| L1 | Grape × type (× country) lookup, empirical-Bayes shrinkage to type | dev/train (in M1: WFC dev only, stated) |
| L2 | Ordinal logistic / ridge on identity features (type, country, region, grape, vintage age; ABV only where the input contract has it) | train |
| L3 | sklearn HistGradientBoosting (LightGBM unusable locally: libomp missing) | train |
| L4 | None. The MiniLM embeddings are retired by ADR 0163 P12 | |
| L5a | **ADR 0163 P8 ensemble** (primary LLM contender) | none (prompted) |
| L5b | Legacy `scripts/enrich_wines.py` prompt re-run (named "legacy prompt re-run, not production rows") | none |

A rung is promoted only if it beats the rung below on dev. Pre-registered stop rules (§5) make "ship the lookup" and "ship the identity rule plus a tested tie-break" first-class results.

### 3.3 The decision-time input contract (fixes PP-S3, GP-S3, SP-S2)

**Measured** (judge re-measured on origin/main), menu corpus, 27 real lists [correction 2026-10-02: 26 lists; 4,822 entries is right — results/m0/menu_fillrates.v1.json], 4,822 entries:

| Field | Fill rate |
|---|---|
| producer | 99.0% |
| region | 80.1% |
| vintage | 66.1% |
| grape | 25.4% |
| ABV | 0.4% |

Meyhouse (attacker-measured): grape is structured on 12–28 of ~190–209 bottles. Grape and region mostly sit in section headers. Production stated ABV and market price have 0 rows.

**Three input conditions** for every wine evaluation:

| Condition | Inputs |
|---|---|
| C-full | All dataset fields |
| **C-menu (primary)** | Title and type kept; country+region kept on 80% of rows; grape kept on 25%; ABV dropped |
| C-title | Title + type |

C-menu uses one seeded mask shared by all contenders.

**Rules on inputs:**
- Lab models may not use menu-section co-membership as a feature when the labels come from the same menu. This extends the leak guard to lab rankers.
- **Price** appears only within one dataset's own scale. There is no cross-scale mapping (monopoly retail, list price, wholesale). The product's price band, if ever used, is the house's own list price.
- WFC has no price column, so M1 uses no price.

**Population gates:**
- **Per-grape coverage.** An estimate is not recommended for display for a grape with fewer than 10 labelled test SKUs. WFC has 0 Turkish wines, so Öküzgözü, Boğazkere, Kalecik Karası, Narince and Emir are flagged *uncovered*.
- Wines older than the oldest test vintage, such as "library wines, 10 years or older", are flagged out-of-distribution.
- ADR 0130: generic "House Red/White" lines get null and are excluded from every evaluation.

### 3.4 The shared flavor space

`space.py` v1.0.0 stays the lab's internal interchange. Every product hand-off goes to ADR 0163's enums through a mapping registered before the test opens. Sugar in g/l stays internal; only the band could ever display.

Proposed changes go to PROPOSALS.md (fork F8) and are not decided here:
- split bitterness from astringency;
- split alcohol warmth from chilli pungency;
- null-not-zero for wine fat, salt and umami;
- five aroma families the adapter showed missing (orchard, autolytic, dried fruit/honey, nutty/oxidative, dairy).

An adopted change is judged on one pre-registered dev metric, never on a test set.

### 3.5 Per-target method notes

**T-W2 similarity** (fixes PV-F3, PP-F1, PV-S1/S2/S3, PP-S8/S9, GV-S8, GP-S9, SV-S14).

R1 becomes a **tiered score**, not a set filter. Weights are fixed now: same type +1, same country +1, same region +1, same grape +1, plus +1 for the same price band where a single-scale price exists.

The rankers:

| Ranker | Basis |
|---|---|
| R0 | Random |
| R1 | Tiered identity score |
| R2 | L1-trait distance |
| R3 | Lab-trait distance |
| R5 | P8-trait distance |

Rankers are parameter-free given the cross-fitted traits, so no similarity dev set is needed.

Yardsticks:
- **(a) WineSensed, within-type co-presented pairs only.** Mantel permutation test between ranker distance and napping distance, with a node-level (wine) bootstrap CI; no Fisher-z. A noise ceiling comes from split-half participants if per-participant data allow; otherwise magnitudes are labelled uninterpretable. This is the **only gate**, and it is subject to F3 and the ≥100 rule.
- **(b) House-sized pools.** Sample ~20 same-type candidates from held-out monopoly-clock wines and score NDCG@3 against clock distance. This is declared *not independent* of T-W1 and is secondary.
- **(c) X-Wines.** Stratified type × country × ABV, user-mean-centred co-liking, restricted to test users with ≥3 ratings on test wines. Pair coverage is reported. It is **price-uncontrolled and non-gating**.

Decision rule:
- Recommend "R1 + R_k tie-break" only if R_k beats a **random tie-break inside R1's ties** on (a).
- Otherwise recommend R1 alone.
- The minimum detectable Mantel r is computed on a seeded half before the test. If the MDE exceeds a plausible effect, the result reads "underpowered", never "no gain".
- The note says it settles **1 of OD-164's 3 inputs**.

**T-D1 beer.** Predict Schreurs panel attributes from style, ABV and brewery against a style-mean baseline. Schreurs reports panel attributes poorly predicted even from 226 chemical measures (R² about 0.22), so expect weak skill. The drink-table rule (style, ABV and IBU are never model-written; beer style is filled on 0 of 57 rows) means T-D1 is research only.

**T-D2 whisky.** A Wishart lookup only, non-gating at n = 86:
- "peated" is never used as a feature, because it is the label;
- L&L and Wishart share Michael Jackson's notes, so their agreement is no ceiling.

**T-F1 food** is a bounded study, internal only.
- Composition features come from FNDDS/NEVO per ADR 0048. RecipeNLG and Recipe1M+ are never used.
- The **F0 baseline is defined per split.** Random grouped-by-NEVO-code 5-fold uses the training-fold food-group mean. Leave-one-food-group-out uses the global mean plus a composition ridge, stated in advance. SVT has 23 group values, not 13.
- Per-taste MAE is reported with MAE/SD, because bitter is skewed (median 1).
- Conformal intervals use their own calibration split. Coverage is measured once on test, with **no widening afterwards**.
- Tagkopoulos dishes are excluded from training.
- Every estimate carries its interval. Where no calibrated interval exists, no estimate is produced, which satisfies the "every food estimate carries confidence" rule without a null-confidence value.
- SVT descriptions are Dutch supermarket text, not POS dish names, so this is "composition → taste" research with no deployable claim.

**T-P1 pairing** runs only if monopoly food symbols are accessible **and** a human assigns them. If they derive from style or clocks, T-P1 would learn a rule and is dropped. Traits are cross-fitted. The type-only baseline (AUROC about 0.75–0.85, estimated) is mandatory, as are shortcut and popularity rows. Direction rules (acid ≥ dish, and so on) remain **unit tests in code**, never evidence.

---

## 4. Simulation: exact role

**Allowed (instrument tests only, never a taste claim):**

1. **I-1, basket-gate null calibration.**
   - In Tuzlu and `service.py` food and wine are drawn independently, so every emitted pairing is a known false positive.
   - The gate is re-implemented exactly, with a parity test against the TS logic on a fixture.
   - The run is ≥1,000 seeded re-deals, which gives a CI and avoids relying on one realised feed (fixes PV-S11).
   - It also checks whether the gate's p-value is valid under the null before any BH variant is proposed.
2. **I-2, harness planted effects.**
   - Plant an effect in a synthetic table, fit the generator's **own** model family, and check recovery per parameter. Joint coverage is not claimed.
   - Check that the guard refuses the table as a test set.
   - The only claim is pipeline correctness (fixes SV-S3).
3. **Power planning.** Analytic first; simulation only for clustered MDEs. Simulation may print an "underpowered" warning but **never sets a real-data gate or volume** (fixes PV-S11, M8→M9).

**Forbidden:**
- synthetic taste or pairing labels;
- simulation pretraining (U6);
- copula sim-v1;
- PU-selection simulators;
- a realism discriminator;
- a "sim-to-real gap" metric;
- φ-drift claims;
- any synthetic number in a "real" table.

**Mechanisms:**
- the guard (§3.1.2);
- a separate table;
- generator version and seed on the card;
- Tuzlu seed files hashed and copied out of another session's ephemeral `/private/tmp` into `data/raw/` with a card before use.

---

## 5. Expected results and stop rules (pre-registered)

| Target | Expectation (estimate unless cited) | Stop / change-course rule |
|---|---|---|
| T-W0 | Literature: frontier LLMs score 0.63–0.64 on SommBench WFC, averaged over 9 fields including type and country (exact + MAPE). That is not a per-field prior. Estimate: still sweetness band and sparkling dosage show skill (title cues such as "Brut" and "Riesling"); acidity weak; body moderate for reds | A field with no skill under C-menu → recommend to 0163 that the field not publish from P8 (coarsen or use a lookup). NO-GO (§10.6) → M2 re-plans toward lookups |
| I-1 | Very likely to fire on noise: top 3 of many pairs at p < 0.1, uncorrected. The analytic expectation is that it fires most runs | P(≥1 emission per run | null) with Wilson LB > 0.05 → file an OD candidate with the rate and candidate fixes (BH, minimum support, hold-out confirmation). The fix is the founder's |
| T-W1 | L1 lookup close to L3 on identity-only inputs | L3 not above L1 by a Holm-significant margin on fresh holdout → ship lookup as the candidate. Lab ladder not above P8 → no lab model proposed |
| T-W2 | Mantel r small (estimate 0.1–0.3 within type) | R1 tiered not above R0 on (a) → yardstick uninformative, T-W2 stops, "substitution needs owned labels". Tie-break not above random-in-ties → R1 alone |
| T-D1 | Style mean hard to beat (Schreurs) | Model not above style mean → style lookup, research only |
| T-F1 | F0 already strong (SVT group-mean MAE about 3.6–8.6 by taste, random folds) | Composition model not ≥10% below F0 MAE on the pre-registered split → food stops |
| T-P1 | Type-only AUROC 0.75–0.85; lift +0.02–0.08 | Lift CI includes 0 → no pairing output |

---

## 6. What Mudavym gets

**After M1 (days):**
- (a) A per-field table for ADR 0163: P8 skill over colour/grape baselines on menu-like inputs, exact accuracy on emitted cells against the 0.80 inferred floor, and coverage. It is scoped "P8 as implemented by the lab, on Alko wines, possibly memorised".
- (b) The measured false-alarm rate of the live pairing promotion, as an OD candidate.
- (c) A published finding that SommBench FWP cannot measure pairing, with its shortcut rows.
- (d) The lab harness: cards, guard, frozen splits, test log.

**Later, if earned:**
- T-W1 lookup or model as a candidate `inferred` path. This needs a 0163 amendment for its provenance kind (cells carry model_id, prompt_hash and run_id).
- The T-W2 research note (1 of 3 OD-164 inputs).
- Beer and whisky research.
- An internal food taste estimator with intervals.

**One display rule for every surface:**
- It covers BottleLeaf, substitution reasons, /recommendations and /ask.
- A taste value or reason shows only after ADR 0163 is locked and the field clears **G6** (pre-publication pilot audit on gold) and, for a real house, **G7**.
- Lab metrics are evidence, never a display licence (fixes PP-S5, GP-S2).
- Lab scores are not readings under ADR 0145. /ask is untouched.

**Still impossible (stated on the artifact):**
- dish-level pairing;
- sell-through;
- list-fit;
- quality equivalence;
- any accuracy claim about a real house's wines.

**Routed to the product, not changed by the lab:** "adjacent wines", "flight" and "pairing prompt" advice is computed by nothing today. ADR 0020 may require removing it now, filed as an OD candidate.

---

## 7. Sequence and gates (one session; critical path founder-gated after M1)

| M | When | Work | Gate (real data only) | Waits on |
|---|---|---|---|---|
| M0 | Days 1–2 | Cards (WFC, FWP, SVT, UCI, SIM-1 hashed copies, LLM-1); guard + mutation test; split freezer; test log; pre-registration template with SHA; WFC splits frozen by seed; I-2 planted tests; UCI dedup smoke test (non-blocking, compared with its own CV distribution: RF MAD SD 0.036 across seeds) | Guard refuses a planted synthetic test set; deleting the guard fails the suite | none |
| M1 | Days 2–6 | §10: T-W0 P8 audit, I-1 basket null, FWP finding write-up; private artifact v1 | §10.6 number | F7 (run path / credits) |
| — | After M1 | **Re-plan checkpoint.** Nothing past M3 is scheduled until then (fixes PP-S10, SP-S15) | | |
| M2 | Weeks 2–3 | T-W1 ladder on Nordic clocks. WFC wines excluded from training by Alko product number and normalised title (the EAN join is unverified). Fresh monopoly holdout. P8 re-scored on a 300-wine sample of it. Menu-corpus ↔ monopoly join gives a "real-list population" slice | Holm-significant skill over L1 and vs P8 on fresh holdout | F4 (access), F2 (ship policy) |
| M3 | Weeks 3–4 | T-W2 research note | §3.5 rule on (a) | F3, M2 |
| M4 | later | T-D1, T-D2 | §5 | F4 for beer clocks |
| M5 | later | T-F1 bounded study | §5 | none |
| M6 | later | T-P1 category pairing | §3.5 conditions | F4; assigner verified |

**If F4 fails (no monopoly data), these milestones vanish or shrink** (fixes GV-S11):
- T-W1 falls back to WFC dev only (weak, ~300 wines);
- T-W2 keeps only WineSensed (F3);
- T-P1 and beer clocks disappear.

---

## 8. Top 5 risks

1. **Memorisation.** Alko pages are public and stable, so P8 may recall labels and look better than it will on house lists. Mitigation: a memorisation probe (§10.5), C-menu primary, and claims scoped to Alko wines. Vintage slices do not separate memorisation and are not used for that.
2. **Population gap.** Nordic retail is not a meyhane list: Turkish grapes, aged wines, menu inputs. Mitigation: the coverage gate, input masking, and the menu-corpus slice. G6/G7 on real house wines remain the only display licence. Calibration fitted on Nordic data is not claimed to transfer.
3. **Access and terms fail (F4).** M2–M4 lose their training data (§7 fallback).
4. **No human gold ever arrives.** Studio is closed to sommeliers and no invites were ever issued. Nothing can display without gold (F5). G6 power: at a true accuracy of 0.85, Wilson LB ≥ 0.80 needs about 230 verdicts per field, which is more than the 173 stocked wines. Fine bands may never clear; coarsening is the honest outcome.
5. **One session, long tail.** Mitigation: the re-plan checkpoint after M1, and only M0–M3 planned in detail.

---

## 9. Founder forks (genuine only; one line each, recommendation first)

- **F1 First customer.** Recommend (a) M1 serves ADR 0163's P8 lock and the basket-gate check; (b) is substitution (OD-164) first, though it lacks a consuming route and 2 of its 3 inputs.
- **F2 Shipping models trained on NC/ND/ToS-limited data** (WFC CC BY-NC, WE NC-SA, WineSensed NC-ND). Ruling 2 allows use, not shipping. Recommend (a) such data stays eval-only for anything that ships; (b) is ship after counsel.
- **F3 WineSensed despite Vivino ToS §6**, which bans training and benchmarking. Recommend internal evaluation only, never published, after one counsel read; skip it if counsel says no.
- **F4 Nordic monopoly data.** You register the Vinmonopolet API key and accept the Vinmonopolet/Systembolaget terms; those are your keystrokes. Recommend yes, after reading whether the terms allow ML use.
- **F5 Who produces taste gold for G6.** Recommend (a) a paid sommelier plus opening `/studio/queue` to certified_contributor (a product change); (b) developers only (ADR 0143) cannot taste-verify.
- **F6 OD-164 "equal quality".** Recommend price band only and no quality model; critic scores are attributive under ADR 0163.
- **F7 M1 LLM run path.** Recommend (a) an API key with a hard cap set from a 20-wine dev pilot, if funded credits exist (credits ran out 2026-08-18); else (b) Cowork tasks per ADR 0163 round 3; avoid (c) in-session subagents (tool access, model ids differ from P8).
- **F8 Shared-space changes** (bitterness/astringency split, alcohol-warmth/pungency split, null-not-zero, five aroma families). Recommend adopting the two splits and null-not-zero now via PROPOSALS.md, and the aroma families after M2 evidence.
- **F9 Write-time `data_origin` (real/sim/fixture) on production rows and tenants**, which is needed before any in-house evaluation (the Tuzlu sim sits in production unlabelled). Recommend yes, as its own product ADR.

Deferred, not asked now: display of any beer or whisky estimate under the drink-table "never model-written" rule. It is asked only if M4 produces a candidate.

---

## 10. EXPERIMENT PLAN: first milestone (M1)

### 10.1 Experiments

| ID | Question | Decision it moves |
|---|---|---|
| EXP-M1a | Does ADR 0163 P8, on menu-like identity inputs, predict Alko's sweetness, dosage, acidity and body better than colour/grape baselines? On which fields could it meet the 0.80 floor? | D-A (0163 lock, per-field publish/coarsen) |
| EXP-M1b | How often does the live basket gate emit a pairing when there is no taste signal? | D-B (OD candidate) |
| EXP-M1c | Write-up only, no new open: the FWP shortcut finding | Retires FWP as a yardstick |
| EXP-M1d | UCI dedup smoke test (non-blocking) | Harness sanity only |

### 10.2 Datasets (origin and licence tags)

| Card | Origin | Licence | Use |
|---|---|---|---|
| `sommbench_wfc_v1` (1,000 rows; sha256 at M0) | labels: sugar g/l `real:stated` via SommBench parse; Alko dryness/acidity/body `real:expert` via parse | `non_commercial` (CC BY-NC 4.0); Alko terms: verify | Test labels + identity inputs |
| `wfc_eu_band_still_v1` | `derived:threshold-from:sommbench_wfc_v1.sugar` (EU 2019/33 Annex III Part B, strict thresholds ≤4 / ≤12 / ≤45 / >45 g/l; the acidity-conditional extensions are not applied because total acidity is absent) | inherits NC | F1 label. Validation report: exact agreement with Alko dryness on dev (and on test at open) [Superseded 2026-10-03 as the F1 label by `wfc_eu_term_still_v2` (ADR 0263 ruling 22, `F1-LABEL-DECISION.md`); v1 stays as a descriptive, and its file and sha do not change] |
| `wfc_eu_dosage_sparkling_v1` | `derived:threshold-from:…sugar` (Annex III Part A terms → ≤brut vs sweeter) | inherits NC | F2 label, same validation |
| `menu_corpus_fillrates_v1` | `real:stated` | internal | C-menu mask rates |
| `p8_runs_wfc_v1`, `haiku_legacy_runs_wfc_v1` | `synthetic:llm` (model id, prompt hash, run id, temperature per row) | internal | **Predictions only**; the guard bars them as labels |
| `enriched_json_v1` | `synthetic:llm` | internal | Optional side join (§10.5) |
| `tuzlu_gen_v?`, `service_py_v?` | `synthetic:sim` (seed per re-deal) | internal | EXP-M1b only, `--instrument-test` |

EU thresholds are as recalled and are verified against the regulation text in M0.

### 10.3 Fields, classes, splits

Class counts are from the full set, measured during design (declared in §2.4):

| Field | Rows | Scored classes (counts) |
|---|---|---|
| F1 still sweetness band | 675 non-dessert still | dry 482 / medium dry 146 / medium sweet+sweet 47 [strict v1 counts; under v2 (ruling 22) the full-set counts stay unknown until test open, when the frozen script computes them once] |
| F2 sparkling dosage | 270 | ≤brut 217 / sweeter 53 |
| F3 acidity (Alko) | ≈767 non-red labelled | slightly+medium acidic ≈190 / acidic 528 / very acidic 49 |
| F4 body (Alko) | 339 labelled (231 reds) | light 61 / medium 131 / full 147 |

- Dessert/fortified (55, all sweet) is reported separately and kept out of the family.
- Red acidity (0 labels), tannin, aromas and light reds (3) are **not covered**. The deliverable says so.

**Split** (seed 20261002, frozen and hashed in M0):
- Groups are producers: the first two tokens of the normalised, vintage-stripped title. That gives 827 groups [correction 2026-10-02: 822 under flavorlab/wfc.py producer_key, re-measured on all 1,000 WFC rows; the frozen split splits/wfc_producer_v1.json records 822. The 827 was not reproduced and the key was not tuned to match it], the largest with 10 rows. Over-merging is conservative.
- Dev 30 / test 70, assigned by stratified group split on type × F1/F2 band × presence of F3/F4 labels.
- Dev is used for: fitting L0/L0t/L1; the 20-wine cost and format pilot; the validation report; parser checks.
- **Test opens once**, after the pre-registration SHA is recorded.

### 10.4 Contenders, mappings (pre-registered here), conditions

**Primary contender, P8 ensemble.** As ADR 0163 P8 reads: WSET SAT enums for acidity and body, an EU band for sweetness, 1 Opus 5 + 2 Sonnet 5 independent samples, emit at ≥2 of 3, else coarsen or omit.
- For sparkling wines the lab asks for the Annex III Part A term. That is the lab's reading of P8, flagged to the 0163 owner.
- Model ids, temperature and prompt hash are recorded per sample. Failures are recorded and never selectively retried.

**Secondary contender**, outside the decision family: the legacy Haiku prompt re-run.

**Baselines:**
- L0: overall majority;
- L0t: type majority;
- L1: grape × type lookup with EB shrinkage, fitted on dev.

B*_f is the best of the three on dev, per field and per condition. L2/L3 trained on dev only (~300 rows) are exploratory and outside the family.

**Mappings, fixed now:**

| Field | Mapping |
|---|---|
| Acidity | low, medium(−) → slightly; medium → medium acidic; medium(+) → acidic; high → very acidic. Scoring merges slightly with medium |
| Body | light → light; medium(−), medium → medium; medium(+), full → full |
| Sweetness | EU band as emitted; medium sweet and sweet merged for scoring |
| Coarsened output | Counts only if both ends map to one scored class; otherwise it is an abstention |

Sensitivity check (descriptive): medium(+) → medium for body.

**Conditions:** C-full, **C-menu (primary)** and C-title, as in §3.3, with one seeded mask.

**Abstention handling** for the decision metric: "P8 with fallback". Where P8 omits, B*_f's prediction is scored, so the comparison has full coverage. Coverage is reported separately.

### 10.5 Metrics

**Primary, per field f, under C-menu:**
- Δ_f = balanced accuracy(P8 with fallback) − balanced accuracy(B*_f) on test.
- Inference: paired cluster bootstrap over producer groups, 10,000 resamples, one-sided.
- Holm across F1–F4, family α = 0.05.

**Display-candidacy evidence for ADR 0163.** This is not a licence. On P8's emitted cells:
- Wilson LB of exact accuracy ≥ 0.80, **and**
- emitted-cell accuracy above B*_f on the same cells (paired bootstrap LB > 0).

Coverage is reported alongside. A field is a "candidate for estimated" only if both hold.

**Descriptive** (no badges):
- macro-F1 and exact accuracy with CIs;
- confusion matrices;
- C-full and C-title results;
- the legacy prompt's numbers;
- sensitivity mappings;
- the per-country slice;
- the derived-label validation agreement.

**Memorisation probe:**
- Each model is asked separately, with no other context, for the Alko product number and the sugar g/l of each test wine.
- Report the exact product-number recall rate and the rate of |g/l error| ≤ 0.5.
- Above 5% or 20% respectively, every M1 number carries "memorised (optimistic)". Claims are scoped to Alko wines regardless.

**Optional side measure.** Join the repo's `enriched.json` (4,499 LLM-enriched menu entries) to WFC on normalised producer + cuvée, and report n.
- The judge's loose producer-level join found ~158 candidates, mostly different cuvées, so the strict n is likely tens.
- Scoring the stored legacy values there is the only "our profiles" number the lab can honestly give. It is labelled with its n.

### 10.6 The number that decides go/no-go

**GO to M2** if, under C-menu, the P8 ensemble beats the best dev-fitted baseline on balanced accuracy with a Holm-adjusted one-sided paired cluster-bootstrap p < 0.05 on **at least 2 of the 4 fields (F1–F4)**.

**NO-GO** means P8 adds nothing over colour and grape lookups on menu-available inputs. The lab then recommends to ADR 0163 that those fields come from a lookup (`rule_inferred`) or stay unpublished, and M2 re-plans toward monopoly-label lookups.

Either way, each field's display-candidacy line goes to the 0163 owner.

### 10.7 EXP-M1b (basket gate null): plan

**Data:** SIM-1 generators, hashed copies, taste-blind.

**Procedure:**
- Re-implement the gate (lift > 1.3, p < 0.1, ≥10 transactions, minCount 3, top 3, no correction), with a parity test against the TS logic.
- R = 1,000 seeded re-deals at Tuzlu's realised volume (5,579 checks / 92 days), and at a one-house-month volume.

**Metrics:**
- P(≥1 emission per run) with a Wilson CI;
- mean emissions per run;
- the fraction of tested pairs with p < 0.1 (validity of the p-value; it should be ≈0.10);
- the same rates under BH (q = 0.1) and a minimum-support variant, as candidate fixes only.

**Decision number:** Wilson LB of P(≥1 emission | null) > 0.05 → file the OD candidate.

### 10.8 Budget and time

- Days 2–6 once F7 is answered.
- The cost is measured on the 20-wine dev pilot (1,000 wines × 3 samples × 3 conditions = 9,000 P8 calls, plus probes), then capped. No dollar figure is claimed here.

---

## 11. Attack-resolution ledger (every fatal and serious attack)

IDs:

| Prefix | Program and reviewer |
|---|---|
| PV | product-first, validity |
| PP | product-first, product |
| GV | ground-truth-first, validity |
| GP | ground-truth-first, product |
| SV | simulation-first, validity |
| SP | simulation-first, product |

F = fatal, S = serious, numbered in the order the reviewer wrote them.

| Theme | Attacks | Fix here |
|---|---|---|
| FWP cannot measure pairing | PV-F1, PV-F2, PV-S17, GV-F1, SV-F1, SV-S1, SV-S2, SV-S13 | FWP retired as any yardstick (§2.3). The shortcut finding is published (§10.1 M1c). No FWP split, debias or positive-pool protocol. No owned pair set before A15. Pairing waits for T-P1 conditions (§3.5) |
| X-Wines has no price; T-W2 gate predetermined | PV-F3, PP-F1, GV-S8(c) | X-Wines is price-uncontrolled and non-gating (§3.5c). The only gate is WineSensed within-type (a). R1 is defined without needing price |
| Similarity statistics wrong or degenerate | PV-S1, PV-S2, PV-S3, PP-S8, PP-S9, GV-S8, GP-S9, SV-S14 | Mantel + node bootstrap, within-type pairs; tiered R1 score; tie-break must beat random-in-ties; MDE before test; house-sized ~20-candidate pools; yardstick (b) declared non-independent; user-centred, coverage-reported X-Wines |
| Wrong incumbent; M1 audits no production rows | PP-S4, GP-F1, GP-S1, GV-S2, SP-S4 | M1 scores **P8**, not Haiku (§10.4). Raw outputs go through an a-priori mapping with no learned recalibration. M1 is renamed to what it measures. The legacy prompt is secondary and named as such. The enriched.json join is reported with its n. No second vocabulary |
| Metrics a constant passes; Wilson on BA | GV-S1, PV-S5 (±1 part) | No ±1 metrics; relative floors; BA by cluster bootstrap; Wilson only on exact accuracy (§3.1.6–7) |
| Selection, multiplicity, test reuse, pre-touch | GV-S4, GV-S5, PV-S12, PV-S13, SV-S8, SV-S13 | Select on dev or calib, confirm once; one primary metric per decision; Holm; "win" defined; `consumed` tests; WFC excluded from M2 training; cross-fitting; isotonic and ceilings never fitted on test; pre-touch declared (§2.4) |
| In-sample calibration; ECE gates | PV-S4, SV-S9 | Three-way split; ECE with CI, never a point gate (§3.1.8) |
| Decision-time inputs; price scales; population | PP-S3, GP-S3, GP-S4, GP-S5, SP-S2, GV-S6 | C-menu masking at measured rates as primary; no cross-scale price; per-grape coverage gate (Turkish grapes flagged); aged-wine flag; menu-corpus population slice in M2 |
| Studio gold biased; gold misread | PV-S9, PP-S6, GP-S2, GP-S15, SP-S5, SP-S6, SP-S7 | Gold = 0 today; the 3 approvals are identity. G6 is the only display gate, from a random blind slice that is not pre-filled and is kept separate from any active-learning stream. Floors read correctly (inferred 0.80). Lab `_conf` is never called gold. Labelling route is F5 |
| LLM contamination | GV-S3, SV-S12 | Memorisation probe; C-menu primary; claims scoped; no pseudo-labels from LLMs anywhere (§10.5) |
| M1 cells small, coverage partial, L1 fit source | GV-S7, GV-S9, GP-S6, GP-S7 | Label-stratified producer-grouped split; coarsened scored classes; dessert separate; within-type Spearman; derived-label validation report; uncovered fields listed; L1 fitted on dev, stated |
| Simulation misuse | PV-S11, SV-S3, SV-S4, SV-S5, SV-S6, SP-S14 | §4: instrument tests only, re-deals with CI, own-family harness fits, guard scope defined. Dropped: U3 power, sim-to-real gap, common-scale bridge, φ-drift, M8→M9 and interleaving |
| WE-based trait target has no admissible holdout | SV-F2, SV-S10, SV-S11, PV-S5, PV-S6, SP-S1, SP-S8 | WE lexicon and W-T3 dropped as gates (§12 R12). T-W1 trains and tests on retailer/monopoly real labels, so there is no circular fallback |
| Food | PV-S7, PV-S8, SV-S7, GP-S13, SP-S13 | Bounded study; F0 per split; no widening after test; Tagkopoulos excluded; FNDDS features; every estimate has an interval or no estimate; internal only |
| Other drinks | PV-S14, PV-S15, GP-S12, SP-S12 | Schreurs panel replaces BeerAdvocate; whisky lookup non-gating with no "peated" feature; drink-table rules respected; coffee, cocktails and sake dropped; display deferred |
| heat_spice tautology; TA/pH cut-offs | PV-S16 | Never scored as a prediction; no TA/pH bands in M1; any later cut-offs pre-registered from a cited source |
| Licence and ToS | PP-S11 | X-Wines non-gating; WineSensed under F3; product_eligible computed from lineage; F2 |
| Product reach, schedule, over-build | PP-S1, PP-S2, PP-S7, PP-S10, PP-S12, GP-S10, GP-S11, GP-S14, GP-S16, SP-S3, SP-S9, SP-S10, SP-S11, SP-S15, GV-S11 | M1 serves live decisions (0163 lock, basket gate); D-map honest about consumers; OD-164 note = 1 of 3; founder order kept (wine → drinks → food); founder-gated critical path stated; F2/F4 asked now; re-plan after M1; no product code; 0163 amendment named for any ingest |
| ≥100 rule broken | PV-S10 | Applied consistently (§3.1.11) |
| Display gates inconsistent; ADR 0020 | PP-S5 | One display rule (§6) |
| Literature priors mis-cited | GV-S10 | Corrected in §5 and §3.5 (Schreurs R², SommBench 9-field metric). No "reproduce Tagkopoulos" gate |
| Cortez gate blocks M1 | GP-S8 | Non-blocking smoke test (§7 M0) |

Minor attacks absorbed:
- the exact Wilson thresholds;
- hash-committed pre-registration;
- BH needs valid p-values (M1b checks it);
- grouping by producer;
- normalised-name grouping;
- the Tuzlu files sit in ephemeral scratch;
- the ADR 0130 House exclusion;
- LLM run parameters recorded;
- sugar g/l kept internal;
- the P8 enum mapping;
- the embeddings are retired;
- "checked against Nordic retail catalogue labels", not "tasting panels", as the honesty wording;
- the publication scope of NC/ND results (F2/F3);
- a 0145 amendment is needed for any /ask pairing figure.

---

## 12. Rejected alternatives (ADR rationale)

| # | Rejected | Why |
|---|---|---|
| R1 | Simulation-first backbone (rule simulator → synthetic data → models → reality check) | Its reality check can neither validate nor falsify the rules: the mandated popularity baseline scores recall@10 0.375 against its expected model 0.10–0.20. By its own §4.2 it gives nothing for the wine targets, and it inverts the founder's wine → drinks → food order |
| R2 | Product-first backbone with substitution as M1 | X-Wines has no price, so the M3 gate's outcome was set by a missing column. No current route consumes a ranked substitute, and OD-164 is a FUTURE idea with no UI slot |
| R3 | Haiku-on-WFC as an audit of "our profiles" | Scores zero production rows. 1,443 template, 144 in-session and mixed-model rows are all stamped `claude-haiku-4-5`. Their display was already retired (0163 Round 2 Q8). P8 is the model that will run |
| R4 | Any FWP pairing yardstick: debias protocol, positive-pool PU protocol, recipe split | Labels are constant per recipe, so the wine × dish interaction is unidentifiable. The giant component holds 480 rows and 437 positives. [Re-measured 2026-10-02 by EXP-0003: 480 when wines are keyed by URL, 442 when keyed by name; 437 of the 500 positives either way. `results/phase1/fwp_shortcut.v1.0.0.json`.] Labelling is not SCAR, so recall is not a lower bound. Recipe-only MCC 0.63 / AUC 0.908 beats every LLM |
| R5 | Owned ~700-pair expert set now | No dish identity (A15), unfunded, and its ECE gate cannot separate models at n ≤ 350 |
| R6 | sim-v1 copula, PU-selection model, realism discriminator, U6 sim-pretraining, φ-drift, U3 power-on-SVT | None answers a real question. The gates are misspecified (logistic vs probit scale; joint coverage of 11 CIs is about 57%). φ attenuation would be read as rule failure |
| R7 | M8 planted recovery setting M9 volumes; team-draft interleaving; single-house attach test | Sim-to-real transfer through the back door; interleaving needs hundreds of choice events; clustering ignored |
| R8 | Cortez 2009 reproduction as a blocking gate | Fails for library reasons (RF MAD SD 0.036 across seeds) and has no product value |
| R9 | ±1-band metrics, Wilson on balanced accuracy, point ECE gates, in-sample isotonic | A constant passes or the gate passes by construction |
| R10 | Absolute floors without a baseline | A constant "dry" clears 0.80 on WFC |
| R11 | X-Wines co-liking as a gate; X-Wines Body/Acidity as truth | No price, co-exposure confound, sparse co-raters, unknown and likely text-mined origin |
| R12 | WE lexicon parser as the primary T-W1 test; WE-trained metadata→vector (W-T3) as "product-critical" | MNAR extreme-band labels, a taster/region confound, ~20% of rows with no taster, a winner's-curse parser gate, a circular fallback. Licence (NC-SA + all-rights-reserved upstream; rejected by ADR 0163) makes it product-ineligible anyway |
| R13 | Studio active-learning stream or pre-filled queue as gold | Anchoring and uncertainty-ordered selection bias the Wilson bounds G6 relies on |
| R14 | A second provenance vocabulary (P-4) | Clashes with ADR 0163's cell vocabulary |
| R15 | BeerAdvocate/RateBeer aspects; Sakenowa axes; coffee, cocktail and sake targets | Quality ratings, not intensity; text-mined labels; no product home or data |
| R16 | Whisky as a gate (n = 86); "peated" as a feature | Below 100 units; label leakage |
| R17 | L4 MiniLM embeddings | Retired by ADR 0163 P12 |
| R18 | Menu-section yardstick and hand-banded menu notes | Same leak that disqualifies the Haiku incumbent; the corpus has no description field |
| R19 | Cross-scale price features (retail, list, wholesale, TRY) | No defensible mapping; WFC has no price |
| R20 | Wine ↔ food 0–1 ↔ 0–100 common-scale bridge | Fitted on SVT's 11 generic wine rows (2 alcohol-free) with no identity |
| R21 | Food gated on reproducing Tagkopoulos | A different task, an unknown licence, and SVT labels would leak in as features |
| R22 | Vintage substitution (T-W2v) | Expected constant; no reference noise level |
| R23 | GT-first's "F3: which data the 0163 floors use" as a fork | Already answered: G6 gold and Round 5 #1 |

---

## 13. Records owed (not forks), and shortcuts in this synthesis

**Records owed:**
1. Lab charter ADR: this program plus rulings 1–5, including the R93 clarification that the lab is not bound and the product still is.
2. OD candidate after M1b: basket-gate false-discovery rate.
3. OD candidate now: "adjacent wines / flight / pairing prompt" advice is computed by nothing (ADR 0020).
4. PROPOSALS.md entries for F8.
5. The M1 pre-registration, committed with its SHA before the test opens.
6. A note to ADR 0163's owner that the lab scores P8 ahead of 0163's 200-wine pilot. This is external evidence, not G6.

**Shortcuts and limits (CLAUDE.md §0.5):**
- Maps C, D, F and H were read only through their headings. Their facts reached this program through the attack texts and were **not re-verified by the judge**:
  - Meyhouse counts;
  - SVT baselines and group counts;
  - FWP and popularity measurements;
  - the Studio role list;
  - the beer and whiskey column fill rates.
- **Judge-measured:**
  - WFC columns, type × label crosstabs, EU-band class counts and producer-group sizes;
  - menu-corpus fill rates (origin/main);
  - the loose enriched.json ↔ WFC join (~158 candidates, unvalidated).
- The judge saw full-set label marginals before writing the §10.4 mappings (declared, §2.4).
- **Not verified:**
  - EU 2019/33 thresholds (stated as recalled; M0 verifies);
  - licences for Zenodo 1213610, Wishart, NEVO and Tagkopoulos;
  - Alko terms;
  - monopoly API access and terms;
  - the assigners of monopoly food symbols;
  - whether Opus 5 and Sonnet 5 are reachable from the lab (F7).
- Expected ranges in §5 are estimates unless a source is named.
- P8 details beyond the quoted ADR text are the lab's reading for the 0163 owner to confirm: Part A terms for sparkling wines, coarsen semantics, and temperature.
- No code was written and no model was run in this pass.
