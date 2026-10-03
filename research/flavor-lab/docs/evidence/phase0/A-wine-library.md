# A. Wine library: data model, sensory content, and provenance (flavor-lab phase 0)

Mapped 2026-10-02, read-only. Sources:

- `git show origin/main:<path>`;
- untracked working-tree files under `datasets/` and `External_Wine_Datasets/`;
- the untracked out-of-repo pipeline at `datasets/annotation_inbox/pdfs/` (gitignored).

No production database was queried. Every production count below is quoted as the repo recorded it, with its date. It was not re-measured. Counts marked **[measured here]** come from Python run over the file named, as it stands on `origin/main` (or in the working tree, where the text says so).

**Bottom line.**

- No sensory value in the wine library comes from a lab measurement or a cited published tasting.
- Every structure and aroma value comes from one of four origins:
  - an LLM (Claude Haiku 4.5, or Claude Opus 5 working in-session);
  - a template;
  - an LLM or template run whose generator is in no git ref;
  - nothing at all (the value is absent).
- The lab should treat the library as **weak labels**, not ground truth.

---

## 1. Tables and columns that describe a wine

### 1a. `master_wine_library`: the canonical wine row

The DDL is in `supabase/migrations/20260805000000_baseline_from_production.sql:3468-3560`.

| Group | Columns (type) |
|---|---|
| Identity | `id uuid` PK · `wine_id varchar(20) NOT NULL` · `sequential_id int` · `name varchar(255) NOT NULL` · `producer varchar(255)` (NOT NULL in the baseline, made nullable by `20260906023000`) · `vintage int` · `primary_type varchar(50) NOT NULL` · `grape_variety text` · `grape_family varchar(100)` · `display_name` (added by `20260817050000`) |
| Geography | `country varchar(100)` (nullable since `20260906023000`) · `region varchar(100)` · `sub_region varchar(100)` · `appellation varchar(150)` · `appellation_class varchar(150)` · `appellation_tier` |
| JSONB blocks | `wine_structure` · `sensory_profile` · `quality_classification` · `practical_attributes` · `market_value` · `advanced_categories` · `technical_specs` · `grape_blend_info` · `region_hierarchy` · `professional_ratings` · `winemaking_details` · `producer_details` · `vineyard_details` · `market_data` · `ai_agent_features` · `ml_derived_features` · `data_enrichment` · `field_confidences` · `critic_scores` · `quality_signals` |
| Sensory (typed, **generated**) | `acidity text` · `tannins text` · `texture text` · `finish text` · `primary_aromas jsonb` · `secondary_aromas jsonb` · `tertiary_aromas jsonb`. See 1c. |
| Quality and serving (typed) | `quality_level` · `classification_name` · `classification_system` · `reserve_status` · `vintage_quality` · `farming` · `aging_vessel` · `aging_duration` · `serving_temp_celsius int` · `glass_type` · `decanting_recommended bool` · `aging_potential_years int` |
| Ratings and market | `rating_ws` / `rating_rp` / `rating_jr text` · `price_reference numeric(10,2)` · `retail_price_avg numeric` · `scores_last_updated_at` · `awards text[]` |
| Prose | `producer_story` · `producer_bio` · `historical_notes`. There is **no `tasting_notes` column** in production (`.planning/07-reference/wine-intelligence-foundations.md:105`). |
| Strength | `abv_percent numeric(4,1)` with `abv_percent_set_by`, `_set_at` and `_basis`, from `20260906120000_a_strength_is_stated_by_a_person.sql`. It has a CHECK of 0..100 and an author-triple CHECK. Only a person may type it, and it is never inferred. |
| Packaging and codes | `bottle_size_ml int DEFAULT 750` · `closure_type` · `barcode` · `sku` · `upc` · `ean` |
| Dedup | `signature_hash` · `normalized_name` · `normalized_producer` · `superseded_by` (`20260817120000`) · `identity_status` (`20260817030000`) |
| Review and provenance | `library_tier int DEFAULT 4 CHECK 0..4` · `review_status CHECK IN (pending, approved, rejected, needs_review)` · `canonical_name_verified` · `source varchar(100)` · `enrichment_observed_at` (trigger `trg_wine_enrichment_observed_at`, `20260817010000`) · `beverage_kind` and `classification_status` (`20260817060000`) · `provisional_for_restaurant_id` (`20260906010000`) |
| Vector | `embedding vector(384)`. It is MiniLM, written by `scripts/populate_embeddings.py`. Foundations `:114` says "Nothing reads it". **UNVERIFIED** which text gets embedded. |

