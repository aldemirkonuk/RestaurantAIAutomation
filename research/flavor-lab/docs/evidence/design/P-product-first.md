# P — Flavor Prediction Lab: research program, designed from Mudavym's decisions

> Evidence copy (2026-10-02): written by the lab's design workflow in session 6051ef and copied here unchanged except for bracketed corrections. Scratchpad paths inside it were session-local and no longer exist. The decision it led to is ADR 0263 (rulings 10-16).

**Status:** design proposal for the lab session. Nothing in it is decided (CLAUDE.md §0.1).
Forks are in §9. Schema changes go through `/Users/aldemirkonuk/Projects/shared/PROPOSALS.md`.

**Angle:** product first. For each target I start from a decision someone makes in Mudavym
and the route where they make it. Then I find real data that can judge the prediction.
Only after that do I ask whether a simulation is needed.

**Evidence base:**

- Phase-0 maps A–H and Z in `scratchpad/lab-phase0/`, cited as `E §4` and so on.
- `origin/main` at `e25ebf537`. It moved from `a823ef32d` during this pass.
- Four probes run in this pass, all in `scratchpad/lab-design/`:
  - `uci_probe.py`: UCI baselines, with and without deduplication;
  - a count of menu categories over `datasets/menu_corpus/extracted/*.json` on main;
  - a grep of style headers over `lab-phase0/pdftxt/`;
  - Wilson-floor and power arithmetic.

**Founder rulings this design obeys (2026-10-02, binding):**

1. Scope order: wine, then other drinks, then food. R93 does not bind the lab.
2. Every data source is allowed, but each dataset carries its licence tag.
3. Code goes in `research/flavor-lab/` on a lab branch. Coordination goes in `Projects/shared`.
4. Results go first to a private claude.ai artifact.
5. One lab session.

**Truth rules:**

- Synthetic and LLM output is never presented as real.
- Every dataset is labelled real, derived or synthetic, with its source, version and seed.
- The final evaluation is always on a real or derived-from-real holdout.
- Every food estimate carries a confidence.
- Every metric is reported against a baseline, on fixed splits.
- Nothing is tuned on the test set.

---

## 0. The program in one paragraph

Mudavym makes taste-shaped decisions in the back office. It does not make them at the table
(E §1). The lab's first customer is **substitution**: OD-164, plus the "adjacent wines" and
"flight" text that four live `/recommendations` rules already print with nothing behind it
(`recommendations.service.ts:299,336,539,555` on main).

Substitution needs two things. The first is a **wine style profile** that is better than the
LLM backfill now on `/cellar`. The second is a **similarity** that is better than today's
identity rule (`GET /wines/:id/similar`: same type and region, price ±30%).

Both can be judged now on real external data:

- critic notes, turned into labels by a validated lexicon;
- human napping distances;
- trained-panel profiles;
- consumer co-liking.

Neither can yet be judged on a real house, because no real POS house exists (Z §2).

The order of work:

1. Wine profile and similarity, ending in a written answer to OD-164.
2. Studio reviewer gold, the only in-distribution human labels.
3. Whisky and beer similarity, where a style rule is a strong baseline.
4. Wine × dish pairing, against SommBench's single expert.
5. Food taste intensity, used only as the dish side of pairing.

Simulation is used only to test **instruments** (detectors, sample sizes, gate false-positive
rates). It never tests taste. Every target has a pre-registered stop rule. The likeliest
honest outcome for substitution is "the identity rule plus a profile tie-break". The program
is built to accept that answer.

---

## 1. Targets

### 1.1 Decision → prediction map (from E §4, re-ranked by what real data can judge)

| # | Decision (who) | Route that consumes it | Prediction | Lab priority |
|---|---|---|---|---|
| D1 | Substitute an out-of-stock, short-shipped, other-vintage or over-priced wine (owner, manager) | `/recommendations` `stockout_imminent`; vendor substitution reply on `/orders`; `/receiving` matcher (vintage or size mismatch); one-tap `VINTAGE_SUB` (unbuilt) | **T-W2** ranked substitutes inside a price band; **T-W1** profiles feed it | **1** |
| D2 | Move idle stock with "adjacent wines", a "flight" or a staff pick (manager) | `/recommendations` `dead_stock_capital`, `puzzle_activation`, `weekly_demand_slide`, `revenue_concentration` | **T-W2** neighbours of the best sellers among idle wines; a 3-wine flight ordered on **T-W1** body and intensity | **1** (same function as D1) |
| D5 | Approve or correct an inferred cell (Studio reviewer) | `/studio/queue` (ADR 0163 §13) | **T-W1** with a calibrated per-axis `_conf`, used to order the queue | **2** (the label engine) |
| D3 | List a new wine (buyer) | `/promotions` offers; `/cellar` "Bring into the cellar" | **T-W2** closest bottle already listed (cannibalisation) and distance to the house's style × price grid (gap) | 3 (free once T-W2 passes) |
| D1′ | The same substitution for `/whiskey` and `/beer` | `CellarNext` registers | **T-D1/T-D2** similarity | 4 |
| D4 | Pair a dish with a wine (manager, staff) | `/recommendations` `pairing_promotion`; `/ask` "Pairing" | **T-P1** pairing probability | 5 (gated by A15 for product use) |
| — | Dish side of D4 | none on its own | **T-F1/T-F2** food taste vector with confidence | 6 (input to T-P1 only) |

### 1.2 Target definitions

All axes live in the shared space (`research/flavor-lab/flavorlab/space.py`, not yet created
on `ws/wine-inventory-6051ef`). Each axis carries `value` ∈ [0,1] or null, plus `_conf`.

