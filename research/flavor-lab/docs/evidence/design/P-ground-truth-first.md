# P — Flavor Prediction Lab: a ground-truth-first research program

> Evidence copy (2026-10-02): written by the lab's design workflow in session 6051ef and copied here unchanged except for bracketed corrections. Scratchpad paths inside it were session-local and no longer exist. The decision it led to is ADR 0263 (rulings 10-16).

Design proposal, 2026-10-02. **Nothing here is decided.** Each choice that is not already
covered by a founder ruling is listed as a fork in §10. Repo access was read-only: no repo file
was edited and nothing was committed. Phase-0 maps A–H and Z are cited as `A §5`, `Z §3` and so on.

**This pass added new evidence beyond phase 0.** Section 1a has the details.

- Two SommBench test files were downloaded to scratch (`lab-design/probe/`, about 120 KB, CC BY-NC 4.0, not in the repo):
  - `fwp.parquet`, sha256 `c4ca6113…`
  - `wfc.parquet`, sha256 `557811f5…`
- Both files were measured.
- The Nordic alcohol-monopoly catalogues and the Schreurs 2024 beer set were checked on the web.
- The Cortez 2009 numbers were read from a peer's text extract (`lab-design/cortez2009.txt:457-461`).

**The angle.** Start from labels that a person produced about a real product. List every real labelled set first, then let that list
fix three things: what we predict, in what order, and how we score it. Anything with no real holdout is either **not built** or
**built only as an "unevaluated" research artefact that never reaches a page**.

---

## 0. The thesis in five lines

1. Mudavym holds no real taste label (Z §2). So every claim the lab makes has to be scored on external real data, and the product
   must be told how far that data is from its own wine lists.
2. The best real labels are **wine structure traits**: sweetness, acidity, body and tannin. Nordic monopoly experts assign them to
   thousands of SKUs, and Alko publishes measured sugar g/l. That makes **"identity → structure traits"** the first target, and it
   doubles as an audit of the 3,346 LLM profiles already in production.