### 1b. Sensory enums: five vocabularies that do not agree

Nothing in the schema enforces an enum on the sensory keys: they are free text inside JSONB. The vocabularies below come from the writers.

| Writer | body | sweetness | acidity | tannin | other |
|---|---|---|---|---|---|
| `scripts/enrich_wines.py:56-89` (SCHEMA for the menu-corpus LLM) | light, medium-light, medium, medium-full, full | dry, off-dry, medium-sweet, sweet | low, medium-low, medium, medium-high, high | key `tannins`: none, low, medium, medium-high, high | texture: crisp, silky, velvety, grippy, creamy, structured. finish: short, medium, long. alcohol_level: low..high. flavor_intensity: delicate, moderate, pronounced. aroma_complexity: low, medium, high. Aromas: primary 2-4, secondary 0-3, tertiary 0-3. flavor_profile 2-4. |
| Seed `library/wineops_basic_v1.jsonl` [measured here] | light, medium, full | dry, bone-dry | medium, medium-high, high | key `tannins`: none, medium, firm, soft, grippy, high | texture: smooth, crisp, structured, silky, velvety |
| `services/agent-orchestrator/services/haiku_enrichment_service.py:204-206` | light/medium/full | not asked | asked; levels not in the excerpt | key **`tannin`** (singular): low/medium/high | `sensory_profile {aromas, palate, color_descriptor}` |
| `services/agent-orchestrator/services/wine_prompts.py:145-147` (Gemini, used by `wine_field_parser.py:21,577` on `gemini-2.5-flash`) | light, medium, medium-full, full | bone-dry, dry, off-dry, medium-sweet, sweet, luscious | low, **medium-minus**, medium, **medium-plus**, high (WSET) | low..high, WSET style, null for whites | n/a |
| `dataset_ingestion_service.py:224-238` (rename layer) | n/a | n/a | n/a | renames `tannins` to **`tannin`** | renames `primary_aromas` to `aromas` and `flavor_profile` to `palate`. CSV rows get `{style}` and `{characteristics_raw}` (`:188,:191`). |

The LLM's actual output breaks its own enum [measured here, `datasets/menu_corpus/enriched/enriched.json`]:

- tannins `medium-low` (38);
- texture `smooth` (14), `rich` (4), `viscous` (2);
- finish `medium-long` (101) and `short-medium` (1);
- aroma_complexity `medium-high` (30);
- flavor_intensity `moderate-pronounced` (1).

### 1c. Generated sensory columns, and the key-name trap

`supabase/migrations/20260818030000_sensory_columns_generated.sql` defines:

```sql
acidity  text  GENERATED ALWAYS AS (nullif(wine_structure ->> 'acidity', '')) STORED
tannins  text  GENERATED ALWAYS AS (nullif(wine_structure ->> 'tannins', '')) STORED
texture  / finish  likewise from wine_structure
primary_aromas jsonb GENERATED ALWAYS AS (sensory_profile -> 'primary_aromas') STORED   -- secondary/tertiary likewise
```

It replaced the trigger backfill in `20260817110000_sensory_columns_backfill.sql`, whose header says the typed columns were filled on 0 of 3,497 live wine rows. Partial indexes exist on acidity and tannins.

**Trap.** Any row written through `dataset_ingestion_service` (`tannin` and `aromas` keys), or through `haiku_enrichment_service` (`tannin`, `aromas`), shows NULL in the generated columns even when the JSONB holds a value. Whether either path ever wrote production rows is **UNVERIFIED**:

- no deploy config declares a Celery worker or beat (foundations `:184-186`; guard `WINE-ML-NO-CELERY-IN-DEPLOY-CONFIG`, `:552`);
- ADR 0163 §12 retires both paths.

### 1d. Other tables that touch a wine