| Id | Input → output | Units and scale | Notes |
|---|---|---|---|
| **T-W1** wine style profile | identity → profile. Identity is type/colour, grape(s), country, region, appellation, vintage, producer, price band, and ABV only when a person stated it. The profile covers `acidity`, `sweetness`, `bitterness_tannin` (proposed split, §3.4), `body`, `intensity`, `heat_spice` (from ABV), and aroma-family presence | 5 ordinal bands per axis, mapped to 0/0.25/0.5/0.75/1 (A §6 draft scales; WSET bands). Aromas are presence weights in [0,1]. `fat`, `salt` and `umami` = **null, conf 0** for wine (no wine field; A §6) | `_conf` = calibrated P(true band = predicted band). A second number is P(within ±1 band). A text-taking variant (a note → profile) is the **parser** (§3.2). It is a labelling tool, not the product predictor, because the product has no notes (no `tasting_notes` column; A §1a) |
| **T-W2** substitutability | (target wine A, candidate set C = house list ∪ vendor offer, price band) → ranked C with a score in [0,1] and up to 3 named axis reasons | rank, plus a score | v0 = identity rule. v1 = weighted distance over T-W1 with `_conf` down-weighting. v2 = metric learned on real co-liking. The price band is a hard filter (OD-164 "cheaper") |
| T-W2v vintage substitute | (wine, vintage y) → (wine, vintage y′) "style unchanged?" | Δ per axis | **Hypothesis: not worth a model.** Measure within-wine, across-vintage label variance in WE first (M2). If it is at the critic-noise level, ship a constant: "same wine; vintage variation not estimated" |
| **T-D1** whisky similarity / profile | identity (distillery, region, age, cask, peated) → 12-dim profile → neighbours | Wishart 0–4 per dimension | Product: `/whiskey` substitution |
| **T-D2** beer similarity | style, ABV, IBU when stated → neighbours | rank | Baseline = same BJCP-like style family + ABV ±1%. A flavor model must beat it |
| **T-P1** pairing | (wine profile, dish text → dish vector) → P(good pair) | probability; threshold for MCC | Cold start only. Real co-purchase lift becomes the in-product truth once a real POS house exists |
| **T-F1** food taste intensity | food composition (FDC/NEVO nutrients) → sweet, sour, bitter, umami, salt, fat | 0–100 (SVT Spectrum scale) | Each value carries a conformal 80% interval → `_conf` |
| **T-F2** dish taste vector | dish name + ingredient list (no quantities, the only form menus give; D §6) + method word → T-F1 axes + `heat_spice` presence | 0–100 with an interval | Wide intervals by design. `_conf` reflects the missing quantities |

### 1.3 Not worth predicting (and why)

