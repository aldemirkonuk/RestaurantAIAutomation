# Phase 0 completeness critic (Z)

**Scope and method.** Inputs were the eight reader summaries, their gaps, and their verifier verdicts (A–H), plus my own targeted checks on:

- `origin/main` at `a823ef32d`;
- untracked working-tree files;
- the owner-quarter sim session's scratchpad (`…/05c659bb-…/scratchpad/`), read-only.

I ran no production query, signed in nowhere, and edited no repo file. I did not re-read the A–H map files in full; I worked from their summaries and verifier notes (see §5).

**Bottom line.** No real taste or pairing *outcome* exists anywhere in Mudavym's own data today. Three things block an honest sim-to-real evaluation:

1. The sims are taste-blind.
2. Sim rows are mixed into production without a column that marks them.
3. Every in-repo "label" is model output, so scoring against it would be circular.

---

## 1. What is missing

### 1a. Sources no map read (found in this pass)

| # | Source | What it holds | Origin label | Evidence |
|---|---|---|---|---|
| S1 | `notebooks/wineops_data.py` + `notebooks/03_market_basket.ipynb` (committed `72377b346`, 2026-07-21) | Synthetic POS generator with **hand-planted textbook pairings**: `_PAIR_BOOST = {(Ribeye, Catena Malbec): 0.55, (Branzino, Sancerre Blanc): 0.5, (Oysters (6), Chablis 1er Cru): 0.6, (Duck Breast, La Crema Pinot Noir): 0.45}`. The comment reads "Affinity pairs the basket notebook should recover". The basket notebook's question is "Which food→wine pairs have real lift?" (`notebooks/README.md`). | **SYNTHETIC (hand-authored rule)** | `wineops_data.py:41`, `:99-150`. It falls back to synthetic **silently** when a table is empty or a fetch fails (`:61-77`, `:211-215`). In live mode it reads production `pos_checks`, which now includes the sim houses (S2). F listed `notebooks/` as uninspected; no map read it. |
| S2 | Owner-quarter sim feed (Tuzlu Rüzgar): `run/gen.py`, `venue/demand.json`, `venue/quarter-ledger.json` in session 05c659bb's scratchpad | **92 days, 5,579 checks; 3,714 carry both food and wine.** Lines are shuffled and dealt round-robin to checks (`gen.py:146`, `:173`), so which food sits with which wine is random by construction. `demand.json` contains 0 occurrences of "pair" or "affin". `quarter-ledger.json` declares `synthetic: true`, `venue_slug: tuzlu-ruzgar`, `generator: venue/tools/build_demand_quarter.py`, `seed: 20260701`. | **SYNTHETIC (Claude-session-authored demand, random baskets)** | My count over `run/feed/pos-*.json`. Memory `owner-quarter-sim-2026-10-01.md`: imported to **production** through the POS import API "true-dated" to Q3, and "the house is permanent production data". Ledger `:145` shows Jul 6–Aug 2 imported; the chain halted at W10 (`:178`). How many of the 5,579 reached production: **UNVERIFIED**. The production slug is **UNVERIFIED**; teardown resolves only `slug LIKE 'sim-%'` (`scripts/synth/teardown.py:8`, `:104`). D and E name the sim but did not establish that its baskets are random. |
| S3 | `scripts/simulate/service.py` (the ADR 0093 harness behind the Sim houses) | Food and wine are drawn **independently**: `rng.choice(FOOD_ITEMS)` `:246`, `rng.choice(available_bottles)` `:264`, `rng.choice(available_btg)` `:270`. | **SYNTHETIC (no pairing structure)** | origin/main. |
| S4 | `External_Wine_Datasets/WineDataset.csv` (gitignored, `.gitignore:105`; at the repo root, not under `datasets/`) | 1,290 wines with columns Title, Description, Price, Capacity, Grape, Characteristics, Style, ABV, Region, Vintage, Appellation. Fill: Characteristics (descriptor lists, e.g. "Vanilla, Blackberry, Blackcurrant") 1,253; Style (e.g. "Savoury & Full Bodied") 1,212; ABV 1,281. **369 descriptions carry pairing language** (my unvalidated regex). | **SCRAPED, human-authored retailer marketing copy**, not a panel. Prices are in £ with a "Per bottle / case / each" field. Retailer **UNVERIFIED**; no licence file found. | My Python count. A and F only flagged it. This is the largest item-level, human-written descriptor-plus-pairing text in the working tree, but it is external and its licence is unknown. |
| S5 | Receiving refusals | `invoice-match.ts:179` "Units that arrived but were refused (damaged/corked)"; `receiving.controller.ts:154` takes a damage photo for a manager to classify "corked from broken from wrong-SKU". | Instrument only | The only built path that could record a **sensory fault** outcome. Row counts unknown. The sim logged a corked Château Musar as inventory −1 "Return to vendor" (ledger `:188`), which is simulated. |
| S6 | `privacy-engineering-charter.md` | `:147` "No guard detects a guest name, a hashed channel, or a taste vector." `:185` taste-fingerprint "may not accumulate NF-B rows until the erasability question has a dated decision" (ADR 0006). | Constraint | No map cites it. It bears on any guest-level taste vector. |
| S7 | `taste-fingerprint-premortem.md` | T1 (`:20-50`): instrument `novel_stimulus_hit_rate` **before** any seen-item accuracy is reported. This is a ready evaluation rule. T1 also assumes the mechanism "predicts a dish … via compound overlap", which is the shared-compound hypothesis that H reports Spence 2020 calls discredited. | Planning | B cites only the charter and directive. |
| S8 | `FEATURE_ROADMAP.md:657-668` | Old "Wine Pairing Engine … ML model trained on pairing data" plan | Planning (stale) | Uncited; low weight. |
| S9 | `datasets/sim/venues/meyhouse-palo-alto/profile.json` | The real venue sells a carafe tier positioned as "Course Pairing" | REAL (scraped) | It prints no item-level pairing labels. |