| Table | Sensory content | Note |
|---|---|---|
| `master_wine_library_submissions` | `payload jsonb` and `field_confidence`. Migration `20261116101500` added `enrichment_source`, `ai_enriched`, `grape_family`, `wine_structure`, `sensory_profile`, `practical_attributes`, `region_hierarchy`, `critic_scores` and `winemaking_details`. | Holds proposals before review. Haiku output from `jobs/haiku_tasks.py` lands here. |
| `beverages` (`20260817070000_beverages_table.sql`) | `body text`, `acidity text`, `abv_pct`, `type_attributes jsonb`, `embedding vector(384)` | Non-wine drinks. Covered in the companion file C-beverages.md. |
| `wine_regions` | None. It is an ontology of 2,002 rows (`source_ref 'hardcoded-seed-v1'`, from `scripts/gen_wine_regions_hardcoded.py`). | Usable as a region-to-climate join key, but holds no climate data. |
| `wine_menu_prices`, `wine_popularity` (`restaurant_count`), `wine_aliases`, `menu_items` (wine columns) | None | Identity, price and popularity only. |
| `field_evidence_policy` and `evidence_citations` (`20260826175836_evidence_gate_v1.sql:60-125`) | `tasting_notes` must "quote a real taster, not a template" | Body, acidity, tannins and aromas are **not** in the policy list, so they are never gated. |
| Food pairing | **No table.** | Pairing exists only as prose: the seed `food_pairing_matrix` (`services/agent-orchestrator/data/master_wine_library_seed.json`), Haiku `food_pairing` (submissions), and `parser_module.py:146-160` templates (out of repo). |

---

## 2. JSONB shapes, with examples

### 2a. `wine_structure`

There are two writers, with the same shape. The first is the seed importer `services/database/import_master_wine_library.py` (it passes `raw.wine_structure` through). The second is `scripts/load_enriched_wines.py:121-128` (`blocks()`), which drops null keys.

```json
{"body": "full", "sweetness": "dry", "acidity": "medium", "tannins": "medium-high",
 "texture": "velvety", "finish": "long", "alcohol_level": "medium-high", "alcohol_pct": 14.5}
```

That example is Alvaro Palacios "Les Terrasses" 2022, record 65 of `enriched.json`, knowledge `known`, from the AVEC West Loop menu.

The seed example below is WINE_001 "Dalla Balla Treviso Prosecco", whose producer is recorded as "Antonio Facchin & Figli". It belongs to the 44-row copied template:

```json
{"body":"light","sweetness":"dry","acidity":"high","tannins":"none","alcohol_level":"medium-low",
 "texture":"crisp","finish":"short","alcohol_pct":11.5}
```

### 2b. `sensory_profile`

The LLM path (`load_enriched_wines.py:129-133`):

```json
{"primary_aromas": ["dark cherry","blackberry","slate","mineral"],
 "secondary_aromas": ["licorice","smoke"], "tertiary_aromas": [],
 "flavor_profile": ["dark fruit","mineral","spice","earth"],
 "aroma_complexity": "high", "flavor_intensity": "pronounced"}
```

The seed path. 136 of 200 rows also carry `palate_description`, `finish`, `profile_source` and `last_updated`; `profile_source` is `template_based` on 133 of them [measured here, `library/wineops_basic_v1.jsonl`]:

```json
{"primary_aromas":["apple","pear","white_peach"],"secondary_aromas":["white_flower","mineral","yeast"],
 "tertiary_aromas":["honey","caramel","dried_fruit","nougat"],"flavor_intensity":"moderate",
 "aroma_complexity":"medium","flavor_profile":["citrus","green_apple","mineral","creamy","elegant"]}
```

Variant shapes:

- Haiku service: `{aromas[], palate[], color_descriptor}`;
- ingestion rename: `{aromas, palate, ...}`;
- CSV ingest: `{characteristics_raw: "Vanilla, Blackberry, Blackcurrant"}`.

### 2c. `data_enrichment`, plus `field_confidences` and `quality_classification`

From the LLM loader, `load_enriched_wines.py:199-212`:

```json
{"source": "menu_corpus_llm", "knowledge": "known|inferred|unknown",
 "model": "claude-haiku-4-5",                // hardcoded literal at :203, written even for in-session rows
 "menus": ["AVEC_West_Loop_Wine_Bev_List_02_18_2026.pdf"],
 "menu_category": "red", "is_wine": true}
```

