# Lab Phase 0 — B: Sommelier / Pairing / Taste-prediction map

Scope: a read-only map of every existing TASTE, PAIRING and RECOMMENDATION capability and plan in the repo.
Basis: `origin/main` at `a823ef32d`. Read via `git show origin/main:<path>` / `git grep … origin/main`.
Not done: no production DB was queried, no repo file was edited, nothing was signed into.
Production figures below are the repo's own documents' measurements, cited by their date and not re-measured. Anything that could not be verified is marked **UNVERIFIED**.

---

## 0. One-paragraph answer

Running code today makes **no measured taste or pairing prediction**. Three things exist:

1. **A dormant rules-plus-LLM sommelier agent.** It is a hard-coded dict of 10 food categories mapped to grape names, plus Gemini prompts. Nothing publishes to its routing keys.
2. **A live but gated `/ask` "general knowledge" path.** An LLM answers wine/food questions from model memory, labelled "Not from the house's books". It is unevaluated.
3. **A real behavioural signal: POS basket affinity.** It measures lift and χ² on items that appear on the same check. Today it covers wine–wine only.

Every taste attribute stored on wines comes from one of two places:
- **LLM output:** Claude Haiku menu-corpus backfill, plus Gemini scan, book and matcher prompts.
- **A synthetic, templated seed.**

There are **no lab-measured or published-panel sensory values**. There is **no pairing ground truth** and **no pairing evaluation**.

The planning layer contains:
- A **Proposed** (not Locked) ADR 0163 that defines how inferred taste traits may be shown ("estimated") and gated (Wilson floors against a gold set).
- A taste-fingerprint team charter, **not a decision**, that demands a *mechanism* model of per-guest preference. Its food track is blocked by a locked defer (A15). Its wine track is "buildable".

---

## 1. What pairing/taste predictions exist in running code, and how they are produced

### 1.1 `sommelier_agent.py`: rules plus Gemini, dormant

`services/agent-orchestrator/agents/sommelier_agent.py` (799 lines):

| Piece | Lines | How it produces output |
|---|---|---|
| `event_wine_mapping` | :54-69 | Hand-coded occasion → wine type (e.g. valentine → sparkling/rosé/champagne) |
| `food_wine_pairings` | :72-83 | **Hard-coded 10-key dict**: beef/lamb/pork/chicken/fish/seafood/pasta_red/pasta_white/cheese/chocolate → 3 grape/style names each, e.g. `"beef": ["Cabernet Sauvignon","Malbec","Syrah"]` |
| `_get_food_pairings` | :581-619 | Substring match of the food string against dict keys. **No match → default `["Chardonnay","Pinot Noir","Sauvignon Blanc"]`.** Then calls `wine_library.search_by_name(grape, limit=2)`. The reason string is the literal `"Pairs well with {food}"` |
| `_interpret_wine_query` | :449-499 | Gemini prompt extracts wine_type / region / grape / price_range / occasion / food_pairing / intent (temp 0.1) |
| `_generate_wine_response` | :528-579 | Gemini "professional sommelier" prose, temp 0.7, max 150 tokens |
| `_enrich_wine_via_llm` | :621-717 | Gemini grounded prompt for body / sweetness / tasting_notes / food_pairings |
| `mock_mode` | :48 | Defaults True |

Subscriptions are at :115-122 (`calendar.event_detected`, `sommelier.wine_query`, `sommelier.pairing_request`, `sommelier.enrichment_request`, `inventory.new_wine_added`).

**Why it is dormant:**
- It is registered ON_DEMAND behind `FEATURE_SOMMELIER_AI` (`core/agent_registry.py:162-167`). The flag defaults off: `orchestrator.py:131` reads `getattr(features, "sommelier_ai", False)`.
- Grepping the repo for a publisher of `sommelier.pairing_request` or `sommelier.wine_query` finds none. Only the subscription and docs mention them.
- The docs already say so: `.planning/08-softwares/wine-library-sommelier.md:94-99` ("zero publishers") and `.planning/07-reference/wine-intelligence-foundations.md:283` ("dormant").

