# HANDOFF — flavor lab, workstream wine-inventory, session 6051ef

**Plan (≤5 lines)**
1. Phase 0 done: wine module mapped (`docs/WINE_MODULE_MAP.md`), adapter emits flavor vectors (schema 1.0.0), provenance enforced in code.
2. Phase 1 on real data: EXP-0002 (UCI) shows chemistry predicts expert quality moderately; EXP-0003 retires SommBench FWP as a pairing yardstick.
3. M0 done (dev only): WFC label contract, frozen split, C-menu mask, baseline ladder. M1b done: the live pairing gate fires on every taste-blind quarter (below).
4. Next: write rulings 17–19 into ADR 0263, finish the F1 label (attack + judge owed), build schema 1.1.0, then M1a's prereg and the 20-wine pilot.
5. Results page: private Artifact https://claude.ai/artifact/37dx9ZxJgCintkPYr7GDBb (`python -m flavorlab build-site`); `research.mudavym.com` when the founder points DNS at it.

## State (2026-10-03)

- Branch `ws/wine-inventory-6051ef` in `/Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef`, base `e25ebf537`, upstream unset on purpose. The first commit pins the lab at schema 1.0.0 (founder asked 2026-10-03: local only, no push, no PR).
- Tests: 78 pass (`pytest -q`). Guards broken on purpose once, each turning a test red: laundering check, shortest-first lexicon, menu-section filter, unknown-keeps-guess, group-aware holdout, recipe-grouped folds; M0's origin guard, test-opens-once, balanced decision rule; M1b's eight (code-unit sort, tie order, χ² without n, lunch round, minCount, pooled shuffle, holdout confirm, fast-path lift order); the LLM flag (below).
- Shared coordination (outside git): `~/Projects/shared/` BOARD, EXPERIMENTS, PROPOSALS (PROP-001 open, PROP-002 accepted).
- 2026-10-03 reboot wiped `/tmp`: the scratch copies of `ABSENT-DIMS-DECISION.md` and `ABSENT-DIMS-RECHECK.md` went with it. Both are recoverable from session fce0db18's transcripts and are owed to `docs/evidence/design/`.

## Decided 2026-10-03, not yet written into ADR 0263

- **17** (delegated): wine fat, salt, umami, pungency and bitterness stay blank (`None`, conf 0), never 0.0, reason `unknown:not_assessed`. PROP-003 reduced to one `{d}_basis` per dim (`val:<method>@<n>` or `unknown:<reason>`); origin stays on the card.
- **18** (delegated: *"research and you decide"*): `alcohol_warmth = ABV / 100`, one shared function, no free parameter.
- **19** (founder): non-red astringency comes from the menu's tannin claim; "none" → 0.0, raw claim kept in `extras.tannin_claim`.

## EXP-M1b result (target I-1, synthetic, never a taste claim)

`results/m1b/basket_gate_null.v1.json`, 1,000 re-deals of the Tuzlu Rüzgar quarter (`data/sim/tuzlu_v1/`, gen.py copied verbatim). Run twice: the second run (after the reboot) matched every figure recorded from the first; the first report file itself was lost with `/tmp`.
- **The shipped gate** (`insight-generator.service.ts`, "Basket affinity.": lift > 1.3, p < 0.1, top 3 by lift, no correction) named a pair in **1,000 of 1,000** runs on every null × volume cell. Wilson 95% [0.9962, 1.0]. The decision rule (LB > 0.05) says: file the OD candidate.
- **Mechanism.** Pairs are tested only once they reach count ≥ 3, so rare pairs are selected on the outcome. Of tested pairs with expected co-count below 3, 29.5% reach p < 0.1, and those high-lift rare pairs are what top-3-by-lift picks.
- **Candidate fixes**, as fire rates (dealt / pooled null):
  - BH q = 0.10: 100%, because the p-values themselves are invalid at small counts.
  - Support ≥ 1%: 68% / 64% at 92 days, 100% at 30 days or 1,000 rows.
  - Even/odd-day holdout: 54% / 8% at 92 days, 7–8% elsewhere. The menu's day-to-day changes make items share days.
  - None reaches 5%.
- **Reach:** `recommendations.service.ts:596-608` (`pairing_promotion`: "Print that pairing on the menu insert… proven co-purchase"). Second caller: `table-analytics.service.ts:430` (maxPairs 40).
- **Unverified:** the production API row cap (the query has no `.range()`; local `supabase/config.toml:18` sets `max_rows = 1000`), and whether the gate fires on the real tenant (no production reads).
- **LLM flag fixed.** `evaluate()` had marked a simulator feature as "LLM-assisted". The flag is now `generator == "llm"` only, synthetic features are listed separately, and the instrument rows were rewritten by the re-run.

## Run

```bash
cd research/flavor-lab
python -m pip install -r requirements.txt   # Python 3.11
python -m flavorlab adapt-wine-corpus       # EXP-0001 -> data/processed/
python -m flavorlab fetch uci_wine_quality  # sha256-pinned, read-only in data/raw/
python -m flavorlab exp-uci-quality         # EXP-0002 -> results/phase1/
python -m flavorlab exp-fwp-shortcut        # EXP-0003 -> results/phase1/
python -m flavorlab m0-wfc && python -m flavorlab m0-baselines   # M0 -> splits/, results/m0/ (dev only)
python -m flavorlab gate-golden             # parity fixture from the TypeScript gate (Node >= 22.6)
OMP_NUM_THREADS=1 python -m flavorlab m1b --runs 1000   # EXP-M1b, ~10 min on an idle machine
python -m flavorlab check-registry          # exit 1 on any unsound dataset card
pytest -q
```

LightGBM does not load on this Mac (no libomp), so the GBM rung is sklearn `HistGradientBoosting*`.

## What is true, and what is not

- Every sensory value inside Mudavym is an LLM or template guess. Those vectors are weak labels and are never scored as truth.
- EXP-0002's "flavor-space 4" uses **measured** alcohol, sugar and acidity; it does not show the LLM's guesses of them carry the same signal.
- Confidences in the wine adapter are priors (known 0.5, inferred 0.3), not calibrated probabilities.
- The WFC test partition (707 rows) is unopened; every pre-split look is in `results/TEST_LOG.jsonl`.

## Open questions

- F1 sweetness label: three proposals are in workflow wf_e5cae580-f60's journal; the attack and judge failed on the weekly subagent limit (resets 2026-10-04 16:00 America/Detroit).
- 1.1.0 forks the recheck left for the founder that do not block it: the construct of shared `fat`, a carbonation dim, a drink-side dairy/protein actor.
- PROP-001's aroma families: wait for M2 evidence. OD-164's "equal quality": ask when M3 reaches substitution.

## Owed to other records (not the lab's to write)

- A product ADR for opening `/studio/queue` to `certified_contributor` and paying a sommelier (ruling 14).
- A product ADR for a write-time `data_origin` label on production rows and tenants (ruling 16).
- **The OD candidate from M1b** (above): the basket gate's false-alarm rate, with the fix candidates and the `pairing_promotion` reach.
- An OD candidate saying the "adjacent wines / flight / pairing prompt" advice is computed by nothing. Not yet verified by this session; verify before filing.
