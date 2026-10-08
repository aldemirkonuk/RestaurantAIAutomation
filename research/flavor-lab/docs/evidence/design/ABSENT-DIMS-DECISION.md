# Absent dimensions: what the flavor space stores when an item may not carry a dim

> Evidence copy (2026-10-03): written by the ruling-17 research workflow (`wf_92e9299b-7f2`, judge) in session 6051ef on 2026-10-02. The scratch original was lost when the 2026-10-03 restart cleared `/tmp`. This copy is rebuilt from the judge's Write call in the workflow transcript, plus the one later citation fix that the same agent applied (`P-simulation-first.md:258` and `:253,259`). Byte-identity with the lost file is not provable. Its Part B is **superseded** by `ABSENT-DIMS-RECHECK.md`. The decision it led to is ADR 0263 ruling 17, decided blank under delegation.

- **Status:** Proposed. This is the judge's decision for ADR 0263 ruling 17. It comes from four research angles (chemistry, representation, pairing models, lab consequences), one candidate synthesis and three adversarial lenses (sensory, ML evaluation, governance).
- **Date:** 2026-10-02
- **Where it goes:** ADR 0263 ruling 17 says this decision lives at `research/flavor-lab/docs/evidence/design/ABSENT-DIMS-DECISION.md`. This copy sits in the scratchpad because the workflow did not allow repo edits.
- **Scope, in three parts.** This follows the governance lens's mandate objection.
  - **Part A, ruling 17.** What wine stores for fat, salt, umami, pungency and bitterness. Ruling 17 delegated this to research, and this document decides it.
  - **Part B, PROP-003.** A per-dim `basis` field and a rule registry. This is a schema change. Under ruling 6 it must go through `~/Projects/shared/PROPOSALS.md` and be accepted there.
  - **Part C.** Beer, spirits, food, evaluation and distance. This is the design that adapters and scorers must follow when they are built. None of it is scheduled before the post-M1 re-plan checkpoint (ADR 0263:49).

Evidence tags used below:
- **[measured]**: a count, file read or query that someone ran, with the runner named.
- **[cited]**: a source with a URL, DOI or `file:line`.
- **[recalled]**: background knowledge. Not checked this session.
- **[inferred]**: reasoning from the items above.

---

## 1. Decision

### 1.1 The short answer

- No wine cell for fat, salt, umami, pungency or bitterness holds 0.0. All five store `None` with confidence 0.
- They differ in the reason they carry:
  - Wine fat is **excluded by a registered rule**: the panel puts table wine at the water floor.
  - Salt, umami, pungency and bitterness are **unknown**. These sensations apply to wine, and nobody measured them for these wines.
- The space never stores "not applicable" for any of the 11 shared dims.
- A stored 0.0 now means one thing only: *a source assessed this dim on this item and found nothing.*
- This answer does not depend on how any open fork is settled. Every fork in §1.6 changes basis strings or rule scopes, never a stored wine value.

### 1.2 Cell states (Part B, PROP-003)

Each scalar dim `d` carries three fields: `{d}`, `{d}_conf` and `{d}_basis`. The state is read from the basis prefix. There is no separate state field, so there is no second field that has to agree with the first.

| State | `{d}_basis` | `{d}` | `{d}_conf` | Meaning |
|---|---|---|---|---|
| OBSERVED | `real:<kind>:<source>` · `derived:<method>-from:<parent>` · `synthetic:<llm\|sim>:<run>` | 0..1 | (0, 1] | A source stated, measured or computed this value for this item. |
| STRUCTURAL | `rule:<rule_id>@<version>` | `None` | 0 | A registered rule excludes the stimulus for this item's class. Nobody measured this item. |
| UNKNOWN | `unknown:<reason>` | `None` | 0 | The dim applies to this item, but its value is not known. |

- The OBSERVED prefixes are the lab's existing dataset vocabulary (`LAB-PROGRAM.md:96-107`). The `real:` kinds are `stated`, `expert`, `panel`, `perception` and `consumer`.
- The UNKNOWN reasons are:
  - `not_assessed`: the source has no such field;
  - `not_extracted`;
  - `source_declined`;
  - `no_assay`: nothing anywhere measures this for the class;
  - `scope_unverified`: a rule would apply, but real fields do not prove the item is in its scope;
  - `generator_unknown`: the generator said it did not know the item.

**Invariants**

1. `None` means conf 0, in every state. Ruling 7's general clause stays exactly as locked (ADR 0263:23; `space.py:98-99`).
2. OBSERVED 0.0 is legal only when the source's own schema has that field. Silence is never written as 0.0.
3. A STRUCTURAL cell never stores a number. When a model or a cross-kind comparison needs one, the state-aware feature builder materialises the rule's registered floor. A reader that ignores state sees `None` and skips the cell. It cannot pad scores.
4. A cell's basis never raises its card's origin (the no-laundering rule, ADR 0263:45). Gold cells live on a separate `real:*` dataset card, joined to vectors by `item_id`. They are never merged into a `synthetic` vector.
5. A holdout mask is not a cell state. Masks are applied at split time from `splits.py` manifests.
6. **CENSORED** (a value below a limit) is reserved and not built: no source emits one today. When a source first does, it is added as value `None`, conf 0, `{d}_upper` and comparator `<=`, after FHIR `Quantity.comparator`. Ruling 7 stays intact.
7. **NOT_APPLICABLE** is never used for the 11 shared dims. Kind-specific columns, such as IBU on a dish, live in `extras` and are simply missing.
8. Lab wording avoids the word "absent". OBSERVED 0.0 reads "assessed, not perceived". STRUCTURAL reads "excluded by rule `<id>`". ADR 0163 uses "absent" to mean *no value* (0163:112), so the word would collide.

**Relation to ruling 7.** The general clause still holds: `None` has conf 0. "0.0 means known absent" now means OBSERVED 0.0 from a source that assessed the dim. Ruling 17 supersedes the wine-side clause (fat and salt 0.0 at 0.9). A ruling-7-only reader sees a STRUCTURAL cell as unknown. That is a weaker claim, not a false one, because nobody measured the item itself.

### 1.3 The rule registry

The registry is append-only and versioned. A rule is admitted only under one of two routes.

- **(a) Definitional exclusion.** The dim is defined by a stimulus that the item provably lacks, and a `real:*` field proves it. Example: a real recipe with no ethanol-bearing ingredient has no `alcohol_warmth`.
- **(b) All three of the following:**
  - a composition margin at least 10x below a cited threshold, with the threshold type (detection or recognition) and the matrix named;
  - a cross-food anchored panel floor for the category: the category mean is at most water's mean + 1 SD on SVT;
  - a descriptor scan of the in-scope corpus that finds no counter-signal. This must pass before the adapter emits the rule.