**Classification:** a rule lookup (hand-curated, unsourced) plus LLM prose. **Not a prediction model.**

### 1.2 `/ask` → `general_knowledge` → `model_knowledge`: an LLM answer, gated and unevaluated

**Routing.**
- The pick prompt states: "General wine/food knowledge with no house-data claim is general_knowledge" (`apps/api-gateway/src/ask-ai/bound-ask.service.ts:367`).
- `reading-catalogue.ts:150` maps `general_knowledge: { kind: "model_knowledge" }`.
- The pairing question "What goes with lamb" is the ADR's own example of this class (ADR 0145 fork 2, `:204-214`).

**Production.**
- `knowledge()` (`bound-ask.service.ts:470-519`) uses the system prompt "Answer only from general model knowledge. No house books have been supplied…".
- The verdict record carries `factual_quality: "requires_human_review"`.
- The UI label is "Not from the house's books".

**Model.**
- Chosen by `ASK_AI_MODEL` routing.
- A spec shows pick `claude-haiku-4-5` and compose `claude-sonnet-5` (`reading-folio.store.spec.ts:280-283`).

**Gate.** `ASK_LAUNCHED !== "true"` refuses (`bound-ask.service.ts:191`). **The production value is UNVERIFIED.**

**Logging.** Every ask persists to `ask_reading_folios` with pick/compose model plus prompt SHA (migrations `20260922220000_mudavym_bound_reading_folios.sql`, `20260922220400_an_ask_is_captured_and_labelled.sql`). Labels go to `ask_folio_labels`.

**Classification:** LLM-generated text. **Not measured, not scored.**

`/sommelier` redirects to `/ask` (`apps/web/src/App.tsx:557`). The mobile `apps/mobile/app/wine-agent.tsx` is a placeholder ("no agent product") that deep-links to web `/sommelier`.

### 1.3 POS basket affinity: the only measured, behavioural "pairing" signal

**The engine.** `apps/api-gateway/src/analytics/engine/association.ts`:
- `pairAssociations` at :49.
- `lift` at :80.
- χ² and p-value at :88-91.

**The insight.**
- `insight-generator.service.ts:1325-1346` requires ≥10 transactions, minCount 3, lift >1.3 and p<0.1.
- It emits `wine.bottles.basket_affinity`.
- The verbalizer (`insight-verbalizer.ts:176`) says "…X× more than chance — a pairing worth promoting".

**Downstream.**
- Recommendation rule `pairing_promotion` (`recommendations.service.ts:596-608`).
- `GET basket/:restaurantId` (`analytics.controller.ts:650-657`).
- `getBasketAffinity(restaurantId, sinceDays=90)` (`table-analytics.service.ts:420`).

**Scope.** Wine–wine today. The controller comment says food–wine comes "when POS items land".

**Classification:** **real (derived from observed POS checks)**. It measures co-purchase, **not taste compatibility**: a high lift can mean "one table, two drinkers".

### 1.4 Cellar bottle page: a deterministic sentence from LLM-inferred structure, live behind PageGate

`apps/web/src/pages/cellar/next/BottleLeaf.tsx:60-95`:
- Renders blocks for producer, tasting and pairing.
- When the library holds no note, it composes `"A ${body}-bodied wine with ${acidity} acidity and a ${sweetness} character."` (`cellar-format.ts:202-209`). The inputs come from `structure`, which `mapWine` emits since #434 / 92ea9cecc (`apps/api-gateway/src/wines/wines.service.ts:240-251`; CLAIMS row `WINE-ML-MAPWINE-SENDS-NO-PROFILE`, resolved 2026-09-29).
- It also prints "Typical aromas: …" from `primary_aromas`.

**The provenance chip** (`cellar-format.ts:94-107`):
- `known` → "recalled", with note **"These notes are recorded facts about this bottle."**
- `inferred` → "reasoned … a typical profile, not a tasting of this bottle".

