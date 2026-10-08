# HANDOFF — flavor lab, workstream wine-inventory, session 6051ef

**Plan (≤5 lines)**
1. Phase 0 done: wine module mapped (`docs/WINE_MODULE_MAP.md`), adapter 2.0.0 emits flavor vectors at schema 1.1.0 (1.0.0 is pinned at commit bf111eab2), provenance enforced in code.
2. Phase 1 on real data: EXP-0002 (UCI) shows chemistry predicts expert quality moderately; EXP-0003 retires SommBench FWP as a pairing yardstick.
3. M0 done (dev only): WFC label contract, frozen split, C-menu mask, baseline ladder. M1b done: the live pairing gate fires on every taste-blind quarter (below).
4. Next, in ruling 27's order: build and test the P0-1 known-answer runner; log the earlier looks in `results/TEST_LOG.jsonl`; commit the v2 prereg (fresh yes); plan the CDS request and give its size (yes); per-file yes for GHCN FR000007510; run. Value round 2 is done (VALUE-PROGRAM.md §9, `wf_b05487f5-a2a`): null for alpha, H22 COUNT-RANK parked, ten killed. When the founder reports `preflight.txt`: record their real/sim/fixture list by id (ruling 28 F12), then fix export v1's person leak (§9.6), then write export v2 (F11, §9.9). M1a's prereg and the 20-wine pilot wait behind these.
5. Results page: private Artifact https://claude.ai/artifact/37dx9ZxJgCintkPYr7GDBb (`python -m flavorlab build-site`); `research.mudavym.com` when the founder points DNS at it. Version 4 (2026-10-03) adds the F1 both-arms section (dev rows only, read from results/m0/*) beside M1b. Version 5 (2026-10-03) adds the value-track section, read from results/value/ledger.v1.json (a derived hand summary of VALUE-PROGRAM.md, 31 rows: 1 gate, 8 parked, 18 killed, 4 dropped, tier1 0); tests/test_value_ledger.py re-reads every cited line and fails on a wrong cite or status. Its copy survived two adversarial passes (workflows wf_73c82939-901 and wf_5ccf246e-c66) against the record. Both versions were checked in jsdom only, not visually (the in-app browser is signed out of claude.ai), and the synthetic figures were transcribed, not re-run.

## State (2026-10-08, executor slot FLAVOR under coordinator f523debf) — read this first