### 1b. Claims still unverified (carried forward, by cluster)

- **Production state.** Every production count is 2–6 weeks old (dated 2026-08-20 to 2026-09-19). Since then the Tuzlu sim has added synthetic rows, so the counts are stale *towards more synthetic data*. Also unverified:
  - the Toast webhook secret and API key in production env (the repo `.env*` lacks them, `REGISTER-AUDIT-2026-08-26.md:292-294`);
  - `FEATURE_SOMMELIER_AI`, `ASK_LAUNCHED` and `PageGate cellar`;
  - the fate of Meyhouse Palo Alto's 50 inventory rows (memory, 2026-08-26), which do not appear in the 2026-09-18 stocked list.
- **Who generated what.**
  - The generator of the ~1,443 template profiles.
  - The model behind the 144 `in_session` rows. The only evidence is a fixed-string commit trailer.
  - The model that extracted `menu_corpus/extracted`.
  - The author and method of the AVEC xlsx.
  - The origin of the 6 total-acidity values ("Wine_manual_adder", manual_research).
  - The retailer behind WineDataset.csv.
- **External licences.** All are unresolved:
  - X-Wines: CC0 on the repo page vs no licence in the raw README, plus a "mandatory" citation term.
  - SommBench: three statements (HF CC BY-NC 4.0, LICENSE Apache-2.0, README MIT), and its wines are Vivino/Alko URLs.
  - WineSensed: data CC BY-NC-ND vs code MIT.
  - FlavorGraph: code Apache-2.0, but the data rests on FlavorDB, which is CC BY-NC-SA 3.0.
  - SVT is CC BY-SA 4.0: whether a model trained on it carries share-alike is unresolved.
  - NEVO terms for the SVT join are unchecked.
  - Schreurs 2024 (beer, CC BY 4.0): whether the raw panel table is inside the xlsx is unverified.

### 1c. Contradictions between maps, or between a map and the record