| Candidate | Why not |
|---|---|
| A wine quality / "tastiness" score for display | ADR 0163 §1 (Proposed) never infers critic scores. No route has a lawful slot (E §5). OD-164's "equal quality" is met in v1 by the price band. An internal tie-break is fork F3 |
| UCI chemistry → quality as a product model | No Mudavym wine has lab chemistry. The data is Vinho Verde only (G W1). It is kept **only** as the M0 harness smoke test, never as a product claim |
| Cold-start sell-through for a new listing (D3 part c) | Needs real sales. Every POS row is SIM or fixture (Z §2) |
| Generated tasting notes | Never inferred under ADR 0163 §1 |
| Guest-level preference | ADR 0181; NF-B accumulation is held on erasability (Z S6); no data |
| Price setting | Not a flavor decision. ADR 0193 prices from cost (E #7) |
| Cocktail taste | House recipes. `cocktail_ingredients` has 0 rows. `POST /cocktails` returns 500 in production (Z C6) |
| Soft drinks, mixers, water | Substitution by `subtype` is trivial (C §4) |
| Coffee and tea | No home on main (C §1). CQI data exists but serves no decision yet |
| Food taste as a standalone product | No dish table, no food ingestion (D §1.2; A15). Food exists here only as pairing input |
| Wine `fat` / `salt` / `umami` | No source field and physically marginal. Null, not 0 |

---

## 2. Ground truth per target

Origin tags follow G §1 and H's provenance classes:

- REAL-PANEL, REAL-EXPERT, REAL-CONSUMER and REAL-OBSERVED are **real**;
- DERIVED-DET (a deterministic or validated rule over real input) and DERIVED-PLAT (a platform
  label of unknown origin) are **derived**;
- SIM and LLM are **synthetic**.

Licence tags are quoted as G and H found them. Unresolved items stay UNVERIFIED.

### 2.1 T-W1 wine profile

| Role | Dataset | Size | Label type | Origin | Licence tag |
|---|---|---|---|---|---|
| **Primary test** | Wine Enthusiast v2 notes (`winemag-data-130k-v2.csv`), turned into per-axis bands by a **deterministic lexicon** (§3.2), only on axes the note mentions | ~130k notes. After dedupe and after "axis mentioned": **measure at M2** | ordinal band per axis, sparse | REAL-EXPERT text → DERIVED-DET | CC BY-NC-SA 4.0 (uploader); WE copyright, terms UNVERIFIED (G W3) |
| Lexicon validation (real human) | 300 WE notes and 100 menu notes, hand-banded by a person (fork F4) | 400 | ordinal | REAL (human) | same as source |
| In-distribution test (grows) | Studio reviewer verdicts on **stocked** wines | 3 today (WIF:126); target ≥62 per axis (§5) | correct / incorrect / corrected band | REAL (human judgement) | owned |
| In-distribution, objective | Producer tech sheets: RS, TA, pH, ABV → `sweetness`, `acidity`, `heat_spice` through the EU 2019/33 sugar bands. Collected as ADR 0163 "sourced" cells with a citation | target 150 stocked or corpus wines | numeric → band | REAL (stated by producer) | facts with citation; page copyright n/a for facts |
| Axis validity (not a gate) | Zenodo 1213610 (16 reds × 33 descriptors, trained panel); FactoMineR `wine` (21 Loire); UCI chemistry (RS → sweetness, TA/pH → acidity, alcohol → heat) | 16 / 21 / 6,497 | panel means; chemistry | REAL-PANEL; REAL lab | CC BY 4.0; GPL package (data terms UNVERIFIED); CC BY 4.0 |
| Weak training only | X-Wines `Body` / `Acidity` | 100,646 wines | 5- and 3-level categories | DERIVED-PLAT (origin unnamed) | CC0 on GitHub; upstream UNVERIFIED (G W4) |
| **Never a label** | `master_wine_library` structure (Haiku, template); `enriched.json`; AVEC xlsx; seed json | — | — | LLM / SYNTHETIC | evaluated **as a predictor** (the incumbent), never as truth |

**Split.** WE is split by **winery groups**: 70 / 15 / 15, seed 20261002. The split file
(row ids + SHA-256) is committed once and never regenerated. A secondary
**leave-one-taster-out** test also runs.

**Leakage risks and guards:**

- **Same wine across vintages.** Every vintage of a wine lands in one fold, because the
  grouping is by winery.
- **Critic-name leakage.** About 19 tasters each cover their own regions, so region encodes
  taster vocabulary. `taster_name` is never a feature. Metrics are reported per taster, and the
  leave-one-taster-out score is reported next to the main score.
- **Points leakage.** Points are never a feature for T-W1. Richer notes go with higher points,
  so axis-mention rates are reported by points bin.
- **Duplicate descriptions.** Use v2 only and dedupe on the note text (G W3).
- **Missing not at random.** Critics mention acidity when it is notable. "Not mentioned" is
  missing, never "medium". Coverage is reported per axis.
- **LLM contamination.** The incumbent Haiku and any LLM baseline may have been pretrained on
  WE notes. Their WE agreement is labelled "possibly contaminated". Their headline comparison is
  repeated on the Studio, tech-sheet and menu-note sets.
- **Cross-dataset overlap.** Before WE-trained profiles are scored on SommBench, WineSensed or
  X-Wines wines, normalise producer + name and report metrics with overlapping wines excluded.

### 2.2 T-W2 substitutability

| Role | Dataset | Size | Label | Origin | Licence |
|---|---|---|---|---|---|
| **Primary (taste)** | WineSensed `napping.csv`: lay tasters place wines by perceived similarity | 108 wines, >5k pairwise distances, 256 people | distance on a sheet (local; 5 wines a session) | REAL-CONSUMER perceptual | CC BY-NC-ND 4.0 **and Vivino ToS §6, which bans ML benchmarking** (G W5/W6). Eval only (fork F2) |
| **Primary (behaviour)** | X-Wines item–item co-liking (users who rate A high rate B high). Slim at M1 (1,007 wines / 150k ratings), Full at M3 (100,646 / 21M) | large | co-rating correlation | REAL-CONSUMER → DERIVED-DET | CC0; upstream UNVERIFIED |
| Axis sanity | Zenodo 16 (120 pairs) and FactoMineR 21 (210 pairs): panel-profile distances | small | distance | REAL-PANEL | CC BY 4.0; GPL package |
| Exploratory, in-distribution | Sommelier list structure. Style and body section headers in the 67 inbox PDFs (measured this pass: only Oceana has LIGHT/MEDIUM/FULL BODIED sections and only Wild Ginger has "LUSH & TEXTURED" / "CLEAN & CRISP"; the extracted `category` field kept just 11 style-like values on 123 of 4,822 entries). Plus a **feasibility probe**: by-the-glass slot replacements in archived snapshots of real lists | thin | co-membership; A→B replacement | REAL-OBSERVED | menus are copyrighted; only facts are extracted. Archive access UNVERIFIED (Wayback returned 429 to G) |
| Exploratory | `External_Wine_Datasets/WineDataset.csv` retailer `Style` classes (17 values, 1,212 rows) | 1,290 | co-membership | REAL (retailer editorial) | **UNKNOWN licence** (Z S4) |
| In-product (future) | substitution events: candidate shown → chosen → 30-day velocity ratio; no return or credit | — | behaviour | REAL once a house is real | owned |

**Split.** WineSensed is test-only: never trained on, never tuned on. X-Wines: wines are split
70/15/15 by **winery**, users are split by user id, and co-liking is computed from train users only.

**Leakage risks:**

- **Category leakage into the incumbent.** `enrich_wines.py` fed the menu **category** to Haiku
  (A §3, B §1.5). A Haiku-profile ranker therefore must not be scored on menu-section
  co-membership.
- **Vivino overlap.** WineSensed is Vivino. X-Wines is probably Vivino-shaped (UNVERIFIED). A
  similarity learned on X-Wines co-liking and tested on WineSensed may share wines, and maybe
  raters. Dedupe by producer + name and report with overlap excluded.
- **Price-band confounding.** Co-liking partly reflects price tier. Every ranker is compared
  **inside the same price band**, which is the product's own filter.

### 2.3 Other drinks

| Target | Test data | Size | Origin | Licence | Split / leakage |
|---|---|---|---|---|---|
| T-D1 whisky | Wishart Whisky Classified | 86 × 12 | DERIVED-HAND (expert coding of 10 books) | CC0 by a re-uploader; owner terms UNVERIFIED (G S1) | Leave-one-distillery-out. **Ceiling** = agreement between Wishart and Lapointe & Legendre (109 × 68 binary; G S2) on shared distilleries |
| T-D2 beer | BeerAdvocate / RateBeer aspect scores + text | 66k / 110k beers | REAL-CONSUMER | none stated; the sites asked SNAP to remove it (G B1/B2) | Split by brewery. Baseline to beat for any text profile: B4 word counts (DERIVED-TEXT) |
| Sake (later) | Sakenowa 6 axes | 1,366 brands | DERIVED-TEXT | commercial OK with attribution (G K1) | **Never labelled real** |

### 2.4 Pairing (T-P1)

| Role | Dataset | Size | Origin | Licence |
|---|---|---|---|---|
| **Test** | SommBench FWP | 1,000 pairs, 500 good / 500 bad, one master sommelier, random negatives | REAL-EXPERT (one annotator) | HF CC BY-NC 4.0; LICENSE Apache-2.0; README MIT, so three statements conflict (Z §1b) |
| Weak training | X-Wines `Harmonize` (wine → food-category tags) | 100k wines | DERIVED-PLAT | CC0, origin unnamed |
| Direction-of-effect unit tests | H §7 measured findings: fat lowers astringency (Peyrot des Gachons 2012); deviation-from-match (Harrington & Hammond 2006); ABV potentiates capsaicin (Trevisani 2002); sweet food needs a wine at least as sweet (practitioner rule) | n/a | REAL (psychophysics) as **monotonicity constraints**, not numbers | citations only |

**Split.** SommBench is split once into **dev 200 / test 800**, grouped so that no wine and no
recipe crosses the split. Thresholds and calibration are tuned on dev only.

**Leakage risks:**

- One annotator, so the score measures agreement with one person.
- Random negatives are easier than near-misses. Report the score on the
  same-colour-as-positive negatives subset too.
- LLM baselines may have seen SommBench, which was released 2026-03 (H §6.1).
- X-Wines and SommBench wines may overlap through Vivino/Alko URLs. Dedupe.

### 2.5 Food (T-F1 / T-F2)

| Role | Dataset | Size | Origin | Licence |
|---|---|---|---|---|
| **Test** | Dutch SVT taste database | 627 foods × 6 tastes (mean, SD, SE, n) | REAL-PANEL | CC BY-SA 4.0 (adapted *published* databases must stay BY-SA) |
| Inputs | USDA FDC Foundation / SR Legacy (sugars, sodium, fat, protein, alcohol, caffeine); NEVO for the SVT join (terms unchecked, Z §1b) | — | REAL lab | CC0 |
| Dish test | Tagkopoulos 2026: 70 recipes / 209 ingredient references with SVT truth; MAE 6.1–9.3 | 70 | REAL-PANEL subset only. Its 83 "published-source" ingredients are DERIVED and are scored separately | paper; repo licence UNVERIFIED |

**Split.** Leave-one-food-group-out, plus a grouped 80/20 by base food. Groups use the NEVO
base code or the description stem, so brands and preparations of one food stay together.
The 25 reference foods and 8 control foods define the scale and are never in test.

**Leakage risk.** The 209 Tagkopoulos ingredient references are SVT items. A dish test with
those items in training measures **mixing**, not ingredient taste. It must be labelled that way,
or run with them removed.

**Never truth:** `_PAIR_BOOST` (Z S1), the 10-key sommelier dict, the AVEC "Food Pairings",
FlavorGraph, WineGraph, and any LLM pairing score.

---

## 3. Method

### 3.1 Harness rules (all targets)

- **Dataset card**, one per dataset, checked into `research/flavor-lab/data/cards/`. Fields:
  - `id`, `source_url`, `fetched_at`, `sha256`, `version`;
  - `origin` ∈ {real-panel, real-expert, real-consumer, real-observed, derived-det,
    derived-human, derived-plat, derived-llm, synthetic-sim, synthetic-llm};
  - `licence` and `tos_notes`;
  - `roles_allowed` ⊆ {train, feature, eval};
  - `ship_ok` (fork F2);
  - `seed` (for synthetic data).
- **Gate in code.** `evaluate()` refuses any dataset whose origin is synthetic or derived-llm,
  unless the run is flagged `--instrument-test`. Such a run is stamped "instrument test, not
  accuracy". A mutation test must show that flipping one card's origin makes the guard fire
  (memory: "checks cannot see their own removal").
- **Fixed splits.** Split files are committed with their hash and never regenerated.
- **Test-touch counter.** Every test-set evaluation per model family is logged. A family with
  more than 3 test touches is flagged on the artifact.
- **Pre-registration.** Metric, baseline and stop rule are appended to `EXPERIMENTS.md`
  **before** the first test touch.
- **Reporting.** Every number carries n, a 95% CI (bootstrap resampled by group), the baseline's
  number on the same split, and its card ids and licence tags.

### 3.2 T-W1: lexicon parser, then the baseline ladder

**Parser** (a labelling tool, workstream `wine-notes-parser`):

1. Build a deterministic lexicon of phrases → (axis, band, polarity). Examples:
   - "crisp|bright|racy|zesty acidity" → acidity high;
   - "soft acidity" → low;
   - "full-bodied" → body 1;
   - "off-dry" → sweetness 0.35;
   - "firm|grippy tannins" → 0.75;
   - "supple|soft tannins" → 0.35.

   Write it fresh, citing Noble 1987 for the category structure. The Schuring mapping has no
   licence and is used as a design reference only (G L2). The existing aroma-family regexes
   (A §6) are the starting point, with the missing families added.
2. Validate it against the 400 hand-banded notes. **Keep an axis only if band precision ≥ 0.85
   and within-±1 precision ≥ 0.95.** An axis that fails is not labelled from text.
3. The output is DERIVED-DET labels. An LLM extractor may be tried as a *comparison* parser
   against the same hand labels. If it wins, its labels are tagged derived-llm and stay
   **training-only**, never test.

**Predictor ladder.** Each rung must beat the rung below with a CI that excludes 0, on the
validation fold:

| Rung | Model | Features |
|---|---|---|
| B0 | per-axis majority / median | none |
| B1 | grape × colour lookup (shrunk to colour mean when n < 20) | grape, type |
| B2 | + country / region / appellation; vintage; log price | categorical, target-encoded within train folds only |
| M1 | ordinal gradient boosting (cumulative-logit or regression + learned thresholds) | B2 features + producer frequency + stated ABV |
| M2 | M1 + frozen MiniLM embedding of the identity string (the existing 384-d model) | as M1 |
| L0 | **incumbent**: the Haiku profiles already in the library, plus the same `enrich_wines.py` prompt re-run on yardstick wines | identity line, tagged synthetic-llm **predictor** |

**Calibration.** Isotonic regression per axis on validation. Report ECE and a reliability plot.
`_conf` is shown on any page only after ADR 0163 G6 is met (§6).

### 3.3 T-W2: rankers compared inside the price band

| Ranker | Definition |
|---|---|
| R0 | random |
| R1 | today's identity rule: same type and region, price ±30% (`wines.controller.ts:85`) |
| R2 | R1 relaxed to same grape family, ranked by price closeness |
| R3 | distance over T-W1 profiles. Axis weight = `_conf_A · _conf_B`. Aroma families use cosine |
| R4 | R3 with axis weights learned (metric learning) on X-Wines train co-liking |
| RL | the same distance over the incumbent Haiku profiles |

**Metrics:**

- Spearman between ranker similarity and napping proximity (WineSensed);
- NDCG@3 against co-liking (X-Wines);
- NDCG@3 against panel nearest neighbours (Zenodo, FactoMineR), reported but never gating.

### 3.4 How the shared flavor space is used, and changes to propose (PROPOSALS.md, not decided here)

**How it is used:**

- Every item becomes one vector of (`value`, `_conf`) per axis.
- Wine fills `acidity`, `sweetness`, `bitterness_tannin`, `body`, `intensity`, `heat_spice` and
  the aroma families. `fat`, `salt` and `umami` are null.
- Food fills sweet → `sweetness`, sour → `acidity`, bitter → `bitterness_tannin`, `umami`,
  `salt`, `fat` and `heat_spice` presence.
- Substitution uses distances **within one kind**. Pairing uses **cross-kind interaction terms**
  (§3.5).

Proposed changes, each with its evidence:

| PROP | Change | Why |
|---|---|---|
| P-1 | Split `bitterness_tannin` into `bitterness` and `astringency` | The measured fat ↔ astringency effect is about astringency (H §7). Beer, amaro and coffee bitterness is not wine tannin (C §5) |
| P-2 | Split `heat_spice` into `alcohol_heat` and `pungency` | Different mechanisms. ABV *potentiates* capsaicin (Trevisani 2002), so a pairing term needs both as separate inputs |
| P-3 | Add `carbonation` (still / petillant / sparkling) | It decides substitution for sparkling wine, beer and cider. A cider field is already proposed (C §4) |
| P-4 | Add `_src` per axis ∈ {stated, sourced, derived, estimated, llm, null} next to `_conf` | ADR 0163 labels are per cell. Provenance today is one flag per row (A §2c) |
| P-5 | Store `value_raw` (native scale, e.g. SVT 0–100, Wishart 0–4) beside the normalised `value`, and declare that **values are not comparable across kinds** | 0.7 wine acidity ≠ 0.7 food sourness. Pairing must learn the cross-kind mapping, not assume it |
| P-6 | Aroma families: add orchard, autolytic/lees, dried-fruit/honey, oxidative/nutty, green fruit (A §6 measured these as missing); for other drinks add hop, malt, peat/smoke, anise, juniper/botanical, roast | Coverage |

### 3.5 T-P1 pairing ladder

| Rung | Model |
|---|---|
| P0 | the 10-key sommelier dict (`sommelier_agent.py:72-83`), with its default for no match |
| P1 | colour × protein-class rule table |
| P2 | Harrington-style **deviation-from-match** with fixed literature-signed weights. Terms: wine acidity − food sour; wine sweetness − food sweet (penalise when the food is sweeter); astringency × fat (negative interaction); body − dish weight/intensity; alcohol_heat × pungency (penalty) |
| P3 | logistic regression on the P2 terms + aroma overlap, trained on X-Wines `Harmonize` weak labels |
| P4 | gradient boosting on the same inputs |
| PL | LLM baseline on the SommBench prompt (Claude), tagged synthetic-llm predictor. It is compared with published MCCs, never used as a label |

Every rung must pass the direction-of-effect unit tests. For example, raising dish fat must not
raise the predicted penalty for a tannic red.

### 3.6 Food ladder

| Rung | T-F1 |
|---|---|
| F0 | food-group mean |
| F1 | per-taste linear models on composition: sugars → sweet, sodium → salt, total fat → fat. The intercept and slope are fitted per group with shrinkage |
| F2 | gradient boosting on all FDC nutrients |
| F3 | F2 + a cooking-method flag |

Intervals come from **split conformal** on validation. `_conf` = interval width mapped to [0,1].
Coverage is reported on the test fold and, separately, under the shift of Tagkopoulos's dishes.

**T-F2** sums ingredient vectors with **unknown weights**. It samples Dirichlet proportions
anchored on FNDDS recipe shares where a matching dish exists, and propagates them into the
interval. Without quantities the intervals are honest and wide. **This is the "every food
estimate carries confidence" rule made concrete.**

---

## 4. Simulation: exact role, and how circularity is prevented

**Role 1, now (M1b): null calibration of the live basket gate.**

- The existing sims are **nulls by construction**. Tuzlu's baskets are dealt at random
  (`gen.py:146,173`, seed 20260701; Z S2), and `scripts/simulate/service.py` draws food and wine
  independently (Z S3).
- Port the gate (≥10 tx, minCount 3, lift > 1.3, p < 0.1, top 3, no multiple-comparison
  correction; Z C1) and run it over those feeds **offline, from the seed files**. Every pairing
  it emits is a false positive.
- Report the rate per house-quarter, and the rate with Benjamini–Hochberg at q = 0.1.
- This measures the instrument the product will use to judge every pairing later. It makes
  **no** taste claim. The finding goes to the product as an OD candidate; the lab does not
  change product code.

**Role 2, M8: planted-structure recovery** (workstream `pairing-simulator`).

- Build an offline generator. Its guests choose drinks under a **declared latent compatibility
  model**, with volumes shaped on Tuzlu's `demand.json`.
- The question is: at what check volume do (a) basket lift and (b) a house-level pairing
  estimator recover the planted ranking (Kendall τ)?
- The output is a **sample-size table** for M9. It is not an accuracy number.

**Role 3: no role in taste accuracy, ever.** There is no sim-to-real *weight* tuning. Only
instrument hyper-parameters may be set from simulations: support thresholds and shrinkage
priors.

**Circularity guards:**

1. The latent model is drawn **at random per run**, from a broader family than any lab model:
   - per-pair idiosyncratic effects, with their variance share swept from 0 to 80%;
   - anti-textbook draws included;
   - **never** the textbook pairs of `_PAIR_BOOST`.
2. No lab model is trained on sim output that is later scored against the same generator.
3. Sim results are reported only as "recovery of planted structure vs volume", with `origin:
   synthetic-sim`, the generator commit and the seed.
4. Sims run **offline only**. Nothing is posted to production import APIs, which is how
   Tuzlu's synthetic checks got there; it is not repeated.
5. The lab never reads production `pos_checks` as evaluation data until a write-time
   `data_origin` label exists (fork F6).

---

## 5. Expected results: honest ranges, and when to stop

| Target / yardstick | Metric | Baseline (source) | Expected range | STOP or change course if |
|---|---|---|---|---|
| M0 UCI smoke (red / white) | MAD; acc@0.5; Spearman | **Measured this pass** (5-fold CV, seed 0, deduplicated): median MAD 0.67 / 0.63; ridge 0.51 / 0.58; RF **0.50 / 0.54**, acc 60 / 56%, ρ 0.62 / 0.63. Without dedupe RF reads 0.42 / 0.44 and acc 68 / 67%. Cortez 2009 reported SVM MAD 0.46 / 0.45, acc 62.4 / 64.6%, over 20×5-fold CV on non-deduplicated data (paper Table 2) | Fixed-split deduplicated GBM: MAD 0.48–0.55 | Any deduplicated holdout below MAD 0.45 → **assume leakage** and audit before anything else. This is the harness's leakage tripwire, not a product result |
| T-W1 profile, WE winery-grouped test | per-axis Spearman, macro-F1, within-±1 accuracy | B1 grape × colour lookup | First principles; **no published identity → structure benchmark was found**. Body and tannin: ρ 0.45–0.70, within-±1 band 85–95%. Acidity ρ 0.2–0.5 (the LLM corpus skews high; critics mention acidity selectively). Sweetness: report macro-F1 only, since ~78% is "dry" (A §5). Gain of M1/M2 over B1: Δρ +0.02 to +0.10 | M1 fails to beat B1 on ≥3 axes with a CI excluding 0 → **ship the lookup table** (explainable, cheap) and stop the ladder for T-W1. Parser precision < 0.85 on an axis → drop that axis |
| Incumbent audit (L0 vs B1) | same | B1 | Hypothesis: L0 ≈ B1, because "inferred" means a typical style profile (F §4) | L0 is significantly **below** B1 → product finding: the `/cellar` "estimated" source should be replaced by B1/M1. That goes to the founder (§6) |
| T-W2 on WineSensed napping | Spearman (ranker similarity vs proximity) | R1 identity rule; R0 random | ρ 0.10–0.40 (lay tasters; local 5-wine sessions). The paper's own alignment numbers were **not verified** this pass. CI ≈ ±0.15 at 108 wines (Fisher-z: ρ 0.5 → [0.33, 0.64]) | R3/R4 not above R1 with a CI excluding 0 on **both** WineSensed and X-Wines → **v1 ships R1 plus an R3 tie-break only**, and the OD-164 answer says so. R1 not above R0 → the yardstick cannot discriminate. Redirect effort to Studio and tech-sheet gold rather than more models |
| T-W2 on X-Wines co-liking | NDCG@3 within the price band | R1 | Δ NDCG +0.00 to +0.08 over R1 (first principles: co-liking mostly tracks type, price and region, which R1 already uses) | as above |
| Zenodo 16 / FactoMineR 21 | Spearman on pairwise distances | R1 | Uninformative for gating. At n = 16 items even ρ = 0.5 has CI [−0.03, 0.81] (computed) | Never a gate. Reported as axis sanity |
| Studio floors (ADR 0163, Proposed) | Wilson lower bound | — | Computed this pass. Inferred floor 0.80: **62** verdicts at 90% observed accuracy, 246 at 85%. Recalled floor 0.90: 139 at 95%. Sourced 0.95: 73 with **no errors** | An axis below 0.80 after 250 verdicts → it never displays uncoarsened. Coarsen to 3 bands and re-test |
| T-D1 whisky, leave-one-distillery-out | per-dimension Spearman | region mean; L&L–Wishart agreement as ceiling | ρ 0.3–0.6 for smoky and medicinal (peated is a strong prior); near 0 for floral and tobacco | Not above the region mean → whisky substitution stays rule-based |
| T-P1 SommBench test (800) | MCC with 95% CI | P0 dict; PL (our LLM run); published gemini-2.5-flash **0.39**, gpt-4.1 0.25 (Brach 2026) | P2/P3: 0.15–0.40. CI ≈ ±0.065 at n = 800 (computed) | P3 lower CI ≤ P0's, or not above PL → **no pairing score ships**. Pairing stays `/ask` model-knowledge (ADR 0145) |
| T-F1 SVT grouped test | MAE (0–100) per taste; interval coverage | F0 group mean | Sweet, salt, fat from composition: MAE 8–14. Bitter, umami, sour: near F0 (no composition proxy; FDC has no free glutamate or TA; H §2.1). Context: Tagkopoulos hybrid MAE sweet 7.6, sour 6.3, umami 6.1, salt 9.3 **with recipe quantities** | Not below F0 on sweet / salt / fat → stop food. Pairing then uses ingredient-presence flags only, at low `_conf` |
| T-F2 dishes without quantities | MAE; 80% interval coverage | F0 | MAE 12–20, by design wider than Tagkopoulos. Coverage target 0.75–0.85 | Coverage < 0.65 → the intervals lie. Widen or withdraw food estimates |
| In-product (M9) attach-rate test | two-proportion | pre-period / matched pairs | Computed: 5% → 8% attach needs **~1,060 checks per arm** that contain the dish; 10% → 15% needs ~690 | Volume below that → report "not yet measurable". Never extrapolate from sims |

---

## 6. What Mudavym gets

| Route | What appears | Honesty label (ADR 0163 words) | Gate before it appears | How success is observed at a real house |
|---|---|---|---|---|
| `/recommendations` `stockout_imminent`; vendor substitution reply on `/orders`; `/receiving` mismatch; one-tap `VINTAGE_SUB` | Up to 3 substitutes from the house list or the vendor's offer, inside the price band, each with 1–3 axis reasons ("lighter body, same acidity") | "Closest in style on your list — **estimated** from grape, region and price; not tasted" | M3 passes, **or** R1 ships alone as "same type, region and price band". An ADR is drafted from the M3 OD-164 note; the founder locks it | Impression row with ranker version (Capture N2), then choice, then the substitute's 30-day velocity ÷ the original's trailing 90-day velocity, plus returns or credits. **Team-draft interleaving** of R1 vs R3 lists works at low traffic |
| `/recommendations` `dead_stock_capital`, `puzzle_activation`, `revenue_concentration` | The prose "adjacent wines" and "flight" names actual wines: neighbours of the top sellers among idle wines, and a 3-wine flight ordered by body | "Style neighbours — **estimated**" | Same as above | Randomised holdout among idle wines (half named in the advice); sell-through over 4 weeks after "Act"; `recommendation_action_history` |
| `/promotions` offer; `/cellar` "Bring into the cellar" | "Closest bottle you already list: X" (cannibalisation) and "fills an empty cell: light-bodied white under $60" (gap) | "**estimated**" | M3 | Rate of later "dead stock" flags on new listings. Weak; reported as descriptive only |
| `/cellar` BottleLeaf | Per-axis 5-tick bars from the lab model in place of Haiku, **only for axes past the Studio floor** | "estimated", per cell; no `_conf` number until G6 | M2 beats L0, plus M4 floors, plus ADR 0163 locked | Reviewer correction rate on displayed axes |
| `/studio/queue` | Cells ordered by expected information gain (low `_conf` × stocked × high traffic); pre-filled estimates | internal | M2 | Verdicts per hour; agreement; calibration drift |
| `/whiskey`, `/beer` | Substitutes by style rule; whisky flavor neighbours only if T-D1 passes | "same style" / "estimated" | M5 | as the first row |
| `/recommendations` `pairing_promotion`; `/ask` | Dish-name × wine suggestions for houses whose POS names dishes | "Suggested pairing — **estimated** by a model checked against one expert's 800 judgements; not from the house's books" | M6 + fork F5 + real dish names | Attach rate on promoted pairs vs matched unpromoted pairs; FDR-corrected basket lift |
| research.mudavym.com (later) | Model cards: metrics vs baseline, CIs, n, data cards with licence tags | origin badges on every number | Founder's word | — |

**Still not possible at the end of this program:**

- a displayed quality or critic-like score;
- generated tasting notes;
- guest-level taste;
- a sell-through forecast for a new listing;
- any claim validated **on a Mudavym house** before a real POS house runs;
- validated Turkish dish taste: no Turkish panel exists (H §10);
- rakı × meze pairing gold: none exists;
- sim-to-real transfer: unproven, and stated as such.

---

## 7. Sequence (one lab session, dependency order; each gate is judged on real data)

| M | When | Work (board workstream) | Deliverable | Gate to proceed |
|---|---|---|---|---|
| **M0** | days 1–2 | Harness: cards, the guard in `evaluate()` with its mutation test, committed splits, test-touch counter, `space.py` v0 (`real-data-eval`, `wine-quality-model`) | Repo scaffold; UCI smoke on a fixed deduplicated split | UCI RF/GBM deduplicated MAD reproduces this pass's probe within ±0.03; the guard refuses a synthetic card; every card has a licence tag |
| **M1** | days 3–6 | Rankers R0, R1, R2, RL vs WineSensed napping and X-Wines Slim co-liking; the incumbent Haiku prompt re-run on yardstick wines (needs API credit) (`real-data-eval`) | **Artifact v1 (private):** "Is today's substitution rule better than random, and is the LLM profile better than the rule?" | R1 vs R0 is separable on ≥1 yardstick (CI excludes 0). If not, M3 is re-scoped to label collection before modelling |
| **M1b** | days 5–6 | Basket-gate null calibration on the Tuzlu and service.py seeds (`pairing-simulator`, instrument only) | False-pairing rate with and without BH; an OD candidate for product | none (instrument finding) |
| **M2** | weeks 2–3 | Lexicon parser + 400 hand labels (`wine-notes-parser`); T-W1 ladder B0 → M2; L0 audit; calibration | Artifact v2: profiles vs grape lookup vs Haiku, per axis | Parser precision ≥ 0.85 on ≥4 axes; M1 > B1 on ≥3 axes; ECE ≤ 0.05 on validation. Else ship B1 |
| **M3** | weeks 3–4 | R3/R4 on all yardsticks; X-Wines Full; T-W2v variance check; **OD-164 research note** (data, confidence, recommendation); ADR draft for the founder | Artifact v3 + OD-164 note | R3/R4 > R1 on WineSensed **and** X-Wines → recommend R3 or R4. Else recommend R1 + tie-break, honestly |
| **M4** | starts when F4 resolves | Studio active learning: uncertainty-ordered queue export; tech-sheet "sourced" collection for 150 wines | Gold set v1; first Wilson bounds per axis | ≥62 verdicts per axis at ≥90%; the Wilson bound clears 0.80 for the axes proposed for display |
| **M5** | weeks 5–6 | Whisky (Wishart, L&L), beer (aspects, style baseline) | Artifact v4 | T-D1/T-D2 beat their style or region baselines. Else rules only |
| **M6** | weeks 6–8 | Pairing P0 → P4 + PL on the SommBench dev/test split; direction-of-effect tests (`pairing-model`) | Artifact v5 | P3 lower CI > P0 and above PL; all monotonicity tests pass |
| **M7** | weeks 8–10 | FDC + SVT join (`food-ingredient-db`); T-F1; T-F2 with conformal intervals (`food-dish-aggregator`) | Artifact v6 | F2 < F0 on sweet, salt and fat; coverage 0.75–0.85 |
| **M8** | after M6 | Planted-structure recovery sims (`pairing-simulator`) | Volume table for M9 | none |
| **M9** | when a real POS house runs, after F6 | Online: interleaving (D1), idle-wine holdout (D2), attach-rate test (D4) (`sim-to-real-tuning`, renamed "online evaluation") | First in-house numbers | Volumes from the M8 table reached |

**Board suggestions** (the lab's own call):

- Add `substitution-ranker` and `studio-active-learning` workstreams.
- `tastiness-model` stays unclaimed until fork F3 is answered.

---

## 8. Top 5 risks

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Circular evaluation through LLM labels or contamination.** Haiku profiles look like labels. LLMs may have memorised WE and SommBench. Haiku was fed menu categories | The origin guard in code. LLMs are only ever *predictors*. Contamination is flagged on WE and SommBench rows. Headline comparisons are repeated on Studio, tech-sheet and menu-note sets. No Haiku ranker is scored on menu co-membership |
| 2 | **Real yardsticks are thin and shifted.** 16/21/108 wines; lay Danish tasters; one sommelier; Dutch foods; no Turkish data | Intervals always. Gates use only sets with ≥100 independent items. In-distribution gold is built early (Studio, tech sheets). Every claim says which population it holds for |
| 3 | **The baseline wins** (identity rule ≈ flavor ranker), and sunk cost pushes the model anyway | Stop rules are pre-registered in `EXPERIMENTS.md` before the test touch. "R1 + tie-break" is a first-class outcome of M3 |
| 4 | **Sim and real mix in production.** Tuzlu is unlabelled; the basket gate turns noise into "pairings"; notebooks fall back to synthetic data silently (Z R1) | The lab reads no production POS for evaluation (F6). M1b quantifies the gate's false-positive rate. Sims run offline with seed and commit |
| 5 | **Licence or ToS taint reaches shipped weights.** NC/ND/SA terms and Vivino ToS §6 | `ship_ok` on every card. A model's card inherits the most restrictive upstream terms. Shipped paths train only on `ship_ok` data unless F2 says otherwise |

---

## 9. Open forks for the founder (only the genuine ones)

**F1. Is the lab's first product customer OD-164 substitution, with the "adjacent wines / flight" text?**

- Option (a) substitution first. M1–M3 answer OD-164's own "what would settle it".
- Option (b) Studio labels first.
- Option (c) pairing first. Pairing has the most appeal, but its product use is gated by A15 and needs real POS data.
- **Recommendation: (a).**

**F2. May weights trained on non-commercial, no-derivatives or ToS-restricted data reach the product?**

- Ruling (2) settles their **lab** use. It does not say whether a model trained on them may
  ship, or whether Vivino ToS §6 (no ML benchmarking) is covered for WineSensed evaluation.
- Option (a) eval-only for anything that ships. The shipped profile model then trains on
  X-Wines, Studio and tech sheets. It is weaker, but clean.
- Option (b) allow it, with the tag shown on the model card.
- Option (c) ask counsel first.
- **Recommendation: (a) now, (c) before research.mudavym.com publishes anything.**

**F3. "Equal quality" in OD-164.**

- Option (a) price band only in v1. No quality model.
- Option (b) an internal, never-displayed quality tie-break from X-Wines consumer ratings.
- Option (c) a displayed quality estimate. ADR 0163 §1 forbids this.
- **Recommendation: (a).** Revisit (b) after M3.

**F4. Who makes the real labels?**

- The labels needed:
  - 400 hand-banded notes to validate the parser (≈ 6–8 person-hours);
  - ≥62 Studio verdicts per axis × 6 axes.
- `/studio/queue` admits only `developer` and `review_admin` today (`App.tsx:253-256`), so
  sommeliers (`certified_contributor`) cannot reach it.
- Option (a) the founder labels.
- Option (b) a paid sommelier contractor, plus opening the queue to `certified_contributor`.
  That is a product change outside the lab.
- **Recommendation: (b).**

**F5. Dish-name-level pairing on product surfaces before A15 reverses?**

- The lab researches pairing on external data either way.
- Option (a) product use waits for A15's triggers.
- Option (b) allow dish *names* as the unit (BEVERAGE_CATALOGUE_PLAN §9) once M6 passes and a
  real house's POS names dishes.
- **Recommendation: (b).**

**F6. A write-time `data_origin` label (real / derived / synthetic) on tenants and rows** (Z fork 2).

- No in-house measurement (M9) can be trusted without it.
- **Recommendation: yes, before M9.** It is a schema decision.

**Records owed (not forks):**

- The R93 clarification ("does not bind the lab") is in no ADR or OD. Record it.
- A lab charter ADR (scope, truth rules, licence posture) should precede the first merge.

---

## 10. Shortcuts and limits of this design (CLAUDE.md §0.5)

**What I read:**

- Maps A, B, C, D, E, G, H and Z were read in full.
- F was read to line 235, which skips its command appendix.
- No large planning doc was opened. ADR 0163, WIF and ROADMAP are cited through the maps.

**What I did not verify:**

- Several expected ranges (T-W1, T-W2 and the whisky, pairing and food model rows) are
  **first-principles estimates**. No benchmark was found for identity → structure or for
  substitution. The WineSensed paper's own alignment numbers and any Wine Enthusiast
  text → points RMSE were searched for and **not verified**.
- No external dataset was downloaded. WE, X-Wines and WineSensed sizes after deduplication and
  axis-mention filtering are unmeasured.

**What I did measure:**

- The UCI numbers are one 5-fold CV run (seed 0) from `uci_probe.py`, not the fixed split M0
  will commit.
- The menu-section counts are a quick grep. Its precision was not checked line by line beyond
  the two menus named.

**Not checked:** whether `space.py` exists. The board names it, but the lab worktree
`ws/wine-inventory-6051ef` has no `research/` directory, so this design states the space from
the task's axis list.