- **Commit c77d11471** (local, founder's yes 2026-10-08): the 128 files that sat uncommitted after bf111eab2 (rulings 17-30, F1 v2 + Alko arm, value round 2, routes research). Byte-identical to `refs/rescue/2026-10-08/coord-flavorlab-dirty` before staging. No push, no PR, upstream unset.
- **Rulings 29-30** are in ADR 0263 (29: research all 15 taste routes, measured over opinion, Lean-style chain; 30: harness then EXP-S1, kit pilot plan, read Vinmonopolet terms + draft LCBO request, 15 auto-saved PDFs kept). Routes result: `docs/evidence/routes/judge.md` ("no route strong").
- **Harness Phases B + C built (ruling 30), uncommitted:**
  - B: `flavorlab/attest.py` — every `evaluate()` record carries `code_commit`, `input_shas` (card sha or source pin, whole lineage), `seed`, `libraries`; a test partition is refused *before it opens* on a dirty tree, an unreadable git state or an unpinned input. `flavorlab/rerun.py` + `python -m flavorlab rerun [--fast] [--only ID]` re-runs the reproduction list in a scratch copy and compares with HEAD (exit 0/1/2, cannot-run = 2). Measured 2026-10-08: all 7 reproductions match HEAD (EXP-0001/2/3/5, M0, M0-baselines, EXP-M1b). The site now prints this same list (`repro_text()`).
  - C: `flavorlab/prereg.py` — `open_test` requires exactly one ```` ```prereg ```` JSON block whose split sha, target and split id match the run. `flavorlab/decide.py` + `python -m flavorlab decide <prereg> <preds.csv> [--record R] [--write]` runs the block's rule itself (paired producer-cluster bootstrap, one-sided p with +1, Holm) and fails a claimed verdict that differs.
  - Tests: `tests/test_harness.py` (38) and `tests/test_s1.py` (6); `python3.11 tests/mutate_harness.py` gives 42/42 red, files restored identical. Full suite **385 pass** (341 at c77d11471).
  - Adversarial audit (one Opus subagent, 2026-10-08): statistics and the no-unattested-open path confirmed. Fixed after it: the metric (decide) now runs before `open_test`, so a raise burns no test; split + mask files are attested as `input_files`; `check_claim` compares numbers, not only verdicts; `s1.run_test` refuses a block that does not match what it runs (`block_matches_run`). Each fix has a mutation.
  - `s1-dev` is in `rerun.REPRO` (slow; `rerun --only EXP-S1-dev` matched, 2 min 46 s).
  - EXP-S1 prereg: founder delegated commit + margin on 2026-10-08 ("you decide verify your answer"). One Opus adversary: margin 0 SURVIVES (judge.md:52; a positive margin has no pre-specifiable source and would be dev-tuned). Its four amendments were applied before the commit: `run_test` now writes `results/s1/test_predictions.v1.csv` + `results/decisions/EXP-S1.json` so `decide --record` re-checks the verdict; ruling-25 attribution corrected; split-stratified-on-sugar-band and mean-not-median disclosed; "a pass licenses nothing, a fail is informative" and the pooled-OOF L0t inflation (0.512 vs 0.597) stated.
  - **EXP-S1 RUN 2026-10-08T13:53Z (founder's word via coordinator, then pane yes for fix 660008de8): PASS.** L1r +0.081 and L1gr +0.061 pass, L1g +0.010 fails. See `results/s1/EXP-S1.result.md` (run at 660008de8, one commit after the prereg; disclosed). The test split is now spent for S1. Result files are uncommitted; committing them needs a yes.
  - Not built: harness Phase A (claim rows, prose linter), Phase D (graph on the site), and the second metric implementation. The harness's five sub-forks (judge.md §4 item 9) are still unasked; B and C do not depend on them.
- **EXP-S1 drafted, not committed** — `docs/prereg/EXP-S1.md`, analysis `flavorlab/s1.py`, dev evidence `python -m flavorlab s1-dev` -> `results/s1/dev_ladder.v1.json`. Dev (optimistic, dev chose the alphas): Spearman L0t 0.512, L1g 0.562, L1r 0.605, L1gr 0.618; simulated power 100/100 at margin 0. Committing the prereg is what lets the test open: **needs the founder's yes**. Bars set under ruling 25's delegation (alpha 0.05 Holm, margin 0); a positive margin is his call.
- Next after S1: kit pilot plan; read Vinmonopolet terms; draft the LCBO request; the three judge-found record errors; the P0-1 known-answer part (ruling 27).

## State (2026-10-03)

- Branch `ws/wine-inventory-6051ef` in `/Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef`, base `e25ebf537`, upstream unset on purpose. The first commit pins the lab at schema 1.0.0 (founder asked 2026-10-03: local only, no push, no PR).
- Tests: 338 pass (`python3.11 -m pytest -q`, measured 2026-10-03 after value round 2 was applied; 207 after F1 v2's audit fixes and the Alko arm; 78 at bf111eab2). Schema mutations: `python3.11 tests/mutate_schema.py` gives 25/25 red, with files restored byte-identical. Alko arm: `python3.11 tests/mutate_alko.py` gives 21/21 red. F1 v2: audited (`f1v2_audit.md` findings B1, B2, D1, D2 fixed by the build agent, which reports 45/45 mutations red; not re-run by this session, but its sha invariants and `check-registry` were re-measured and match). Guards broken on purpose once, each turning a test red: laundering check, shortest-first lexicon, menu-section filter, unknown-keeps-guess, group-aware holdout, recipe-grouped folds; M0's origin guard, test-opens-once, balanced decision rule; M1b's eight (code-unit sort, tie order, χ² without n, lunch round, minCount, pooled shuffle, holdout confirm, fast-path lift order); the LLM flag (below).
- Shared coordination (outside git): `~/Projects/shared/` BOARD, EXPERIMENTS, PROPOSALS (PROP-001 open, PROP-002 accepted).
- 2026-10-03 reboot wiped `/tmp`. `ABSENT-DIMS-DECISION.md` and `ABSENT-DIMS-RECHECK.md` were rebuilt into `docs/evidence/design/` from the workflow transcripts, with stamps; the RECHECK supersedes the DECISION's Part B. The coordinator's damage report is in `~/Projects/p4-scratch/damage-2026-10-03/flavor-lab-6051ef.md`.

## Decided 2026-10-03 (ADR 0263 rulings 17–28, written; PROP-003 filed and amended)

- **17** (delegated): wine fat, salt, umami, pungency and bitterness are blank (`None`, conf 0, `unknown:not_assessed`), never 0.0. PROP-003: one `{d}_basis` per dim.
- **18** (delegated): `alcohol_warmth = ABV / 100`. **19** (founder): non-red astringency from the tannin claim.
- **20** (founder): a value track beside M1 (price, vintage and weather, borrowed tasting). Its program comes from workflow `wf_4311ba35-7aa` and lands in `docs/evidence/value/VALUE-PROGRAM.md`. **21** (founder): every source is approved, with ruling 11 still binding.
- **22** (delegated): F1 = `wfc_eu_term_still_v2`, the EU Part B term set from stated sugar, with Alko's band deciding only inside the two-class windows. Strict v1 stays as a descriptive with its sha unchanged. Evidence: `docs/evidence/design/F1-LABEL-DECISION.md`.
- **23** (founder, arm design delegated): F1 runs with and without Alko's archived price-list acidity. "With it" = v2 plus Part B's class where the price list matches number, vintage and WFC's sugar and the rounding interval allows one class; v2 stays primary, "with it" is tested second in a fixed sequence. Dev: 181 rows vs 176, 6 differ; B*_F1 (C-menu) 0.420 [0.278, 0.558] vs v2's 0.465 [0.337, 0.565]. `flavorlab/alko_pricelist.py`, `results/m0/alko_acidity_check.v1.json`, `results/m0/baselines_dev_alko_with.v1.json`, card `alko_pricelist_wayback_v1`.
- **24** (founder): the value workflows' ~2 GB of scratch downloads are kept and usable, at the founder's responsibility (new downloads still need a per-file yes); weather = ERA5 (public ARCO bucket) plus GHCN stations (delegated) [ARCO superseded by ruling 26]; the reprice audit uses own cost only (F2 a); the value track is its own BH family at q = 0.10 (F4 a). The scratch files live in the session scratchpad and are lost when it is cleared; each gets a card before a result cites it.
- **25** (founder, round 10): the F1 bars are delegated, set by research with simulated power and the cost of a wrong call, before each prereg. The re-attack workflow is approved. X-Wines is an eval-only test label (F6). Daux is open with citation and eval-only (F9). The menu corpus is eval-only for now (F7). F3 is not known yet (re-ask at a second real house). Wine Enthusiast is not asked (F10). Export v2 waits for v1's preflight (F11). F5 is still open [answered in 26].
- **26** (founder, round 11): weather comes from the Copernicus CDS time-series entry (`reanalysis-era5-single-levels-timeseries`, 0.25°, nearest point, CC BY 4.0), not ARCO, which reads about a terabyte for one point. The founder creates the account, accepts the licence and writes their own token to `~/.cdsapirc`; the lab never handles it. The 21 hosted Open-Meteo API requests made by `wf_4311ba35-7aa` (non-commercial free tier) are disclosed and kept as labelled context at the founder's responsibility. They are not a result, so P0-1 gets fresh bars. F5: retire nothing, VALUE-PROGRAM.md is exempt.
- **27** (founder, round 12): the second attack is VALUE-PROGRAM.md §8; ADR 0163 Q8 binds, so the staff page hides the legacy band (done as ADR 0270 on branch `fix/cellar-hide-legacy-sweetness`, commit a2e1c27c6, local, not pushed; VALUE-PROGRAM.md :748 and :835 bracketed); P0-1's known-answer part now, ERA5 1952–1980 only; preflight and value round 2 in parallel.
- **28** (founder, round 13): F12, the real houses, are attested by id at the preflight. F13: the soft-day card becomes informational. F14: buy advice is allowed, against the lab's recommendation; H24 stays killed. Round 2's ids are H17–H27, one above the workflow's own (round one used H16). Its evidence, 84 files, is in `docs/evidence/value/round2/`.
- **Schema 1.1.0 built and rechecked twice.** The second recheck (`ABSENT-DIMS-RECHECK.md`, which supersedes the first) found six differences from its spec; all six are fixed. The changes: not_assessed now wins over generator_unknown, the basis is matched with `fullmatch`, the level basis is `val:wine.alcohol_level_vfrac@1`, a bool is refused as an ABV, `DIM_UNITS`, `READABLE_AT` and a key-uniqueness assertion were added, and the site loads every row through `from_record`. 25 mutations turn the tests red (`python3.11 tests/mutate_schema.py`, run from the lab while nobody else edits it). Rulings 17–19 are bracketed for wording only. The precedence order in `UNKNOWN_REASONS` is declarative: the base-0 branch and `_ordinal` enforce it, and the mutations cover those.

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

- ~~Alko's price-list acidity~~ answered 2026-10-03 (ruling 23): both Wayback copies downloaded at the founder's word; F1 runs with and without it, v2 primary. alko.fi itself is never fetched (robots.txt).
- ERA5 (ruling 26): the founder's `~/.cdsapirc` exists (85 bytes, mode 600; checked for presence and mode only, never read). `flavorlab/weather_cds.py` is built. Owed: the `--plan` size for 1951-10-01..1980-09-30 at 44.83, −0.69 before the first read (ruling 27, step 4). The CDS CSV format is unverified. Never call `archive-api.open-meteo.com`: its free tier is non-commercial.
- 1.1.0 forks the recheck left for the founder that do not block it: the construct of shared `fat`, a carbonation dim, a drink-side dairy/protein actor.
- PROP-001's aroma families: wait for M2 evidence. OD-164's "equal quality": ask when M3 reaches substitution.
- The value track's production data: the founder runs the export (chosen 2026-10-03). `sql/export_prod_v1.py` reads `DB_URL` and is read-only. `--preflight` lists the houses and the columns it would send; then it is run with the real house ids. It writes to the gitignored `data/raw/mudavym_prod_export_v1/`, refuses to run if any column looks like it names a person, and drops person columns inside the database. Tested against all 283 migrations in PGlite, with two seeded houses and two mutations: export scope, person drops, the read-only refusal, and both refusals. That is schema fidelity only, not production. Owed when it lands: a dataset card per table (the library is mixed LLM; prices and sales are real). Before any full export: v1 sends `procurement_receipt_events.signed_by_initials` (a person column its PERSON pattern misses) and `procurement_order_items.rejection_reason` (free text). Drop both, widen PERSON and add a free-text guard (VALUE-PROGRAM.md §9.6). The fix is held back while the founder's preflight may be running.

## Owed to other records (not the lab's to write)

- A product ADR for opening `/studio/queue` to `certified_contributor` and paying a sommelier (ruling 14).
- A product ADR for a write-time `data_origin` label on production rows and tenants (ruling 16).
- **The OD candidate from M1b** (above): the basket gate's false-alarm rate, with the fix candidates and the `pairing_promotion` reach. Drafted at `docs/evidence/m1b/OD-CANDIDATE.md` (gate unchanged on `origin/main` ba9704b59). It is filed into the register when the branch goes up, with the guard's id against `origin/main` after a worktree sweep, because this branch's old base would collide.
- Value round 2's eight product hand-offs (VALUE-PROGRAM.md §9.5): sent as chip task_eb2de79b to a separate product session. F13 and F14 (ruling 28) govern items 1–4 and the market-price box.
- An OD candidate saying the "adjacent wines / flight / pairing prompt" advice is computed by nothing. Not yet verified by this session; verify before filing.
