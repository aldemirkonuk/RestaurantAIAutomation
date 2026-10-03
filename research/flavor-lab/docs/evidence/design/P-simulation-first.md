# Flavor Prediction Lab: research program (angle P, simulation-first, steelmanned)

> Evidence copy (2026-10-02): written by the lab's design workflow in session 6051ef and copied here unchanged except for bracketed corrections. Scratchpad paths inside it were session-local and no longer exist. The decision it led to is ADR 0263 (rulings 10-16).

Status: a design proposal written 2026-10-02 in a read-only pass. **Nothing here is decided.** If accepted, it needs an ADR plus OPEN-DECISIONS rows (CLAUDE.md §0.1-2). Repo state comes from phase-0 maps A–H and Z (`scratchpad/lab-phase0/`).

Evidence tags used throughout:

| Tag | Meaning |
|---|---|
| **[M]** | Measured in this pass, with the method stated |
| **[P]** | Read from the paper's full text |
| **[P~]** | From an abstract or search summary; not checked against the paper |
| **[R]** | Taken from a phase-0 map |
| **[F]** | First-principles estimate, to be measured |

---

## 0. The prompt, steelmanned, and where it needs fixing

**Steelman.** The prompt orders the work as rules simulator → synthetic data → models → reality check. That order is defensible for one reason: Mudavym has **no real taste or pairing outcome at all** [R: Z, A, B].

- Every sensory value in the repo comes from an LLM, a template, or an unknown origin.
- POS data is 100% synthetic.
- No pairing has ever been evaluated.

A simulator written down first does four things:

1. **It makes the domain theory explicit and falsifiable.** Each rule becomes a signed, weighted feature with an evidence class.
2. **It lets every pipeline be tested against known truth before any scarce real label is spent.**
3. **It sizes the human labelling the lab must buy.** This means power analysis for gold sets.
4. **It turns the "reality check" into a test with known detection power** instead of a vibe.

The prompt's own last line keeps this honest: *a working baseline evaluated on real data beats an elaborate model evaluated only on simulation*. This program enforces that line mechanically (§4.3).

**Where the prompt is wrong or underspecified.** Each fix is applied in the sections below.

| # | Prompt says | Fix | Why |
|---|---|---|---|
| X1 | "Validated on published reviews with scores and on UCI" (P1 notes parser) | UCI and review scores cannot validate a **parser**. The parser is validated against human-annotated notes (~350, double-annotated). UCI is only a harness proof. | UCI has no text. Scores measure quality, not acidity or body. [R: G] |
| X2 | Treats the wine module as data-rich | The "comprehensive" wine module is comprehensive in **schema**, not data. Stocked production wines: 173, of which 13 have structure, and 7 of those 13 are template [R: A]. | The product-critical model is **metadata → vector**: menu-line identity has no notes. |
| X3 | Fish rule: "tannin clashes with fish oils" | Respecify as an **iron × fish-oil** clash. Red colour is a proxy for iron, because iron is not in the space. | Tamura 2009 [P~, via H]: the fishy aftertaste is driven by ferrous iron in the wine, not tannin. |
| X4 | "Tannin clashes with umami" | Keep the rule, but with a prior **centred on 0** and labelled UNVERIFIED. | No measured source was found [R: H §7]. |
| X5 | Wine acidity ≥ dish acidity as a hard rule | On a common scale the rule is **almost never active**. Make it a soft, relative term instead. See the note after this table. | **[M]** SVT (Spectrum 0–100) |
| X6 | Wine sweetness ≥ dish sweetness | This rule **is** active, but SVT has **no fortified or dessert-wine anchor**. Dessert-wine sweetness is extrapolated and labelled as such. | **[M]** 186/515 foods (36%) are sweeter than the sweetest SVT wine (17); 101 (20%) are above 40. |
| X7 | `bitterness_tannin` and `heat_spice` are single dimensions | Split them: bitterness vs astringency, and alcohol warmth (ABV) vs pungency (capsaicin). The prompt's names are kept as derived views. Final choice by ablation (§3.4). | **[M]** SVT: Merlot 13% bitter 35 vs 0% bitter 11; Chardonnay 31 vs 11. Ethanol drives perceived bitterness. Trevisani 2002 [P~]: ethanol lowers the TRPV1 threshold. One dimension cannot hold "alcohol amplifies chili". |
| X8 | Simulator fitting to real data is "optional" | **Mandatory.** It is the core of the reality check (§4.4). | Fitting the simulator's parameters to real data *is* fitting a logistic model on rule features. The fitted simulator is model rung 2. |
| X9 | Food aroma, acidity, umami and heat all from "curated lookups, low conf" | Acidity (sour) and umami **are** validatable on SVT. Food **aroma** and **heat** have no ground truth and stay DERIVED, uncalibrated. | SVT carries sour and umami panel means [R: H; M]. No open dish-capsaicin table exists [R: H]. |
| X10 | "Recipe ratings" as a reality check | Demote it. Ratings measure popularity and execution, not pairing or taste dimensions. The corpora are banned or ungranted anyway. | ADR 0048 bans RecipeNLG and Recipe1M+; Food.com has no grant [R: D, H]. |
| X11 | "Expert tables, sommelier recommendations" (P5) | Copyrighted pairing books cannot be ingested. The one open sommelier set has a **pool shortcut** that must be neutralised (§2.4). | **[M]** SommBench FWP, §2.4 |
| X12 | Pairing listed before the food featuriser exists | Pairing needs a dish → vector featuriser. The order makes P3/P5 un-runnable until P2 lands. This is a sequencing fork (F2). | Dependency |

Note on X5. On SVT, wines score sour 31–47. Only 11 of 515 non-beverage foods (2.1%) exceed 47, and 32 (6.2%) exceed 31. A hard rule therefore adds almost no information. The working form is a soft term `relu(dish_sour − wine_acid_on_common_scale)`, plus a within-wine-range rank.

---

## 1. Targets

### 1.1 Shared space, as given and as proposed

**v0 (prompt contract, kept as the reporting surface)**

- Basic dimensions: acidity, sweetness, bitterness_tannin, fat, salt, umami, body, intensity, heat_spice. Each is 0–1 and has a `_conf`.
- Aroma families: fruit (red / black / citrus / tropical / stone), floral, herbal, spice, earthy, oak/toast, savory.