Every rule entry also:
- lists every known exception class in its scope;
- requires scope membership to come from `real:*` fields (printed menu section, label, recipe), never from LLM fields alone;
- is never applied to an item with `generator_unknown`;
- records a floor value, an epsilon (water mean + 1 SD for that dim on SVT), its evidence, and its threshold type;
- carries a prior conf of at most 0.5. That is ruling 8's top tier, and the prior is labelled uncalibrated. It is used only as a distance weight.

**Forbidden targets.** Registering a rule on any of these raises an error:
- bitterness, for any kind;
- astringency, for food;
- umami, for wine and brewed drinks;
- pungency, for any kind, until a rule backed by an assay exists.

**Rules admitted by this decision**

| rule_id | Scope | Exclusions | Floor | Epsilon | Route |
|---|---|---|---|---|---|
| `floor.fat.table_wine@1` | Grape wine, still or sparkling, bone-dry to sweet table wine | Luscious dessert wines (PX, TBA, Eszencia, ice wine, Rutherglen Muscat); fortified wines; anything with dairy, cream or egg; items typed as wine only by the LLM; `generator_unknown` items | 0.015 | 0.13 | (b) |
| `floor.fat.beer@1` | Beer | Nitro beers; milk and pastry stouts; dairy, nut or fat adjuncts | 0.02 | 0.13 | (b) |
| `def.alcohol_warmth.no_ethanol_source@1` (food; design only until a food adapter exists) | A real recipe with no ingredient on the ethanol-bearing list | That list covers wine, beer, cider, sake, spirits, liqueurs, mirin, Shaoxing, alcohol-based extracts (vanilla), soy sauce, rum- or brandy-soaked fruit, and any ingredient with ABV above 0.5% | 0.0 | n/a | (a) |

**How the floors were set [measured, judge, SVT]:**
- Table-wine fat is the mean of 11 SVT wine rows: 16/11 = 1.45/100.
- Beer fat is the mean of 7 SVT beer rows: 13/7 = 1.9/100.
- Fat epsilon is water's mean fat 4 plus a mean SD of about 9, over 3 water rows, giving about 0.13.

### 1.4 The per-dim table

"Scored?" means whether the cell counts in accuracy, MAE, coverage or calibration. §3 defines gold.

| Domain | Dim | State | Stored `{d}` | Conf | Scored? |
|---|---|---|---|---|---|
| wine | fat | STRUCTURAL `floor.fat.table_wine@1` when real fields prove scope; otherwise UNKNOWN `scope_unverified` or `generator_unknown` | `None` (the feature builder materialises 0.015) | 0 (rule prior ≤0.5 in the registry) | No. Structural-violation rate only. |
| wine | salt | UNKNOWN `not_assessed`. A Na/Cl sheet adds `extras.sodium_mg_L` / `chloride_mg_L` and may add a `derived:` cell. Saline descriptors go to `extras.saline_descriptor`, never into the cell. | `None` | 0 | Only cross-food `real:panel` gold. Analytes are scored in native units, in their own stratum. |
| wine | umami | UNKNOWN `not_assessed`. Glutamate goes to `extras.glutamate_mg_L` and sets no cell value. | `None` | 0 | `real:panel` only |
| wine | pungency | UNKNOWN `no_assay` | `None` | 0 | `real:panel` only. No source exists today. |
| wine | bitterness | UNKNOWN `not_assessed`. Never derived from tannin. The ABV-conditioned SVT prior lives in the prior table, not in the cell. | `None` | 0 | `real:panel` only |
| wine | astringency (from the split) | OBSERVED `synthetic:llm`, from the tannin ordinal. Tannin "none" maps to the "low" anchor, 0.2. | TANNIN map | Generator tier (0.5 / 0.3 / 0.05) | Never gold |
| wine | alcohol_warmth | OBSERVED `derived:ethanol_warmth@v-from:abv`, through one shared ethanol transform (§1.5). A stated 0% gives 0.0. | transform(ABV) | ABV conf × transform conf, below ruling 8's tiers | Never gold until the transform is validated against a panel |
| beer | fat | STRUCTURAL `floor.fat.beer@1` when scope is proven; otherwise UNKNOWN | `None` (materialises 0.02) | 0 | No |
| beer | salt | UNKNOWN. Gose with a stated recipe salt in g/L gets `derived:nacl_transform`. Stated Na goes to extras. | `None` / transform | 0 / ≤ input conf | `real:panel` only |
| beer | umami | UNKNOWN | `None` | 0 | `real:panel` only |
| beer | pungency | UNKNOWN. A chili or ginger beer becomes OBSERVED only with a quantified recipe. | `None` | 0 | `real:panel` only |
| beer | bitterness | OBSERVED `derived:ibu_transform` when IBU is stated or measured. It is a feature, flagged for dry-hopped beer, and carries the ethanol term. Otherwise UNKNOWN. | transform(IBU) / `None` | ≤ input × transform / 0 | Gold only from `real:panel` (SVT). IBU itself is scored as an analyte in native units. |
| beer | alcohol_warmth | OBSERVED derived from ABV, through the shared transform | transform | ABV conf × transform conf | Never gold until validated |
| beer | astringency | UNKNOWN | `None` | 0 | `real:panel` only |
| spirits | fat | UNKNOWN. One SVT whisky is not a category floor. Cream-liqueur label fat goes to `extras.fat_g_100ml`, with an optional `derived:` cell. | `None` | 0 | `real:panel` only |
| spirits | salt, umami, pungency, bitterness, astringency | UNKNOWN. Amari and bitters get prior-table entries. | `None` | 0 | `real:panel` only |
| spirits | alcohol_warmth | OBSERVED derived from ABV, through the shared transform | transform | ABV conf × transform conf | Never gold until validated |
| food | alcohol_warmth | Three cases. (a) A real recipe with no ethanol-bearing ingredient: STRUCTURAL `def.alcohol_warmth.no_ethanol_source@1`. (b) An ethanol-bearing ingredient: OBSERVED `derived:`, computed as ingredient ethanol × USDA retention factor ÷ dish mass, through the shared transform, with `extras.retained_ethanol_g_100g`. (c) A dish known by name only: UNKNOWN. | `None` / transform / `None` | 0 / derived / 0 | No / never gold / no |
| food | astringency | UNKNOWN. Ingredient-based estimates (tea, walnut skin, persimmon, pomegranate, cocoa, a low-pH component) live in the prior and model layer, not in the cell. | `None` | 0 | `real:panel` only. No food panel source has an astringency column today. |
| non-alcoholic drinks (ayran, şalgam, buttermilk) | fat, salt | Label fat and salt go to extras as `real:stated` analytes. A `derived:` cell is allowed. No kind rule may cover these drinks. | from label | ≤ stated × transform | SVT panel gold only (buttermilk is in SVT) |
| any kind | any of the 11 shared dims | NOT_APPLICABLE is never used | — | — | — |