- `field_confidences` (`:193-198`) holds the same constant on 8 keys (`primary_type`, `grape_variety`, `country`, `region`, `appellation`, `wine_structure`, `sensory_profile`, `quality_classification`). The constant is 0.80 for known, 0.50 for inferred and 0.0 for unknown (`:52`).
- Tier (`:53-54`): known gives library_tier 2 and review `pending`; inferred gives 3 and `pending`; unknown gives 3 and `needs_review`.
- From the seed importer: `{"schema_version": ..., "built_at": "2026-01-08..."}`, with `source = 'wineops_basic_v1'`.
- `quality_classification` (`:134-141`): `{appellation_class, quality_level, producer_tier, reserve_status, vintage_quality (default "Unknown"), awards_ratings: []}`.

**Provenance is one flag per row, not per field** (foundations `:117`). The `field_confidences` numbers are constants keyed on that flag. They are not calibrated.

---

## 3. Origin of every sensory value

| Origin label | Dataset or path | Generator, prompt and model | Evidence |
|---|---|---|---|
| **SYNTHETIC (template)** | Seed `library/wineops_basic_v1.jsonl` (200) and its richer twin `library/restaurant_wine_dataset.jsonl` (200), commit `6773e1348`, 2026-04-13 | Generator not in any git ref. The file names its origin as another local project ("Wine Agent (WinerAge)"), `built_at` 2026-01-08, `source` "master_sommelier_categorized" (197). | [measured here] 182 of 200 rows share 2 structure tuples: (medium, dry, medium, medium, smooth, medium) ×138 and (light, dry, high, none, crisp, short) ×44. 7 distinct 6-key tuples in all. 44 template rows include reds and "2009 Chateau Latour" attributed to Antonio Facchin & Figli. The twin file self-declares `professional_ratings.status` "estimated" 187, `technical_specs_extended.data_status` "placeholder_ranges" 197, `market_data` "estimated" 197. |
| **LLM-GENERATED (DERIVED from a real menu line)** | `datasets/menu_corpus/enriched/enriched.json`: 2,400 API rows | `scripts/enrich_wines.py`, `--model claude-haiku-4-5` (`:223`), Anthropic Messages API, batch 20. The prompt (`:91`) opens "You are a master sommelier building a reference wine database..." and asks for an honest `knowledge` flag (`:98-105`). The input is the menu line only (producer, name, vintage, region, grape, category). | `datasets/menu_corpus/enriched/manifest.json`: 120 calls, $4.3487. known 933, inferred 1,071, unknown 396. |
| **LLM-GENERATED (in-session)** | Same file: 144 rows, tagged `enrichment_source: "in_session"` | `scripts/enrich_wines_insession.py:86`. A Claude Code session acted as the model, with the same SCHEMA and PROMPT, and nulling enforced at merge (`:315-320`). The model was Claude Opus 5, per the Co-Authored-By trailer on commits `8bbcde60d` (2026-08-20) and `ef19b81e6` (2026-08-21). The row records no model id. | [measured here] 144 rows: known 74, inferred 70. |
| **UNKNOWN GENERATOR (LLM or template)** | Production, 2026-08-16: 1,717 `menu_corpus` rows (1,443 live), 157 distinct profiles; the largest group is 421 identical reds across 53 grapes and 161 regions | "no git ref holds the generator" | ADR 0163 `:139-145` (Proposed). A critic re-measure found 104 distinct `wine_structure`, 155 `sensory_profile`, and a largest group of 426. |
| **UNKNOWN GENERATOR (uncommitted)** | Production holds 3,893 `menu_corpus` rows, against 2,400 enriched in loading commit `92608e42d` | "the uncommitted `/tmp` enrichment that filled the gap no longer exists" | foundations `:234-236` |
| **TEMPLATE PROSE (out of repo)** | Untracked laptop pipeline `datasets/annotation_inbox/pdfs/scripts/parser_module.py:127-160`: `generate_tasting_notes()`, `generate_pairings()`, `quality_score` 7.5 (`:62`) | Template strings, e.g. "A complex red wine from {producer} with rich fruit flavors and balanced tannins." | `.../wine-pipeline/AUDIT_2026-08-26.md:38-50` names it as the cause of 469 fabrication repairs. |
| **LLM (Gemini), submissions or menu scan** | `services/agent-orchestrator/services/wine_field_parser.py` on `gemini-2.5-flash` (`:436,:577`), with field list `:650-690` (body, acidity, tannins, aromas, tasting_notes, ratings) | WSET prompt layer `wine_prompts.py:145-147` | Callers: `api/scan_routes.py`, `agents/menu_analyzer_agent.py`. Whether it writes sensory values into `master_wine_library` is **UNVERIFIED**. |
| **LLM (Haiku), submissions only** | `haiku_enrichment_service.py:57`, `MODEL = "claude-haiku-4-5-20251001"`, prompt `:182` "You are a wine expert..." | Writes to submissions via `jobs/haiku_tasks.py` | No deploy config declares a Celery worker (foundations `:184-186`). It is effectively dead. |
| **EXTERNAL PUBLISHED (scraped retailer listing)** | `External_Wine_Datasets/WineDataset.csv`: untracked, gitignored (`.gitignore:105`), mtime 2023-12-24 | No provenance file. The retailer is **UNVERIFIED** (UK, prices in GBP); it is plausibly a Kaggle scrape. | 1,290 rows. `Characteristics` free text (1,253 non-empty), `Style` (17 values, e.g. "Crisp & Zesty"), `ABV`. Loaded only by `dataset_ingestion_service.py:47` into `{style}` and `{characteristics_raw}`. Whether it ran is **UNVERIFIED**. |
| **HAND-AUTHORED or LLM (unknown)** | `services/agent-orchestrator/data/master_wine_library_seed.json`: 20 wines (its metadata claims 150), prose `tasting_notes`, barcodes in an arithmetic pattern (e.g. 3760092780001/018/025) | Unknown | Its seeder inserts columns production lacks. Foundations `:288` says it wrote no production rows. |
| **LAB-MEASURED** | **None.** | n/a | No pH, TA, RS, phenolics, GC-MS or panel data in any tracked or untracked dataset found. The only `ph` and `residual_sugar_g_per_l` values are placeholders (3.3 on 187 rows; RS 2.0 on 142 and 8.0 on 45) in the never-loaded `restaurant_wine_dataset.jsonl`. |
| **SOURCED (cited)** | 3 approved rows (Aldo Conterno) with 29 citations | `wine-pipeline/tools/evidence.py` | `AUDIT_2026-08-26.md:175-201`. The citations cover identity and appellation. Any citation on sensory fields is **UNVERIFIED**, and unlikely: the policy does not cover them. |

