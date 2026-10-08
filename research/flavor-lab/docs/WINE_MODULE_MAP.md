# Wine module map (Phase 0)

Session 6051ef, 2026-10-02, read at `origin/main` a823ef32d / e25ebf537. No production
query was run; production counts are quoted as the repo recorded them, with dates.
The eight phase-0 maps this summarises, each re-checked by an independent verifier,
are in [`evidence/phase0/`](evidence/phase0/) (A wine library, B sommelier and pairing,
C other drinks, D food, E product decisions, F in-repo datasets, G/H external data,
Z completeness critic).

## The one-line answer

Mudavym's wine module is a **rich identity catalogue with no measured taste in it.**
Every sensory value it holds was guessed by an LLM or copied from a template, from a
menu line alone. The lab treats it as weak labels, never as ground truth.

## What exists

| Part | Where | Taste content | Origin |
|---|---|---|---|
| `master_wine_library` | `supabase/migrations/20260805000000_baseline_from_production.sql:3468-3560` | `wine_structure` (body, sweetness, acidity, tannins, texture, finish, alcohol_pct, alcohol_level) and `sensory_profile` (primary/secondary/tertiary aromas, flavor_profile, intensity, complexity) as JSONB; seven typed columns generated from them (`20260818030000_sensory_columns_generated.sql`) | LLM or template, see below |
| Menu corpus | `datasets/menu_corpus/` (26 real menus, 4,822 lines extracted, 2,544 enriched) | same JSONB shape | `scripts/enrich_wines.py`, claude-haiku-4-5, menu line only; 144 rows in-session (`enrichment_source: in_session`) |
| Seed library | `library/wineops_basic_v1.jsonl`, `library/restaurant_wine_dataset.jsonl` (200 each) | structure, aromas, pH/RS placeholders | template: 182 of 200 rows share 2 structure tuples; generator in no git ref |
| Sommelier agent | `services/agent-orchestrator/agents/sommelier_agent.py` | 10-key food→grape dict (`:72-83`) plus Gemini prose | hand-written, dormant (flag off, zero publishers) |
| `/ask` general knowledge | `apps/api-gateway/src/ask-ai/bound-ask.service.ts:470-519` | LLM answer, labelled "Not from the house's books" | LLM, unevaluated |
| Basket affinity | `apps/api-gateway/src/analytics/engine/association.ts:49-91` | lift and χ² over POS lines | real method, but every POS row today is simulated |
| Cellar bottle page | `/cellar` BottleLeaf | a template sentence built from the LLM structure | LLM; labels LLM-"known" values as recorded facts (a display defect, not the lab's) |

Recorded production coverage (2026-09-18, `.planning/07-reference/wine-intelligence-foundations.md:94-131`):
3,346 of 3,589 live rows carry a profile, but **13 of 173 stocked wines** do, and 7 of
those 13 are a copied template. About 1,443 live profiles came from a 2026-08-16 load
whose generator no git ref holds (ADR 0163 `:139-141`, Proposed).

## How it maps to the flavor space (adapter `flavorlab/adapters/wine_library.py` v2.0.0, schema 1.1.0)

Every cell carries a value, a confidence and a basis (`val:<method>@<n>` or
`unknown:<reason>`; ADR 0263 rulings 17-19, PROP-003). A wine the model said it did not
know gets `unknown:generator_unknown` on all eleven cells.

| Dimension | Source field | Scale | Basis | Note |
|---|---|---|---|---|
| acidity | `acidity` | 5-bin midpoints 0.1..0.9; WSET medium−/+ = 0.3/0.7 | `val:wine.acidity_ordinal@1` | skewed high: the LLM never says "low" |
| sweetness | `sweetness` | EU 2019/33 bands: bone-dry 0, dry .05, off-dry .2, medium-sweet .45, sweet .75, luscious .95 | `val:wine.sweetness_ordinal@1` | 78% "dry": almost no variance; no residual sugar anywhere |
| astringency | `tannins` | none 0, low .2 … high .9; seed soft .3, firm .7, grippy .75 | `val:wine.tannin_ordinal@1` | the tannin claim, all colours (ruling 19); the raw word is kept in `extras.tannin_claim` |
| bitterness | — | None, conf 0 | `unknown:not_assessed` | independent of tannin; phenolic bitterness has no source field (ruling 17) |
| fat, salt, umami, pungency | — | None, conf 0 | `unknown:not_assessed` | never 0.0: the lab writes no zero it cannot source (ruling 17) |
| body | `body` | 5-bin midpoints | `val:wine.body_ordinal@1` | best-spread LLM axis |
| intensity | `flavor_intensity` | delicate .2, moderate .5, pronounced .85 | `val:wine.intensity_ordinal@1` | 3 levels, coarse |
| alcohol_warmth | `alcohol_pct`, else `alcohol_level` | ABV / 100 (`space.alcohol_warmth_from_abv`, ruling 18) | `val:abv_vfrac@1` (conf ×0.6), `val:wine.alcohol_level_vfrac@1` (conf ×0.4) | a stimulus scale, not a percept; LLM ABV sits on 0.5% steps; wine spans ~0.011 SD, so a distance must normalise it |
| aromas | 4 tiers, weights 1 / .6 / .4 / .5 | longest-phrase lexicon (`flavorlab/lexicon.py`), normalised so top family = 1 | — | presence, not intensity |

A null field gives `unknown:not_extracted`; a word outside the table gives
`unknown:unmapped`. v1.0.0 (schema 1.0.0: `bitterness_tannin`, `heat_spice` = (ABV−9)/7,
fat and salt 0.0 at conf 0.9) is preserved byte-exact at `bf111eab2` as
`wine_vectors_menu_corpus`; the 2.0.0 card is `wine_vectors_menu_corpus.v2.0.0`.

2.0.0 run (2026-10-03): 2,097 wines; 2,019 valued on acidity, sweetness, astringency,
body and intensity; alcohol_warmth from `alcohol_pct` 2,018, from `alcohol_level` 1;
`not_assessed` 2,019 on each of the five blank dims; `generator_unknown` 78 on every dim
(`data/processed/wine_vectors_menu_corpus.v2.0.0.report.json`, `basis_by_dim`).

Confidence is an **uncalibrated prior**: known 0.5, inferred 0.3, unknown 0 (all guesses
dropped), template 0.05. Phase 5 calibrates it against real data.

First run (2026-10-02, `python -m flavorlab adapt-wine-corpus`): 4,499 lines → 2,097
wines (447 non-wine dropped: the LLM files lagers under "sparkling" and tequila, bourbon
and cognac under "fortified", so the printed menu section overrules it; 1,955 never
enriched). Knowledge: known 910, inferred 1,109, unknown 78.

## Gaps that matter to the lab

1. **No ground truth.** No pH, TA, RS, phenolics, GC-MS or panel anywhere. Real labels must come from outside (see `DATA_SOURCES.md` once written, and `evidence/phase0/G-*.md`, `H-*.md`).
2. **The wines restaurants pour are the least profiled** (13 of 173 stocked). Any feature that needs a profile at decision time needs the lab to produce one.
3. **Aroma families missing from the contract** carry real mass: orchard fruit (400.7 weighted units), autolytic (182.3), nutty/oxidative (179.5), honey/dried fruit (80.9), dairy (80.0) against tropical's 42.4 (2,097-wine run, `data/processed/*.report.json`). Proposed as PROP-001; kept in `extras.aroma_proposed` meanwhile.
4. **Provenance is per row, not per field**, the model id is a hardcoded literal (`scripts/load_enriched_wines.py:203`), and five vocabularies disagree; the adapter folds all five.
5. **Data quality** (sim finding F-063/F-064, UNVERIFIED until the sim's check): wrong colours and countries, LLM leakage, ~25 near-duplicates. The /inventory session owns the fix; the lab treats those rows as noisy.
6. **No real outcome signal** inside Mudavym: POS is simulated or fixture, there is no guest feedback, scan extraction has no pairing field.