⚠️ `known` in the DB means the **LLM reported it knew the wine** (`scripts/enrich_wines.py` honesty field). The "recorded facts" wording therefore overstates an LLM self-report. ADR 0163 (Proposed) would display `recalled` as "estimated" (`0163…md:1249`).

**The pairing block never renders.** `pairingNotes` is "declared by the client, not yet sent" by `mapWine` (`apps/api-gateway/src/wines/dto/wines.dto.ts:196-203`).

**Tasting notes are always absent on the wire.** `mapWine` reads `row.tasting_notes`, a column production does not have (CLAIMS `WINE-ML-MAPWINE-READS-ABSENT-TASTING-NOTES`, open).

Routes `/cellar`, `/wines`, `/beer`, `/whiskey`, `/cocktails` and `/spirits` are behind `PageGate page="cellar"` (`App.tsx:406-415`). **Whether this is on in production is UNVERIFIED.**

### 1.5 LLM extraction paths that WRITE taste attributes (producers, not predictors)

| Path | Model | Taste fields it asks the LLM for | Evidence |
|---|---|---|---|
| Menu scan → `wine_field_parser.py` using `wine_prompts.build_wine_prompt` | gemini-2.5-flash | body, sweetness, acidity, tannins, texture, finish, primary/secondary/tertiary aromas, food_pairings, tasting_notes, **rating_ws/rp/jr** | `wine_prompts.py:121-190` (aromas :144-153, notes/pairings :171-172, ratings :177-179); `wine_field_parser.py:576-577,656-672`; callers `menu_analyzer_agent.py:107`, `api/scan_routes.py:309-314` |
| `wine_matcher.py` AI enrichment | Gemini grounded "master sommelier" (+ ungrounded fallback :658) | body, sweetness, tasting_notes, food_pairings, rating | `:516-544` |
| `wine_book_scraper.py` (PDF → Vision → grounded) | Gemini | tasting_notes, food_pairings, body, sweetness; sets `ai_enriched: True` | prompt `:418-432`, upsert `:576-618`, validate `:494-530`; `POST /book-scrape` `scan_routes.py:561-590` |
| `haiku_enrichment_service.py` (Celery `haiku_enrich_task`, from `api/onboarding_routes.py:30`) | `claude-haiku-4-5-20251001` | `food_pairing`, `tasting_notes`, `sweetness_level`, + JSONB `wine_structure`, `sensory_profile`, **`critic_scores`** | `:57-86`; runs only if a Celery worker runs. CLAIMS `WINE-ML-NO-CELERY-IN-DEPLOY-CONFIG` (open) says none is deployed |
| `scripts/enrich_wines.py` (batch backfill) | claude-haiku-4-5 via `api.anthropic.com` | body, sweetness, acidity, tannins, texture, finish, alcohol_level, aromas, aroma_complexity, flavor_intensity, flavor_profile… + honesty field `knowledge` known/inferred/unknown. **No food_pairings** | API `:52`, SCHEMA `:56-89`, PROMPT `:91-112`, model default `:223` |
| `scripts/enrich_wines_insession.py` | a Claude Code session acting as the model (after API credits ran out 2026-08-18) | same schema; nulls enforced mechanically | file header |
| `scripts/load_enriched_wines.py` | loader | known → tier 2 / 0.80; inferred → tier 3 / 0.50; unknown → needs_review. Writes `data_enrichment.source='menu_corpus_llm'` (`:200-213`). Coalesce fills only NULL `wine_structure`/`sensory_profile` (`:240-241`) | — |
| `wine_research_service.py` (Playwright: Wine-Searcher :176-214, CellarTracker :220-257) | scraping | **identity, price, critic_score only. No sensory.** The Celery task `research_unknowns_task` (`jobs/tasks.py:593-613`) is a stub that never calls it | — |

**DB shape.**
- Typed columns acidity / tannins / texture / finish / aromas are derived from the JSONB.
- First by trigger (`20260817110000_sensory_columns_backfill.sql`, "index the columns a pairing filter actually queries"), then as GENERATED columns (`20260818030000_sensory_columns_generated.sql`).
- **No pairing filter consumes them** (no gateway pairing endpoint found).