**Real versus derived versus synthetic**, per field:

| Field | Label |
|---|---|
| name / producer / vintage / menu price | REAL observations: published menus, 26 PDFs, 305 pages (`datasets/menu_corpus/README.md`). Extracted by an LLM, so derived extraction. |
| body / sweetness / acidity / tannins / texture / finish / aromas / intensity / complexity | LLM-GENERATED or SYNTHETIC. Never measured. |
| `alcohol_pct` (in `wine_structure`) | LLM or template. [measured here] It sits on 0.5% steps: 13.5 ×368, 12.5 ×363, 13 ×351. That reads as a prior, not a label. |
| `abv_percent` | Person-stated only. 0 rows (foundations `:113`). |
| Critic scores and awards | 0 in production (foundations `:110`). The seed file's are "estimated". |

ADR 0163 (Proposed, `:3`) defines the future label set: `stated`, `sourced`, `recalled`, `inferred`, `rule_inferred` and `legacy_unattributed` (`:876-881`).

- Body, sweetness, acidity, tannin and aromas are DESCRIPTIVE. They may be inferred and labelled (`:885-889`).
- All legacy profiles map to `legacy_unattributed`.
- §10 retires all 3,346 legacy profiles from display (foundations `:247`).

---

## 4. Row counts as recorded (not re-measured)

