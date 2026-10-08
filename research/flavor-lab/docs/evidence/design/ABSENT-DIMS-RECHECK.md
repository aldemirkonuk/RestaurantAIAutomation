# Absent dims, second recheck: rulings on two fresh lenses, and the 1.1.0 spec

> Evidence copy (2026-10-03): the **second** recheck, written by the dims judge of workflow `wf_e5cae580-f60` (resumed run) in session 6051ef and copied here from its scratch path the same day. It **supersedes the first recheck** that stood at this path (204 lines; written by the same workflow's first run, agents `ab1e47e636cf0ea68` and `a841e440d1bbb974c`, recoverable from their transcripts under `subagents/workflows/wf_e5cae580-f60/`). Both supersede Part B of `ABSENT-DIMS-DECISION.md`. §3.9 lists the defects found in the 1.1.0 draft; they were fixed the same day (HANDOFF.md).

- **Status:** Judge's ruling (second fresh pass) on the repaired `ABSENT-DIMS-DECISION.md` (486 lines, read in full). It replaces the first recheck (`wf_e5cae580-f60`) at this scratch path. That version survives as `research/flavor-lab/docs/evidence/design/ABSENT-DIMS-RECHECK.md` (204 lines, read before overwriting). Proposed. Ruling 17 was delegated, so it binds until the founder overturns it.
- **Date:** 2026-10-03. Repo untouched: python ran with `-B`/`PYTHONDONTWRITEBYTECODE=1`, git with `--no-optional-locks`, and nothing was written outside this file. No WFC row was opened.
- **Tags:** [measured] I ran it · [cited] file:line / DOI / URL · [recalled] background, not checked · [inferred] reasoning.
- **Moving target:** while I worked, the main session coded 1.1.0. `space.py`, `wine_library.py`, `__main__.py`, `site.py`, `template.html`, the tests and `REGISTRY.json` are all `M`. I ran the draft, and §3.9 lists where it still differs.

## 1. Verdict

1. **Both lenses' "fails" verdicts stand against the repaired decision's Part B.** Withdrawn: the rule registry, the STRUCTURAL state, `floor.fat.table_wine@1`, the origin-bearing grammar, the burn-fitted ethanol transform, and tannin none→0.2. The reduced PROP-003 (`PROPOSALS.md:33-38`) and ADR 0263 rulings 17-19 are the right base.
2. **Part A's stored outcome holds.** All five wine cells (fat, salt, umami, pungency, bitterness) are `None` at conf 0 on every wine. Fat is `unknown:not_assessed`, the same as salt.
3. **I found four new defects in the reduced spec and the draft.** Each must be fixed before 1.1.0 lands:
   - **(a) Precedence.** With `generator_unknown` first, 78 wines store fat as `unknown:generator_unknown`, while ADR 0263:37 says `unknown:not_assessed` [measured: draft fat basis is not_assessed 2,019 / generator_unknown 78]. Fix: put `not_assessed` first (§3.3).
   - **(b) Trailing newline.** `BASIS_RE.match` with `$` accepts one: `check_basis("x","val:wine.x@1\n")` returns `"val"` [measured]. Fix: use `fullmatch`.
   - **(c) Missing namespace.** `val:alcohol_level_vfrac@1` reads the wine-calibrated `ALCOHOL_LEVEL` table (low 10.5 … high 14.75, `wine_library.py:44`) with no `wine.` prefix, which breaks the spec's own namespacing rule.
   - **(d) Card pin.** The 1.0.0 cards pin `git:e25ebf537`, a commit with 0 files under `research/flavor-lab` [measured: `git ls-tree -r e25ebf537 -- research/flavor-lab | wc -l` → 0]. Lens 1's fix, `git describe --dirty`, is blind to untracked code: `git diff --quiet HEAD -- research/flavor-lab/sql` exits 0 while `sql/` is `??` [measured]. The draft's porcelain check is correct.
4. **1.0.0 is recoverable, so folding PROP-003 into 1.1.0 is safe.** Re-running the adapter in memory from `bf111eab2` over the tracked corpus reproduces 2,097 rows with sha256 `e8c022ae957a…`, equal to the REGISTRY card [measured: `git show bf111eab2:…` modules exec'd in memory, JSONL hashed, no file written]. The 1.0.0 card needs only a bracketed pin note.
5. **The ADR's provenance wording is wrong (§3.8).** ABV and tannin come from the enrichment LLM. They are neither "stated" nor "the menu's": 0 of 2,097 wines carry ABV or tannin in `extracted` [measured].

## 2. Rulings on attacks

**Lens 1: implementation and encoding**

| Attack | Ruling | Reason |
|---|---|---|
| F1: `derived:` on LLM ABV launders | **Accept** | 0/2,097 wines have `extracted.abv`; the 21 that do are non-wine [measured]. The no-laundering rule is `provenance.py:111-114` [cited]. The basis now carries no origin token. |
| F2: the grammar cannot spell existing generators | **Accept** | `GENERATORS` lists template, simulator, rules, published_table and lab_measurement (`provenance.py:23-27`) [cited]. Fixed by allowing only `val:`/`unknown:`. |
| F3: the fat rule fires on 0 wines and fails admission | **Accept** | `category` is model-chosen "from the menu's own section heading … otherwise from the item itself" (`scan-parser.service.ts:66-73`, `claude-haiku-4-5` at `extract_menu_corpus.py:47`) [cited]. Lens 1's 195/1,993 reproduces [measured], but 158 of those are butter words in aroma fields (diacetyl, not mouthfeel). The texture count is 92 (lens 2, F1). |
| S1: the decision's strings fail its grammar | **Accept** | Moot under the reduced grammar. |
| S2: reasons undefined, no precedence | **Accept the definitions; reorder** | The order becomes not_assessed > generator_unknown (§3.3). Only two reasons fire today: 0 not_extracted and 0 unmapped on the six valued dims of 2,019 kept wines [measured]. |
| S3: STRUCTURAL as `None` is invisible to state-blind readers | **Accept** | True by construction [inferred]; moot, because STRUCTURAL does not ship. |
| S4: hardening `from_record` protects nothing | **Partly** | `__post_init__` is the gate, and it now checks the version (draft `space.py:153`) [cited]. `site.py` should load through `from_record`, so a stale file fails the build. |
| S5: the fold breaks recorded artifacts | **Accept (1)-(4); (5) repaired** | At bf111eab2: `site.py:27,57` hard-codes v1.0.0, `template.html:272,455-461,489` holds retired copy, and `__main__.py:76,90` reuses the card id [cited]. The draft now fixes all three [measured: grep]. (5) is closed by verdict 4. |
| S6: tannin 0.2, undefined transform, unit clash | **Accept** | Ruling 19 is Locked (ADR 0263:54-55). v/v and w/w differ by about 17-20% [inferred: ethanol 0.789 g/mL]. Unit fixed as v/v (§3.2). |
| S7: test 30 is vacuous | **Accept** | `check_registry` reads cards only (`provenance.py:99-115`) [cited]. Replaced by writer-level test 30′. |
| Amendments 1-4, 6, 8, 9, 11, 12; simplifications 1-6 | **Accept** | Folded into §3-4. |
| Amendment 5 (`describe --dirty`) | **Partly** | Use porcelain, which includes `??` (verdict 3d). |
| Amendment 7 (namespace every alcohol method) | **Partly** | `wine.` goes on the level map only. ABV→v/v is the shared function: one method name across kinds. |
| Amendment 10 (stable `item_id`) | **Defer** | No join exists in 1.1.0. Part C inherits a rule: a join asserts that the vector card's parent sha256 equals the corpus sha the gold was keyed on. |

**Lens 2: sensory science and evaluation**

| Attack | Ruling | Reason |
|---|---|---|
| F1: fat cannot be excluded | **Accept** | The lipid margin is 4.8-9.6×, short of the 10× bar: 27-35 mg/L of C6-C10 is 0.157-0.301 mM against 1.45-1.5 mM [measured arithmetic, MW 116.16/172.26]. Texture words appear in **92/1,993** in-scope wines (74 white, 18 sparkling; 86 from `texture` alone) [measured: `\b(cream\|creamy\|lanolin)\b` over texture, finish, flavor_profile and the aroma lists; in-scope = kept minus fortified and dessert]. The ADR's 93 is not reproduced. |
| F2: tannin none→0.2 breaks ruling 19 | **Accept** | Kept wines: 697 "none" vs 218 "low" (all wines: 772 / 220). Of the 697 none: 631 are high or medium-high acidity, 0 red [measured]. |
| F3: Part C gold rules break ruling 10 | **Accept (Part C text)** | F1/F2 are `derived:threshold-from:…sugar`, validated against Alko dryness (`LAB-PROGRAM.md:448-451`); GO is "≥2 of 4" (`:544`) [cited]. No effect on 1.1.0 storage. |
| F4: transform unbuildable; citation mis-dated | **Accept** | Nolden & Hayes 2015, *Chemosens Percept* 8:149-157, doi:10.1007/s12078-015-9196-5. In water, bitterness dominates at 8-16% ethanol, burn only at 32-48% [cited: Springer abstract via search]. |
| S1, S6 | **Accept (moot)** | STRUCTURAL withdrawn. |
| S2: "OBSERVED" and "stated" applied to LLM output | **Accept** | The state is renamed VALUED (`val:`). ADR wording fixed in §3.8. |
| S3: "real stated value" rationale is false | **Accept** | Every ABV is generator output: 89.6% sit on 0.5% steps, SD of ABV/100 is 0.0114, range 0-20 [measured]. ABV/100 still stands: it has no free parameter and matches the other LLM-claim cells. |
| S4, S5 | **Accept (Part C text; docstring)** | Monopoly clocks can be within-wine gold in native units. Acid astringency is not represented (Lawless 1996, doi:10.1093/chemse/21.4.397) [cited via lens]. |
| S7: two meanings of 0.0 | **Accept the scoping; reject `aroma_basis` now** | Aroma basis belongs with PROP-001 at 1.2.0. `aroma_conf` 0 already marks an empty block. |
| Other amendments | **Accept** | The gold-rule and reliability-gate rewrites are Part C text, owed when Part C is built. |

**From the decision itself.** I reject §1.6's claim that the fat construct is "settled". `LAB-PROGRAM.md:74` is the M5 target T-F1, not a ruling [cited]. The fork stays open, and it does not touch 1.1.0.

## 3. 1.1.0 specification

### 3.1 Dims
- `SCHEMA_VERSION = "1.1.0"`.
- `SCALAR_DIMS = (acidity, sweetness, bitterness, astringency, fat, salt, umami, body, intensity, alcohol_warmth, pungency)`, per PROP-002.
- Aromas stay at 11 families; PROP-001 moves to 1.2.0.
- A flat record has 50 keys: 3 meta, 33 scalar (11 × 3), 11 aroma, `aroma_conf`, `provenance`, `extras` [measured on the draft].

### 3.2 Units
- `DIM_UNITS = {"alcohol_warmth": "ethanol volume fraction v/v (label % vol / 100)"}`. Every other dim is a unitless 0..1 map position.
- A future food adapter must convert retained g/100 g to a v/v equivalent (÷ 0.789 g/mL × dish density) before writing this dim [inferred].

### 3.3 Basis grammar
```
UNKNOWN_REASONS = ("not_assessed", "generator_unknown", "not_extracted", "unmapped")   # precedence order
BASIS_RE = re.compile(r"val:[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*@[1-9][0-9]*|unknown:(?:" + "|".join(UNKNOWN_REASONS) + ")")
RESERVED_PREFIXES = ("rule:", "censored:")   # raise "reserved: needs an accepted proposal"
```
- Match with `BASIS_RE.fullmatch`. No origin token (`real:`, `derived:` or `synthetic:`): origin lives on the card only.
- **Reasons are pure functions of adapter inputs:**
  - `not_assessed`: the dim is in the adapter's static `NOT_ASSESSED` set, never inferred per record;
  - `generator_unknown`: `base_conf == 0`;
  - `not_extracted`: the field is `None` or blank (a missing enrichment key counts, because `_normalise` maps it to `None`);
  - `unmapped`: a value is present but has no vocabulary entry, does not parse, or is an ABV outside 0-100.
- `not_extracted` and `unmapped` are mutually exclusive.
- **Why `not_assessed` comes first** [inferred]: it makes ruling 17 true for every wine, keeps the reason constant per (adapter, dim), and avoids repeating `provenance.knowledge`.

### 3.4 Wine cells (`WINE_ADAPTER_VERSION = "2.0.0"`; menu-corpus and library shapes)
`base` is the ruling 8 tier: known 0.5, inferred 0.3, absent knowledge 0.15, template 0.05, unknown 0.

| dim | value | conf | basis |
|---|---|---|---|
| acidity | `ACIDITY[acidity]` | base | `val:wine.acidity_ordinal@1` |
| sweetness | `SWEETNESS[sweetness]` | base | `val:wine.sweetness_ordinal@1` |
| astringency | `TANNIN[tannins]` unchanged: none 0.0 < low 0.2 (ruling 19) | base | `val:wine.tannin_ordinal@1` |
| body | `BODY[body]` | base | `val:wine.body_ordinal@1` |
| intensity | `INTENSITY[flavor_intensity]` | base | `val:wine.intensity_ordinal@1` |
| alcohol_warmth (`alcohol_pct` present) | `alcohol_warmth_from_abv(alcohol_pct)` | `round(base*0.6,4)` | `val:abv_vfrac@1` |
| alcohol_warmth (pct absent, level present) | `alcohol_warmth_from_abv(ALCOHOL_LEVEL[level])` | `round(base*0.4,4)` | `val:wine.alcohol_level_vfrac@1` |
| bitterness, fat, salt, umami, pungency | `None` | 0 | `unknown:not_assessed` on **every** wine, base 0 included |

**Failure cases:**
- Absent input: `None`, conf 0, `unknown:not_extracted`.
- Input present but bad: `unknown:unmapped`. A bad `alcohol_pct` does not fall back to the level, because it signals a generator fault.
- Base 0: the six source-assessable dims are `unknown:generator_unknown`, and `extras.abv` and `extras.tannin_claim` are `None`.

**Extras:** `abv` (the % v/v used), `abv_basis` (which field supplied it), `tannin_claim` (the raw string).

**Removed:** fat and salt 0.0 at conf 0.9 (bf111eab2 `wine_library.py:143-144,155-156,164`), and `abv_to_heat`.

**Expected counts on today's corpus:** ordinal `val:` 2,019 each; `val:abv_vfrac@1` 2,018; level-derived 1; `not_extracted` and `unmapped` 0; one 0.0 alcohol_warmth, item 307 "Zero Alcohol", Domaine Montrose [all measured]. `not_assessed` 10,485 (2,097 × 5) and `generator_unknown` 468 (78 × 6) [inferred; the draft gives 10,095 and 858].

### 3.5 Ethanol transform (shared, `space.py`)
`alcohol_warmth_from_abv(x)`:
- `None` if `x` is a bool, does not parse as a float, is NaN, or lies outside [0, 100];
- otherwise `round(float(x)/100, 4)`.

It has no free parameter, and every kind calls this one function. Its docstring says it is a stimulus scale, not perceived warmth: at wine strength, ethanol reads mainly as bitter (Nolden & Hayes 2015). No perceptual curve ships. The draft accepts `True` as 1% ABV [measured]; reject bools.

### 3.6 What `__post_init__` and `from_record` enforce
1. `schema_version == SCHEMA_VERSION`, with no default in `from_record`. The error names `READABLE_AT = {"1.0.0": "bf111eab2"}`.
2. The key sets of `values`, `conf` and `basis` each equal `SCALAR_DIMS`. A missing `{d}_basis` raises.
3. Every value and conf is in 0..1.
4. A basis is a str. A reserved prefix raises. Anything else must pass `fullmatch`.
5. `None` ⇒ conf 0 (ruling 7). `unknown:` ⇒ `None`. `val:` ⇒ a non-None value with 0 < conf ≤ 1.
6. `provenance` holds `dataset_id`, `origin` and `generator`, with `origin ∈ ORIGINS` and `generator ∈ GENERATORS[origin]`, both imported from `provenance.py`.
7. At import time, assert that flattened record keys are unique.
8. At the writer, every vector's `dataset_id`, `origin` and `generator` equal the card being upserted.
9. Not enforced: aroma 0.0. The docstring defines it as "family not mentioned or not matched; read with `aroma_conf`".

**No rule registry ships, in any form.** Only the two reserved prefixes remain.

### 3.7 Same-PR code and records
- **`__main__.py`:**
  - card and vector `dataset_id` = `wine_vectors_menu_corpus.v2.0.0`; never upsert over the 1.0.0 id;
  - coverage = `Counter((d, basis))`;
  - pin = `git:<sha>`, plus `+dirty` when `git status --porcelain -- research/flavor-lab` lists anything, untracked files included.
- **The 1.0.0 card:** keep it, and append the note "[built from the tree committed as bf111eab2; e25ebf537 predates the lab commit; reproduced byte-identical 2026-10-03]".
- **`site.py`:** build file names from the version constants, load through `from_record`, and pass `SCALAR_DIMS` and the bases.
- **`template.html`:** generate DIMS from DATA, test `v == null`, delete the retired copy, and render alcohol as % ABV.
- **Rebuild, then republish Artifact `37dx9ZxJgCintkPYr7GDBb`.** It still says "known zero" [inferred from the template; page not read].
- **`space.py` docstring:** astringency is the tannin component only, acid astringency is not represented, and any gold comparison must be stratified by colour and acidity.

### 3.8 Record corrections owed by the main session (delegation covers 1-3)
1. **PROP-003 amendment** (append to the session's own entry): precedence `not_assessed > generator_unknown > not_extracted | unmapped`; match with `fullmatch`; level basis `val:wine.alcohol_level_vfrac@1`.
2. **Ruling 17** (ADR 0263:38): "clears the 10× margin only by 5.0-9.6×" becomes "falls short of the 10× margin (4.8-9.6×)"; "93" becomes "92", with the regex recorded.
3. **Ruling 18:**
   - the level basis gets the `wine.` prefix;
   - "a stated alcohol percentage" becomes "the generator's alcohol percentage";
   - "ABV is a stated fact on almost every bottle" and "throws away a real stated value" are replaced by "the generator's ABV, treated like every other wine cell; no free parameter".
4. **Ruling 19 stays Locked; only its wording changes.** "The menu's tannin claim" becomes "the enrichment LLM's tannin claim" (claude-haiku-4-5 plus 144 in-session rows, `__main__.py:50` at bf111eab2) [cited]. Tell the founder in one line. The stored value does not change, so re-ask only if they want to.

### 3.9 Where the draft still differs (re-grepped after its later edits)
1. `UNKNOWN_REASONS` puts `generator_unknown` first, and the base-0 branch overwrites the five not_assessed cells (draft `space.py:78`, `wine_library.py:169-171`).
2. `BASIS_RE.match` is anchored with `$` (`space.py:102`).
3. `ABV_BASIS["alcohol_level"]` has no `wine.` prefix (`wine_library.py:62`).
4. A bool is accepted as an ABV.
5. There is no `DIM_UNITS`, no `READABLE_AT`, and no key-uniqueness assertion.
6. `site.py` does not load through `from_record`.

Already matching: the porcelain `+dirty` pin, `VECTOR_CARD`, version-keyed site file names, and a template free of retired copy [measured: grep]. The draft round-trips all 2,097 corpus vectors through `from_record` [measured].

## 4. Tests now / later
Each "now" test names the mutation that must turn it red. Numbers refer to decision §4; N marks a new test.

**Now (lands with 1.1.0):**
- **1 `test_basis_invariants`** (§3.6 items 1-6). Must raise on: `None` with conf > 0; a value under `unknown:`; `val:` with `None` or conf 0; reasons `no_assay` and `masked_holdout` (folds in old test 29); `rule:x@1`, `censored:x`, `derived:…`, `synthetic:llm`; a trailing `\n`; a missing basis. *Mutations:* drop None⇒conf-0; accept `rule:`; switch to `match` with `$`.
- **4′ `test_unknown_wine`.** At base 0: six dims `generator_unknown`, five `not_assessed`, aromas 0 at conf 0, `abv` and `tannin_claim` `None`. *Mutations:* restore the fat/salt keep; swap precedence.
- **5 `test_no_wine_zero_without_source`.** Over the tracked corpus, all 2,097 wines have the five dims at `None`/0/`unknown:not_assessed`, and n == 2,097 (non-vacuous). *Mutation:* `"salt": 0.0`.
- **6 `test_bitterness_independent_of_tannin`.** *Mutation:* copy TANNIN into bitterness.
- **7′ `test_tannin_none_is_zero_below_low`.** none 0.0 < low 0.2, and `tannin_claim` is "none". *Mutation:* none → 0.2.
- **13 `test_from_record_refuses`.** Refuses no version, "1.0.0" (the message names bf111eab2), "9.9.9", and no basis. *Mutation:* restore the `rec.get` default.
- **19 `test_coverage_counts_by_basis`.** *Mutation:* restore the `is not None` count.
- **28′ `test_alcohol_warmth_from_abv`.** 0 → 0.0, 13.5 → 0.135, 100 → 1.0; `None`, "x", −1, 101, NaN, `True` → `None`; monotone on a grid. The adapter uses the shared function, both bases, conf ×0.6/×0.4, and a bad pct gives `unmapped`. *Mutations:* the (a−9)/7 clamp; ABV ≤ 0 → None.
- **30′ `test_vector_matches_card`.** Vector `dataset_id`, `origin` and `generator` equal the upserted card's. *Mutation:* emit `real/panel`.
- **N1 `test_record_shape`.** Round trip; exactly 50 unique keys. *Mutations:* drop `_basis`; add a colliding dim.
- **N2 `test_reason_precedence`.** A template row with no tannin → `not_extracted`. Tannin "grippy-ish" → `unmapped`. A base-0 wine → fat `not_assessed`, acidity `generator_unknown`. *Mutation:* reorder `UNKNOWN_REASONS`.
- **N3 `test_v1_artifacts_untouched`.** `adapt` run in a tmp dir seeded with the v1.0.0 files and card leaves them unchanged (needs a registry-path parameter). *Mutation:* revert the card id.
- **N4 `test_pin_marks_untracked`.** In a tmp git repo, an untracked lab file gives `+dirty`. *Mutation:* derive the pin from `describe --dirty`.
- **N5 `test_site_has_no_retired_copy`.** `template.html` and `site.py` contain none of: `known zero`, `ABV − 9`, `heat_spice`, `bitterness_tannin`, a `v1.0.0` vector literal. *Mutation:* restore template line 456.

**Later:**
- Tests 2, 3, 8-11 and 26: only if a registry is re-proposed post-M1, with a ruling-7 amendment.
- Test 12, as a zero-fill guard scoped to vector readers: with the scorer, gold, pairing, distance or feature-builder code. There are 0 `fillna(0)` / `or 0` hits today [measured grep].
- Tests 14-18, 20-25 and 27: with that same code.
- The dish case of 28, with the g/100 g → v/v conversion: with the food adapter.

## 5. Rejected

| Option | Why |
|---|---|
| Registry, STRUCTURAL, floors, epsilons, violation rate in 1.1.0 | 0 admissible wines, because scope is LLM-written. The rule fails its own route (b): a 4.8-9.6× margin, 92 counter-signals. It puts weight on a `None` cell (ruling 7). Nothing reads it. |
| Origin tokens, or weakest-origin prefixes, in the basis | They duplicate the card and make laundering and mixed-origin cards expressible. |
| Tannin none → 0.2 or → `None` | Breaks Locked ruling 19 and merges two claimed levels; `None` drops 697 claims. |
| Burn-fitted transform; (ABV−9)/7; a g/100 g unit | The transform is unspecified. The clamp has uncited anchors, zeroes 8 wines and saturates 15 [measured]. g/100 g is ~17-20% off v/v. |
| `generator_unknown` first (PROP-003 as accepted; lens 1) | False against ruling 17 for 78 wines, and it repeats `provenance.knowledge`. |
| `val:wine.abv_vfrac@1` | A shared function keeps one method name across kinds. Stated vs guessed is the card's job. |
| `git describe --dirty` as the pin | Blind to untracked lab code [measured]. |
| `aroma_basis`, a stable `item_id` or `extras['basis']` in 1.1.0 | They belong to 1.2.0, or to the join PR (with a parent-sha check), or they form a shadow schema. |
| `no_assay`, `scope_unverified`, `source_declined` | World claims that rot, or reasons with no emitter. |
| "The fat construct is settled by LAB-PROGRAM:74" | That line is an M5 target, not a ruling. |

## 6. Unverified
- **Literature I did not open** (lens citations): Stewart 2010 (1.5 mM, from a snippet), Running & Mattes 2014 (1.45 mM), doi:10.3390/molecules27238195, Boban 2025 (27-35 mg/L), Danner 2019 and Gawel 2007 (viscosity and body), Lawless 1996. I checked Nolden & Hayes only by its Springer abstract. None of these changes a 1.1.0 stored value.
- **Not re-run:** lens 1's toys (the 0.327 imputation; 2,023 ABVs incl. 5 level-only across all wines); the "0/2,019 aroma hubs" figure; the decision's SVT figures.
- **Not checked:** whether the corpus was extracted under today's `category` prompt (either way the field is LLM-written); the live Artifact's text; that label ABV means % vol at 20 °C [recalled].
- **The draft kept changing while I read it.** No §4 test was written or run. The [inferred] counts in §3.4 assume the precedence fix.
- **Commands:**
  - `python3.11 -B` inline, importing `flavorlab` read-only from the worktree: `is_wine`/`_normalise` over `datasets/menu_corpus/enriched/enriched.json`; the draft adapter plus `from_record` over all wines; the fat regex; the bf111eab2 rebuild in memory, hashed with `hashlib`;
  - `git --no-optional-locks` `ls-tree`, `diff --quiet`, `describe` and `status`;
  - one web search for Nolden & Hayes.