**v0.1 (lab-internal; extra columns that never replace v0 until an ADR)**

- `bitterness` and `astringency` replace `bitterness_tannin`.
- `alcohol_warmth` and `pungency` replace `heat_spice`.
- New dimension: `carbonation`.
- New aroma families, filling gaps the phase-0 maps found:
  - orchard (apple/pear; 507 rows today have no home) [R: A]
  - lees/autolytic
  - dried fruit/honey
  - oxidative/nutty
  - smoke/peat (whisky)
  - anise (rakı, ouzo)
  - roast/coffee (beer, coffee)
- For wine, `fat`, `salt` and `umami` are `null`, never 0. They are dish-side dimensions.
- **Common-scale anchor:** the six basic tastes are also stored on the SVT Spectrum 0–100 scale (`*_svt100`). This puts the "wine ≥ dish" rules on one panel scale.

**Every value carries three fields**

- `value`.
- `_src`: the origin class from §2.1.
- `_conf`: the calibrated probability that the true value lies within ±0.15 of `value` (one band).
  - It is estimated by split-conformal or reliability fitting on a real holdout of the same source class.
  - If no such holdout exists, then `_conf = null` and `conf_status = "uncalibrated"`. This honours ADR 0163 G6 ("never shown as confidence until calibrated") [R: B].
  - Today's per-row constants (0.80 / 0.50 / 0.0) [R: A] are not confidences under this definition.

### 1.2 Target list

| ID | Input → output | Scale | Status |
|---|---|---|---|
| **W-T1** | Tasting-note text → v0/v0.1 wine vector | 0–1 per dimension; aroma families multi-label | Core. This is the bridge from text to vectors. |
| **W-T3** | Menu-line identity (producer, name, vintage, region, grape, colour, ABV, price) → wine vector | 0–1 + `_conf` | **Product-critical.** Stocked wines have no notes [R: A, E]. Trained on W-T1 output (derived-from-real). |
| **W-T2a** | UCI physicochemistry → quality | 0–10 ordinal | Harness proof only; not a product target. |
| **W-T2b** | Review text (and metadata) → points | 80–100 | Internal only; no lawful display slot (ADR 0163) [R: B]. |
| **W-T2c** | Metadata → consumer rating | 1–5 | Internal only; same reason. |
| **W-T4** | Wine pair → perceptual similarity / substitute rank | Distance; rank | Feeds OD-164 substitution and the idle-stock "adjacent wines" rule [R: E]. |
| **D-T1** | Beer review text → aspects (aroma, palate, taste, overall); style → v0.1 prior | 1–5; 0–1 | Other drinks, in order: beer |
| **D-T2** | Whisky distillery → 12-attribute profile | Lookup, not a model | 86 distilleries (DERIVED-HAND) [R: G] |
| **D-T3** | Sake → Sakenowa 6 axes | 0–1 | DERIVED-TEXT [R: G] |
| **D-T4** | Coffee origin/process/altitude → CQI attribute scores | 6–10 | **Never predict the CQI total from its parts** (leakage) [R: G] |
| **D-T5** | Cocktail spec → taste vector, by mixing | 0–1 | SensoMineR cocktail panel [R: G] |
| **F-T1** | Food (composition / description) → sweet, sour, bitter, umami, salt, fat | SVT 0–100 → 0–1 | Validatable on SVT |
| **F-T2** | Dish (ingredients × quantity × cooking) → vector | 0–1 + `_conf` | Aggregation is DERIVED. Validated only where a real recipe-level panel exists (Tagkopoulos set, licence unchecked). |
| **F-T3** | Food → aroma families, heat | 0–1 | No ground truth. Output is DERIVED, `conf_status = uncalibrated`. |
| **P-T1** | (wine vector, dish vector) → P(good pairing) | 0–1 calibrated | Real eval on SommBench (positive-pool protocol) and an owned expert set |
| **P-T2** | Dish → ranked wines from a list | precision@k, recall@k | The product shape of P-T1 |

### 1.3 Not worth predicting now, and why

| Item | Why not |
|---|---|
| **Individual guest liking** | No guest data. Guests are locked out (ADR 0181) [R: E]. |
| **Displayed quality or critic scores** | ADR 0163 forbids inferring critic scores. Quality stays an internal ranking feature. |
| **Generated tasting notes** | ADR 0163 says tasting notes are never inferred; ADR 0020 forbids fabrication. W-T1 parses notes; it never writes them. |
| **Vintage deltas** | No open data. Vintage charts are proprietary. Nothing to validate against. |
| **Dish tastiness from recipe ratings** | Popularity ≠ taste. The corpora are banned or ungranted [R: D, H]. |
| **Pairing from shared compounds** | Called "now-discredited" by Spence 2020 [P~, via H]. Kept only as a 0-centred simulator term so the data can speak. |
| **Co-purchase lift as a pairing label** | POS is 100% synthetic [R: D, Z]. Revisit after real POS. |
| **Rakı / meze pairing compatibility** | Zero data, no Turkish panel [R: H, Z]. Any number would be invented. |
| **UCI quality as a product feature** | Our wines have no lab physicochemistry. UCI is vinho verde, 2004–07 [P]. |

---

## 2. Ground truth per target

### 2.1 Origin classes

Every dataset card in `data/registry.yaml` carries one origin class and one licence tag.

**Origin classes**

| Class | Meaning |
|---|---|
| REAL-PANEL | Trained sensory panel |
| REAL-EXPERT | Critic or sommelier judgement |
| REAL-CONSUMER | Ratings |
| REAL-HAND | Human annotation of a real artefact |
| DERIVED-TEXT | Parser output on real text |
| DERIVED-HAND | Hand-coded from published text, e.g. Whisky Classified |
| DERIVED-RULE | Fails the rule-vs-rule test (§4.3) |
| PLATFORM-LABEL | Undocumented platform metadata |
| COMPOSITION | Instrumental measurement |
| LEXICON | Presence-only |
| LLM | LLM output |
| SYNTHETIC | Simulator output, with `sim_version` and `seed` |

