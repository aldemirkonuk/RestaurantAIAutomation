# Data sources

Every source is allowed in the lab (founder, 2026-10-02; ADR 0263). Each keeps its
licence class. Data under a non-commercial, no-derivatives or terms-limited licence is
**eval-only for anything that ships**: it may score and test a model, never train one
that reaches the product (ADR 0263 ruling 11). Full evidence for each row, with verification marks,
is in [`evidence/phase0/G-external-wine-beverage-data.md`](evidence/phase0/G-external-wine-beverage-data.md) §2
and [`H-external-food-pairing-data.md`](evidence/phase0/H-external-food-pairing-data.md) §2. This file lists only
what the lab uses or plans to use, and its state.

**State:** `fetched` = pinned in `flavorlab/sources.py` with a sha256 and a card in
`data/REGISTRY.json`. `next` = planned for the next phase. `held` = not used until the
founder says so, with the reason.

## Real labels (ground truth)

| Source | What is real in it | Licence → class | Use | State |
|---|---|---|---|---|
| UCI Wine Quality (Cortez 2009) | median of ≥3 expert scores + 11 lab measurements, 6,497 vinho verde wines | CC BY 4.0 → open | Phase 1 quality; EXP-0002 | **fetched** |
| SommBench WFC | 1,000 Alko retail wines: stated sugar g/l and ABV, plus sweetness/acidity/body bands | CC BY-NC 4.0 → non_commercial. [Updated 2026-10-03: Alko's terms (4.2.2026) allow only private viewing, browsing and printing, forbid commercial use of text and images, and grant no licence (`docs/evidence/design/ALKO-MEASUREMENT.md`), so SommBench's grant may not cover Alko's content. Eval-only stands (ruling 11).] | M1's frozen test set for ADR 0163's P8. How Alko measures: sugar and acidity are lab analyses per vintage; the still-wine sweetness word is the EU sugar-and-acidity rule by Alko's own definition; reds carry no word; sparkling bands are house sugar cuts | **fetched** |
| SommBench FWP | yes/no pairing labels on 1,000 wine×recipe rows, built with one professional sommelier | CC BY-NC 4.0 → non_commercial | **not a pairing yardstick.** All 482 recipes carry one label each, and the recipe text alone scores MCC 0.63, above every LLM (EXP-0003). Kept only as that finding | **fetched** |
| Villière et al. 2018 (Zenodo 1213610) | trained panel, 16 French reds × 33 descriptors + GC-MS | CC BY 4.0 → open | sensory-dimension ground truth for wine (small) | next |
| Dutch SVT taste DB (Wageningen) | trained panel, 627 foods × sweet/sour/bitter/umami/salt/fat | CC BY-SA 4.0 → share_alike | food taste-intensity ground truth | next |
| X-Wines | 21M consumer ratings; `Harmonize` food list per wine; **no price field** | CC0 (upstream site unnamed) → unknown | weak pairing labels; consumer quality; never gating | next |
| Nordic monopoly taste clocks (Vinmonopolet, Systembolaget, Alko) | retailer-assigned sweetness/acidity/tannin/body clocks for thousands of wines and beers | terms not yet read → unknown | M2 training set | held: the founder reads the ML clauses, then registers the key (ruling 12) |
| WineSensed | human wine-similarity judgements + Vivino metadata | CC BY-NC-ND + Vivino ToS §6 → non_commercial | M3 similarity yardstick, internal only, never published | held: one counsel read first (ruling 11) |
| Wine Enthusiast reviews | critic points + tasting text, 130k | CC BY-NC-SA 4.0 → non_commercial | text → aroma lexicon; quality | next |
| FactoMineR `wine`, SensoMineR `napping` | small trained panels | GPL package, data terms unverified → unknown | sanity checks | next |
| Whisky Classified (86 malts × 12) | hand-coded from tasting books | re-upload CC0, book-derived → unknown | spirits extension | later |
| BeerAdvocate / RateBeer (McAuley 2012) | consumer aspect ratings | none stated; sites asked SNAP to remove → no_grant | beer extension | held: owners asked for removal |
| Vivino scrapes | consumer ratings | Vivino ToS §6 bans scraping | — | held: ToS |
| Alko price list (`alkon-hinnasto-tekstitiedostona.xlsx`, with `Hapot g/l` acidity) | lab acidity and sugar per product and vintage | Alko terms: private use only, no licence; robots.txt disallows ClaudeBot and anthropic-ai site-wide → no_grant | F1-LABEL-DECISION option 5, a dev-only check of Alko's window calls | **held**: no current file (404 since July 2025; last Wayback copies 2021-12 and 2022-10, about 1.65 MB), and the terms and robots.txt bar fetching. Asking Alko is the founder's call (2026-10-03) [2026-10-03, later: **in use, dev-only, eval-only.** The founder said "use with it and without it" and approved both copies. They were fetched from the Wayback Machine, never alko.fi, into the gitignored `data/raw/alko_pricelist_wayback/` (1,685,037 and 1,680,342 B, sha-pinned). Card `alko_pricelist_wayback_v1`; ADR 0263 ruling 23; `flavorlab/alko_pricelist.py`] |

## Composition and aroma priors (features, not labels)

| Source | Licence → class | Use | State |
|---|---|---|---|
| USDA FoodData Central (Foundation, SR Legacy, FNDDS) | CC0 → open | dish fat, sugar, sodium, protein | next (phase 2) |
| FlavorDB2 | CC BY-NC-SA 3.0 → non_commercial | ingredient aroma compounds (presence) | next (phase 2) |
| FooDB | CC BY-NC 4.0 → non_commercial | compound priors | later |
| Ahn et al. 2011 flavour network | data CC BY 4.0 → open | test "shared compounds ⇒ pairs well" | next |
| FDA approximate pH of foods | US gov → open (mirror only) | food acidity | next (phase 2) |

## Mudavym's own data (weak labels only)

| Dataset | Origin | Use |
|---|---|---|
| `menu_corpus_enriched` → `wine_vectors_menu_corpus` | synthetic (LLM) | features and pretraining signal; never an evaluation target |
| `master_wine_library` (production) | synthetic (LLM / template) | not read by the lab: no production query in this lab |