| # | Contradiction | Resolution / status |
|---|---|---|
| C1 | B says basket affinity is "wine-wine only"; D calls it "the one hook for food-drink". | **The code settles it:** `insight-generator.service.ts:1111-1117` pushes *every* line name. `hasWine` is computed at `:1113` and never used. The gate takes the first of the top 3 pairs with lift > 1.3 and p < 0.1 (`:1326-1331`), with **no multiple-comparison correction**. So on sim houses it will emit food-wine "pairings" from noise. The insight id `wine.bottles.basket_affinity` is misleading. |
| C2 | Is the 200-row seed (`library/*.jsonl`) "template SYNTHETIC" (A), "origin undocumented" (E-verifier), or partly manually researched (A-verifier: 6 TA values, 22 non-default pH/RS)? | Treat it as mixed. 182 of 200 rows share 2 structure tuples (A), so those are template. The 6 TA values are a separate, unknown-origin class. |
| C3 | AVEC xlsx: "AUTHORED" (D) vs "SYNTHETIC/unknown" (F). The file's own legend marks every sensory cell green, meaning "Web-sourced". | The file holds ≥4 pairs of identical sensory tuples and a proven row copy. Label it "self-declared web-sourced, no URLs, unverifiable". It is not ground truth under any of the three labels. |
| C4 | The size of the Haiku corpus does not reconcile across sources. | Figures: 2,400 committed; 2,544 enriched; 2,148 known+inferred; 3,146 "backfill" (WIF §1); 3,276 rows labelled `claude-haiku-4-5` (WIF:633); 3,346 structure rows; 1,443 template rows with 157 or 104 distinct profiles. Unresolved without production; the gap is about 600–900 rows of unknown source. |
| C5 | Non-wine rows inside the wine corpus are counted as 111 flips (C), 129 (F-verifier), and 126, 130 or 139 (C-verifier). | The count depends on the definition. Every wine-only training set needs a kind filter whatever the number. |
| C6 | E-verifier says "a recipe table exists" (`cocktail_ingredients`). | It exists, but the Tuzlu ledger (F-150, `ledger.md:198`) shows `POST /cocktails` returns 500 in production: `cocktails.id` has no default. So no cocktail recipe can be written today. F's "85 cocktails" vs 62 is a separate miscount. |
| C7 | Memory says Meyhouse Palo Alto `550e8400` is "the one real tenant" (2026-08-26). WIF:61-62 says "no real house stocks a wine" (2026-09-18) and lists Sim Bistro as a *simulation* row. Memory also says the founder "called Sim Bistro real" (2026-09-05). | **"Real" is a founder ruling, not a property of the data.** The 66 `P3PROOF-*` fixture checks sit on `550e8400`, the "real" tenant id (`REGISTER-AUDIT:286-290`). |
| C8 | D says "no real POS is connected"; D-verifier says Meyhouse Palo Alto holds a Toast `restaurant_guid`. | Both hold: a credential row exists, but no webhook secret or API key is in the repo env, and no real check is on record. |
| C9 | **R93** (founder, 2026-10-02 batch 10: "Wine-only for both", NOT the recommended pick) says ML *and research* are wine-only. The lab's mandate is wine, then all beverages, then food. | `p4-scratch/drink-tables-2026-10-01/revision/README.md:585-588`; memory `founder-answers-2026-10-01-drinks-and-orders.md:140`. No ADR records it (my grep of `.planning/decisions` on origin/main: 0 hits). **The founder must decide this (§4).** |
| C10 | G: FlavorGraph is Apache-2.0, so commercial use is OK. H: a code licence does not cover the data. | H is right. G's row should read "data likely NC". |
| C11 | E: guest-level taste prediction is locked out. E-verifier: ADR 0181 locks only building the guest domain. | The real blockers are S6 (NF-B accumulation is held on erasability) and the absence of data. |
| C12 | Foundations item 5 says the page cannot show a profile. A-verifier says `/cellar` BottleLeaf renders the LLM structure. | `wines.service.ts:240-251`, `BottleLeaf.tsx:155-172`. LLM recall marked "known" is shown as "recorded facts" (`cellar-format.ts`). |
| C13 | Taste-fingerprint planning leans on compound overlap (S7). H reports the shared-compound pairing hypothesis as discredited (Spence 2020). | This should be on the record before the food track designs a mechanism. |