**Licence tags:** SPDX id, `ToS-RESTRICTED`, `ALL-RIGHTS-RESERVED`, `CONFLICTED`, `UNKNOWN`, `NONE-STATED`.

Both fields propagate through lineage. A model is `product_eligible` only if every training input is commercially clear (§8 R4).

### 2.2 Wine

| Target | Dataset | Size | Label | Licence | Split | Leakage risks |
|---|---|---|---|---|---|---|
| W-T1 | **Owned gold notes** (to build): WE notes double-annotated on a 5-level ordinal per dimension, plus aroma multi-label | ~350 (100 dev, 250 sealed test) | REAL-HAND | Annotations lab-owned; the note text is WE (NC) | Stratified by taster × colour; dev/test grouped by winery | Annotators seeing parser output (forbid); taster idiolect |
| W-T1 (axis sanity) | Zenodo 1213610 | 16 wines × 16 panelists × 33 descriptors | REAL-PANEL | CC-BY-4.0 | Whole set is test-only | Too small to train on |
| W-T2a | UCI Wine Quality | 6,497 (1,599 red / 4,898 white). Exact duplicates: 240 red / 937 white. Dedup gives 1,359 / 3,961 [R: G] | REAL-EXPERT; median of ≥3 assessors; ordinal | CC-BY-4.0 | Dedup, then stratified 60/20/20 per colour, fixed seed. No producer id exists, so no grouping is possible (say so). | Duplicates. Cortez used 20 × 5-fold CV **with duplicates** [P]. |
| W-T2b + W-T1 inputs | Wine Enthusiast 130k v2 | ~130k reviews | REAL-EXPERT points + text | CC-BY-NC-SA-4.0 (Kaggle uploader) **and** ALL-RIGHTS-RESERVED upstream (WE text) | GroupKFold by winery; taster held as a covariate and also as a held-out-taster split | Duplicate reviews (dedupe on text hash); same wine across vintages; description length correlates with points [P~] |
| W-T2c, W-T3 indep. labels | X-Wines | 100,646 wines, 21M ratings; Body, Acidity, Harmonize | REAL-CONSUMER ratings; PLATFORM-LABEL for Body, Acidity, Harmonize | CC0 (uploader); source platform unnamed (UPSTREAM-UNKNOWN) | By wine, then by winery | **Rule-vs-rule test first** (§4.3). Harmonize may be a lookup on Type+Grapes. |
| W-T3 indep. labels | `WineDataset.csv` (repo) | 1,290 UK retailer rows with Style labels | PLATFORM-LABEL | UNKNOWN; eval-only | Whole set is test | Retailer copy may itself be templated |
| W-T3 head-to-head | Mudavym enriched values (Haiku / Opus / template) | ~2.5k rows [R: A] | **LLM** | n/a | Never gold; a **competitor baseline** only | Mislabelled generator (`load_enriched_wines.py:203`) [R: A] |
| W-T3, W-T4 | Studio reviewer approvals | 3 today [R: E] | REAL-EXPERT | Lab-owned | Grows; sealed per release | Queue admits only developer/review_admin [R: E] |
| W-T4 | WineSensed napping | 108 wines, 256 lay tasters, >5k distances; 5 wines per session | REAL-CONSUMER (perceptual) | CC-BY-NC-ND-4.0 **and** Vivino ToS ML ban → ToS-RESTRICTED; **eval-only** | Test-only. Bootstrap CI by session. | Within-session context effects |
| W-T4 | X-Wines co-ratings | as above | REAL-CONSUMER | CC0 / UPSTREAM-UNKNOWN | By user | Popularity confound |

### 2.3 Other drinks and food

| Target | Dataset | Size | Label | Licence | Split | Leakage |
|---|---|---|---|---|---|---|
| D-T1 | BeerAdvocate / RateBeer (UCSD McAuley) | Size per G map | REAL-CONSUMER aspects + text | NONE-STATED; SNAP removal requested → **eval-only** | By beer, then brewery | Same user rating many beers; style label leaks the taste profile |
| D-T1 prior | ruthgn word-count profiles | per G | DERIVED-TEXT | per G | — | — |
| D-T2 | Whisky Classified | 86 × 12 | DERIVED-HAND | UNKNOWN | Lookup only | Values compressed to {0..4} [R: G] |
| D-T2 | Lapointe & Legendre | 109 × 68 | DERIVED-HAND | UNKNOWN | Lookup only | — |
| D-T3 | Sakenowa | per G | DERIVED-TEXT | Commercial use allowed with attribution | By brewery | — |
| D-T4 | CQI arabica | 1,311 | REAL-EXPERT (cupping) | per G | By farm/owner | **Total = sum of parts**; scores compressed (median 82.5) |
| D-T5 | SensoMineR cocktail | Small panel | REAL-PANEL | GPL (package data) | LOO by cocktail | Tiny |
| F-T1 | **SVT** (Dutch Sensory Taste database) | 627 foods; 594 non-reference; median 9 assessors; median SE 1–3 points **[M]** | REAL-PANEL; mean, SD, SE, n per taste | **CC-BY-SA-4.0** (processed SVT must stay share-alike) | GroupKFold by `Food_group_EN` (out-of-group) **and** by `NEVO_code` (near-duplicate brands and preparations) | Same product across preparations; group-mean baselines are strong (§5) |
| F-T1 inputs | NEVO (via `NEVO_code`), USDA FDC | Composition | COMPOSITION | NEVO terms: VERIFY; FDC: CC0 | — | Composition fields that are tastes in disguise, e.g. "sugars" for sweet: this is legitimate, but it is reported. |
| F-T1 aroma inputs | FlavorDB, FooDB | Presence-only compounds | LEXICON | CC-BY-NC-SA-3.0 / CC-BY-NC-4.0 → features only, not product-eligible | — | — |
| F-T2 | Tagkopoulos et al. 2026 (arXiv 2604.20206) | 70 recipes / 209 ingredients | REAL-PANEL (recipe level) | UNKNOWN; check before use | Test-only | Their MAEs are recipe-level and not comparable to SVT food-level |
| F-T2 inputs | Meyhouse 65 (DERIVED, LLM-vision transcribed), Vanilla Antalya 69 (REAL, scraped) [R: D] | 134 dishes | Identity only, no taste labels | Venue's | — | — |