3. **Similarity** for substitution (OD-164) is the most valuable product decision (E §4 #1). It is scored three ways:
   - on distances in the real trait space;
   - on human napping;
   - on consumer co-preference.
4. **Food taste** has exactly one real yardstick, the Dutch SVT panel (H §3.1). Food is evaluable but out of distribution for
   Turkish meze.
5. **Pairing has no trustworthy dish-level yardstick.** The one public expert set, SommBench FWP, can be gamed by a pairing-blind
   rule that beats every published LLM (§1a). Pairing therefore starts at the **food-category** level with monopoly expert labels,
   and dish-level pairing stays unshipped.

---

## 1. Ground-truth inventory: the list that drives the program

Origin tags: `real:panel` (a trained panel), `real:expert` (a named expert or a retailer's tasting team), `real:stated` (a measured or
label-stated number, such as sugar g/l, ABV or EBU), `real:consumer` (ratings), `real:behaviour` (co-rating),
`derived:<method>-from:<parent>` (computed from a real parent by a validated method), `synthetic:llm`, `synthetic:sim`.

Licence tags are quoted from the source pages, with the phase-0 map or this pass as the evidence. Founder ruling 2 allows every source
in the **lab**, provided each one carries its tag. Shipping a model trained on non-commercial (NC) data is a separate question (§10 F1).

| ID | Dataset | Domain | Size | Label (type, scale) | Origin tag | Licence tag | Role | Evidence |
|---|---|---|---|---|---|---|---|---|
| GT-W1 | SommBench **WFC** (wine feature completion) | wine | 1,000 Alko wines | sugar g/l (all 1,000); dryness 4-band (773); acidity 4-level (767, non-reds only); body 3-level (339; 231 of them reds) | `real:stated` (sugar, ABV) + `real:expert` (retailer bands; assigner UNVERIFIED) | `lic:CC-BY-NC-4.0` | **eval** (dev/test) | measured this pass |
| GT-W2 | Alko price-list xlsx (full catalogue) | wine, beer, spirits | thousands of SKUs (UNVERIFIED) | sugar g/l, acids g/l, EBU, EBC, characterisation text | `real:stated` + `real:expert` text | `lic:UNVERIFIED` (page 403 this pass) | train + eval if terms allow | column names P (secondary sources) |
| GT-W3 | Vinmonopolet taste clocks | wine, beer, spirits | full catalogue (UNVERIFIED count) | 1–12 clocks: fylde, friskhet, garvestoffer, sødme; beer bitterhet; spirits røyk, frukt, krydder, fat | `real:expert` (panel for the core range; **importers set the rest**) | `lic:API-ToS-UNVERIFIED` (needs a registered key) | train + eval, **only on the panel-set subset** | vinmonopolet.no "Hva betyr klokkene" (V) |
| GT-W4 | Systembolaget taste clocks + `tasteSymbols` | wine, beer, spirits | full catalogue (UNVERIFIED) | 1–12 clocks (body, sweetness, fruit acid, roughness, bitterness, smokiness); food-pairing symbols | `real:expert` (assigner UNVERIFIED) | `lic:ToS-UNVERIFIED` (third-party mirror of an undocumented API) | eval, and train if terms clear | github.com/AlexGustafsson/systembolaget-api-data (V) |
| GT-W5 | Wine Enthusiast 130k v2 | wine | about 130k reviews | points 80–100; critic note text | `real:expert` | `lic:CC-BY-NC-SA-4.0 (uploader); upstream-UNVERIFIED` | traits only via a validated parse; points not a target (§2.5) | G W3 |
| GT-W6 | Zenodo 1213610 (Villière 2018) | wine | 16 reds × 33 descriptors, 16 panelists | panel intensities + GC-MS | `real:panel` | `lic:CC-BY-4.0` | **eval only** (axis check, ceiling) | G W8 |
| GT-W7 | FactoMineR `wine` / SensoMineR `napping` | wine | 21 wines × 29 descriptors / 10 wines × 11 panelists | panel / napping | `real:panel` | `lic:GPL-pkg, data-UNVERIFIED` | eval only | G W9–W10 |
| GT-W8 | WineSensed napping | wine | 108 wines, 256 people, >5k distances | perceptual distance | `real:consumer` (lay panel) | `lic:CC-BY-NC-ND-4.0 + Vivino-ToS` | **eval only**, no derivative published | G W5 |
| GT-W9 | X-Wines Full ratings | wine | 100,646 wines; 21M ratings | 1–5 stars → item co-preference | `real:behaviour` (`Body`, `Acidity` and `Harmonize` are **platform labels, not gold**) | `lic:CC0 (upstream unnamed)` | similarity eval via a time split | G W4 |
| GT-W10 | UCI Wine Quality | wine | 6,497 rows (240 + 937 exact duplicates) | median of ≥3 experts, 0–10 | `real:expert` + `real:stated` chemistry | `lic:CC-BY-4.0` | **harness calibration only** | G W1 |
| GT-B1 | Schreurs et al. 2024 (Nat Commun 15:2368), Zenodo 10653704 | beer | 250 beers; 226 chemical properties; 50 panel attributes, 16 panelists; 180k RateBeer reviews | panel + consumer | `real:panel` + `real:consumer` | `lic:CC-BY-4.0` (whether the per-beer panel table is inside the xlsx is UNVERIFIED) | eval + axis check | PMC10966102 (V) |
| GT-B2 | BeerAdvocate / RateBeer aspects | beer | 1.59M / 2.86M reviews | 5 aspect scores | `real:consumer` | `lic:none-stated; removal-requested` | parser weak supervision | G B1–B2 |
| GT-C1 | CQI cupping | coffee | 1,311 + 207 | per-attribute cupping scores | `real:expert` | `lic:UNVERIFIED (CQI)` | later | G C1–C2 |
| GT-F1 | **SVT Dutch taste DB** | food | 627 foods × 6 tastes, with SE | 0–100 Spectrum intensity | `real:panel` | `lic:CC-BY-SA-4.0` | **train + eval** | H §3.1 |
| GT-P1 | SommBench **FWP** | pairing | 1,000 pairs (500/500); 461 wines; 482 dishes | good/bad, one master sommelier | `real:expert` | `lic:CC-BY-NC-4.0` | eval **only under the debias protocol** (§3.4) | measured this pass |
| GT-P2 | Monopoly food symbols (Systembolaget `tasteSymbols`; Vinmonopolet and Alko equivalents UNVERIFIED) | pairing | per SKU | wine → food-category multi-label | `real:expert` | as GT-W3/W4 | train + eval | as above |
| GT-P3 | Published psychophysics (H §7) | pairing | about 15 effects | direction of effect | `real:panel` / consumer studies | citation only | **unit-test constraints** | H §7 |

### 1a. New evidence from this pass

**SommBench FWP contains a pairing-blind shortcut** (measured on `fwp.parquet`, n = 1,000).

The label belongs to the recipe or wine pool, not to the pair:
- All 482 dishes carry a single label: 273 are always "no" and 209 always "yes".
- 459 of the 461 wines carry a single label.

The two pools differ on surface features:
- Median dish-name length is 34.5 characters for "no" against 17 for "yes".
- HTML entities appear only in negatives (56 against 0).
- Every Vivino and xtrawine wine (76) is a positive.

The rules below look at no pairing information at all. Their MCC on FWP:

| Rule | MCC |
|---|---|
| Dish name under 20 characters → "yes" | **0.47** |
| Dish name under 25 characters, or a non-Alko wine → "yes" | **0.57** |
| Best published LLM (gemini-2.5-flash, H §6.1) | 0.39 |

Consequences:
- FWP as published measures **which source a row came from**, not pairing.
- The LLM scores in H §6.1 may themselves partly reflect these artefacts.
- Any lab pairing claim on FWP must beat these pair-blind baselines (§3.4).

**WFC is Alko data.**
- All 1,000 URLs point to alko.fi.
- `sugar` is present on every row.
- Labels are set by wine type: body is labelled on all 231 reds but only 108 of 769 non-reds, and acidity only on non-reds (0 of 231 reds).

Dryness is not a pure function of sugar:

| Dryness band | Sugar range (g/l) |
|---|---|
| dry | 0–19 |
| medium dry | 7–22 |

So the band is an expert judgement informed by sugar, which matches how EU and sparkling labelling terms work.

- 54 wine URLs appear in both WFC and FWP.
- Vintages run from 2017 to 2024, with 285 of them 2023–2024.

**Nordic monopolies are the largest real expert trait source found.** Vinmonopolet says its clocks for the core range are set by
"paneler med flere kompetente smakere" (panels of several competent tasters), on a 1–12 scale. Importers set the clocks for other
ranges (vinmonopolet.no, V).

For the lab:
- The `panel`/`importer` distinction **must be recovered per SKU**. Whether the API exposes it is UNVERIFIED.
- Without it, Vinmonopolet labels drop to `real:expert-or-supplier`.
- Systembolaget's assigner is UNVERIFIED (its taste-clock page does not say).

**Schreurs 2024** (PMC10966102, V):
- 250 beers, a 16-member trained panel, 50 attributes, 180k RateBeer reviews.
- Split 70/30, stratified by style.
- Gradient boosting reaches R² up to 0.75 for consumer appreciation, against **0.09 for panel appreciation**.
- Consumer and panel data agree best on basic tastes (bitterness, sweetness).

### 1b. Not ground truth, ever (used as features or weak priors only, tagged)

- **Every in-repo sensory value**, all `synthetic:llm` or template (A §3, Z R2):
  - the Haiku backfill;
  - the in-session Opus rows;
  - the 1,443 production template profiles;
  - the seed jsonl;
  - the AVEC xlsx;
  - `master_wine_library_seed.json`;
  - the `_PAIR_BOOST` dict;
  - the sommelier 10-key dict.
- **All POS data** (`synthetic:sim`, Z §2). It is taste-blind by construction (Z S2, S3).
- **Model-derived or text-derived sets:**
  - X-Wines platform labels;
  - Sakenowa (`derived:text-mining`);
  - Whisky Classified (`derived:hand-coding`);
  - the ruthgn beer profiles;
  - FlavorGraph, WineGraph, FlavourBench;
  - any LLM pairing score.

---

## 2. Targets

Each target is written **input → output (scale)**. Inputs are restricted to the **deployment-feature contract**, meaning what Mudavym
actually has at decision time:
- the menu line: producer, name, vintage, region, grape, category, menu price;
- ABV only when a person stated it (A §1a);
- the production LLM profile, as a tagged weak feature.

A model that needs sugar, chemistry or reviews cannot ship.

### 2.1 Wine (first)

| ID | Input → output | Scale (native → shared) | Product decision served |
|---|---|---|---|
| **T-W1** | identity → **structure traits**: sugar (g/l, regressed on log1p), sweetness band (4), acidity (4-level / clock 1–12), body (3-level / clock), tannin (clock, reds) | native per source → shared axis 0–1, each with `_conf` | ADR 0163 "estimated" cells; Studio queue order (E #5); the input to T-W3 |
| **T-W0** | (audit, not a model) the **production LLM profile** scored against GT-W1, GT-W3 and GT-W4 | per-field accuracy with Wilson CI | whether the 3,346 legacy profiles and the BottleLeaf "recorded facts" wording (Z C12) survive |
| **T-W2** | identity → **aroma-family presence** (multi-label, about 12–15 families) | presence probability | the "Typical aromas" line; the similarity input |
| **T-W3** | (wine A, candidate set) → **ranked substitutes** by sensory closeness inside a price band | ranking | OD-164 substitution (E #1); "adjacent wines" and flights (E #2) |
| T-W4 | identity → list-fit gap (which cell of the house's style × price grid is empty) | derived from T-W1/T-W3 | E #3. **No separate ground truth**; it is evaluated through T-W1 and T-W3 only |

### 2.2 Other drinks (second)

| ID | Input → output | Ground truth |
|---|---|---|
| **T-D1** beer | name, style, ABV, brewery → bitterness (clock / EBU), body, sweetness, freshness | GT-W2 (EBU), GT-W3/W4 clocks, GT-B1 panel |
| **T-D2** spirits | category, region, age, cask, name → smoke, sweetness, body, fruit, spice | GT-W3/W4 spirit clocks |
| T-D3 sake, coffee | — | only derived (Sakenowa) or licence-unclear (CQI). **Deferred** until a Mudavym menu needs them |

### 2.3 Food (third)

| ID | Input → output | Ground truth |
|---|---|---|
| **T-F1** | **food description text** (the deployable condition, since A15 keeps raw dish names) → sweet, sour, bitter, umami, salt, fat (0–100) | GT-F1, using SVT's `Product_description_EN` as the input text |
| T-F2 | composition (NEVO/FDC nutrients) → the same 6 tastes | GT-F1; reproduces the Tagkopoulos 2026 protocol as the composition upper bound |

### 2.4 Pairing (last)

| ID | Input → output | Ground truth |
|---|---|---|
| **T-P1** | wine identity (+ T-W1 traits) → food-category suitability (beef, lamb, fish, shellfish, cheese, spicy, and so on) | GT-P2 monopoly symbols |
| T-P2 | (dish name, wine) → good/bad | GT-P1 FWP, **debiased** (§3.4). Research only |
| T-P3 | pairing scorer → direction-of-effect constraints (more fat lowers the astringency clash; higher ABV raises the chilli clash) | GT-P3 as pass/fail tests |

### 2.5 Not worth predicting (and why)

| Candidate | Why not |
|---|---|
| Quality / critic points (UCI, WE points, X-Wines stars) | Evaluable, but ADR 0163 §1 (Proposed) bars inferring critic scores, and E §8 Q2 is open. Kept **only** as a harness-calibration task (GT-W10). |
| Tasting-note text | ADR 0163 §1: never inferred. |
| Vintage delta (same wine, another year) | There is no real per-vintage sensory ground truth. WE has only points per vintage, which is quality. **Not possible.** |
| Cocktails, soft drinks, mixers | No real sensory labels exist (G X1 covers 16 juice blends). A spec-based rule is unevaluable, so it stays unbuilt. |
| Food acidity (titratable), chilli heat, food aroma | No open measured table (H §10). Not predicted; the axes stay `null`. |
| Guest preference | ADR 0181 (Locked), and no data. |
| Basket-affinity "pairings" on current POS | Every POS row is simulated (Z §2). Lift over noise is not taste. |

---

## 3. Ground truth per target: split and leakage

General rules:
- Splits are **frozen before any model runs**. The manifest carries the source URL, version or date, sha256, licence tag, origin tag
  and seed.
- Every split has three partitions: **train / calib / test**. Calib fits `_conf` and early stopping. Test is opened **once per
  milestone**, and the harness logs every open; a second open voids that milestone's numbers.
- Group keys stop identity leaking: one wine identity is producer + name, vintage stripped.

### 3.1 T-W0 and T-W1 (traits)

| Set | n usable | Split | Leakage risks and controls |
|---|---|---|---|
| GT-W1 WFC | sugar 1,000; dryness 773; acidity 767 (non-reds); body 339 (231 reds) | **No training on WFC.** dev 30% / test 70%, grouped by vintage-stripped title, stratified by type. All 54 wines shared with FWP go to test. | (a) Same wine across vintages: grouped. (b) **LLM contamination**: Alko pages may be in the LLM's training data. Slice by the LLM's own `knowledge` flag and by vintage ≥ 2024 against earlier; that also tests Z C12. (c) Sugar is never an input when predicting dryness. (d) Blank ≠ "none": evaluate only labelled rows. |
| GT-W3/W4 monopolies (once licence-checked, §10 F2) | thousands per clock (UNVERIFIED) | train 60 / calib 10 / test 30, grouped by wine identity **across catalogues**: one SKU sold in Alko, Vinmonopolet and Systembolaget is joined by EAN/GTIN (join key UNVERIFIED) and placed in one partition. A second split holds out whole producers (cold start). | (a) Cross-catalogue duplicates, as above. (b) Importer-set clocks are excluded from test (§1a). (c) Producer style memorisation: the producer-held-out split measures it. |
| GT-W6/W7 panels | 16 / 21 wines | test only | Tiny. Report the interval only. A perfect 16/16 gives a Wilson lower bound of 0.81 (Z §3). Use it to check that the **axes line up**, not to rank models. |
| GT-W5 WE (secondary) | about 120k after dedup | grouped by winery; also **taster held out** | (a) Critic leakage: a taster's house style. Report per held-out taster. (b) Duplicates: dedupe on description. (c) The label comes from a parser, so §3.5 applies. |

### 3.2 T-W2 (aroma families)

- **Ground truth:** expert characterisation text from GT-W2/W3/W4 (Alko luonnehdinta, Vinmonopolet lukt/smak, Systembolaget aroma)
  and WE notes, parsed into families.
- **The parser must first pass a human-labelled validation set**: 300 notes, double-annotated by humans, never by an LLM (§10 F4).
- Families whose human inter-annotator κ is below 0.4 are dropped from the target.
- Leakage controls:
  - variety words inside a note: the input is identity, the label is the parsed note, so there is no leak;
  - the same wine across vintages: grouped as above.

### 3.3 T-W3 (similarity)

Three independent yardsticks. A model must win on at least 2 of the 3.

| Yardstick | Construction | Split | Leakage |
|---|---|---|---|
| (a) Trait-space neighbours | On held-out monopoly SKUs, the true distance is the Euclidean distance between the **real** clock vectors (+ sugar). Metric: NDCG@5 for the true 5 nearest within type and price band. | the T-W1 test partition only | The model never sees the held-out SKUs' clocks |
| (b) Human napping, GT-W8 | Spearman between predicted and napping distances **within each session** (5 wines a session, so distances are local, G W5), averaged with a bootstrap CI over sessions | eval only | Lay Danish palate. NC-ND: results are internal |
| (c) Co-preference, GT-W9 | Item neighbours built from X-Wines ratings **before 2020**. Test: for a user who rated A ≥ 4 and later rated B, does model-similarity(A,B) rank B above that user's mean (2020–21 ratings)? | **time split** | The rating period is disjoint. Platform labels are never used as inputs |

**Baseline:** the product's own rule, `GET /wines/:id/similar` (same type and region, price ±30%, E §3). The lab must beat the rule
Mudavym already has.

### 3.4 T-P2 FWP debias protocol (required for any FWP number)

1. Split by **connected components of the wine–dish bipartite graph**, so no wine or dish crosses splits. dev 30 / test 70.
2. Score **pair-blind baselines** on test:
   - the dish-only model;
   - the wine-only model;
   - the length/entity/host rule from §1a.
3. Report **residual skill**: the model's MCC minus the best pair-blind MCC, with a bootstrap CI over components.
4. Also report MCC **inside strata** that neutralise the shortcuts: dish-length deciles × wine host. Report only strata where both
   labels occur.
5. Run every LLM baseline (gemini-2.5-flash-class, Haiku) through the same protocol before quoting H §6.1's 0.39.

### 3.5 Derived-from-real labels

`derived:*` labels count as final evaluation targets **only** when:
- the method is deterministic or frozen;
- it is validated against human labels on a held-out sample;
- its error is reported next to every metric.

When the derived label is produced by an LLM parser, the predictor under test **must not** be the same model family. If it is, the
result is reported as "agreement with parser", never as accuracy.

### 3.6 T-D1 and T-D2 (beer, spirits)

- Monopoly clocks and Alko EBU: same split rules as §3.1.
- GT-B1 Schreurs: reuse its 175/75 style-stratified split for comparability, plus a brewery-grouped split.
- Leakage controls:
  - style ↔ bitterness is the deployable signal, not a leak;
  - the same beer sold in two catalogues is grouped.

### 3.7 T-F1 and T-F2 (food)

- **GT-F1 SVT.** Exclude the 25 reference and 8 control foods from test. Group by NEVO code, because one food under several
  preparations is one group.
- Two test conditions:
  - **random-by-food** (interpolation);
  - **leave-one-food-group-out** (extrapolation). This is the honest proxy for "a Turkish dish the panel never tasted".
- Use per-item SE to report the panel noise floor:

  > floor = mean SE on test, in 0–100 units

### 3.8 T-P1 (food category)

- GT-P2, grouped by wine identity across catalogues.
- Leakage: wine type alone predicts most categories (red → meat), so the **type-only baseline** is mandatory.

---

## 4. Method

### 4.1 The evaluation contract (lab code, `research/flavor-lab/` on the lab branch)

Proposed layout:
- `manifests/`: one YAML per dataset with url, version, date, sha256, licence tag and origin tag.
- `fetch/`: scripts that download to a local cache. **No dataset files are committed.** NC and ND data never enter git.
- `splits/`: frozen id lists plus seed.
- `harness/`: loaders, metrics, a CI bootstrap and the test-access log.
- `models/`
- `reports/`: JSON that the private artifact renders.

The loader **refuses** any test set whose origin tag is `synthetic:*`, and any `derived:*` without a validation report. That is a
guard, not a convention, in line with CLAUDE.md "solve it once = add a guard".

Every reported metric carries:
- the baseline on the same split;
- n;
- a 95% CI (bootstrap over groups, Wilson for proportions);
- the test-access count.

### 4.2 The model ladder (same for every trait target)

| Rung | What | Why it exists |
|---|---|---|
| L0 | global mean / majority; per-type median | floor |
| L1 | **lookup**: grape × type (× country) means with empirical-Bayes shrinkage | "the textbook". If nothing beats it, ship it: it is cheap and explainable |
| L2 | ordinal logistic / ridge on one-hot identity + log price + stated ABV + name tokens ("Dolce", "Brut", "Spätlese", "Riserva", "Moscato") | linear check |
| L3 | GBM (CatBoost) with target-encoded region hierarchy | tabular state of the art; Schreurs found tree models best |
| L4 | kNN / GBM over the 384-d MiniLM identity embedding (already in production, A §1a) | tests whether the unused embedding carries any flavour signal |
| L5 | **LLM zero-shot with the production prompt** (`scripts/enrich_wines.py`, Haiku), mapped to the target scale by a mapping **pre-registered on dev** | the incumbent; this is T-W0 |
| L5b | L5 output used as a feature in L3, with calibration fitted on calib | the honest use of LLM priors: as a feature scored on real test, never as a label |

Optional training aid: LLM pseudo-labels for unlabelled wines, tagged `synthetic:llm`, used only in training. A model trained with
them is reported **separately** against the same real test. This is legitimate because the test labels stay real and unseen.

**Food ladder:**
- L0 food-group mean;
- L1 nutrient rules (sugars → sweet, sodium → salt, fat → fat);
- L2 ridge on nutrients;
- reproduce the Tagkopoulos 2026 hybrid (H §3.2) for T-F2;
- for T-F1, text → (LLM-guessed ingredients, tagged synthetic) → L2 or hybrid, compared with direct text-embedding regression.

**Pairing ladder:**
- L0 type prior;
- L1 principle rules on T-W1 traits (acid ≥ food acid, sweet ≥ food sweet, tannin × fat; H §7);
- L2 logistic on trait × category interactions;
- LLM zero-shot as a contender.

### 4.3 The shared flavor space: used, and changed where ground truth demands it

The space proposed in phase 0 (acidity, sweetness, bitterness_tannin, fat, salt, umami, body, intensity, heat_spice, aroma families,
each with `_conf`) is kept as the **interface**. The changes below are **proposals** (§10 F6).

Each real scale is mapped to 0–1 by an **isotonic map fitted on SKUs present in two or more sources**. That fit also gives the
inter-source agreement, which is the **noise ceiling** for every trait.

**Ground-truth coverage, axis by domain:**

| Axis | Wine | Beer | Spirits | Food | Proposed change |
|---|---|---|---|---|---|
| acidity | clocks, Alko bands, acids g/l | friskhet clock | friskhet | SVT sour | none |
| sweetness | **sugar g/l (stated)** + bands, clocks | clocks | sødme | SVT sweet | carry native `sugar_gl` beside the 0–1 axis |
| bitterness_tannin | tannin clock (astringency) | EBU, bitterness clock | — | SVT bitter | **split into `bitterness` and `astringency`**: different sensations, different ground truth. Keep `bitterness_tannin = max()` for compatibility |
| fat / salt / umami | n/a | n/a | spirit "fat" clock (barrel) | **SVT** | wine and beer: `null` by definition (not 0), `_conf = null` |
| body | clocks, Alko band | clock | fylde | — | none |
| intensity | no real label found | — | — | — | keep the slot, mark **unevaluated**, never displayed |
| heat_spice | ABV (stated, not predicted) | ABV | ABV | none | **split into `alcohol_heat`** (stated ABV, a person types it, A §1a) **and `pungency`** (chilli: no ground truth, so `null`) |
| aroma families | parsed expert text | parsed | smoke/fruit/spice clocks | none | keep only families with human κ ≥ 0.4; add orchard, lees/autolytic, dried fruit/honey (A §6) |

**`_conf` definition.** The calibrated probability that the true value lies within one band (5-level ordinal) or within ±1.5 clock
points.
- It is fitted on the **calib** partition by isotonic regression.
- It is reported with ECE on test.
- When an axis has no real ground truth in that domain, both value and `_conf` are `null`. There are no uncalibrated confidences.

This makes `_conf` the quantity ADR 0163 G6 needs ("never shown as confidence until calibrated against gold").

---

## 5. Simulation: a tool for the harness, never a source of truth

**Allowed:**

1. **Harness tests with planted effects.** Generate data with a known latent vector to check that:
   - metrics, CIs and group splits behave;
   - the pair-blind baselines **catch a planted shortcut** (re-create the FWP length artefact and confirm §3.4 flags it).

   These are tests, never results.
2. **Power planning.** Simulate the CI width at each n before buying or labelling data. For example: how many in-distribution
   Studio labels does a Wilson lower bound of 0.80 need at an expected 0.85 accuracy?
3. **Later, off-policy checks** for `/recommendations` (E #2). These are allowed only once **real** impressions and actions exist to
   validate the simulator against, with the sim's latent model declared and **disjoint from the model being evaluated**.

**Forbidden, and enforced by the loader guard (§4.1):**

- sim or LLM data as a test set;
- sim labels as training targets for any reported metric;
- evaluating a flavour model on a sim whose choices were generated by that same model or its family (that is circular);
- any use of the existing sims: Tuzlu Rüzgar, the ADR 0093 harness and `wineops_data._PAIR_BOOST`. They are taste-blind or
  hand-planted (Z S1–S3).

**Basket-affinity output on sim houses** is noise by construction. Fixing that is outside this lab (Z R1), but the lab must never cite
it.

---

## 6. Expected results, with stop rules

The numbers below are **priors**, not promises. "Lit." means a published figure. "FP" means a first-principles estimate, given as a
range so the first measurement can falsify it.

| Target | Metric | Baseline expectation | Model expectation | Source | **Stop / change course if** |
|---|---|---|---|---|---|
| Harness (GT-W10) | MAD; accuracy at T = 0.5 | MR MAD 0.50 red / 0.58 white | SVM MAD **0.46 / 0.45**; accuracy 62.4% / 64.6%; κ 38.7 / 43.9 | Lit.: Cortez 2009 Table 2 (`cortez2009.txt:457-461`). They did **not** dedupe 240 + 937 duplicates | The harness cannot reproduce MAD within ±0.03 on their protocol → **fix the harness before any other number**. Expect a worse figure after dedup and grouping; that gap is itself a reported finding |
| T-W0 production-LLM audit | per-field balanced accuracy with Wilson CI | majority: dryness "dry" is 82% of labelled rows, so raw accuracy is meaningless; use balanced accuracy | **0.45–0.70 balanced**. ADR 0163 records frontier models at about 0.63–0.64 on SommBench WFC (B §3; the exact metric is UNVERIFIED) | Lit. + FP | A field's Wilson lower bound < 0.80 → recommend it **not** publish as "estimated" under ADR 0163, and stop backfilling it with the LLM. LLM < L1 lookup → retire the backfill for that field |
| T-W1 sugar | Spearman; MAE on log1p | per-type median: ρ ≈ 0.3–0.5 (type carries most sweetness) | **ρ 0.55–0.75**: sweetness lives in name cues and style; within dry wines it is noise | FP | Model − L1 < 0.05 ρ with a CI including 0 → ship L1 |
| T-W1 body / tannin / acidity (clocks) | Spearman; within-±1 band | grape × type lookup: ρ 0.4–0.6 | **ρ 0.5–0.7 body and tannin; 0.35–0.55 acidity** (acidity is driven by climate and vintage, which identity carries weakly). Ceiling = inter-catalogue agreement, to be measured | FP | Any trait whose ceiling is < 0.6 → coarsen to 3 bands. Model not above lookup → ship lookup |
| T-W2 aroma families | micro-F1 against the human-validated parse | variety → family lookup: F1 0.35–0.5 | **0.45–0.6** | FP | Parser F1 against humans < 0.8 → no T-W2 numbers at all |
| T-W3 similarity | (a) NDCG@5; (b) session ρ; (c) co-preference hit rate | current `/similar` rule | (a) +0.05–0.15 NDCG over the rule; (b) **ρ 0.1–0.3** (lay tasters, local distances); (c) a small lift, +1–3 pp | FP | No win on ≥ 2 of 3 → OD-164 stays rule-based; the lab reports that sensory similarity added nothing measurable |
| T-D1 beer bitterness | Spearman against EBU / clock | style lookup: ρ 0.6–0.8 | **+0.0–0.1 over style**. Schreurs: consumer appreciation R² up to 0.75 *from chemistry*, panel appreciation 0.09; consumer and panel agree best on bitterness and sweetness | Lit. (Schreurs 2024) + FP | No lift over style → ship the style lookup, labelled |
| T-F2 food from composition | MAE (0–100) | food-group mean: MAE 10–15 (FP) | Tagkopoulos 2026 hybrid MAE: sweet 7.6, sour 6.3, umami 6.1, salt 9.3 (recipe level) | Lit. (H §3.2) | Cannot reproduce within +2 MAE → stop and audit before T-F1 |
| T-F1 food from text | MAE | food-group mean | **MAE 8–14**; worse than composition by 1–5 | FP | Not ≤ group-mean − 2 on leave-group-out → food taste estimates stay research-only |
| T-P1 food category | per-category AUROC | type-only: 0.75–0.85 | **+0.02–0.08** over type-only | FP | No lift → pairing shown at most as the type-level rule, labelled as a rule |
| T-P2 FWP (debiased) | residual MCC | pair-blind rules: **0.47–0.57** (measured) | residual **0.0–0.2** | measured + FP | Every model's residual CI includes 0 → retire FWP as a yardstick and record it; dish-level pairing is unscorable today |
| T-P3 direction tests | pass rate | — | 100% required | H §7 | Any failure blocks the pairing model |

**Global stop rule.** If the test set is opened more than once in a milestone, or a split is changed after the test was opened, that
milestone's numbers are void and are reported as void.

---

## 7. What Mudavym gets

Every surface below needs its own product decision. The lab supplies evidence, not features. ADR 0163 is Proposed, and ADR 0020 is
Locked.

| Prediction | Surface | Honesty label (the words on the page) | Ships only if |
|---|---|---|---|
| T-W0 audit result | not a surface: input to the ADR 0163 lock and floors (§10 F3) | n/a | always delivered; it is a measurement |
| T-W1 traits for stocked wines (13 of 173 today → up to 173 of 173) | `/cellar` BottleLeaf structure bars; Studio queue order | "estimated — a typical profile for this kind of wine, not a tasting of this bottle"; the source named as the model and its test scope ("checked against Nordic monopoly tasting panels") | the field's Wilson lower bound ≥ the ADR 0163 floor **on real test**; `_conf` ECE ≤ 0.05; per-cell hide below threshold |
| T-W3 substitutes | `stockout_imminent`, vendor substitution offers, `VINTAGE_SUB` (E #1) | "similar style (estimated)", in price band, with the shared traits listed | wins ≥ 2 of 3 yardsticks; **no "equal quality" claim** (§10 F5) |
| "Adjacent wines" / flight order | `/recommendations` `dead_stock_capital`, `puzzle_activation` (E #2) | "estimated style neighbours of your best seller" | as T-W3; impressions logged before the first card (E §5 N2) |
| T-D1/T-D2 traits | `/beer`, `/whiskey` leaves | as T-W1 | as T-W1 |
| T-F1 food tastes | **internal only** | "estimated from the dish name; not validated on Turkish dishes" | A15 reversed + the T-F1 gate + an in-distribution check |
| T-P1 category suitability | `/recommendations` pairing prompt ("suits lamb, game") | "estimated — matches the food types experts list for wines of this style" | the T-P1 gate + T-P3 tests pass |
| Studio active learning | `/studio/queue` (E #5) | n/a | ADR 0163 lock + sommelier queue access. **This is the only path to Mudavym-real labels** |

**Still not possible after this program, stated plainly:**
- a dish-level "good pairing" score with a real accuracy number;
- quality or "equal quality" claims;
- vintage deltas;
- cocktail taste;
- guest preference;
- any accuracy claim **on Turkish meze or rakı**, because no Turkish panel exists (H §10);
- any claim from simulated sales.

Monopoly catalogues skew Nordic-retail. Every product label names the test population.

---

## 8. Sequence and gates

| # | Milestone | Duration | Gate (must be true on real data to proceed) |
|---|---|---|---|
| **M0** | Intake + harness: manifests with licence and origin tags; frozen splits; loader guard; reproduce Cortez 2009 on UCI; record the FWP shortcut as a finding | days 1–2 | Cortez MAD reproduced within ±0.03; the guard rejects a planted `synthetic:sim` test set (mutation test); the FWP shortcut is reproduced from the manifest |
| **M1 (shippable)** | **"How right are our wine profiles?"** Run the production Haiku prompt on WFC wines (identity only, about $2 at the cost in A §3); score sugar, dryness, acidity and body against Alko labels; baselines L0/L1; slice by `knowledge` flag and vintage | days 2–5 | Test opened once; per-field Wilson CIs. The **result itself is the deliverable**, whatever it says. Published to the private artifact |
| M2 | Trait ladder on monopoly data (after §10 F2), with calibration | weeks 2–3 | Beats L1 by the pre-registered margin, CI excluding 0, on the producer-held-out test; ECE ≤ 0.05 |
| M3 | Aroma parser + T-W2 | weeks 3–4 | Parser F1 ≥ 0.8 against 300 human-labelled notes (needs §10 F4) |
| M4 | T-W3 similarity on three yardsticks | weeks 4–5 | Wins ≥ 2 of 3 against the `/similar` rule |
| M5 | T-D1 beer, T-D2 spirits | weeks 5–6 | As M2, per kind |
| M6 | T-F2 reproduction, then T-F1 | weeks 6–8 | Tagkopoulos reproduced within +2 MAE; T-F1 ≤ group mean − 2 on leave-group-out |
| M7 | Pairing: T-P3 tests, T-P1, T-P2 debiased | weeks 8–10 | T-P3 100%; T-P1 lift CI > 0; T-P2 residual reported, kept or retired |
| M8 | In-distribution gold: Studio labels on stocked wines | after the ADR 0163 lock | Power plan from §5.2 met; the M2 model re-scored on Mudavym's own wines |

The lab session (founder ruling 5) runs M0–M1 first. M1 needs no new licence, no account, and no data beyond the files already
measured in this pass.

---

## 9. Risks (top 5)

| # | Risk | Mitigation |
|---|---|---|
| 1 | **Benchmark artefacts** pass as skill. FWP's pairing-blind rule scores 0.57 MCC. | Pair-blind and single-side baselines are mandatory; residual metrics; stratified reporting; the protocol is fixed in M0 |
| 2 | **Distribution shift.** Nordic retail SKUs, Dutch foods and Belgian beers are not US or Antalya lists. | Region and type slices; leave-group-out tests; labels name the test population; M8 in-distribution gold before any accuracy claim about Mudavym's own lists |
| 3 | **Licence and terms.** Vinmonopolet needs a registered key; Systembolaget's mirror is of an undocumented API; X-Wines' upstream is unnamed; NC/ND data. | Tags on every manifest; NC/ND data never enters git; no model trained on NC or ToS-unverified data ships until §10 F1; account registration is the founder's step |
| 4 | **Hidden circularity.** An LLM parser labels and an LLM predictor is scored, or the LLM memorised Alko pages. | Human-validated parse sets; a family-disjointness rule (§3.5); knowledge-flag and vintage slices; LLM pseudo-labels reported separately |
| 5 | **Small n and test reuse** (16-wine panel, 231 red-body labels). | Intervals everywhere; pre-registered margins; a one-open test log; panels used for axis checks, never for ranking |

---

## 10. Open forks for the founder (genuine only)

| # | Fork | Options | Cost | Recommendation |
|---|---|---|---|---|
| F1 | **Shipping NC or ToS-unverified-trained models.** Ruling 2 covers lab use; product use is not decided. | (a) lab-only forever; (b) ship models trained on CC-BY/CC0 data only, using NC sets for evaluation only; (c) ship anything, subject to counsel | (a) the lab never reaches a page; (c) legal exposure | **(b)** |
| F2 | **Monopoly data access.** Vinmonopolet needs a registered API key (account creation and ToS acceptance are the founder's own steps); Systembolaget's mirror ToS is unverified; Alko's terms are unverified. | (a) register and read the terms; (b) Alko via the 1,000-row WFC only; (c) skip | (b) caps T-W1 at about 1k wines; reds have no acidity labels, and only 108 non-reds have body | **(a)**: it is the largest real trait source found |
| F3 | **What the ADR 0163 floors are measured on**: Nordic holdout, or in-distribution Studio gold | (a) Nordic test is enough to publish "estimated"; (b) Nordic test to start, Studio gold to keep publishing; (c) Studio gold only | (c) blocks every display until reviewers label | **(b)** |
| F4 | **Who produces the human labels**: 300 parse-validation notes; Studio gold | founder; a hired sommelier; Studio `certified_contributor` (needs queue access, E #5) | about 10–20 hours for 300 notes (FP) | A paid sommelier for M3; Studio for M8 |
| F5 | **"Equal quality" in OD-164** | (a) never computed; (b) an internal ranking feature, never shown; (c) shown | (c) conflicts with ADR 0163 §1 | (a) or (b); the lab will not build a quality score without the founder's ruling |
| F6 | **Shared-space changes**: split `bitterness`/`astringency` and `alcohol_heat`/`pungency`; null-not-zero; the `_conf` definition (§4.3) | adopt / adopt with a compatibility field / keep as is | keeping them conflates sensations with different ground truth | adopt, with `bitterness_tannin = max()` kept |

When these are answered, they become **one ADR** for the lab program (CLAUDE.md §5), plus `OPEN-DECISIONS` rows for the ones left
open.

---

## 11. Shortcuts and unverified items in this pass (CLAUDE.md §0.5)

**Unverified:**
- Alko's xlsx columns and terms (the page returned 403; the columns come from secondary sources).
- Whether the Vinmonopolet API exposes clocks and the panel-vs-importer flag.
- Who assigns Systembolaget's clocks.
- Catalogue sizes.
- The EAN join across catalogues.
- Whether Schreurs' xlsx holds the per-beer panel table.
- The metric behind ADR 0163's "0.63–0.64".

**Expected-result ranges marked FP are my estimates**, not literature. Only these are literature figures:
- Cortez 2009, read from a peer's extract;
- Schreurs 2024, read from PMC;
- Tagkopoulos 2026, quoted from H;
- the SommBench LLM MCCs, quoted from H.

**Method notes:**
- The FWP shortcut was measured with simple rules on the full file. It was **not** cross-validated, so 0.47–0.57 is an in-sample
  figure for a 1-parameter rule. Treat it as a strong warning, not a final number; M0 re-measures it on the frozen split.
- Phase-0 maps were read by section, not in full: A §1/§3–§7, B §0/§1.3–§1.4/§3–§7, C §0/§5–§8, D §0, E in full, F §0, G in full,
  H in full, Z in full.
- No production query was run, and no repo file was edited.