### 1.5 Two cross-cutting rules for values

- **What may enter a cell.** A cell holds an observation of the dim itself, or a versioned transform of the dim's *principal stimulus* measured or stated on that item. Examples: ABV for `alcohol_warmth`; retained ethanol for a dish's `alcohol_warmth`; IBU for beer bitterness; recipe NaCl for gose salt; the tannin claim for astringency. A prediction from a merely correlated input is a model output, and it lives in the prior table or a model, never in the cell. Examples: ABV to wine bitterness, where wine bitterness has two principal stimuli, phenolics and ethanol; ingredient presence to astringency; style to salt.
- **One ethanol transform for every kind.** It is one versioned, monotone function, defined from 0 to 100% ethanol, in grams of ethanol per 100 g of the mouthful, so drinks and dishes share units.
  - It replaces `abv_to_heat`. That function clamps at 9% and returns `None` for 0% (`wine_library.py:60-70`).
  - Its shape is fitted to burn psychophysics, not chosen to avoid padding. Burn dominates only at 32% and above (Nolden & Hayes 2016). Beer at 4-6% may therefore land near 0, and that is a legitimate derived value.
  - A stated 0% gives 0.0.

### 1.6 Forks: settled, and still open

- **Settled from existing written decisions, so not new forks:**
  - **`fat` is the SVT construct**, "fat sensation" on the cross-food scale. The lab program's food target is "SVT panel sweet/sour/bitter/umami/salt/fat from composition" (`LAB-PROGRAM.md:74`). Lipid g/100 g is therefore an input and goes to extras. The cost: SVT fat includes texture. Honey scores 29/100 [measured, judge]. Wine "oiliness" on a wine-only scale (Seinforin 2025) is ordinal evidence for `body`, not shared-dim gold. If the founder overturns this, only the rule's evidence and scope strings change; the stored wine value is still `None`.
  - **`pungency` means plant-derived chemesthetic irritants**: capsaicinoids, piperine, gingerols, isothiocyanates, cinnamaldehyde. PROP-002 rests on the design's X7, "alcohol warmth (ABV) vs pungency (capsaicin)" (`P-simulation-first.md:46`). Ethanol belongs to `alcohol_warmth` and CO2 is not pungency. Every drink's pungency is UNKNOWN anyway, so no stored value depends on this.
- **Still the founder's call:**
  1. Accept PROP-003 (the basis field and the rule registry), and pick its version. **Recommendation:** fold it into 1.1.0 before 1.1.0 is coded (`space.py:18` still reads 1.0.0), so that no reader without a basis field ever exists. The alternative is 1.3.0, since 1.2.0 is promised to PROP-001. Until it is accepted, Part A still applies: the five wine cells are `None`, conf 0, with the reason in `extras["basis"][d]`.
  2. Not blocking, to be filed: a carbonation dim or feature, since effervescence is a pairing component and nothing carries it today; and a drink-side dairy or protein actor, before ayran enters pairing.

### 1.7 Code this implies (owed, not done here)

- `wine_library.py`:
  - `:143-144`, `:155-156` and `:162-165`: stop writing fat and salt as 0.0 at 0.9, including on `generator_unknown` wines.
  - `:37`: tannin "none" maps to astringency 0.2.
  - `:60-70`: replaced by the shared ethanol transform.
- `space.py`:
  - `:7-10`: the docstring changes.
  - `:96-99`: the invariant is extended to basis.
  - `:136`: `from_record` refuses a record with a missing or unknown `schema_version`, or one that lacks basis fields.
- `__main__.py:77,101`: coverage is counted by state, not by `is not None`.
- `tests/test_space_and_wine_adapter.py:31,43` are rewritten (see §4).
- The aroma block's unmentioned-family 0.0s, 66.1% of aroma cells [measured, angle 2], are the same defect. They are out of scope here and owed as a follow-up.

---

## 2. Why

### 2.1 Today's wine 0.0 is a lab constant, not evidence

- [measured, judge] The adapter writes fat and salt as 0.0 (`wine_library.py:143-144`) at conf 0.9 (`:155-156`). It keeps them on wines whose generator said "unknown" (`:162-165`). The vector's single provenance stamp says `generator: llm` (`:179-182`). The 0.9 sits above every LLM tier, which go up to 0.5 (`:49`).
- [measured, angles 2 and 4; re-counted by the candidate] All 2,097 wines carry fat = salt = 0.0. These two cells are 25.7% of non-None cells and 46.1% of the confidence mass. For 78 wines they are the only cells.
- [measured, angle 2] Counting them raised a null predictor's within-0.1 accuracy from 0.357 to 0.524.
- [measured, angle 4] Under a confidence-weighted, mask-aware distance, 2,096 of 2,097 wines have one of the 78 near-empty vectors as nearest neighbour, at distance 0.
- [cited] ADR 0020 forbids presenting a value that was not obtained. ADR 0051 requires a measured zero to be distinguishable from an unknown.

### 2.2 Wine fat: excluded by rule, not unknown, not 0.0

- [measured, judge, SVT] 11 wine rows (8 products) score fat 1-3/100. Water scores 3-5 (SD 7-10). Beer scores 1-5. Whisky scores 4±12. Buttermilk scores 24. Source: Mars et al., doi:10.17026/dans-xst-ughm.
- [measured, ML lens] The wine fat stratum on SVT is panel noise. Between-item SD is 0.0082 against a mean row SE of 0.0084. The panel cannot tell wines apart on fat, which fits a floor.
- [cited] Wine lipids are 27-35 mg/L of free fatty acids, about 0.003% w/v (Boban 2025, doi:10.3390/foods14020269). USDA FDC 173190 gives 0.0 g fat per 100 g (code A, n=1).
- [cited, from search snippet via the sensory lens] Oral fatty-acid thresholds are about 1.5 mM for linoleic acid (Stewart 2010). Wine's roughly 0.12 mM is about 12x below that. The candidate's "60 µM" figure is not supported.
- [measured, judge, SVT] SVT "fat sensation" includes texture: honey 29±24, apple syrup 28±21, waffle syrup 30±14, wine gums 22±15. This is why the scope excludes syrupy dessert and fortified wines, and pastry beers.
- [measured, ML lens and angle 4] Why not store 0.0. With 0.0 storage, sklearn MAE silently scores an all-zero predictor on structural cells. With `None` storage, it raises "Input contains NaN" and pandas skips the cells. Old-version refusal does not protect new notebook code.
- [measured, angle 4] Why not a bare `None` either. `SimpleImputer(mean)` on a mixed wine and food table sets wine fat to 0.328. The rule basis plus the state-aware feature builder (§3.3) prevent this, and a bare `None` would not.

