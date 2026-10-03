# C. Non-wine beverages: what exists today (flavor lab, phase 0 map)

Read-only pass, 2026-10-02. I read the repo at `origin/main` **a823ef32d** with `git show` and `git ls-tree`, plus the untracked `p4-scratch` research.
- Nothing was edited or committed.
- No database was queried. Every row count below is a measurement a **prior session** took, cited where it was recorded; I did not re-run any of them.
- "Corpus" means `datasets/menu_corpus/` (26 published US restaurant beverage-list PDFs; `datasets/menu_corpus/README.md:6-8`).

## 0. Short answer

1. **Non-wine drinks have no real sensory values anywhere in the schema.**
   - The prior measurement is in `apps/web/src/pages/cellar/next/cellar-columns.ts:86-95`, taken 2026-09-03 against production `exzueerziesmczwlhomd`. It found 609 `public.beverages` rows with zero `abv_pct`, `volume_ml`, `age_years`, `cask_finish`, `proof`, `body`, `acidity` and `serving_temp_celsius`, and `type_attributes = '{}'` on all of them.
   - ADR 0115 re-measured 2026-09-04: **608** rows, and the **57** beer rows carry **0** styles and **0** IBUs (`0115-the-house-item-is-the-ledgers-key.md:453-457`). The 608 vs 609 difference is not explained anywhere I read.
   - No code path writes those columns. `scripts/migrate_beverages.py` is the only `INSERT`, and it copies no sensory or strength field (`:22-27`, `:95-105`).
2. **The only non-wine "taste" values in the repo are LLM-generated, and they are wine-shaped.**
   - `datasets/menu_corpus/enriched/enriched.json` was produced by `claude-haiku-4-5` (`enriched/manifest.json`; `scripts/enrich_wines.py:1-30`).
   - It holds **130** beer, cider, spirit and non-alcoholic rows (by their menu section) carrying model-written body, sweetness, acidity, aromas, flavor_intensity and alcohol_pct. These are **SYNTHETIC**.
   - The model forced beer into the wine schema: `"primary_type": "sparkling"`, `"grape_variety": "Pilsner malt, hops"`, `"tannins": "none"`.
   - 111 corpus rows from non-wine sections received a wine `primary_type` from the model. That flips their `beverage_kind` to `wine` (§3.3). Whether they are in production's wine library is **UNVERIFIED**.
3. **The per-kind drink-table research is a design set, not a decision.**
   - It lives in `p4-scratch/drink-tables-2026-10-01/` and proposes about 14 kind tables with typed attributes.
   - Some attributes do carry taste signal:
     - beer: IBU, BJCP style, colour class;
     - whiskey: peated, cask, age, cask strength;
     - sake: SMV and acidity;
     - cider: sweetness and carbonation;
     - liqueur: flavour family;
     - hot drinks: roast level.
   - None was designed *for* flavor. Grepping the whole set for "sensory/tasting/palate/flavour profile" finds 0 hits outside two false positives.
   - ADR 0115 is still `Proposed` on main. Its re-lock and amendment are in flight in another session.
4. **There is a founder ruling that collides with the lab's scope.**
   - On 2026-10-02 (batch 10, R93) the founder answered "Wine-only for both": **ML and research are wine-only, and the research queue refuses every non-wine drink.** Source: `p4-scratch/drink-tables-2026-10-01/revision/README.md:585-589`.
   - The kind designs repeat it: "Beer is never trained on, enriched or researched" (`kinds/beer-packaged.md` §2.11).
   - A flavor lab that predicts beer, whisky or cocktail taste is ML on non-wine. That fork is the founder's (§7).

---

## 1. Where non-wine drinks live today (origin/main)