### 2.4 Pairing, including a measured flaw in the one open sommelier set

| Target | Dataset | Size | Label | Licence | Split |
|---|---|---|---|---|---|
| P-T1/P-T2 | **SommBench FWP** | 1,000 rows (500 yes / 500 no), 461 wines, 482 recipes **[M]** | REAL-EXPERT, but **one sommelier**; random negatives [R: H] | CONFLICTED (three statements; CC-BY-NC-4.0 is the most restrictive) → eval-only | Positive-pool ranking protocol, dev/test split by recipe (below) |
| P-T1 | **Owned expert pairing set** (to build): in-distribution dishes (incl. meze), stocked wine styles, near-miss negatives | Target ~700 judged pairs (sized in §4.2) | REAL-EXPERT | Lab-owned | Grouped by dish |
| P-T1 | X-Wines Harmonize (40 tags) | per wine | PLATFORM-LABEL | CC0 / UPSTREAM-UNKNOWN | Used **only if** it fails to be reproduced by a ≤2-field lookup (§4.3) |
| P-T1 direction tests | ~10 measured interaction directions from the literature (fat ↓ astringency; salt ↓ bitterness; sugar ↓ burn; ethanol ↑ burn; iron × fish oil ↑ off-flavour) [R: H §7] | Qualitative | Sign only | Citations | Unit tests, not a metric |
| — | Menu PDFs | 1 item-level pairing in 67 PDFs [R: F] | Anecdote | — | Not usable |

**Measured flaw [M]: the SommBench pool shortcut**

Method: rows fetched from the HF datasets-server API (`sommify/sommbench`, config `fwp`, split `test`); scikit-learn; seed 0.

1. **Positive and negative pools are disjoint.**
   - 0 of 482 recipes appear with both labels.
   - Only 2 of 461 wines appear with both labels (111 positive-only, 348 negative-only).
   - The two pools differ on the surface: median recipe length is 17 characters for positives vs 34.5 for negatives, and HTML entities (`&#249;`) appear only in negatives (28 rows).
2. **A model that never sees the wine scores AUC 0.908.** Char 2–4-gram TF-IDF on the recipe text alone, with logistic regression and 5-fold GroupKFold by recipe, gives AUC **0.908**, MCC **0.631**.
   - Grouped by wine instead: AUC 0.967, MCC 0.800.
   - Wine name alone: AUC 0.689, MCC 0.208.
   - The best reported LLM has MCC **0.39** [R: H]. **A wine-blind text classifier beats every LLM on this benchmark.** The headline metric measures pool membership, not pairing.
3. **The positive pool is dessert- and fortified-heavy.**
   - 113 positive wines; the top 6 (tawny, PX, Vin Santo, Muscat…) hold 158 of 500 positives.
   - Colour × label: port 59 yes / 5 no, sherry 44 / 1, rosé 7 / 42.
4. **Wine identity is name + vintage + colour only.** Running it needs W-T3 (metadata → vector).

**Shortcut-free protocol (adopted here)**

- For each positive recipe, rank the sommelier's wine(s) against **all other positive-pool wines** (113 candidates).
- Metrics: recall@10, MRR, nDCG@10.
- Unlabelled candidates are not true negatives. This is a positive-unlabelled setting, so the scores are **lower bounds**.
- Random recall@10 ≈ **0.088 [M]**.
- Always report alongside it:
  - (a) recipe-only and wine-only shortcut AUCs, so the full-set number is never shown alone;
  - (b) a **popularity** baseline (rank wines by their dev-fold positive count);
  - (c) a **colour × dish-class** baseline.
- Dev/test split by recipe: ~70 dev / ~139 test of the 209 positive recipes. Report dessert and savoury strata separately.

---

## 3. Method

### 3.1 Rule: baselines first, always on fixed, hashed splits

Every result row reports `model, baseline, Δ, 95% CI (bootstrap by group), split_hash, seed, data lineage`. The baseline ladders per target:

| Target | Rung 0 (trivial) | Rung 1 (domain baseline) | Rung 2 | Rung 3 | Rung 4 (only if justified) |
|---|---|---|---|---|---|
| W-T1 | Majority level per dimension | Lexicon v0 (term → level; negation and intensifiers) | Rules + phrase patterns | Ordinal logistic on TF-IDF of annotated spans | Small fine-tuned encoder. Only if ≥ +0.05 κ over rung 3 on dev. |
| W-T3 | Global mean | **Grape mean**, then grape × region mean (hierarchical shrinkage) | + vintage, ABV, price band, colour (linear) | GBM | — |
| W-T2a | Median class | Ridge | Ordinal logistic | GBM / RF | — |
| W-T2b | Per-taster mean | Description length | TF-IDF ridge | GBM on TF-IDF + metadata | Encoder |
| W-T4 | Random | **Existing `/wines/:id/similar` rule** (same type and region, ±30% price) [R: E] | Cosine on W-T3 vectors | Learned metric (weights fitted on co-ratings) | — |
| D-T* | Style / kind mean | Lookup table | Linear | GBM | — |
| F-T1 | Global median | **Food-group mean** | Linear on composition (sugars, Na, fat, organic acids, glutamate where present) | GBM | — |
| P-T1 | Popularity; colour × dish-class | **Rule score** with textbook weights (sim-v0 prior means) | **Logistic on rule features** (= simulator fitted on real dev) | GBM on rule features + raw vectors | Neural. Only with ≥1,000 real labels. |

### 3.2 Features

- **Wine:** the W-T3 vector, `_conf` as an errors-in-variables weight, colour, ABV, RS band, and region climate band (derived).
- **Food:** the F-T1 vector, plus dish class (13 groups from SVT `Food_group_EN`, extended for meze), cooking method modifiers (grilled/fried/raw/braised: multiplicative fat/intensity adjustments, DERIVED), and quantity weights (ingredient mass share).
- **Pairing features** (one per rule, each tagged with an evidence class):