### 2.3 Wine salt: unknown

- [cited] Saline irrigation produced wines with Na 130-374 and Cl 274-407 mg/L. Salty taste appeared from about 400 mg/L Cl, in the Chardonnay but not the Shiraz (Walker 2023, doi:10.5073/vitis.2023.62.151-162). Consumers detect NaCl below legal limits (de Loryn 2014, doi:10.5344/ajev.2013.13088).
- [cited, USDA FDC 173190 / 174837; inferred margin] Typical wine sodium is 40-50 mg/L. That is only about 3-5x below detection, which fails the 10x bar.
- [measured, angle 4; not re-run] 68 wines in the corpus carry saline descriptors, while today's vectors say salt 0.0 at 0.9.
- [cited] Saline and mineral descriptors track acidity and glutamate, not NaCl (Parr 2016; Franceschi 2023 §3.2). So a descriptor goes to extras, never into the cell.
- [cited] A PDO trained panel scores saltiness in wine (Gomis-Bellmunt 2022, doi:10.3390/foods11192970). Salt is something panels assess in wine, not a non-question.

### 2.4 Wine umami: unknown

- [cited] Lees-aged whites hold 25-59 mg/L glutamate. Half of a 9-judge panel recognised umami at 48 mg/L MSG in wine. Rating was not linked to concentration (Franceschi 2023, doi:10.3390/beverages9020052). Champagne holds 14-75 mg/L (Schmidt 2020, doi:10.1038/s41598-020-77107-w).
- [measured, judge, SVT] Wine umami scores 0-2/100, but the sample has no lees-aged, flor or fortified styles. All four angles agreed on unknown.

### 2.5 Wine pungency: unknown, not a rule

- [cited, AWRI 0901 via the sensory lens] Phenolics raised palate "hotness" at 11.4% ABV. Lowering pH raised it too (p=0.004), with no alcohol interaction. The report lists "pungency/burning" as a phenolic-taste attribute.
- [recalled] Grape wine contains no capsaicinoids, piperine or isothiocyanates. No wine assay was found, so this fails route (b).
- [measured, judge] SVT has no pungency column, so no panel floor exists.
- [cited] No pairing term reads drink pungency. `pung_alc` uses dish pungency × wine alcohol (`P-simulation-first.md:258`; Trevisani 2002, doi:10.1038/nn852). Leaving the cell unknown therefore costs nothing.

### 2.6 Wine bitterness: unknown, never from tannin

- [cited] Raising ethanol from 8 to 11% raised bitterness 51%; from 11 to 14%, 41% (Fischer & Noble 1994, AJEV 45:6). Bitterness and astringency come from different phenolics (Robichaud & Noble 1990).
- [measured, judge, SVT] Wine bitterness scores 18-38/100 at normal strength. The alcohol-free Chardonnay and Merlot score 11.
- [measured] PROP-002 already leaves bitterness unknown (`PROPOSALS.md:27`). The SVT range becomes an ABV-conditioned prior in the prior table.

### 2.7 Why no NOT_APPLICABLE

- [measured, judge, SVT] The panel scored all six tastes on wine, beer, whisky and water.
- [inferred] The reason is psychophysical: any stimulus can be rated on any taste scale. "Not applicable" would claim that no proper value exists (HL7 NA; FHIR not-applicable), and that is false here.
- [cited] Every dim also takes real non-zero values in some item:
  - ayran fat 2.0-2.29 and salt 0.68-0.70 g/100 ml (Open Food Facts, angle 3);
  - gose salt (BJCP 2021 23G);
  - alcohol left in cooked dishes (USDA retention factors, Release 6, rows 5001-5010);
  - acid astringency (Lawless 1996, doi:10.1093/chemse/21.4.397).

### 2.8 Beer, spirits and food

- [measured, judge, SVT] Beer bitterness scores 49-66, and Radler scores 17. Heineken 5% scores 59 against Amstel 0% at 49, so ethanol adds bitterness that IBU does not count.
- [cited, via the sensory lens] The IBU test cannot estimate heavily dry-hopped beer, because humulinones carry about 66% of iso-alpha-acid bitterness.
- [cited] Food retains 5-85% of its alcohol depending on method; flamed dishes keep 75% (USDA R6, from Augustin 1992). Beer-cooked foods reached 2.48% w/w (Snitkjær 2016).
- [recalled, governance lens] Spirits salt, umami and pungency stay unknown:
  - aged spirits carry non-volatile oak extractives;
  - caramel colouring, rum sugar dosing and cognac boisé are permitted;
  - oak eugenol is a TRPV1 agonist.
- [cited, trade source, weak] Coastal malts are described as salty at only 3-23 mg/L Na (whiskymag, via the sensory lens).
- [cited] One SVT whisky product is not a category floor. Nothing reads drink-side salt, umami or pungency, so unknown costs nothing.

### 2.9 Standards that keep these states apart

- [cited] HL7 NullFlavor separates UNK ("applicable, but not known") from NA. FHIR obs-6 forbids storing a value together with an absence reason.
- [cited] FAO/INFOODS says missing values must never be set to zero. It allows a documented "presumed zero". McCance & Widdowson keep "Tr" (trace) and "N" (present, no reliable figure) apart.
- [cited] Kaul 2017 (doi:10.3389/fmicb.2017.02114) treats structural zeros apart from sampling zeros.
- [cited] Tox21: dropping the label mask turned unknowns into negatives and corrupted reported results (arXiv:2511.14744).

---

## 3. How evaluation and distance treat each state

### 3.1 Gold

- Gold is pre-registered in a gold manifest, per (source, measurand). It follows `LAB-PROGRAM.md:96-107`.
  - **Perceptual gold for a shared dim:** `real:panel` on a cross-food anchored scale. Today that is SVT only. The basis records panel_id, scale, serving temperature, n and SD. Conf comes from the SE.
  - **`real:expert`:** gold for its own measurand, in native units. Examples: Alko acidity and body bands for M1a (ruling 10); the paid sommelier's protocol (ruling 14).
  - **`real:stated` analytes:** gold in an analyte stratum, in native units. Examples: sugar g/L, IBU, Na mg/L.
  - **`derived:*`:** gold only after a validation report against a panel on the same matrix class, with its error published.
  - **`synthetic:*`:** never gold.
  - **Within-category scales** such as a wine-only RATA are ordinal evidence. They never write shared-dim gold.
- The leakage guard works by measurand and generator, not by field name. Stated IBU as an input and lab IBU as gold are the same measurand, so the pair is blocked.
- An SVT split manifest is required. Rows used for priors, per-kind maps or rule admission are kept out of gold scoring, or every prior and map is refit out of fold.

### 3.2 Scoring, by state