| Home | What it is | Rows / state | Cite |
|---|---|---|---|
| `master_wine_library.beverage_kind` | Coarse kind: `wine, beer, spirit, sake, cider, cocktail, non_alcoholic, unknown`. Trigger-computed by precedence: the library `primary_type` first, then the menu section header, else unknown | Live, computed on every row | `supabase/migrations/20260817060000_beverage_kind_classification.sql:37-44, 59-108, 138-142` |
| `public.beverages` | One global catalogue row per non-wine, non-cocktail bottle. It has no `restaurant_id` (ADR 0108:11-17) | 608 rows migrated from the library (`20260817080000_beverage_views.sql:6-7`), or 609 per the 2026-09-03 count | `20260817070000_beverages_table.sql:217-279` |
| `beverages.beverage_type` | Fine type from a regex over the menu section: `sake, beer, cider, non_alcoholic, whiskey, agave_spirit, gin, rum, vodka, brandy, amaro, liqueur, spirit_other, other` | Populated on every row (derived) | `20260817070000_beverages_table.sql:169-197`; the writer is `scripts/migrate_beverages.py:101` |
| Views `public.whiskey`, `public.beer` | Project `type_attributes` keys `mash_bill`, `chill_filtered`, `barrel_type` (whiskey) and `style`, `ibu`, `fermentation` (beer) | Every key reads NULL. The migration says so itself: "scaffolding for data that does not exist" | `20260817080000_beverage_views.sql:4-13, 35-57` |
| `public.catalogue_items` view | UNION of wine, beverages and cocktails, for search and display | n/a | `20260817100000_catalogue_items_cocktails.sql:8-30` |
| `public.cocktails` + `cocktail_ingredients` | Recipes, not catalogue rows. Columns: `method, glass, garnish, description, price, menu_section` | 55 rows; menu_section 55, price 44, method/glass/garnish/description **0**, restaurant_id 0. Ingredients: **0 rows** (2026-09-03). ADR 0108 gave ingredients their first writer | `20260817090000_cocktails.sql:26-72`; counts at `cellar-columns.ts:114-115`; ADR 0108:141-145 |
| `restaurant_cellar_registers` | Which of 7 registers a house carries: `wines, beer, whiskey, cocktails, spirits, non_alcoholic, soft_drinks` | Per house | `20260903092000_restaurant_cellar_registers.sql:59-111` |
| `restaurant_inventory.kind` (ADR 0115 phase 1) | 13 house-item kinds: `wine, beer, whiskey, spirit, liqueur, cocktail, sake, cider, non_alcoholic, soft_drink, food, supply, other`, plus `uom` including `keg` | The migration header says "GATED. DO NOT APPLY". Project memory says phase 1 is live since PR #289. **Production state UNVERIFIED** | `20260903171000_the_house_item_is_the_ledgers_key.sql:1-9, 345-372` |
| Menu extraction vocabulary | 15 closed categories, including `beer, cider, sake, cocktail, spirit, whiskey, soft drink, non-alcoholic` (ADR 0186, Locked) | The item has no ABV, size, style or description field. `raw_text` is kept | `apps/api-gateway/src/menus/wine-extract-item.interface.ts:20-50` |
| `menu_items` | Columns `name, producer, category, prices, vintage, region, country, grape_variety, raw_extracted_text`. **No** description, ABV, size or style | Per house | `20260805000000_baseline_from_production.sql:3783-3805` |
| `master_wine_library.abv_percent` | ABV that a **person** must type, with an author pair and a basis; no inference and no backfill. Wine library only, not `beverages` | Nullable, normally null | `20260906120000_a_strength_is_stated_by_a_person.sql:63-85` |
| `beverage_ontology.py` | A rule grader for non-wine rows: ABV per-category plausibility bands, proof = 2×ABV, protected origin, age consistency, volume | Hand-written rules from law and arithmetic, not measurements | `services/agent-orchestrator/services/beverage_ontology.py:1-80, 159-178` |