### 1.6 Dead or orphaned surfaces

- **`useSommelierQueries.ts`** (121 lines): browser-direct anon CRUD on `sommelier_conversations`. Exported (`hooks/queries/index.ts:45`), with zero consumers outside the file. `SommelierAI.tsx` was deleted in da04b6f85 (#494).
- **Retired page note `06-pages/sommelier.md`** (347f9879b, tombstone `RETIRED.md:179-191`). It records that `POST /api/v1/sommelier/chat` was never registered, and that the old page was a client-side rules bot answering only low-stock questions.
- **`apps/web/src/data/wineData.ts` `wineLibrary`** (:240): no consumers outside the file.
- **Embeddings:** `master_wine_library.embedding vector(384)` (MiniLM, `scripts/populate_embeddings.py`), present on 3,430 rows per the foundations doc (2026-09-18). **Nothing reads it.**

---

## 2. Dataset origin table (sensory / taste values)

| Dataset / store | Where | What taste content | Origin | Label |
|---|---|---|---|---|
| `master_wine_library.wine_structure` / `sensory_profile` + generated typed columns | production DB (documented, not queried here) | body, acidity, tannin, sweetness, aromas… on **3,346 live rows** (foundations `:97-115`, 2026-09-18) | **LLM-generated**: Haiku menu-corpus backfill (`source='menu_corpus_llm'`), plus Gemini scan/book/matcher paths. Provenance flag counts: known 432, inferred 2,773, sourced 3, unknown 68, none 313; approved 3 (foundations `:117-127`) | **synthetic (LLM)**. `known` = LLM self-reported recall, not measurement |
| Same table, stocked wines | production | structure on only **13 stocked rows, 7 of them template** (foundations `:97-115`) | template copy from the seed import below | **synthetic (templated)** |
| Palate prose | production | 133 of 136 rows `template_based` (foundations `:97-115`) | templated | **synthetic** |
| `tasting_notes` column | production | **does not exist** (CLAIMS row, information_schema 2026-09-18) | — | absent |
| `apps/web/src/data/wineops_basic_v1.json` (200), `library/wineops_basic_v1.jsonl`, `library/restaurant_wine_dataset.jsonl` | repo | full sensory blocks, ratings, palate descriptions | `source: "master_sommelier_categorized"` on 197 rows; ratings "estimated" 284 vs "actual" 2; 65 wines share one tertiary-aroma list; 15 distinct palate descriptions; placeholder phone `+1-415-XXX-XXXX`. Imported to prod 2026-02-01 by `services/database/import_master_wine_library.py:93`; 44/200 carry a copied light-sparkling template incl. 37 reds (e.g. 2009 Latour) per foundations `:102`. **Authorship before 2025-09 UNVERIFIED** | **synthetic (templated / likely LLM)** |
| `services/agent-orchestrator/data/master_wine_library_seed.json` | repo (6aba42918) | tasting_notes, food_pairings, a `food_pairing_matrix` (red_meat/white_meat/seafood/spicy_food/cheese/dessert) | metadata claims 150 wines, holds 20; placeholder barcodes; no source cited; **authorship UNVERIFIED**; per foundations `:288` its seeder never wrote to prod | **synthetic** |
| `sommelier_agent.py` `food_wine_pairings` dict | code `:72-83` | 10 food classes → 30 grape names | hand-coded, no citation | **hand-curated, unsourced** |
| `datasets/menu_corpus/extracted/*.json` (27 files, 4,822 entries) | repo | **no sensory fields.** Keys: name, category, producer, prices, region, vintage, grape_variety, abv (measured by parsing all 27 files). A few `category` values are restaurant-written style groupings (e.g. "textured, round & aromatic", The_Anchovy_Bar `:82`) | real restaurant wine lists, machine-extracted (**extractor model UNVERIFIED in this pass**) | **real** identity/price; **real but weak** style hints |
| `datasets/merge_eval/*` | repo | none (identity) | adjudicated identity-merge eval: 4,822 entries, 732,862 derived negative pairs, 12 positives (`manifest.json`) | **derived**, identity-only |
| POS checks → basket affinity | production | co-purchase lift | observed transactions. The corpus measured 2026-08-20: 47 checks, 1 restaurant, 1 day, 37 distinct item strings (`taste-fingerprint-charter.md:174-177`, citing DISH_IDENTITY_DESIGN §1.1) | **real**, tiny |
| `datasets/sim/*` (archetype menus, Meyhouse/Antalya profiles) | repo | menu notes only (e.g. "anise aroma" raki headers) | public menus plus simulation | **synthetic/sim** with real menu text |
| `ask_reading_folios` / `ask_folio_labels` | production | LLM answers to pairing questions, and any human correct/incorrect labels | runtime capture | **row counts UNVERIFIED** (not queried) |

**Bottom line for the lab:** there is **zero** lab-measured, panel-measured or published-reference sensory data in the repo or the documented DB. "Sourced" covers 3 rows. Every structure value is either LLM output or a template.

---

## 3. What is planned or decided, versus only sketched

| Item | Status | What it says about taste/pairing | Evidence |
|---|---|---|---|
| **ADR 0163**: the wine library is a ledger of cited or labelled statements | **Proposed** 2026-09-18, amended through round 12 (2026-09-22). Status line `:3`: "Proposed… The founder locks it" | Cell provenance: stated / sourced / recalled / inferred / rule_inferred / legacy_unattributed. **The boundary** (`:885-893`, founder "Confirm that boundary" 2026-09-18): DESCRIPTIVE traits (body, sweetness band, acidity, tannin, aromas, serving temp, ageing, glass, decanting) **may be inferred and shown labelled**. ATTRIBUTIVE facts (critic scores, awards, producer story, **tasting note**, prices, ABV, farming, blend %, certifications) are **never inferred**. A reviewer's tasting note or **pairing** is a `stated` cell with `set_by` (`:916-917`). Labels are inline words, with "estimated" for inferred/recalled (`:925-927`). The agreement score is **never shown as confidence until G6 calibrates against gold** (`:928-930`). P8 inference: WSET SAT enums, 1 Opus 5 + 2 Sonnet 5 samples, emit at ≥2/3 (`:1241-1248`). Floors (founder-answered): sourced ≥0.95, recalled ≥0.90, inferred ≥0.80, each a Wilson lower bound (`:1387-1390`). It notes frontier models score ~0.63–0.64 on wine feature completion (SommBench, arXiv 2603.12117), so several descriptive fields may never publish uncoarsened (`:1391-1394`) | `.planning/decisions/0163-…md` |
| **ADR 0145**: Mudavym answers out of a reading | **Locked** 2026-09-12 | Fork 2: model-knowledge answers (e.g. "What goes with lamb") are allowed, carry a distinct source, render as not-from-the-house's-books, and never mix into a figure (`:204-214`). The rejected alternative was "model knowledge only for pairing and service". Fork 5: `/sommelier` → `/ask` (`:223-230`). Training amendment (round 6r, 2026-09-21): asks may train only under a Terms + /ask notice, a per-house owner opt-out, names removed before export, and **a lawyer on KVKK/GDPR before the first real training run** (`:716-717`, `:936-938`; migration `20260922220500_…sql:1-8`) | — |
| **ADR 0143**: the sommelier routed to the assistant | **Locked** 2026-09-12 | §3 (`:48-70`): the sommelier is the existing ask-ai assistant. Conversations move behind the gateway; the browser anon path is retired (`:173-177`) | — |
| **ADR 0020**: no fabricated answers | **Locked** | Fabricated analysis is **deleted, not labelled** (`:40-45`, `:58`). ADR 0163 narrows this for descriptive traits only, and only if 0163 is locked | — |
| **ADR 0186**: a menu upload classifies every drink | **Locked** 2026-09-22 | Beer etc. are in scope, not just wine (README `:179`) | — |
| **ADR 0130**: a generic name stays the venue's own wine | **Locked** 2026-09-05 | "House White Wine" must not inherit a specific wine's sommelier notes (`:80`) | — |
| **ADR 0124**: a bottle has one identity | **Locked** 2026-09-16 | Identity key the lab's stimulus must use | README `:143` |
| **ADR 0006 / 0008**: Neural Footprint store and column contract | **Locked** 2026-08-24 | `neural_footprint_event` with `subject_type ∈ agent/guest/operator/bio` (`20260824141116_neural_footprint_event.sql:23-24`), guest partial index `nfe_guest_choice` (`:51-53`). **No code writes `subject_type='guest'`** (git grep over apps/services: empty) | — |
| **ADR 0048**: food into math under Research & Math | **Locked** 2026-08-31 | The food keystone is recipe/BOM (L2), seeded from USDA FNDDS (public domain). **RecipeNLG and Recipe1M+ are non-commercial-research-only and ruled out**; Book of Yields is commercially licensed (`0048…md:94-104`; `07-reference/FOOD-REASONING-GRAPH.md:131,169-172`) | — |
| **ADR 0049**: eight divisions incl. Sommelier | **Locked** | Sommelier is a named division; "broken, not thin" (`:83-84`) | — |
| **A15 dish identity: DEFER** | product-owner decision 2026-08-20 | "this is a later on issue … for now stick with defer, keep raw strings". Dishes stay raw POS strings | `.planning/07-reference/DISH_IDENTITY_DESIGN.md:3-7` |
| FUTURES §7.5 | spine doc | "Rich taste graph / ML preference modeling" is in the **Deferred** column of the guest MVP | `.planning/FUTURES.md:192` |
| FUTURES §4 extraction standard | spine doc | Wine extraction depth includes "critic scores, tasting notes"; beer adds IBU/style | `.planning/FUTURES.md:96-100` |
| `wine-intelligence-foundations.md` | reference, **status proposed** (measured 2026-09-18) | Pipeline verdict "broken" (`:140-160`). Proposes a WineProfile contract and missing-value rules (`:349-391`). Surfaces (`:395-411`): Recommendations "pairing and attribute reasons… later"; Ask/sommelier "later" | — |
| `08-softwares/wine-library-sommelier.md` | software note, status **hollow**, **unowned** | Four units each hold a slice. ":250 sensory profiles on stocked wines are mostly a copied placeholder template" | — |
| `08-softwares/wine-studio.md` | status partial, **unowned** | The human-review back room. Ingests PDF/photo via Claude Vision and URL via Gemini; field-by-field review of 14 columns incl. sweetness and tasting notes; promote to library (`:29-48`). Owner gap: `annotation-ground-truth` owns gold sets via Label Studio, a duplicate tooling seam (`:156-176`) | — |
| `08-softwares/recommendations.md` | partial; route **flag OFF**; `recommendation_impressions`=75, `actions`=0 (doc-measured 2026-09-19) | No taste content; the operator preference loop has zero actions | `:207-219` |
| `20260817000000_recommendation_impressions.sql:29` | migration comment | `surface` is free text so "a future wine-pairing engine" can log impressions. **Sketch only** | — |
| **Taste-fingerprint team** | charter `status: partial`, directive `provisional`, loops all `proposed`, agent stack `designed` | See §4. **Org charter, not an ADR** | — |

**Open-decision register:** no OD row exists for pairing, taste or flavour (grep of `OPEN-DECISIONS.md` for pairing/taste/flavo/sensory/tasting: only unrelated hits). OD-102 ("which table is a restaurant's own wine library") is adjacent identity plumbing.

---

## 4. What the taste-fingerprint team intends to predict, and for whom

Source: `.planning/01-org/product/guest-experience/teams/taste-fingerprint/` (charter, directive, loops, premortem, agent-stack, questions).

**Subject (for whom).** The individual **guest** (NF-B), not the restaurant or a segment. "Personalization is per-person, not per-region-average" (`charter:95-96`). Rendering to restaurants belongs to guest-value-monetization, with k-anonymity (`charter:133`).

**What they predict.** A guest's **likability of a stimulus**, built from the exposure → choice → repeat → rating trace in context (region, season, companions) (`charter:21-23`). It must be a **mechanism, not a tag** (`charter:25-31`):

1. **Exposure as dose–response.** Frequency × duration of exposure to a *compound class* shifts a likability weight. The shift is asymmetric (slow build, slower decay), and there is a satiation inversion (`:40-53`). A novel dish is predicted from its **compound overlap** with exposure history.
2. **Region as a population prior, never the posterior** (`:55-62`).
3. **Tourist adaptation** as the delta from a **home-region baseline** (`:64-77`).
4. **A per-person residual** that exposure cannot explain. This is the "sibling constraint" (`:79-93`).

**Metrics** (all **undefined today**: no NF-B event has been emitted; `charter:140-146`):
- `nf_b.event_completeness`
- `nf_b.divergence_within_cohort`
- `nf_b.tourist_delta_coverage`
- `nf_b.exposure_prior_coverage`
- `nf_b.novel_stimulus_hit_rate`. This is the tag-vs-mechanism discriminator: "a tag cannot score above chance".

The loops add `nf_b.compound_overlap_coverage` (`loops:101-110`).

**Ship gate.** A model version that **reduces** `divergence_within_cohort` does not ship, even if accuracy improves (`directive:96-112`). Overriding this is founder-only.

**Wine first.** "The wine half is buildable today" (`charter:14-16`). "Grape, region, vintage, and producer style are compositional… Compound overlap between two Barolos is a real quantity" (`charter:199-203`). The wine track's entry trigger was OD-11's closure. The agent-stack notes OD-11 **closed 2026-08-24** (ADR 0008) and that the trigger "reads as satisfied", but activation is the founder's call (`agent-stack:120-126`).

**Food is blocked.** A15 means `stimulus` has no referent (`charter:166-173`). There is also no food/dish/recipe/ingredient table, and the subject side is empty (`charter:174-181`).

**Agent stack.** Only `taste-corpus-steward` (NEW) and three skills (NEW): `mechanism-decomposition-check`, `corpus-honesty-restatement`, and the divergence gate. `model.version_published` has **no publisher**, so the gate is inert. A `taste-model` agent is deliberately not proposed (`agent-stack:22-26,64-74,112`).

**Questions file:** empty (`questions:20-22`).

**What this means for the lab:**
- The charter's "compound overlap" assumes a compositional representation of wine. The repo has **no compound or chemistry data**: no aroma-compound table, no FlavorDB-type source (grep for compound/flavour sources in migrations: only the sensory columns).
- What exists is LLM-generated WSET-style descriptors. The mechanism model's input side is therefore currently LLM output, which the charter's own vocabulary rule would treat warily.

---

## 5. Any existing evaluation of pairing quality

**None found.**

| Searched | Result |
|---|---|
| Orchestrator tests for sommelier/pairing | none. `test_field_confidence.py:131-135` only checks that a `food_pairing` value merges; `test_haiku_enrichment_service.py` checks dedup/error paths with a mocked model |
| Eval scripts/fixtures | only `scripts/eval_email_classification.py` + `tests/fixtures/email_classification_eval.jsonl` (email, not taste) |
| `datasets/annotated/` | `.gitkeep` only (invoices, menus) |
| `datasets/merge_eval/` | identity-merge eval, not taste |
| Ask feedback | `AskFeedbackDto` step pick/compose/**knowledge**/books, label correct/incorrect (`bound-ask.dto.ts:30-34`), endpoint `POST /ask/folios/:id/feedback` (`bound-ask.controller.ts:46`). **The web never calls it** (grep empty). Production label rows: **UNVERIFIED** |
| Recommendation actions (operator preference loop) | doc-measured 0 actions vs 75 impressions (`08-softwares/recommendations.md:217`) |
| ADR 0163 accuracy figures | `:1249` cites "known 23/24, inferred 54/65, quality lane" as overlapping Wilson intervals for enrichment correctness. **The underlying audit was not located in the repo** (grep for the figures finds only that line), so it is **UNVERIFIED** and about attribute accuracy, not pairing |
| Planned | ADR 0163 G6 gold canary and Wilson floors (Proposed). The taste-fingerprint `novel_stimulus_hit_rate` loop (proposed). `annotation-ground-truth` owns gold sets (Label Studio). Nothing built |

---

## 6. Locked decisions and constraints a flavor lab must respect

1. **ADR 0020 (Locked).** No fabricated answers. A surface with no data says so. Fabricated analysis is deleted, not labelled. Until ADR 0163 is locked, **inferred taste values have no locked licence to be shown as data**.
2. **ADR 0145 (Locked).**
   - Model-knowledge pairing answers are allowed only under a distinct source label and never mixed into house figures.
   - **Training on asks:** notice, per-house owner opt-out, names removed, and a lawyer (KVKK/GDPR) before the first real training run.
   - `ask_folio_training_export` drops opted-out houses and carries no free text.
3. **ADR 0143 (Locked).** The sommelier is the assistant (`/ask`). There is no separate sommelier chat surface, and no browser anon path.
4. **ADR 0124 / 0130 (Locked).** One bottle identity. A generic "house" wine must not borrow a specific wine's notes.
5. **ADR 0186 (Locked).** Every drink is classified, not only wine. This matches the founder's "all beverages, then foods" scope.
6. **ADR 0006/0008 (Locked).** Guest preference events go in `neural_footprint_event` (`subject_type='guest'`) in the locked column shape. The research log is wide and append-only.
7. **ADR 0048 (Locked) plus FOOD-REASONING-GRAPH.** Food reasoning is keyed on recipe/BOM (L2) under Research & Math. **Licensing:** RecipeNLG and Recipe1M+ are non-commercial-only, so they are banned; Book of Yields is commercially licensed; USDA FNDDS is public domain.
8. **A15 (product-owner defer).** Dish identity stays raw POS strings, so **no food taste model or food–wine pairing over dish identity** until it is reversed. The taste-fingerprint directive makes "any request for a food taste graph before A15 reverses" an escalation trigger (`directive:127`).
9. **Taste-fingerprint directive.** This is an org directive, not an ADR, but founder-only items are named:
   - Never propose a change to the guest merge rule.
   - The divergence gate.
   - Never count an incomplete event.
   - Render the n with every claim.
10. **Proposed, not locked:** ADR 0163's descriptive/attributive boundary was founder-confirmed 2026-09-18, but the ADR as a whole is Proposed. Its founder-answered floors (0.95/0.90/0.80 Wilson) are also not yet locked. **The boundary itself forbids inferring tasting notes and critic scores**, which several live prompts still request:
    - `wine_prompts.py:171-172,177-179`
    - `haiku_enrichment_service.py:71-73,85`

---

## 7. UNVERIFIED items (not checked; would need production or history access)

- The production value of `FEATURE_SOMMELIER_AI` (expected off per default; not read).
- The production value of `ASK_LAUNCHED`, and whether `/ask` general_knowledge answers are reaching users.
- Row counts in `ask_reading_folios` with `pick_class='general_knowledge'`, and in `ask_folio_labels` with step `knowledge`.
- Authorship of `master_wine_library_seed.json` and of `wineops_basic_v1` / `restaurant_wine_dataset.jsonl` before 2025-09 (hand-authored versus LLM).
- Whether `apps/web/src/lib/wine-library.ts` still fabricates defaults (the wine-library-sommelier note cited `:32-37`; not re-read this pass).
- Whether a Celery worker runs anywhere. CLAIMS says no deploy config starts one, so `haiku_enrich_task` writes are probably not live.
- Whether `PageGate page="cellar"` (`BottleLeaf` composed sentence) is on for real houses.
- The source of ADR 0163's "known 23/24, inferred 54/65" accuracy figures.
- Which model extracted `datasets/menu_corpus/extracted/*.json`.
- All production counts above (3,346 / 432 / 2,773 / 3 / 13 / 133-of-136 / 75-vs-0) are the repo docs' 2026-09-18/19 measurements, not re-measured.