| State | Accuracy, MAE, calibration | Coverage report | Other |
|---|---|---|---|
| OBSERVED, gold | Scored in its stratum (item_kind, dim, gold source), with n reported | Counted by basis family | — |
| OBSERVED, not gold | Never scored as truth | Counted by basis family | Feature only |
| STRUCTURAL | Never scored | Own count | Structural-violation rate: share of predictions above the rule's epsilon. False-absence audit on the exception fixtures. |
| UNKNOWN | Truth excluded | Own count | A model's predictions here count toward coverage only (risk-coverage curve) |

- **Null baseline.** The null is the loss-optimal constant, which is the median for MAE. It is fitted on the train fold of the same stratum.
- **Reliability gate.** A stratum is scorable only if all of these hold:
  - between-item variance exceeds the mean squared SE of row means, or split-half/ICC is at least 0.5;
  - it has at least 100 independent units, for a gate (`LAB-PROGRAM.md:201`). Smaller strata are reported as non-gating.
  Otherwise the stratum reads "not scorable", never NaN and never 1.0. SVT's wine salt, fat and umami strata fail this gate [measured, ML lens].
- **Headline.** Per scorable stratum, skill = 1 − MAE/MAE_null, clipped at −1, then macro-averaged. Report pooled standardised error beside it.
- **Abstention.** On a gold cell, an abstention is scored as the next-lower rung's prediction, so the headline is at full coverage. Risk-coverage is reported separately.
- **Tolerance.** A "within" band for panel gold is no tighter than the panel's noise ceiling.
- **Coverage report.** It gives counts per dim: OBSERVED by basis family, STRUCTURAL, and UNKNOWN by reason. There is never one pooled non-null count. Today's `non_null_by_dim` counts fat at 2097 (`__main__.py:77,101`).
- **Pairing scorer.**
  - Each pairing family declares the terms it requires. A pair missing any required input is "not rankable". That is a coverage outcome, never a score of 0. `or 0` is forbidden.
  - Opt-in alternative: fill the missing term from the out-of-fold kind prior, carry its variance, and rank by a lower confidence bound. The report flags this.
  - Consequence [measured, ML lens]: `salt_bitter` is defined for 0 of 2,097 wines until bitterness has a source.
  - The role table is per term, not per dim, because `pung_sugar` and `acid_gap` read drink sweetness and acidity (`P-simulation-first.md:253,259`).

### 3.3 Feature building for models

- OBSERVED becomes its value.
- UNKNOWN becomes NaN plus a missing indicator.
- STRUCTURAL becomes the rule's registered floor, plus a structural indicator column, plus an explicit kind feature.
- Every vector carries the RULES version. A change to a rule or a scope triggers a retrain or a re-score.
- Imputers are state-aware. They only ever see UNKNOWN cells. An imputed value is a model output and is never written back as OBSERVED.
- Every dim that can be NaN at inference must be NaN somewhere in every CV training fold. This guards against sklearn's NaN routing (scikit-learn docs, missing-values support).
- No `scipy.sparse` input to XGBoost or LightGBM, because they read an absent sparse entry differently (their FAQs).
- Linear and neural models use a masked loss, weight 1 on gold cells only.
- Carbonation is an explicit kind or style feature now, so the missingness pattern cannot stand in for it.
- A mask-only baseline (indicators only) must not beat the null on any pairing or trait target.

### 3.4 Distance

This is a Gower-style, confidence-weighted, mask-aware mean, with shrinkage. For each dim of a pair (a, b):

| a vs b | Contribution c | Weight w |
|---|---|---|
| OBSERVED vs OBSERVED | \|va − vb\| | ca·cb |
| OBSERVED vs STRUCTURAL, with va ≤ the rule's epsilon | skipped (joint absence) | 0 |
| OBSERVED vs STRUCTURAL, with va > epsilon | va − floor | ca·rule prior (≤0.5) |
| STRUCTURAL vs STRUCTURAL | skipped | 0 |
| UNKNOWN on either side | skipped | 0 |

- **Formula.** d(a,b) = (Σ w·c + κ·d0) / (Σ w + κ), where d0 is the corpus median raw distance and κ is a registered pseudo-weight. This shrinkage means low confidence pulls a pair toward the typical distance, so an uncertain item can never become nearer by being uncertain. Under the plain weighted mean, conf cancelled [measured, ML lens].
- **Definedness.** d is defined only when the OBSERVED-vs-OBSERVED weight mass Σ w is at least W_min. W_min counts weight, not dims, so three template-conf dims cannot define d. An undefined pair is left out of neighbour lists, never set to 0.
- **Why shared absence is skipped.** Two items sharing an absence are not similar for retrieval: two wines are not alike because neither is fatty. Gower 1971 skips double negatives for dichotomous characters only. Here the skip rests on retrieval purpose, not on Gower.
- **Not a metric.** The distance breaks the triangle inequality [measured, ML lens], so KD-tree and ball-tree indexes are forbidden.
- **Parameters.** κ, d0 and W_min are set by ablation and registered. They are untested.
- **Pairing is not this distance.** Pairing uses the term table, with abstention as in §3.2.

---

## 4. Tests the lab must add

Each test names the mutation that must turn it red. A mutation that leaves a test green means the test failed.

1. **`test_basis_invariants`.** These must each raise: `None` with conf > 0; a value with a `rule:` or `unknown:` basis; an OBSERVED basis with value `None`; a reason outside the enum; an unregistered rule id. *Mutation:* delete the `None`-implies-conf-0 check.
2. **`test_generator_cannot_emit_rule`.** The LLM and generator path raises if it writes a `rule:` basis. Only `apply_structural_rules()` may write one. *Mutation:* let the adapter write `rule:` directly.
3. **`test_rule_scope_requires_real_fields`.** A wine whose wine type comes only from the LLM's `primary_type` gets `unknown:scope_unverified`, not the rule. *Mutation:* read scope from `primary_type`.
4. **`test_unknown_wine_is_empty`.** A wine with base_conf 0 has no OBSERVED cell and no STRUCTURAL cell; every cell is `unknown:generator_unknown`. This replaces `tests/test_space_and_wine_adapter.py:43`. *Mutation:* restore the fat/salt keep at `wine_library.py:164`.
5. **`test_no_wine_zero_without_source`.** Across the full menu corpus, no wine has a non-None fat, salt, umami, pungency or bitterness unless an item-level `real:*` or `derived:*` basis exists. *Mutation:* restore `"salt": 0.0` at `wine_library.py:144`.
6. **`test_bitterness_independent_of_tannin`.** Changing the tannin ordinal leaves bitterness unchanged. *Mutation:* copy TANNIN into bitterness.
7. **`test_tannin_none_maps_to_low`.** Tannin "none" gives astringency 0.2, never 0.0. *Mutation:* revert `wine_library.py:37`.
8. **`test_registry_scope_exceptions`.** Applying each rule to its exception fixture raises. *Mutation:* delete one exclusion from a scope. The fixtures are:
   - PX and TBA (wine fat);
   - fortified ginger wine;
   - a nitro stout and a milk stout (beer fat);
   - beers and tequilas the LLM filed as wine (`wine_library.py:106-108`);
   - recipes containing mirin, vanilla extract, soy sauce, Shaoxing or flambéed brandy (food alcohol_warmth).