| Date | Count | Where recorded |
|---|---|---|
| 2026-01-08 | 200 seed wines built (`built_at`) | seed jsonl |
| 2026-02-01 | 200 seed rows loaded, `source wineops_basic_v1` | foundations `:288` |
| 2026-08-16 | 1,717 `menu_corpus` rows written (1,443 live), templated | ADR 0163 `:139-140` |
| 2026-08-16 | 4,160 rows with provenance; `wine_structure` 3,350; `sensory_profile` 3,626; embedding 0; typed sensory columns 0 | `.planning/07-reference/BEVERAGE_CATALOGUE_ARCHITECTURE.md:1150-1180,1265-1300` |
| 2026-08-17 / 18 | 3,497 live wine rows | headers of migrations `20260817110000` and `20260818030000` |
| 2026-08-26 | 4,094 rows (3,431 live); `menu_corpus_llm` 3,940 (96%); inferred 3,150 (77%); 469 fabrication repairs; `is_wine=false` 671; approved 0, rising to 3 | `datasets/annotation_inbox/pdfs/wine-pipeline/AUDIT_2026-08-26.md:12-29,213-221` (untracked) |
| 2026-09-05 | 4,252 rising to 4,253 rows (664 soft-deleted). By source: `wineops_basic_v1` 200, `sim` 81, `menu_import` 77 rising to 78, `menu_corpus` (251 with country 'Unknown', 329 with producer = name) | `datasets/library/REPAIR-2026-09-05.md` and `-measure.md` |
| **2026-09-18** | **live 3,589** (3,511 wine + 78 unknown). `wine_structure` 3,346 (3,146 Haiku backfill + 200 seed). Aromas 3,346. Palate prose 136 (133 template). Embedding 3,430. Provenance: known 432, inferred 2,773, sourced 3, unknown 68, no flag 313. `grape_variety` 'unknown' 867. `vintage_quality` 'Unknown' 3,271. **Stocked 173**: structure 13 (7 copied template), aromas 14, known 0, no flag 166. | foundations `:94-131` (production SELECTs F-A..F-E, `:575-640`) |
| Repo corpus | 4,822 extracted (4,499 distinct); 2,400 API-enriched; then 144 in-session. [measured here] knowledge: known 1,007, inferred 1,141, unknown 396, none 1,955 | `datasets/menu_corpus/README.md`, `manifest.json`, `enriched.json` |

---

## 5. Coverage

**Production, as recorded on 2026-09-18.**

- 93% of live rows (3,346 of 3,589) carry a structure and aroma profile.
- Only 7.5% of **stocked** wines carry one (13 of 173), and 7 of those 13 are the copied template.
- The wines restaurants actually pour are almost unprofiled (foundations `:129-131,143-150`).
- "No running process enriches a library row after it is created" (`:143`).

**Repo corpus, `enriched.json`** [measured here]. 2,544 rows are enriched, and 2,151 of them have body and aromas.

| Field | Distribution among the 2,544 enriched rows |
|---|---|
| body | medium 626, medium-light 522, medium-full 440, full 440, light 123, null 393 |
| sweetness | dry 1,988, off-dry 108, sweet 35, medium-sweet 21, null 392. 78% are "dry", so the axis has almost no variance. |
| acidity | medium-high 1,152, high 593, medium 345, medium-low 26, never "low". It is skewed high. |
| tannins | none 775, medium 450, medium-high 445, low 234, high 174, medium-low 38, null 428. Coherent by type: reds are almost never none (1), and whites are none 551 or low 30. |
| flavor_intensity | moderate 1,093, pronounced 951, delicate 106 |
| alcohol_pct | n = 2,147, median 13.5, range 0-63. The top includes 40.0 ×53, which are spirits. |