| f_k | Definition (common scale) | Evidence | Prior on φ_k |
|---|---|---|---|
| acid_gap | relu(dish_sour − wine_acid) | Practitioner; weakly measured (Eschevins 2019 principles) [P~] | +, wide |
| sweet_gap | relu(dish_sweet − wine_sweet) | Practitioner, broadly agreed | −, medium |
| astr_fat | wine_astr × dish_fat (incl. protein) | **Measured**: Peyrot des Gachons 2012; Madrigal-Galan & Heymann 2006 [P~] | + (softening), narrow |
| iron_fish | is_red × dish_fish_oil | **Measured**: Tamura 2009 [P~] | −, narrow |
| astr_umami | wine_astr × dish_umami | **UNVERIFIED** | 0-centred, wide |
| pung_alc | dish_pungency × wine_alcohol | **Measured**: Trevisani 2002 [P~] | −, narrow |
| pung_sugar | dish_pungency × wine_sweet | **Measured**: Nasrawi & Pangborn 1990 [P~] | + (relief), medium |
| salt_bitter | dish_salt × wine_bitter | **Measured** for bitterness: Breslin & Beauchamp 1997 [P~]; astringency is an extrapolation | +, medium |
| weight_match | −abs(wine_body − dish_intensity) | Harrington & Hammond 2006 [P~] | +, medium |
| aroma_share | cos(aroma_w, aroma_d) | Eschevins 2018: 1 of 2 experiments; Spence 2020 contra [P~] | 0-centred, wide |
| aroma_clash | Listed clash pairs | No source | 0-centred, wide |

### 3.3 How the shared space is used

- **One space for all kinds.** Wine, beer, sake, coffee and cocktail vectors all land in v0/v0.1. Kind-specific columns (IBU, SMV, peat) map in via documented, versioned transforms. Each transform is DERIVED and has a test.
- **The SVT common scale is the cross-modal bridge.** On it the "wine ≥ dish" rules compare like with like.
  - SVT contains wines, beers, ciders, whisky, coffee, tea and tonic **[M]**. A pilsner scores bitter 55–66, coffee 54–63.
  - These rows are the only REAL-PANEL anchors that tie drink vectors to food vectors. They are used to fit the per-kind 0–1 ↔ 0–100 maps.

### 3.4 Changing the space: ablation, not opinion

The v0 → v0.1 splits (bitter vs astringent, alcohol vs pungency, carbonation, new aroma families) are adopted inside the lab only if, on real dev data, they:

- improve W-T1 κ, or W-T4 Spearman, or P-T1 recall@10, with the CI excluding 0; **or**
- are required to express a measured direction test (pung_alc needs separate alcohol and pungency).

Promoting v0.1 to the product contract needs an ADR. The lab never edits the production schema.

---

## 4. Simulation: its exact role

### 4.1 Generator spec (sim-v0, then sim-v1)

**Items**

- sim-v0 (M1): Beta marginals chosen by hand. The goal is harness truth, not realism.
- sim-v1 (M7):
  - wine marginals and correlations drawn from W-T1 parser output on WE (DERIVED-TEXT);
  - food marginals from SVT (REAL-PANEL);
  - correlations via a Gaussian copula.

**Truth.** The latent pair score is `s = Σ φ_k f_k(w, d) + γ·g(w, d)`. Here `g` is an optional **unknown interaction**, used for misspecification worlds.

**Observation model**

- Features: `x_obs = x_true + η`. The scale of η is set from **measured** error, never guessed:
  - parser vs human gold (from M2);
  - SVT SE (median 1–3 points **[M]**);
  - WineSensed inter-person spread;
  - UCI assessor dispersion.
- Labels: a taster `t` with bias `b_t` and a style segment (congruent vs contrast weight). Then `y = 1[s + b_t + ε > τ]` with `ε ~ N(0, σ²)`.

**Selection model.** This reproduces how real label sets are made:

- **PU / pool selection**: the expert labels only positives; negatives come from a separate pool. This mimics SommBench.
- **Popularity skew**: a few wines dominate the positives.

**Worlds**

- Domain randomisation: φ is drawn from the §3.2 priors.
- Misspecified worlds: drop a rule, flip a sign (e.g. astr_umami), add γ ≠ 0, heavy-tailed ε.

**Grid**

- N ∈ {1e2, 1e3, 1e4, 1e5} pairs.
- σ ∈ {0.05, 0.1, 0.2, 0.4}.
- Seeds 0–9.

**Versioning.** Each generator is `sim-vX.Y` with a config hash. Every synthetic file records `origin=SYNTHETIC, sim_version, seed, config_hash`.

### 4.2 What the simulator is for, ranked by value