9. **`test_registry_forbidden_targets`.** Registering a rule on (any kind, bitterness), (food, astringency), (wine or brewed drink, umami) or (any kind, pungency) raises. *Mutation:* remove one target from the forbidden list.
10. **`test_rule_descriptor_scan`.** Before `floor.fat.table_wine@1` is applied, the in-scope corpus scan finds no fat counter-signal above the threshold the registry records. *Mutation:* inject a fixture wine with a "fat 30/100" panel cell in scope.
11. **`test_registry_append_only`.** Changing a registered rule's floor or scope without bumping its version raises, and vectors stored under `@1` still validate. *Mutation:* edit `@1` in place.
12. **`test_state_blind_reader_cannot_pad`.** Running `sklearn.metrics.mean_absolute_error` or a pandas mean directly on a stored dim column that holds STRUCTURAL cells raises, or skips those cells. *Mutation:* store STRUCTURAL as 0.0.
13. **`test_from_record_refuses`.** `from_record` refuses a record with no `schema_version`, an unknown version, or no basis fields. *Mutation:* restore the default at `space.py:136`.
14. **`test_scorer_excludes_structural_and_unknown`.** Adding strata made entirely of STRUCTURAL or UNKNOWN cells leaves macro skill unchanged. *Mutation:* a scorer that reads STRUCTURAL as 0.0.
15. **`test_null_is_train_median`.** A train-fitted constant median scores skill of about 0, within its CI. *Mutation:* use a mean null.
16. **`test_reliability_gate`.** A stratum with between-item variance at or below the mean squared SE, or with n below n_min, reads "not scorable", never NaN and never 1.0. *Mutation:* gate on SD = 0 only. The SVT wine salt stratum must turn this test red.
17. **`test_abstention_cannot_pad`.** On gold cells, a model that abstains on its hardest 20% scores no higher than if it had used the next rung's predictions there. *Mutation:* drop abstained cells from the headline.
18. **`test_gold_manifest_leakage`.** A model that takes stated IBU as input cannot be scored on lab IBU, and an SVT row used to fit a map is not gold. *Mutation:* compare field names instead of measurands.
19. **`test_coverage_counts_by_state`.** The report gives OBSERVED by basis family, STRUCTURAL, and UNKNOWN by reason, and STRUCTURAL never counts as known. *Mutation:* restore `values[d] is not None` at `__main__.py:77`.
20. **`test_pairing_not_rankable`.** An all-UNKNOWN item never enters the top k. A pair missing a required term is "not rankable". *Mutation:* `w.bitterness or 0`.
21. **`test_distance_skips_shared_absence`.** Adding a dim that is STRUCTURAL on both sides, STRUCTURAL against an OBSERVED value at or below epsilon, or UNKNOWN on either side leaves d(a,b) unchanged. *Mutation:* score STRUCTURAL vs STRUCTURAL as 0.
22. **`test_distance_conf_monotone`.** For a neighbour with raw d below d0, cutting its confidence never moves it up the ranking. *Mutation:* remove the κ shrinkage.
23. **`test_distance_weight_mass`.** A pair below W_min is undefined. As a regression, none of the 78 near-empty wines is any wine's nearest neighbour. *Mutation:* gate on dim count.
24. **`test_hubness`.** No item is the nearest neighbour of more than k × the median count. *Mutation:* score STRUCTURAL vs OBSERVED 0.0 as a perfect match.
25. **`test_feature_builder`.** It never emits 0.0 for an UNKNOWN cell. It always adds the structural indicator. It never passes `scipy.sparse` to a GBM. Every NaN-able dim is NaN in every CV training fold. *Mutation:* fill UNKNOWN with 0.0.
26. **`test_state_aware_imputer`.** On a mixed wine and food table, wine fat materialises to the rule floor, 0.015, never the food mean (0.328 measured). *Mutation:* run `SimpleImputer(mean)` before materialising.
27. **`test_mask_only_baseline`.** A model given only missing and structural indicators does not beat the null on any pairing or trait target. *Mutation:* drop the carbonation feature on a fixture where sparkling is masked differently.
28. **`test_ethanol_transform`.** One function serves every kind. It is monotone over 0-100%. A stated 0% gives 0.0. A dish with 100 g of 40% spirit, flamed, uses retention 0.75. *Mutations:* restore the `None` return for ABV ≤ 0 at `wine_library.py:68-69`; or use a second, kind-specific transform.
29. **`test_holdout_not_in_vector`.** No vector field encodes a holdout mask, and splits come from `splits.py` manifests. *Mutation:* add a `masked_holdout` reason.
30. **`test_no_basis_raises_card_origin`.** A `real:panel` cell inside a `synthetic` card fails `check_registry()`. *Mutation:* merge SVT gold into the wine vectors.

---

## 5. Rejected alternatives