- Categories include non-wine: beer 64, sake 39, cocktail 35, whiskey 34, and others.
- `primary_type` is null on 374 rows (the loader's `is_wine` flag, `load_enriched_wines.py:204-210`).
- Diversity is real in this file: 461 distinct 7-key structure tuples (largest 75) and 1,939 distinct sensory profiles.
- That diversity contradicts production's 157-profile templated 08-16 load. The two populations differ, and production's rows did not come from this file.

**Aroma lexicon** [measured here]. There are 544 distinct descriptors across 17,416 occurrences. The top ten:

| Descriptor | Count |
|---|---|
| mineral | 1,326 |
| citrus | 1,231 |
| spice | 822 |
| plum | 724 |
| cherry | 636 |
| oak | 580 |
| leather | 503 |
| yeast | 256 |
| honey | 176 |
| elegant | 160 |

Non-aroma qualitative words pollute the lists: elegant 160, structured 68, balanced 48, fresh 71, complex 56.

---

## 6. Mapping onto the shared flavor vector (proposal only; nothing here is decided)

The ordinal-to-number scales below are a draft for the lab to argue over. Per CLAUDE.md §0.1 they are open forks, not decisions.

| Vector axis | Wine source field | Proposed scaling | Quality of the signal |
|---|---|---|---|
| **acidity** | `wine_structure.acidity` (typed column `acidity`) | low 0, medium-low 0.25, medium 0.5, medium-high 0.75, high 1. WSET medium-minus = 0.25 and medium-plus = 0.75. | LLM ordinal, skewed high (no "low" at all). No TA or pH. |
| **sweetness** | `wine_structure.sweetness` | bone-dry 0, dry 0.1, off-dry 0.35, medium-sweet 0.6, sweet 0.85, luscious 1. EU 2019/33 sugar bands would anchor these (ADR 0163 `:1241-1242`). | LLM ordinal; 78% "dry". **No residual sugar** (only placeholder 2.0 / 8.0 g/L in an unloaded file). No sparkling dosage (brut / extra brut) field. |
| **bitterness_tannin** | `wine_structure.tannins` (generated `tannins`) | none 0, low 0.2, medium-low 0.35, medium 0.5, medium-high 0.75, high 1. Seed: soft about 0.3, firm and grippy about 0.75. | LLM ordinal. Tannin is astringency, not bitterness. Phenolic bitterness in whites and orange wines is unrepresented. |
| **fat** | none | n/a | **No wine field.** Proxies (body, texture creamy/viscous/rich) describe mouth weight, not fat. Proposal: null on the wine side, with fat handled as a dish property in pairing logic. |
| **salt** | none | n/a | **No field.** "saline" and "mineral" are aroma tokens, not sodium. Do not map them. |
| **umami** | none | n/a | **No field.** It can be glimpsed only through aroma tokens (mushroom, soy, truffle, savory: the savory family below). |
| **body** | `wine_structure.body` | light 0, medium-light 0.25, medium 0.5, medium-full 0.75, full 1 | LLM ordinal, reasonably spread. |
| **intensity** | `sensory_profile.flavor_intensity`, optionally blended with `aroma_complexity` | delicate 0.2, moderate 0.5, pronounced 0.85 | LLM, 3 levels, coarse. |
| **heat_spice (alcohol burn)** | `wine_structure.alcohol_pct`, falling back to `alcohol_level`. `abv_percent` would be authoritative but has 0 rows. | e.g. clamp (ABV - 11) / 4.5 to 0..1 for still wine; fortified and spirits saturate. | LLM prior on 0.5% steps, not label-read. Spice as in pepper heat has no field; only the aroma "spice" family. |
| Auxiliary (not on the vector) | texture, finish, alcohol_level, `aroma_complexity` | n/a | Could feed a mouthfeel or length side-vector. |

**Aroma families.** This is a crude regex lexicon over the 544 descriptors [measured here]. The regexes overlap: "black cherry" hits both red and black fruit, "orange blossom" hits both citrus and floral, and "rose" can catch "rosemary". The table gives one row per family: rows touched among the 2,151 aroma-bearing rows, then occurrences and distinct tokens.

| Family | Rows | Occurrences / distinct | Main tokens |
|---|---|---|---|
| red fruit | 1,114 | 2,350 / 27 | cherry, strawberry, raspberry, red berries |
| black fruit | 783 | 1,686 / 31 | plum, blackberry, cassis, dark fruit |
| citrus | 896 | 1,537 / 16 | citrus, lemon, grapefruit, zest |
| tropical | **71** | 92 / 9 | tropical fruit 31, tropical 19, watermelon 12, passionfruit 10, passion fruit 6, lychee 5, banana 3, melon 3, pineapple 3. Very thin. |
| stone fruit | 461 | 646 / 12 | peach, apricot, stone fruit |
| floral | 647 | 742 / 14 | floral, white flowers, violet |
| herbal | 429 | 639 / 30 | herbs, garrigue, mint, tea |
| spice | 823 | 1,220 / 20 | spice, pepper, licorice, clove |
| earthy / mineral | 1,623 | 2,801 / 53 | mineral, earth, graphite, slate |
| oak / toast | 1,124 | 2,542 / 51 | oak, vanilla, toast, cedar, smoke, chocolate |
| savory | 500 | 923 / 10 | leather, tobacco, mushroom, truffle |

- Families present in the data but **missing from the target list**:
  - orchard fruit (apple, pear, quince): 507 rows;
  - autolytic/lees (yeast 256, bread, brioche, lees);
  - dried fruit and honey (honey 176, dried fruit 76, raisin 24);
  - oxidative/nutty;
  - green fruit (gooseberry 23).
- 280 of the 544 distinct tokens (2,104 occurrences) match no family. Most are qualitative words or the families just listed.
- Proposal: weight each family by tier: primary 1.0, secondary 0.6, tertiary 0.4, `flavor_profile` 0.5. Normalise per wine. Treat the result as presence, not intensity, because the lists carry no per-aroma strength.

---

## 7. Gaps

1. **No measured ground truth.** There is no lab chemistry (pH, TA, RS, phenolics, volatiles), no sensory panel, and no cited professional tasting note anywhere in the library. Every sensory axis is an LLM or template prior.
2. **Production sensory rows are mostly of unknown origin.** About 1,443 live rows are templated profiles whose generator is in no git ref. The production population (3,893 `menu_corpus` rows) cannot be rebuilt from the repo's 2,400 + 144.
3. **The model id is wrong in production.** `data_enrichment.model` is the literal `claude-haiku-4-5` (`load_enriched_wines.py:203`) even where Opus 5 in-session or unknown runs produced the values. No `prompt_hash` or `run_id` is recorded.
4. **Confidence is one constant per row** (0.80 / 0.50 / 0.0), not per field. It is uncalibrated against any gold set. ADR 0163 cites frontier models at about 0.63-0.64 on wine feature completion (SommBench, arXiv 2603.12117, `:1391-1392`). The paper itself was not opened here (**UNVERIFIED**).
5. **Five vocabularies, and keys that disagree.** `tannin` versus `tannins`, and `aromas` versus `primary_aromas`, silently null the generated columns. Off-enum values sit in the corpus.
6. **No fat, salt or umami fields; no residual sugar, dosage or CO2; no bitterness separate from tannin; no per-aroma intensity.**
7. **The stocked wines are the least covered.** 13 of 173 have structure, and 7 of those 13 are template.
8. **Honesty-rule violations in the API rows** [measured here]. 32 non-known rows carry `farming` or `aging_vessel`. 4 `unknown` rows carry sensory attributes, e.g. "exile Rosé Pétillant", knowledge unknown, yet body light / acidity high.
9. **Mixed beverages.** The menu corpus mixes beer, sake, spirits and cocktails. They must be filtered on `is_wine` or `primary_type` before any wine-axis statistics.
10. **The frontend bundles the synthetic seed.** `apps/web/src/data/wineData.ts` and `wineops_basic_v1.json` carry aromas and flavors from the template seed. Whether any live screen still reads them is **UNVERIFIED**.
11. **External datasets.**
    - `WineDataset.csv` (1,290 retailer rows) has no licence or provenance.
    - ADR 0163 `:832-837` already rejects:
      - Kaggle WineEnthusiast and WineSensed (non-commercial);
      - X-Wines as "sourced" (unnamed origin);
      - Vivino, CellarTracker and Wine-Searcher scraping (terms of service).
12. **The embedding is unexamined.** The 384-dimension MiniLM vector exists on 3,430 rows, but its input text and its usefulness for flavor are **UNVERIFIED**, and "nothing reads it".

---

## Method notes and shortcuts taken (CLAUDE.md §0.5)

- Production counts are quoted from repo documents, not re-queried (task constraint).
- The aroma-family lexicon is a first-pass regex with known overlaps. It is not validated by a sommelier or against any reference wheel.
- The large docs (ADR 0163 at 393KB, foundations at 58KB, BEVERAGE_CATALOGUE_ARCHITECTURE at 72KB) were read by grep plus line ranges, not in full. Facts outside the ranges read could have been missed.
- `populate_embeddings.py`, `wine_field_parser.py`'s write targets, and the `wine_prompts.py` acidity levels for the Haiku service were not read in full.