| # | Use | Concrete output | Labels produced? |
|---|---|---|---|
| U1 | **Harness truth** | Parameter recovery: fit rung 2 on sim and recover φ. Gate: in ≥90% of 100 seeds at N = 1e4, σ = 0.1, the true φ lies inside the 95% CI. A failure means a pipeline bug, found before real data is spent. | None that reach evaluation |
| U2 | **Power and sizing** | How many human labels are needed. See the arithmetic after this table. | Sample sizes |
| U3 | **Detection power of the reality check** | Can SommBench's ~139 test recipes distinguish the textbook world from a world with a flipped sign or γ ≠ 0? If not, P5 cannot falsify the rules on that set, and the report says so instead of claiming validation. | Power numbers |
| U4 | **Shortcut demonstration** | Generate PU-pool worlds with **no pairing signal** (all φ = 0) and show that pool-shortcut classifiers still reach high AUC. This proves the §2.4 protocol is needed. | Synthetic negative control |
| U5 | **Known-truth test of a live product analytic** | Mudavym's POS basket-affinity gate (lift > 1.3, p < 0.1, **no multiple-comparison correction**) [R: B]. On null baskets of real menu sizes, measure its false-discovery rate and the effect of a Benjamini–Hochberg correction. The result is routed to the product as a finding; the lab does not change product code. | FDR curve |
| U6 | **Prior / pretraining** (the prompt's main use) | Sim-pretrained vs real-only vs sim + real, **evaluated only on real test**. Expected gain 0 to +0.05 AUC, possibly negative (§5). | SYNTHETIC training data only |
| U7 | **Extrapolation** where no real data exists (dessert-wine sweetness above SVT range, rakı, meze) | Output labelled `SYNTHETIC-PRIOR`. Never shown in the product, never in a "validated" column. | Internal only |

Sizing arithmetic for U2:

- **Owned expert pairing set:** at φ_MCC ≈ 0.35, SE ≈ (1 − φ²)/√n. n = 700 gives ±0.065 (95%).
- **Gold notes:** an accuracy of 0.8 estimated to ±0.05 needs n ≈ 1.96²·0.16/0.0025 ≈ 246, so 250 sealed.
- **ADR 0163 display floor:** a Wilson lower bound ≥ 0.95 needs ≥ 73 judged items, all correct [R: B].
- The simulator refines these numbers for grouped designs (design effect from per-dish clustering).

**What simulation cannot do (stated so no one expects it):**

- It cannot add information beyond the rules it encodes. A model trained on sim data learns φ priors, nothing else.
- It gives nothing for W-T1, W-T2, W-T3 or W-T4. Those are wine-only targets with real or derived-from-real data, and **no synthetic training data is generated for them**.
- **No LLM-written tasting notes or pairings are ever simulated or used as labels.** LLM values appear only as a named competitor baseline (Haiku values; gemini MCC 0.39).

### 4.3 How circularity is prevented: mechanisms, not intentions

1. **Lineage guard.** `flavorlab.eval.final_eval()` raises if any test-set lineage node is SYNTHETIC, LLM or DERIVED-RULE.
   - A test **mutates the guard** (removes the check) and must fail. This is the repo's "checks cannot see their own removal" rule.
2. **Rule-vs-rule test, run on every candidate label set before use.** If a lookup on ≤2 input fields reproduces the labels at ≥90% accuracy (or Spearman ≥ 0.9), the set is downgraded to DERIVED-RULE and excluded from final evaluation.
   - Example: X-Wines Harmonize from Type + Grapes; Body from grape.
3. **Rules are never their own yardstick.** No label is ever produced by the rule set, or by an LLM prompted with pairing rules, and then used to grade the rules.
4. **Sealed tests.** Each split file is hashed at M0. Tuning happens on dev only. Opening a test set is logged in the append-only `runs/` log, once per milestone gate. A second opening must state why.
5. **Separate tables.** Simulator metrics are never averaged with real metrics. Their column headers carry `SYNTHETIC`, and the artifact renders them in a separate section.
6. **Simulator parameters are fitted on real dev only** (X8). The reality check reports four things:
   - the **sim-to-real gap**: Δ = metric_sim(model) − metric_real(model), for the same model;
   - **φ drift**: fitted φ vs prior φ, with CIs, which shows which textbook rules the data contradicts;
   - a **realism discriminator**: AUC of a classifier separating sim pairs from real pairs on dev (≫ 0.5 means sim marginals are unrealistic);
   - **calibration**: reliability curve and ECE on the real test.
7. **Production firewall.** Lab code has no Supabase credentials, and a test asserts the lab package does not import a DB client. Sim rows never enter production. That is the Tuzlu Rüzgar lesson: 5,579 synthetic checks were imported and cannot be separated [R: Z].

### 4.4 The key insight that keeps this honest

"Fit the simulator to real data" and "train a logistic model on rule features" are the **same operation**. So the fitted simulator is not an alternative to learning: it is the interpretable rung-2 model, with its parameters' signs checked against the direction tests.

The simulator adds value over plain logistic regression in only three places:

- **Errors-in-variables:** `_conf`-weighted feature noise.
- **The PU / selection model:** correct inference from sommelier-positive-only data.
- **Power analysis.**

Everything else must be earned on real data.

---

## 5. Expected results and STOP / change-course conditions

| Target | Baseline (number) | Expected model | Source | STOP / change course if |
|---|---|---|---|---|
| W-T2a UCI | Median predictor MAD **0.66 red / 0.63 white** (computed from published class counts) | Deduped held-out MAD **0.48–0.58** | **[F]**. Cortez 2009 Table 2: MR 0.50 / 0.59, SVM 0.46 / 0.45, acc@T0.5 62.4 / 64.6% (20 × 5-fold, duplicates present) **[P]**. The white SVM gain is plausibly partly duplicate memorisation (937 duplicates) [F]. | < 10% better than median → harness bug, stop. Better than Cortez SVM on deduped data → suspect leakage, audit. |
| W-T2b WE points | Mean predictor MAE ≈ 2.4 (SD ≈ 3) | Text model MAE **1.3–1.7** | RF R² 0.54 from description [P~] → residual SD 2.0 → MAE ≈ 1.6 [F]. BERT 89% on the 2-class task (Katumullage 2022) [P~]. | Held-out-taster MAE > 2.0 → the model learned taster style. Report it; keep the target internal. |
| W-T1 parser | Majority level; human–human agreement (weighted κ, expected 0.5–0.7 [F]) | Lexicon/rules reach **≥0.8 × human–human κ** on acidity, tannin/astringency, body, sweetness; aroma-family F1 **0.7–0.9** | [F] | < 0.6 × human on ≥2 structural dimensions → W-T3 would train on noise. Fall back to X-Wines Body/Acidity priors (PLATFORM-LABEL, low `_conf`) and stop the notes route. |
| W-T3 metadata → vector | Grape-mean | Spearman vs independent labels **0.3–0.6** per dimension; small Δ over grape-mean | [F] | Cannot beat grape-mean (CI includes 0) → ship grape-mean as the estimator. If Haiku values beat both → record that the LLM backfill is the best available prior (still labelled estimated, still `conf=null` until calibrated). |
| W-T4 similarity | `/similar` rule | Spearman vs napping distances **0.1–0.3** | [F]. Lay napping, 5 wines per session, is noisy. | CI overlaps `/similar` → keep the rule. Use the identity hierarchy (ADR 0163 §9) for substitution. |
| F-T1 SVT | **[M]** 5-fold random MAE, global median → food-group mean: sweet 14.8 → 8.2, sour 8.8 → 7.5, bitter 4.2 → 4.3, umami 6.7 → 3.6, salt 12.0 → 6.0, fat 19.5 → 8.6 | Composition model Spearman **0.6–0.8** for salt, sweet, fat; **0.2–0.5** for sour, bitter, umami | van Langeveld: salt vs Na r = 0.72, sweet vs sugars r = 0.70 [P~]; [F] for the rest | A taste whose model is not ≥ 15% below the group-mean MAE → keep the lookup. Sour or umami Spearman < 0.3 → lookup only, `_conf` from group-level residuals. |
| F-T2 recipes | Ingredient mass-weighted mean | Recipe MAE in the range of Tagkopoulos hybrid: sweet 7.6, sour 6.3, umami 6.1, salt 9.3 [R: H] | — | No obtainable recipe-level panel → F-T2 stays DERIVED and uncalibrated (not a failure; a label). |
| D-T* | Style mean | Small Δ; coffee near zero (compressed scores) | [F] | Not above style mean → publish as a lookup only. |
| P-T1 SommBench, full set | — | Shortcut AUC already **0.908** (recipe-only) **[M]** | **[M]** | **Never report a full-set AUC without the shortcut row.** |
| P-T1 SommBench, positive-pool | Random recall@10 **0.088 [M]**; popularity; colour × dish-class | Rules / logistic recall@10 **0.10–0.20** | [F] | Does not beat popularity **and** colour × dish-class with CI excluding 0 → item-level pairing is not supported. Pivot to **category-level prompts** (style ↔ dish class). |
| P-T1 owned set | Colour × dish-class | MCC **0.25–0.45**; ECE ≤ 0.05 after calibration | [F]; LLM reference MCC 0.39 [R: H] | MCC CI includes the baseline's → no product pairing surface. |
| U6 sim pretraining | Real-only | **0 to +0.05 AUC** | [F] | CI includes 0 at M7 → retire the simulator from training. Keep U1–U5. |

---

## 6. What Mudavym gets

### Surfaces, gated by ADR 0163 lock and G6 calibration

| Surface | Prediction | Honesty label | Gate |
|---|---|---|---|
| Lab artifact (private claude.ai, later research.mudavym.com) | Every metric vs baseline, with provenance badges (REAL / DERIVED / SYNTHETIC) and licence tags | "Research result" | M1 |
| `/studio/queue` prioritisation (internal) | Rank wines by W-T3 uncertainty × stock value, so reviewers label where it matters | Internal; no label shown to guests | M3. Lawful now; staff-internal. |
| BottleLeaf traits | W-T3 vector for stocked wines | "Estimated from producer, grape and region, not a tasting". `_conf` shown only when calibrated; otherwise no number. | M3 **and** beats Haiku on a real holdout **and** ADR 0163 locked |
| OD-164 substitution; idle-stock "adjacent wines" and flights [R: E] | W-T4 ranks | "Estimated similarity, not a tasting" | M4 beats `/similar`. Otherwise `/similar` keeps serving and the rule text says so. |
| Pairing prompts | Category level (style ↔ dish class) | "General guidance" | M7 positive-pool gate; A15 dish identity |
| Other drinks | Lookups (whisky distillery, sake axes, beer style) | "Published profile" (DERIVED) with source | Licence check per source |
| Food | None in product: no dish table exists [R: D] | — | A15 |

### Still impossible, and stated as such on the artifact

- Inferred tasting notes.
- Critic or quality scores shown to anyone outside the lab.
- Guest-level taste.
- Validated rakı or meze pairings.
- Per-dish heat.
- Any Turkish-palate claim (there is no Turkish panel).
- Any simulator output shown as fact.

### Copy finding routed to the product, not changed by the lab

BottleLeaf currently shows LLM self-reported "known" as "recorded facts" [R: B]. That overstates the source.

---

## 7. Sequence: milestones with gates

**Lab layout** (`research/flavor-lab/` on a lab branch; Python 3.11 with a lockfile):

```
data/registry.yaml          dataset cards: origin, licence, version, checksum, url
data/raw/                   gitignored, read-only, checksummed
data/processed/<ds>/<ver>/  + lineage.json
splits/<ds>-<ver>.json      hashed, sealed
flavorlab/                  space.py  adapters/mudavym_wine.py (repo corpora, tagged LLM/TEMPLATE)
                            parsers/  models/  sim/  eval/ (lineage guard)  report/
runs/                       append-only experiment log
tests/                      one minimal test per workstream + guard mutation test
entry: python -m flavorlab run <milestone>
```

| M | When | Work | Gate (all must hold) |
|---|---|---|---|
| **M0** | Day 0–1 | Scaffold; registry with origin and licence tags for every source in §2; lineage guard; split hashing; run log; no-DB-client test | Guard test passes. **Mutation test** (guard removed) fails. `registry.yaml` has no untagged dataset. |
| **M1** (first shippable) | Days 1–3 | UCI ladder (median → ridge → ordinal → GBM; dedupe; reliability curve). sim-v0 U1 parameter recovery and U2 power curves. U4 null-world shortcut demo. SommBench shortcut baselines recorded. Private artifact v0. | Guard refuses a SYNTHETIC test set. Best UCI model ≥ 10% below median MAD (≤ 0.59 red / ≤ 0.57 white) on the deduped held-out set. Parameter recovery ≥ 90% coverage. Artifact shows the REAL and SYNTHETIC sections separately. |
| **M2** | Weeks 1–2 | W-T1 lexicon → rules → ordinal model. Gold-note annotation protocol and the 350-note set (**needs F1**). | Parser ≥ 0.8 × human–human κ on ≥ 3 structural dimensions, sealed test. Aroma F1 ≥ 0.7. |
| **M3** | Weeks 2–3 | W-T3 metadata → vector, trained on parser output over WE (~130k). Rule-vs-rule tests on X-Wines labels. Head-to-head vs the Haiku values. | Beats grape-mean on independent labels (CI excludes 0), or grape-mean ships. LLM comparison recorded either way. |
| **M4** | Week 3 | W-T4 similarity vs `/similar` on WineSensed napping and X-Wines co-ratings | CI above `/similar`, or `/similar` stays |
| **M5** | Weeks 3–4 | Other drinks: beer, then whisky / sake / coffee / cocktail, each vs style mean; SVT drink anchors fitted | Each beats style mean or ships as a lookup |
| **M6** | Weeks 4–5 | F-T1 on SVT (group mean → composition GBM), grouped by NEVO and food group. F-T2 aggregation; cooking modifiers (DERIVED). | Per-taste gate from §5 |
| **M7** | Weeks 5–6 | sim-v1 from real marginals. Rule model fitted on SommBench dev (positive-pool). Direction tests. U3, U5, U6. Owned expert set collection starts (**F1**). | Beats popularity and colour × dish-class on positive-pool test. All measured direction tests keep their sign. Sim-pretraining Δ reported with CI. |
| **M8** | Week 6+ | Reality-check report: sim-to-real gap, φ drift, realism discriminator, calibration, per-dimension error, the 20 worst failures with reasons → ADR proposal | Every number has a baseline row, split hash and lineage. No SYNTHETIC lineage in any "validated" column. |

**If F2 resolves to "pull forward":** a minimal SVT-based dish-class featuriser (recipe text → SVT food match → group-level vector) moves into M3. The SommBench positive-pool check can then run at M4 instead of M7.

---

## 8. Top 5 risks

| # | Risk | Mitigation |
|---|---|---|
| **R1** | **Circular or shortcut labels read as success.** SommBench pool disjointness (AUC 0.908 without the wine) [M]; platform labels that are lookups; LLM values used as gold. | Lineage guard plus mutation test. Rule-vs-rule test on every label set. Shortcut and popularity baselines are mandatory rows. Positive-pool protocol. LLM values are a competitor, never gold. |
| **R2** | **Sim-to-real gap masked:** simulator metrics quoted as results; the simulator tuned until real matches. | Separate tables with `SYNTHETIC` headers. Sealed tests with a logged opening. Realism discriminator. U6 has a retire condition. Simulator output never reaches production (no DB client; Tuzlu lesson). |
| **R3** | **Yardstick shift.** All test sets are Western: French, US, Dutch, Finnish (Alko 924/1000 SommBench wines [M]). The deployment is US plus Turkish meyhane (meze, rakı). | Per-population reporting. A "not validated for" list on the artifact. The owned expert set must include meze and rakı-adjacent dishes. Turkish validation stays impossible until a panel exists. |
| **R4** | **Licence contamination of product models.** NC: WE, FlavorDB, FooDB, SommBench. ND plus ToS: WineSensed. Unknown: X-Wines upstream, `WineDataset.csv`. Share-alike: SVT. | Licence propagates through lineage, and `product_eligible` is computed, not asserted. NC/ND/ToS-trained models are eval-only by default (**F3**). Whether SVT-trained weights are a CC-BY-SA derivative is flagged for counsel, not assumed. |
| **R5** | **No lawful display slot.** ADR 0163 is Proposed; ADR 0020 (no fabrication) and ADR 0145 (training on asks needs a lawyer first) are locked [R: B]. | Everything stays internal until ADR 0163 locks. `_conf = null` until calibrated. Labels follow §6. Quality is never displayed (**F4**). |

Also tracked: garbage-in from LLM-extracted menu identities (Meyhouse vision transcripts) [R: D]; and five disagreeing vocabularies (`tannin` vs `tannins`) [R: A]. The adapter normalises vocabularies and tags origins; it never "repairs" values.

---

## 9. Open forks (genuine only)

The founder must answer these four before the dependent milestone starts. Every other part proceeds.

**F1: Who produces the human gold?**

- Needed: ~350 double-annotated notes (M2) and ~700 judged pairs (M7).
- Options:
  - (a) The founder. Cheapest, but one rater means no agreement measure.
  - (b) Certified contributors via Studio. Today `/studio/queue` admits only developer and review_admin, so this needs a product change [R: E].
  - (c) Paid trained annotators. Roughly 25 h for notes and 20–25 h for pairs at 2 raters [F].
  - (d) None. Then W-T1 is validated only indirectly, which is weak, and M2's gate cannot be run.
- **Recommendation: (c), with founder spot-checks.** Two independent raters are what make κ and the human ceiling measurable.

**F2: Strict order (wine → drinks → food), or pull a minimal dish featuriser forward?**

- Strict order means the prompt's "most important" step, the pairing reality check, waits until about week 5.
- Pulling forward costs about 3 days in M3. It builds only a group-level SVT dish vector used for evaluation, and no food product.
- **Recommendation: pull forward.**

**F3: Does "every source is allowed" extend to all-rights-reserved and ToS-barred material, and can NC-trained models ever reach the product?**

- In scope of the question: Vivino-derived WineSensed, WE upstream text, `WineDataset.csv`, copyrighted pairing books.
- **Recommendation:** use these in the lab with tags; product-ineligible lineage by default; no copyrighted books ingested at all.

**F4: Quality / tastiness: internal research only, or a lawful display slot later?**

- **Recommendation: internal only.** It is consistent with ADR 0163.

---

## Appendix: measurements and shortcuts in this pass

**Measured (2026-10-02, scratch only, no repo writes)**

- **SommBench FWP pool analysis (§2.4).** Rows from the HF datasets-server rows API. scikit-learn char_wb 2–4-gram TF-IDF + LogisticRegression, 5-fold GroupKFold.
- **SVT profile.** Dataverse file 14137 (CC-BY-SA-4.0). 627 rows; median 9 assessors; median SE 1–3. Per-taste mean/SD: sweet 21.2/19.4, sour 11.3/14.3, bitter 5.1/11.0, umami 7.6/10.9, salt 15.8/16.6, fat 28.9/23.9.
  - Beverage anchors as quoted.
  - Share of foods above the wine sour and sweet ranges: 11/515 above sour 47, 32/515 above sour 31, 186/515 above sweet 17, 101/515 above sweet 40.
  - Trivial baselines: 5-fold random split, non-reference rows.
- **Cortez 2009 Table 2**, read from the paper's text.

**Shortcuts taken (§0.5)**

- **The UCI probe was written but not run** (no dataset download in this pass). The 0.66 / 0.63 baselines are computed from the published class counts, not from deduped splits.
- Literature marked [P~] was not read in full: pairing studies, WE R², BERT, van Langeveld, Trevisani, Tamura.
- BeerAdvocate, Sakenowa and CQI sizes and licences are taken from the G map unverified.
- The NEVO licence and the Tagkopoulos data licence were not checked.
- The SommBench split counts (~70 dev / ~139 test recipes) are a proposal, not yet drawn.
- Expected ranges marked [F] are estimates to be replaced by M1–M7 measurements.