| Option | Why rejected |
|---|---|
| **Status quo:** wine fat and salt 0.0 at conf 0.9 under one LLM stamp | Pads accuracy (0.357 to 0.524), makes near-empty vectors everyone's nearest neighbour (2,096/2,097), credits a lab constant to the LLM (ADR 0020), and contradicts Walker 2023 on salt. |
| **STRUCTURAL stored as 0.0** (the candidate) | Fails unsafe. State-blind readers pad silently (`__main__.py:77`, pandas, sklearn). `from_record` has no refusal (`space.py:136`), so the promised guard did not exist. For wine it buys nothing, because the cell is unscored, skipped in distance, and read by no pairing term. |
| **A bare `None` everywhere, with no basis** | A state-blind mean imputer gives wine fat 0.328, fattier than 290 of 528 SVT foods. Storing `None` with a rule basis keeps the fail-safe default and blocks that imputation. |
| **A NOT_APPLICABLE state** | Every stimulus can be rated on every taste. SVT rated water. Ayran fat and salt, gose salt, dish ethanol and acid astringency are all real. |
| **Category-level "below threshold" 0.0** for wine and beer salt (chemistry angle) | Applies a category composite (USDA n=1) to every item, which is imputation. Wine sits only 3-5x below detection, with measured exceptions. It pads exactly like the status quo. |
| **A CENSORED state now** (the candidate) | Contradicts locked ruling 7: it stores `None` with conf > 0. No source emits it today. HL7 TRC asserts presence, so it is the wrong analogue. Reserved for later in a form that keeps ruling 7. |
| **Gold = panel or lab only** (the candidate) | Would void M1a's Alko labels (ruling 10) and the paid-sommelier gold (ruling 14). Replaced by the LAB-PROGRAM vocabulary and per-measurand pre-registration. |
| **The candidate's basis kinds** (panel / lab / stated / derived / inferred) | A third vocabulary that collides with ADR 0163's `stated`, which means a named person. It lacks `real:expert`, `recalled` and `legacy_unattributed`. |
| **A separate `{d}_state` field** | Two fields that must agree. Reading the state from the basis prefix removes that invariant. |
| **Lab analyte transforms as perceptual gold** (Na/Cl, IBU) | The chemistry-to-perception map depends on the matrix: Walker's Chardonnay was salty and the Shiraz was not; ethanol adds bitterness that IBU does not count; dry-hopped beer breaks the IBU test. That would grade one model against another. |
| **Kind priors written into item cells** (class_prior at low conf) | A prior written into every item scores "correct" on all of them, which is the same padding, under the item's provenance. Priors live in a table read only by opt-in. |
| **STRUCTURAL rules for still-wine pungency and for spirits salt, umami and pungency** | Recalled or inferred basis with no assay. Counter-signals exist: AWRI pH/phenolic hotness; oak extractives and eugenol; coastal-malt saltiness. Nothing reads those cells, so the rules carry risk and no benefit. |
| **Holding wine fat UNKNOWN until a fat-definition fork** (sensory lens) | The program already fixes the target as SVT panel fat (`LAB-PROGRAM.md:74`). The stored value is `None` under either outcome. Only the basis string differs. |
| **ABV to wine bitterness as a derived cell** (sensory lens S4c) | Wine bitterness has two principal stimuli, phenolics and ethanol. An ABV-only value is a partial model, so it belongs in the prior table. ABV to `alcohol_warmth` stays in the cell because ethanol defines that dim. |
| **Removing the 9% clamp because the clamp pads** (the candidate) | Derived cells are never gold, so a clamp cannot pad. The transform is replaced on psychophysical grounds instead. |
| **Kind-level zero for dish `alcohol_warmth`** | Cooked dishes keep 5-85% of their ethanol (USDA R6). Only a real recipe can prove there is no source. |
| **A "fermentation step" exclusion for food** (the candidate) | Too broad, because bread, yogurt and vinegar would all become unknown. Also too narrow, because mirin, vanilla extract and soy sauce carry ethanol with no fermentation step. Replaced by an ethanol-bearing ingredient list. |
| **A stored `masked_holdout` reason** | Duplicates `splits.py` (`:43`, `:75`). It changes dataset hashes and leaks which cells hold truth. |
| **Rule confidence of 0.8-0.95, or 1.0** | Uncalibrated, and above the loader's 0.80. Capped at 0.5 and labelled a prior. |

---

## 6. Attack ledger

No lens found a fatal flaw. All three lenses filed serious attacks. Every one is resolved below.

| # | Attack | Resolution |
|---|---|---|
| Sens-S1 | The still-wine pungency rule is perceptually false (AWRI pH/phenolic hotness); orange and skin-contact wines are not excluded | **Accepted.** Wine pungency is UNKNOWN `no_assay`. Pungency is registered as a forbidden target until an assay-backed rule exists. AWRI hotness has no dim; this is logged in §7. |
| Sens-S2 | The fat construct does not match: SVT fat includes texture (honey 29), and the decision stored STRUCTURAL while the fork was open | **Partly accepted.** The construct is fixed by `LAB-PROGRAM.md:74` (SVT fat). The scope now excludes syrupy dessert and fortified wines and pastry beers. Storage is `None` under every outcome, so nothing is asserted while the definition is in question. |
| Sens-S3 | Lab-analyte transforms were made into gold | **Accepted.** Analytes are scored in native units in their own stratum. A transform becomes gold only after panel validation on the same matrix class. Dry-hop and ethanol flags are added on IBU. |
| Sens-S4 | Ethanol psychophysics miscast; two transforms on one dim; ABV-to-warmth allowed but ABV-to-bitterness not | **Accepted (a, b); partly (c).** One shared transform, fitted to burn psychophysics, in shared units. The padding argument is dropped. ABV-to-bitterness stays a prior, for the definitional reason in §5. |
| Sens-S5 | The admission bar lets composition alone certify a perceptual zero, without naming the threshold type | **Accepted.** Route (b) now needs a composition margin with threshold type and matrix named, AND a cross-food panel floor, AND a descriptor scan. Spirits salt and pungency rules are dropped. |
| Sens-S6 | Panel gold carries no reference frame, noise or serving temperature | **Accepted.** The panel basis records panel_id, scale, temperature, n and SD. Conf comes from the SE. Only cross-food scales write gold. The tolerance follows the noise ceiling. |
| Sens-S7 | STRUCTURAL is stored at exactly 0, but the panel floor is higher | **Accepted.** Each rule registers its floor (wine fat 0.015, beer 0.02) and an epsilon (water mean + 1 SD, about 0.13 for fat). |
| Sens-F8 | Gower justifies the double-negative skip only for dichotomous characters | **Accepted.** The skip is justified by retrieval purpose instead. |
| ML-S1 | The gold vocabulary conflicts with LAB-PROGRAM §2.1 and leaves M1/M2 without gold | **Accepted.** LAB-PROGRAM vocabulary is used, with per-(source, measurand) pre-registration. `real:expert` is gold in native units. |
| ML-S2 | Pairing abstention silently becomes a zero, and empty wines took 59 of the top 100 | **Accepted.** Pair-level definedness ("not rankable"), an opt-in prior with a lower confidence bound, and test 20. |
| ML-S3 | STRUCTURAL as 0.0 fails unsafe | **Accepted.** STRUCTURAL is stored as `None`, and the floor is materialised only in the feature builder. |
| ML-S4 | The headline can be padded or wrecked (mean null, SD=0 gate, selective abstention) | **Accepted.** Median null on the train fold, a reliability gate, skill clipped at −1 plus pooled standardised error, and abstention scored as the next rung on gold cells. |
| ML-S5 | The masked distance ignores uncertainty, creates hubs and is not a metric | **Accepted.** κ shrinkage, W_min on weight mass, a joint-absence skip for low OBSERVED values against STRUCTURAL, a hubness test, and a ban on tree indexes. |
| ML-S6 | The missingness pattern is a hidden carbonation feature that a later ruling can flip | **Accepted.** All drink pungency is UNKNOWN (no still/sparkling asymmetry remains), plus an explicit carbonation feature, a mask-only baseline, and the RULES version in every vector. |
| ML-S7 | SVT reuse leaks into evaluation; a stored holdout reason leaks too | **Accepted.** SVT split manifest, out-of-fold refits, and masks taken from `splits.py`. |
| ML-S8 | Analyte-to-perception gold is inconsistent, and the leakage guard works by field name | **Accepted.** Same fix as Sens-S3, and the guard now works by measurand. |
| ML-S9 | Terms are undefined for 0% drinks; the fermentation exclusion is too broad; the role table contradicts the term table | **Accepted.** Stated 0% gives 0.0; an ethanol-bearing ingredient list replaces the fermentation step; the role table is per term. A drink-side dairy/protein actor is filed for later. |
| Gov-1 | CENSORED breaks locked ruling 7 | **Accepted.** CENSORED is deferred, and its future form keeps `None` at conf 0. The analogue cited is FHIR `Quantity.comparator`. |
| Gov-2 | The gold rule breaks rulings 10 and 14 | **Accepted.** Same fix as ML-S1. |
| Gov-3 | A third vocabulary that collides with ADR 0163 | **Accepted.** LAB-PROGRAM vocabulary plus `rule:` and `unknown:`. The ADR 0163 mapping is explicit (below). |
| Gov-4 | STRUCTURAL at 0.0 fails unsafe and buys nothing for wine | **Accepted.** Same fix as ML-S3. |
| Gov-5 | STRUCTURAL launders LLM inference through scope membership | **Accepted.** Scope must be proven by `real:*` fields, the rule is never applied to `generator_unknown` items, and LLM-misfiled fixtures are added (test 3). |
| Gov-6 | Several rules fail their own admission bar, and nothing consumes them | **Accepted.** Still-wine pungency and the spirits pungency, umami and salt rules are dropped. Spirits fat is also UNKNOWN (one product). |
| Gov-7 | The decision goes beyond its mandate | **Accepted.** Split into Part A (decided), Part B (PROP-003 for the founder) and Part C (design, post-M1). |
| Gov-8 | No display or product-crossing rule | **Accepted.** No lab cell for these dims enters an ADR 0163 cell; 0163 has no field for them. Astringency maps only to tannin level, coarsened or omitted where it does not fit. A STRUCTURAL value never renders as a measured 0 or as a composition claim, and the lab never uses the word "absent". |
| Gov-9 | CENSORED is premature and mis-cited | **Accepted.** Same fix as Gov-1. |
| Gov-10 | The rule-conf invariant breaks reproducibility, and the conf is worded as calibrated | **Accepted.** Basis `rule:<id>@<ver>` in an append-only registry (test 11). The prior is capped at 0.5 and labelled uncalibrated. |
| Gov-11 | `masked_holdout` duplicates `splits.py` | **Accepted.** Same fix as ML-S7. |
| Gov-12 | Cell-level gold does not fit card-level origin | **Accepted.** Gold lives on a separate `real:*` card joined by `item_id` (test 30). |
| Gov-simplify | Derive state from basis; replace the N/A argument with the psychophysical one | **Accepted.** No `{d}_state` field. §2.7 uses the psychophysical argument. |
| Gov-adjacent | ABV ≤ 0 returns `None`; mirin, vanilla, soy and Shaoxing are missing from the exceptions | **Accepted.** Test 28 and test 8 fixtures. |