The web routes `/beer`, `/whiskey`, `/spirits`, `/cocktails`, `/non-alcoholic` and `/soft-drinks` render `CellarNext` per register (`apps/web/src/App.tsx:411-417`).
- They read `GET /beverages/:rid/registers/:register`: the house's own books (menu, invoice, order, quote, till) with the catalogue laid over them (ADR 0108:93-124).
- Whiskey and soft drinks are placed **by name only** (`apps/api-gateway/src/cellar/cellar-registers.ts:101`, `NAME_ONLY_REGISTERS`).
- No beverage type serves soft drinks (`apps/web/src/pages/cellar/next/registerShapes.ts`, the `soft_drinks` entry).
- The catalogue read selects only `id, beverage_type, name, display_name, producer, brand, country, region, abv_pct, volume_ml, package_format, price_reference, identity_status, observed_at` (`apps/api-gateway/src/beverages/beverages.service.ts:89-90`). It reads no sensory column at all.

## 2. (Q1) Attributes per kind today, and whether they hold values

All "populated" counts come from prior-session measurements (cellar-columns.ts:86-115; ADR 0115:453-457). I did not re-measure them.

| Kind (today's home) | Attributes that exist | Populated | Empty |
|---|---|---|---|
| All `beverages` rows | name, producer, country, region, beverage_type, price_reference, abv_pct, volume_ml, package_format, barcode/sku/upc/ean, body, acidity, serving_temp_celsius, glass_type, age_years, cask_finish, expression, proof, type_attributes, embedding(384), data_enrichment, field_confidences | name 609, producer 609, country 609, region 524, beverage_type 609, price_reference 294 | **0** for abv_pct, volume_ml, package_format, age_years, cask_finish, expression, proof, body, acidity, serving_temp, glass_type, barcode, sku, upc. type_attributes is `{}` on all rows. `embedding` and `data_enrichment` were copied from the library (`migrate_beverages.py:95-105`); their fill was not measured |
| Beer (`beverage_type='beer'`, 57 rows) | Plus view keys style, ibu, fermentation | none | style 0/57, ibu 0/57 (ADR 0115:455-457) |
| Whiskey (272 rows per `20260817080000:10-12`) | Plus view keys mash_bill, chill_filtered, barrel_type; columns age_years, cask_finish, proof | none | all 0 |
| Sake, cider, other spirits | Generic columns only. The sake "sensory core" columns body, acidity and serving_temp exist "because sake needs them" (`20260817070000:208-215, 253-259`) | none | all 0 |
| Cocktails (55 rows) | method, glass, garnish, description, ingredients | menu_section, price | method, glass, garnish, description 0; ingredients 0 rows |
| Soft drinks / non-alcoholic | No catalogue type for soft drinks; `non_alcoholic` beverage_type exists | none | n/a |
| Coffee / tea | **No home at all** on main (hot drinks are a proposed 14th kind; §4) | n/a | n/a |

## 3. (Q4) Where the existing values come from: real, derived or synthetic

| Data | Label | Origin, precisely |
|---|---|---|
| Beverage names, producers, regions and section headers | **Real (observed)**, transcribed by an LLM | 26 published restaurant beverage-list PDFs (`datasets/menu_corpus/README.md:6-8`), read by `scripts/extract_menu_corpus.py` with `MODEL = "claude-haiku-4-5"` (`:48`). The text is the restaurant's; the transcription is a model's |
| `beverage_kind`, `beverage_type` | **Derived** | SQL regex over that section header; for kind, an LLM `primary_type` wins when one is present (`20260817060000:79-101`; `20260817070000:169-197`) |
| `price_reference` on beverages | Real (observed menu price), not sensory | Corpus `bottle_price`; documented as a market hint only (`20260817070000:229-232`) |
| `beverages.data_enrichment` | Provenance metadata | `{"source": "menu_corpus_llm", "model": "claude-haiku-4-5", "knowledge": ..., "menu_category": ..., "is_wine": ...}` (`scripts/load_enriched_wines.py:200-212`), copied by `migrate_beverages.py` |
| **LLM sensory on non-wine rows** | **SYNTHETIC** (model knowledge) | `datasets/menu_corpus/enriched/enriched.json`, from `scripts/enrich_wines.py` (claude-haiku-4-5, $4.35, `enriched/manifest.json`). Details in §3.1 |
| ABV plausibility bands and protected origins | **Hand-curated reference** (law and arithmetic), not measurements | `beverage_ontology.py:159-178`, e.g. beer 0-67.5, sake 5-22, liqueur 10-60, non_alcoholic 0-0.5 |
| Rakı, sake and liqueur legal facts in the kind designs | **Published external** (government and trade bodies), recorded by research agents and **not re-fetched** by the design set | e.g. EU 2019/787 Annex I sugar floors, TR Resmî Gazete 2005/2016 rakı rules, NRIB sake terms (`kinds/raki-anise.md` §3; `kinds/sake-grain-wines.md:192-215`; `kinds/liqueur-vermouth-aperitif.md:410-414`) |
| Sim venue menus (`datasets/sim/venues/*/profile.json`) | **Real (scraped)**, names and prices only | e.g. Vanilla Antalya: 78 rakı/spirits, 6 beer, 48 non-alcoholic lines from vanillaantalya.com, read 2026-09-03 (`SOURCES.md`). No sensory fields |
| Sim archetype menus (`datasets/sim/menus/*.json`) | Real menus, LLM-extracted | e.g. `high-volume-bar.json`: `"extraction_model": "gemini-2.5-flash"`, source chiwinery.com. Wine-shaped; no sensory |
| Beer and beverage price fixtures | Real, price only | `apps/api-gateway/src/price-index/__fixtures__/california-abc-beer-2026-09-04.sample.json` (CA ABC postings); `commodity/__fixtures__/tuik-tt09-beverage-subclasses-2026-09-05.sample.csv` (TÜİK CPI). `.planning/07-reference/MICHIGAN-FOIA-BEER-WINE-SCHEDULES.md` is an unsent request draft |

### 3.1 The LLM enrichment on non-wine rows (measured this session)

I ran a Python profile over `git show origin/main:datasets/menu_corpus/enriched/enriched.json` (4,499 entries), using a port of `wine_classify_beverage_kind`.

**By menu-section kind:** wine 3,397 · spirit 818 · beer 76 · cocktail 51 · sake 39 · non_alcoholic 13 · cider 6 · unknown 99.

**Rows in non-wine sections:** 1,029 by a looser regex. Their `knowledge` field: null 591, unknown 308, known 97, inferred 33.
- That leaves **130** rows with filled sensory fields: body 130, sweetness 130, texture 130, finish 130, alcohol_pct 130, primary_aromas 130, flavor_intensity 130, flavor_profile 130, tannins 95, acidity 94.
- Sample values: body "medium" 56 / "medium-full" 31; acidity "medium" 43; alcohol_pct 40 on 50 rows; flavor_profile ["vanilla","caramel","oak","spice"].

**Kind flipped to wine by the model's `primary_type`:** 111 non-wine-section rows (spirit 98, beer 9, cider 2, non_alcoholic 2). The model gave them `fortified` (101), `sparkling` (12), `red` or `white`, so precedence step 1 (`20260817060000:83`) makes them `wine`.
- 106 of the 111 also carry model sensory values.
- The other 20 sensory rows (Scotch and similar) stay `spirit`.

**What happens on load.** `load_enriched_wines.py:121-146, 240-241` writes those values into `master_wine_library.wine_structure` / `sensory_profile`. `migrate_beverages.py` then moved only `beverage_kind NOT IN ('wine','cocktail')`.
- So any flipped rows that reached production stayed in the **wine** library carrying synthetic sensory values.
- The beverage-kind migration recorded "8 real wines" mistagged the other way (`20260817060000:9-14`).
- The drink-table design calls the misfiled-as-wine population the A5 "repair" and has not counted it in production (`drink-tables-2026-10-01/README.md:112-117`).
- **Production presence and count are UNVERIFIED.**

**Consequence for the lab.** Any "wine-only" training predicate keyed on `beverage_kind='wine'` would admit these rows. The wine mapper should check this.

## 4. (Q2) What the per-kind drink-table research proposes (NOT locked)

**Status.** `drink-tables-2026-10-01/README.md:11` says: "This is a design set, not a decision." No revised kind design was re-attacked, and most revised DDL never ran (`:9`, `:119-120`).
- The founder ruled parts of it on 2026-10-01 and 2026-10-02, recorded in project memory and `revision/README.md`. Relevant rulings:
  - R1/A3: 14 kinds, a table per kind, `hot_drink` added, whiskey kept separate.
  - X2: draft is beer with unit keg.
  - X3: rakı is a family inside `spirit`, shown as a "Rakı" chip, with "Hard liquor" as the umbrella word.
  - R88: kind boundaries. Vermouth goes to liqueur; NA beer stays beer; mocktails go to cocktails; fruit wine goes to cider.
  - R90: beer ships with `other` plus free text; BJCP is asked for permission before its 121 styles are seeded.
  - R93: ML and research are wine-only (§7).
- ADR 0115 on main still reads `Proposed` (`0115-the-house-item-is-the-ledgers-key.md:3`). The amendment owed for these rulings is in flight elsewhere.

Proposed columns that bear on taste, per kind. The kind team's r2 table is §2.3 of each `kinds/*.md`.

| Kind (proposed table) | Taste-relevant columns, with their vocabulary | Provenance rule the design states |
|---|---|---|
| Packaged beer (`packaged_beer_items`, plus `beer_styles`) | `abv_pct` + `abv_source`; `ibu` + `ibu_source`; `style_code` / `style_edition` / `style_other_text` (BJCP, or `other`); `colour_class` IN (açık, koyu, siyah) | "Catalogue style, ABV and IBU are read and labelled, never written by a model" (§2.11). IBU is "never pre-filled" (ADR 0115 (c)) |
| Draft (beer with unit keg) | `abv_pct`, `style_code` (BJCP pattern) | Same as beer |
| Whiskey (`house_whiskey_items`) | `style` IN (single_malt, single_grain, blended_malt, blended_grain, blended, single_pot_still, bourbon, tennessee, rye, wheat, corn, other, unknown); `origin` IN (scotland … unknown); `region` (free text); `age_statement` (stated, nas, unstated); `age_years`; `cask` (finish, free text); `peated` (boolean; NULL = unknown); `cask_strength`; `single_cask`; `abv_pct` | `unknown` is a value, "never a guess". Attributes come only "from a person, the deterministic parser, or catalogue typed columns" (§2.11). **No mash_bill or chill_filtered** (the view keys exist on main) |
| Other spirits (`house_spirit_products` / `_items`) | `category` (vodka, gin, genever, rum, cachaça, tequila, mezcal, sotol, other_agave, brandy, cognac, armagnac, calvados, pisco, grappa, fruit_brandy, baijiu, soju, shochu, aquavit, raki, other_anise, other); `age_class` (blanco … xo, hors_d_age …); `agave_content` (100_agave, mixto); `sugar_free`; `abv_pct`; `age_years`; `house_attributes` JSONB for the long tail ("agave species, NOM number, baijiu aroma, botanicals, rakı anise source and distillation count") | `sugar_free` exists for **weigh-count density**, not taste (`kinds/spirits-other.md:72, 292`) |
| Rakı / anise (`spirit` family `raki`) | `family` IN (raki, ouzo, arak, pastis, anis, anise_other); `abv_pct`; `suma_source` (fresh-grape vs dried-grape suma); `heart_cut` (göbek); `oak_rested`; `distillations`; `protected_name` | Legal facts are from Resmî Gazete and GİSDER as the research agents recorded them, not re-fetched (`kinds/raki-anise.md` §3 items 1-3) |
| Liqueur / vermouth / aperitif / amaro / bitters (`liqueur_items`) | `style` IN (liqueur, cream_liqueur, vermouth, aromatised_wine, aperitivo_bitter, amaro, cocktail_bitters, other) + `style_basis`; **`flavour_family`** IN (fruit, citrus, nut, coffee, chocolate, herbal, anise, mastic, floral, cream, honey, spice); `abv_pct` | `style_basis` keeps inferred values visible. No sugar g/l column (the EU sugar floors are cited only as research, `:410`) |
| Cocktails (`house_cocktails` + spec versions, spec lines, runs) | `alcoholic`; `method` IN (built, stirred, shaken, blended, thrown, carbonated, on_tap, other); `glass`; `garnish_text`; `description`; spec lines (an ingredient bill of materials with quantities) | "Extraction … has no description or ingredient field" today. The design asks that extraction keep them (`kinds/cocktails.md:206, 231`). R63: no default cocktail ml |
| Soft drinks / mixers / water (`house_soft_drink_items`) | `subtype`, 23 values (still_water, sparkling_water, soda_water, cola, lemon_lime, orange_soda, gazoz, other_carbonated, tonic, ginger_ale, ginger_beer, juice, nectar, fruit_drink, fresh_juice, lemonade, iced_tea, energy_drink, ayran, şalgam, sherbet, postmix_syrup, other); `is_carbonated`; `is_sugar_free`; `is_spicy` (şalgam acılı/acısız) | `subtype_source` IN (menu_word, person, door_document) (`kinds/soft-mixers-water.md:133, 600`) |
| Hot drinks (`house_hot_drink_items`, new 14th kind) | `style` IN (espresso_coffee, filter_coffee, turkish_coffee, instant_coffee, black_tea, green_tea, fruit_tea, herbal, hot_chocolate, salep, other); `roast_level` (light, medium, medium_dark, dark; coffee only); `decaf`; `contains_dairy`; `brand/producer/origin/variety` | "NULL means not stated, never guessed" |
| Cider / perry / mead / seltzer / fruit wine (`house_ciders`) | `subtype`; `abv_pct`; `alcohol_base` text[]; **`sweetness`** (dry, semi_dry, medium, semi_sweet, sweet); **`carbonation`** (still, petillant, sparkling); `flavour` (free text); `style_code` (BJCP C1A-C4D, M1A-M4F, or other) | Sweetness and carbonation are in because "BJCP requires it" (`kinds/cider-mead-seltzer.md:119-120`) |
| Sake / rice wines (`house_sake_items`) | **`smv`** (nihonshu-do, −100..50); **`acidity`** (san-do, (0,10]); `sweetness` (4 NRIB bands); `polishing_ratio_pct`; `grade`; `pasteurization`; `traits` (NRIB 7.2 subset); `abv_pct`; `rice_variety`; `serving_styles` | Sweetness is "Stated by a person, never derived" (`kinds/sake-grain-wines.md:48-57`) |
| Non-alcoholic, food, supply, other | **Not designed** (`README.md:54-57`) | — |

## 5. (Q3) Which attributes could carry taste signal, by shared dimension

Strength key:
- **D** = direct label or analytic metric of that dimension.
- **P** = categorical prior (a style or category implies a typical range).
- **W** = weak proxy.
- "main" = a column exists on origin/main but is empty everywhere. "prop" = proposed only.

| Kind | Acidity | Sweetness | Bitterness | Body | Intensity | Heat / alcohol | Aroma families | Other dimensions |
|---|---|---|---|---|---|---|---|---|
| Beer | P (sour styles via BJCP style) | P (style); W (colour_class) | **D: `ibu`** (main view key; prop column) | P (style); W (colour_class) | — | **D: `abv_pct`** (main + prop) | P (style: hop, malt or yeast led) | Carbonation: not proposed. BJCP keeps it in prose and cellar-columns.ts:396 deliberately leaves it out. OG/FG/SRM: not proposed |
| Whiskey | — | P (`style`: bourbon/corn vs malt; `cask` finish) | — | W (`age_years`, `cask_strength`) | W (age, cask strength) | **D: `abv_pct`**, `proof` (main), `cask_strength` (prop) | **P/D: `peated` (smoke)**, `cask` (sherry, port …), `style`, `origin`, `region` | mash_bill and chill_filtered exist on main as view keys, but the r2 design dropped them |
| Other spirits | — | P (`sugar_free`, `category`, `age_class`) | — | W (`age_class`) | — | **D: `abv_pct`** | P (`category`: gin→juniper/botanicals, mezcal→smoke; `agave_content`; `house_attributes.botanicals`) | — |
| Rakı / anise | — | P (category legal cap: sugar ≤10 g/l per GİSDER, secondary source) | — | W (`distillations`, `heart_cut`) | — | **D: `abv_pct`** | P (anise for the whole family; `suma_source` fresh vs dried grape; `oak_rested`) | Louche when served with water: not modelled |
| Liqueur / vermouth / amaro | — | P (`style`: liqueur and cream liqueur carry the EU ≥100 g/l floor, a category prior only) | P (`style`: amaro, aperitivo_bitter, cocktail_bitters) | P (cream_liqueur) | — | **D: `abv_pct`** | **D (categorical): `flavour_family`** | — |
| Cocktails | P/D via spec lines (citrus quantity) | P/D via spec lines (syrup, liqueur quantity) | P via spec lines (bitters, amaro) | P (`method`: shaken vs stirred, dilution) | — | P (`alcoholic` is binary; ABV could be computed from the spec. My inference, unverified) | P (ingredients, `garnish_text`, `description`) | Temperature and dilution via `method`. Everything here is **0 populated** |
| Soft drinks / mixers | P (`subtype`: lemonade, şalgam, ayran) | P (`subtype`; **D-ish: `is_sugar_free`** for the sugar source) | P (`subtype` = tonic) | W (`subtype`: nectar vs water) | — | n/a (0%) | P (`subtype`) | **Carbonation: `is_carbonated`**; pungency: `is_spicy`, ginger_beer |
| Hot drinks | P (`style`, `roast_level`: lighter roast is more acidic; my domain knowledge, unverified) | W (`contains_dairy`; hot_chocolate, salep) | **P: `roast_level`**, `style` (espresso) | P (`contains_dairy`, `style`) | — | n/a | P (`style`, `origin`/`variety`, free text) | Served hot. `decaf` matters for effect, not taste |
| Cider / mead / seltzer | P (subtype, style_code) | **D (banded): `sweetness`** | — | W (style) | — | **D: `abv_pct`** | P (`flavour` free text, `alcohol_base`) | **Carbonation: `carbonation`** |
| Sake | **D: `acidity` (san-do)** | **D: `smv` (nihonshu-do)**, `sweetness` band | — | W (grade, pasteurization) | — | **D: `abv_pct`** | P (`polishing_ratio_pct`/`grade`: ginjo is fruity; `traits`) | Serving temperature: `serving_styles` |
| Non-alcoholic | — | — | — | — | — | (0-0.5% band in the ontology) | — | Not designed |

**Intensity** has no candidate column in any non-wine kind. The only "intensity" values in the repo are the LLM `flavor_intensity` values in `enriched.json` (synthetic).

## 6. (Q5) Gaps

1. **No real taste measurement for any non-wine drink exists in the repo or the schema.**
   - There is no lab data and no published sensory dataset: no BJCP stats, no SCA coffee data, no producer tech sheets.
   - Every taste-shaped column on `beverages` is empty, per the prior measurement.
2. **The only values present are synthetic and in the wrong shape.** The LLM gave beer a grape variety and tannins (§3.1). They must be labelled **synthetic** and must never be used as ground truth.
3. **Synthetic values may already sit in the wine library.**
   - Up to 111 corpus spirits, beers and ciders were typed as wine by an LLM `primary_type`.
   - They carry synthetic wine-shaped sensory values that would pass a `beverage_kind='wine'` filter.
   - Production count: UNVERIFIED.
4. **Extraction throws away the drink-level signal.**
   - The menu item has no ABV, size, style, description or ingredient field (`wine-extract-item.interface.ts:39-51`; `menu_items` baseline :3783-3805).
   - Cocktail descriptions are 0/55.
   - `raw_extracted_text` is the only place a printed "6.2%" or "IPA" could survive. I did not measure how often it does.
5. **The proposed designs carry thin taste data.**
   - Beer: style, IBU, ABV and colour class. No SRM, OG/FG or carbonation.
   - Whiskey: mash_bill and chill_filtered were dropped.
   - Spirits: botanicals only in JSONB.
   - Only liqueur (flavour_family) and cider (free-text flavour) name aroma at all.
   - Intensity and aroma are absent for every other kind.
   - Non-alcoholic, food, supply and other are undesigned.
6. **Coffee and tea have no home on main.** `hot_drink` is a ruled 14th kind (R1) but is not built.
7. **Classification limits drink coverage.**
   - Whiskey and soft drinks are placed by name only.
   - "Saké", "Nihonshu", "Makgeolli", "Soju" and "Shochu" headings classify as `unknown` (PGlite run recorded in `kinds/sake-grain-wines.md:277`).
   - There are three classifiers (SQL, `beverage_ontology.py`, the menu vocabulary) with known drift.
8. **The style vocabulary is not licensed.** BJCP reuse needs permission (R90, "ask BJCP"), so the style prior for beer and cider has no lawful seed yet.
9. **The counts disagree.** Beverages is 608 rows (2026-08-17 header; ADR 0115, 2026-09-04) vs 609 (2026-09-03). Neither number can be re-checked here without production access.

## 7. Forks for the lab (not decided here; each is the founder's call)

**F-C1. The lab's scope against ruling R93 (2026-10-02).**
- R93 says ML and research are wine-only, and the research queue refuses non-wine.
- A flavor model for beer, whisky or cocktails is non-wine ML.
- Options:
  - (a) Keep the lab wine-only until the founder amends R93.
  - (b) Amend R93 for the lab only: offline research, with no writes to production rows.
  - (c) Amend R93 generally.
- The cost of (b) and (c) is that ADR 0115's pending amendment would have to state it.

**F-C2. What happens to the synthetic values.**
- The model-written non-wine sensory values in `enriched.json` and, possibly, in `master_wine_library` need a decision.
- Options:
  - (a) Label them synthetic and exclude them from every training and evaluation set.
  - (b) Use them only as a labelled weak prior.
- Deletion is not proposed. These are records.

**F-C3. Where non-wine ground truth comes from.**
- Candidates:
  - label metrics stated by a person (ABV, IBU, SMV, san-do), the way `abv_percent` already works;
  - producer tech sheets;
  - licensed style tables (BJCP, pending permission);
  - lab panels.
- Each needs its own provenance column. The existing pattern is value + set_by + set_at + basis (`20260906120000:63-85`).

## 8. Not verified

- **No database was queried.** Every row count is a prior session's (2026-09-03 and 2026-09-04) or comes from a migration header. This includes:
  - the production presence of the 111 flipped rows;
  - the fill of `beverages.embedding` and `data_enrichment`;
  - whether ADR 0115 phase 1 is applied.
- **The drink-table research's URLs and legal claims were not re-fetched.** Its DDL was not run. Its line cites into kind files were spot-read, not audited.
- **My non-wine split of `enriched.json`** uses a Python port of the SQL regex (`\m…\M` treated as `\b`). The looser 1,029-row count used a different regex; the 130 sensory-row count holds under both.
- **The taste-dimension mappings in §5** (strength D/P/W) are my reading of the column semantics. The roast-level→acidity and spec→ABV links are domain inferences, marked as such.
- **`raw_extracted_text` fill** for drink lines was not measured.