---

## 2. Is there ANY real taste or pairing outcome signal in Mudavym's own data today?

**No.** None has been verified, and the absences are measured, not assumed.

| Channel | What exists | Real? | Evidence |
|---|---|---|---|
| POS sales / co-purchase | `pos_checks`: 47 → 66 `P3PROOF` → 173 rows (to 2026-09-05), all simulator or fixture. Since 2026-10-01, Tuzlu adds up to 5,579 synthetic true-dated checks with random baskets (S2). | **No** | D, E; `REGISTER-AUDIT:286-290`; S2, S3 |
| Real-POS route | Meyhouse Palo Alto's Toast `restaurant_guid`; no secret or API key in the repo env | Latent only | `REGISTER-AUDIT:292-294` |
| Reorders / depletion | No real house stocks a wine (2026-09-18). Food has no shelf. | **No** | WIF:61-62; Tuzlu "food orders impossible" |
| Guest feedback | No guest-rating table (the only `rating` columns are critic scores and providers). Ask feedback's "knowledge" step is never called by the web. Recommendations show 75 impressions and 0 actions, source unknown. | **No** | D:97-98; B |
| Printed menu pairings, own tenants | The scan extraction schema has no description or pairing field (`scan-parser.service.ts:83`, per F), so a printed pairing is never stored. | **No** (structurally impossible today) | F |
| Printed menu pairings, third-party corpus | 67 inbox PDFs: 43 "pair" hits, **1** item-level wine→dish label (Obelix: Tertre Rotebœuf with Beef Wellington), plus about 6 style-level lines (Wally's). Never extracted. | Real text, not Mudavym's data; licence open | F + F-verifier |
| Sensory faults | Receiving-refusal path for corked bottles (S5) | Instrument, 0 known real rows | S5 |
| Human review | Studio approvals: 3 "sourced" rows. These are fact labels, not taste outcomes. | Real but not taste | A, E |

**Real but not outcomes** (usable only as features, priors or context):

- composition and prices of real menus: `restaurant_menus`, 1,483 records = 417 distinct hashes;
- Vanilla Antalya dishes (69, scraped) and Meyhouse dishes (65, model-transcribed);
- sommelier copy in the PDFs;
- WineDataset.csv retailer descriptors (S4);
- the 6 TA values.

---

## 3. The three biggest risks to an honest sim-to-real evaluation

**R1. Sim and real cannot be told apart, and no existing sim encodes taste.**

There are three sims, and each defeats evaluation in its own way:

- **Two produce a null:** food and wine are independent (S3) or randomly dealt (S2).
- **One is circular:** planted textbook pairs (S1).

None draws choices from a flavor model, so none has a known flavor ground truth that a prediction could be scored against.

Meanwhile production cannot separate sim from real by any column:

- nine fixture houses are "indistinguishable from a real tenant by any column" (memory `production-tenant-shape.md`);
- fixtures sit on the "real" tenant id (C7);
- Tuzlu's synthetic sales are true-dated and are tagged synthetic only in a scratchpad file (S2);
- teardown keys on a slug prefix.

The basket gate runs over every line with no multiple-comparison correction (C1). It will therefore emit food-wine "pairing" insights from pure noise, and they will look like observed outcomes. The notebooks also fall back to synthetic data silently (S1). That is the "absence reported as health" failure.

*Needs:* a write-time `data_origin` label on tenant and row (real / derived / synthetic), plus a sim whose choices come from a declared latent taste model. That is a schema decision, so it is a founder fork.

**R2. The labels are model output, so evaluation would be circular.**

Every in-repo sensory or pairing value is one of:

- **LLM-written:** Haiku (2,400); an in-session model (144, mislabelled as Haiku by `load_enriched_wines.py:203`); Gemini scan prompts.
- **Template:** about 1,443 production profiles from a missing generator; 182 of 200 seed rows.
- **Hand-authored textbook rules:** the 10-key sommelier dict; `_PAIR_BOOST`.

A predictor that is itself an LLM, or a rules engine, scored against these labels measures agreement with Haiku or with the textbook, not with taste.

Two things make it worse:

- Provenance cannot cleanly separate the sub-populations: the model is a hardcoded literal, there is no `prompt_hash` or `run_id`, and 130 or so non-wine rows sit in the wine schema.
- Restaurant wine lists skew dry, high-acid and mid-body, so selection bias cannot be told apart from LLM bias (A-verifier).

External evidence that LLM pairing judgment is near chance: SommBench food-wine pairing MCC is 0–0.39 for frontier models (H).

*Needs:* in-repo values allowed only as weak features or priors, never as evaluation targets, enforced by the dataset label.

**R3. The real yardsticks are tiny, distribution-shifted, and licence-bound.**

Real panel data:

| Dataset | Size | Licence |
|---|---|---|
| Zenodo red wines | 16 | CC BY |
| FactoMineR | 21 | |
| SensoMineR | 10 / 16 | |
| SVT (Dutch foods) | 627 | CC BY-SA |
| Schreurs (Belgian beers) | 250 | CC BY; panel table unconfirmed |

The only expert pairing set is SommBench: 1,000 pairs from one master sommelier, CC BY-NC, with wines from Vivino/Alko. The large human similarity set, WineSensed, is NC-ND and Vivino-sourced. ADR 0163 rejects Vivino.

**Power is not there for wine.** With z = 1.96, a 0.95 Wilson lower bound (an ADR 0163 floor) needs at least 73 items scored, all correct, since 1/(1 + z²/n) ≥ 0.95 gives n ≥ 73. A perfect score on the 16-wine panel gives a lower bound of only 0.81.

**The target is mismatched.** The deployment population is US and Turkish meyhane lists with meze and rakı. The real data is Dutch foods, Belgian beers, Portuguese vinho verde (UCI) and a Vivino-skewed wine set. H found no Turkish sensory panel.

The food side cannot be joined at all: dish identity is deferred (A15), and no BOM exists. Non-wine research is currently forbidden by R93 (C9).

*Needs:*
- report evaluations as intervals, not points;
- decide whether NC sets may be used for evaluation only;
- plan a small owned human panel or Studio-reviewer gold set as the only in-distribution real data;
- state sim-to-real transfer as unproven until a real house runs POS.

---

## 4. Open forks for the founder (not decided here; per CLAUDE.md §0.1 these belong in OPEN-DECISIONS and AskUserQuestion)

1. **R93 vs lab scope.** R93 makes research wine-only, while the lab plans beverages and then food. Should R93 be amended for an R&D lab, or does "research" mean only the house-item research queue? The ruling text is ambiguous: it is enforced in `claim_house_item_research`, but it is worded as "ML and research".
2. **A data-origin label on tenants and rows** (real / derived / synthetic), set at write time. This is a schema decision. Without it, R1 cannot be closed.
3. **Licence posture for non-commercial sets** (SommBench, WineSensed, FlavorDB): never, or evaluation only.
4. **Whether the Tuzlu Rüzgar house** stays in production unlabelled, given that its random baskets will feed basket-affinity insights.

## 5. Shortcuts this critic took

- I did not re-read the A–H map files in full. I relied on their summaries and verifier notes, plus targeted checks.
- I re-verified only C1, C6, C7, C9, S1–S5 and the Wilson arithmetic. Every other cross-map statement is as the readers and verifiers reported it.
- The pairing-language count on WineDataset.csv (369) is an unvalidated regex.
- Production was not queried, so the Tuzlu import volume and slug, the Toast env, and every production count are UNVERIFIED.
- I read session 05c659bb's scratchpad (another live session's files) read-only, and changed nothing there.