**ADR 0163 mapping at the product boundary:**
- `real:stated` or `real:expert` from a fetched page maps to `sourced`.
- A named sommelier maps to `stated` (set_by).
- `synthetic:llm` maps to `inferred` or `recalled`.
- The current corpus maps to `legacy_unattributed`.
- A rule maps to nothing. Lab rules never cross into product cells.

---

## 7. What remains unverified

**Checked by the judge this pass:**
- ADR 0263 lines 23, 34, 36 and 49;
- `PROPOSALS.md` PROP-001 and PROP-002;
- `space.py:7-10`, `:18-30`, `:96-99`, `:136`;
- `wine_library.py:30-70`, `:106-113`, `:141-186`;
- `__main__.py:77`, `:101`;
- `LAB-PROGRAM.md:74`, `:96-107`, `:201`, `:259`;
- `P-simulation-first.md:46`, `:250-262`;
- the SVT beverage, water, syrup, honey and buttermilk rows.

**Not re-run by the judge.** These are the angles' and lenses' own measurements:
- 0.357 vs 0.524 null accuracy;
- 2,096/2,097 nearest neighbours;
- the 0.328 imputation;
- 68 saline-descriptor wines;
- 25.7% / 46.1% shares;
- the pairing counter-example (59 of top 100);
- the distance toys;
- the GBM mask toy;
- the SVT reliability figures.

**Parameters set by judgement, not measured:**
- the 10x admission margin;
- rule prior ≤ 0.5;
- epsilon (water mean + 1 SD);
- κ, d0 and W_min;
- the 0.2 "low" astringency anchor;
- the shape of the shared ethanol transform.
All need ablation.

**Thin evidence behind the floors:**
- SVT covers 8 generic Dutch supermarket wines (11 rows), 7 beer products and one whisky, with 7-13 panellists.
- At the floor, SDs exceed the means.
- No saline, lees-aged, flor or fortified styles are included.
- Cross-kind anchoring of beverages against foods is assumed, not verified.
- Whether citing SVT means in a registry triggers CC BY-SA share-alike is unchecked.

**Literature read only partly:**
- de Loryn 2014 thresholds conflict across sources (paywalled).
- Franceschi 2023 used a 9-judge panel.
- The oral fatty-acid threshold (about 1.5 mM) comes from a snippet.
- These came from trade sources, aggregators, a 2016 draft or snippets: gose sodium, Baileys fat, ayran limits, the persimmon threshold, coastal-malt sodium, and the IBU dry-hop limits.
- Nolden & Hayes 2016, AWRI 0901, Seinforin 2025 and Walker 2023 were read by the lenses. The judge did not re-open them.

**Recalled, not checked:**
- no capsaicinoids or piperine in grape wine;
- oak eugenol as a TRPV1 agonist;
- ethanol in mirin, vanilla extract and soy sauce;
- spirit sugar dosing and boisé.

**Known gaps:**
- Non-ethanol oral hotness (pH, phenolics, SO2; AWRI 0901) has no dim. No carbonation dim exists. No drink-side dairy or protein actor exists.

**Honest consequences:**
- Almost no current wine cell is gold. Only SVT, IBU and the M1a Alko/expert labels qualify, so evaluation will be thin.
- `salt_bitter` is dead for wine until some source rates wine bitterness.

**Process:**
- Not yet logged in `OPEN-DECISIONS.md`: PROP-003 acceptance and version; the carbonation dim; the dairy/protein actor. The workflow forbade repo edits.
- The aroma block's 66.1% unmentioned-family zeros are the same defect and are not fixed here.
- This judgement was itself attacked only through the three lenses on the candidate. No fresh adversarial pass ran on the repaired decision. CLAUDE.md §3 would want one before the ADR locks.
