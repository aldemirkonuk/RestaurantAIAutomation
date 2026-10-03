# 0263 — The flavor lab lives in the repo, labels every dataset, and never calls a guess real

- **Status:** Locked for rulings 1–8 and 10–16 (the founder's answers of 2026-10-02, three rounds). Ruling 7's wine-side clause was delegated to research by the founder and is decided in ruling 17 (Proposed until that research lands). Ruling 9 waits on M2 evidence.
- **Date:** 2026-10-02
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** flavor lab, flavor prediction, taste, pairing, wine, drinks, food, flavor space, FlavorVector, dataset card, provenance, real derived synthetic, licence class, non-commercial, research artifact, research.mudavym.com, weak labels, ground truth
- **Links:** [`research/flavor-lab/docs/WINE_MODULE_MAP.md`](../../research/flavor-lab/docs/WINE_MODULE_MAP.md) (the phase-0 map), [`research/flavor-lab/docs/evidence/phase0/`](../../research/flavor-lab/docs/evidence/phase0/) (eight verified maps + critic), [[0020-no-fabricated-answers]] (the product rule this lab extends to data), [[0051-rebuilt-pages-show-live-data-only]] (unknown is never zero), `~/Projects/shared/BOARD.md` (lab coordination, outside git)

## Context

On 2026-10-02 the founder opened a flavor-prediction lab ("the cradle of this project") with a pasted session prompt: predict how good a drink or dish is, how well two items pair, and where each sits on 17 sensory dimensions, starting with wine. The prompt's rules are strict on truth: every dataset labelled real, derived or synthetic with its source; no evaluation on data the model was built from; a real holdout for every final number.

The phase-0 map (`WINE_MODULE_MAP.md`) found that Mudavym holds **no measured taste at all**. Every sensory value in `master_wine_library` and the menu corpus was guessed by an LLM or copied from a template, from a menu line alone (`scripts/enrich_wines.py`; `library/wineops_basic_v1.jsonl`, where 182 of 200 rows share 2 structure tuples). Only 13 of 173 stocked wines carry a profile (`.planning/07-reference/wine-intelligence-foundations.md:94-131`, recorded 2026-09-18). So real labels must come from outside, and the lab needs rules that stop a guess from ever being scored as truth. Five questions were the founder's to answer; four engineering choices followed from them.

## Options considered

1. **Lab home.** (a) `research/flavor-lab/` in this repo on its own branch, plus a shared board in `~/Projects/shared/`; (b) a new dedicated repo; (c) the scratchpad only. The founder: *"if there is no repo dedicated inside restaurant-ai-automation then option 1"*. None exists, so (a). Rejected: (b) splits provenance from the code it describes; (c) dies with the session.
2. **Who runs it.** Several lab sessions in parallel, or one. The founder: *"Only you for now"*. The board stays, so a second session can claim a workstream later.
3. **Where results are shown.** (a) a private Artifact now, `research.mudavym.com` later; (b) the subdomain now; (c) a page inside the app. The founder chose (a). The subdomain is a DNS change and is the founder's keystroke.
4. **Scope.** Wine only (as the page-review session's R93 ruling scoped the product), or wine first then drinks and food. The founder: *"Wine first, then drinks and food"*. R93 binds product copy and filters, not the lab.
5. **Data licences.** Open data only, or every source with its licence carried. The founder: *"Every source is ok"*. The best real sets are often non-commercial: SommBench FWP, the only public expert-labelled wine×dish test set found, is CC BY-NC 4.0; FlavorDB is CC BY-NC-SA 3.0; the Wine Enthusiast reviews are CC BY-NC-SA 4.0 (`evidence/phase0/H-external-food-pairing-data.md:43,51,54`). The UCI wine-quality set is CC BY 4.0 (`G-external-wine-beverage-data.md:50`).
6. **Shared schema location** *(Locked, round 3)*. The prompt puts it in `shared/flavor_space.py`, outside git. It lives in `research/flavor-lab/flavorlab/space.py` instead, so every vector carries a `schema_version` that resolves to a commit. Schema changes still go through `shared/PROPOSALS.md` first.
7. **Unknown versus absent** *(Locked, round 3, except the wine-side clause: see 17)*. `None` means unknown and must have confidence 0. `0.0` means known absent: wine's fat and salt are 0.0 at confidence 0.9 (physical fact), but its umami is `None`, because nothing measures it.
8. **Confidence** *(Locked, round 3)*. The wine adapter's confidences are **uncalibrated priors**: known 0.5, inferred 0.3, unknown 0 (every guess dropped), template 0.05. These are deliberately below the loader's 0.80/0.50 (`scripts/load_enriched_wines.py:52`). Phase 5 calibrates them against real data or retires them.
9. **Aroma families** *(Proposed; adopted only if M2 shows real labels use them — founder, round 3)*. The prompt's 11 families leave out orchard fruit, autolytic, honey/dried fruit, nutty/oxidative and dairy, which carry more weighted mass in the corpus than tropical fruit (400.7, 182.3, 80.9, 179.5 and 80.0 weighted units against 42.4, measured on the 2,097-wine run). They are held in `extras.aroma_proposed` and proposed as PROP-001 rather than added silently.

**Round 3 (2026-10-02, after the design workflow).** Three independent program designs were written, attacked and judged. The judged synthesis is [`docs/evidence/design/LAB-PROGRAM.md`](../../research/flavor-lab/docs/evidence/design/LAB-PROGRAM.md); the three designs are beside it. Its 23 rejected alternatives (§12) and attack ledger (§11) are this round's rationale. The founder answered its forks:

10. **Program and first milestone.** (a) M1 serves ADR 0163's planned trait inference (P8) and the live pairing-promotion gate; (b) M1 goes at wine substitution (OD-164) first. The founder chose (a). M1 has two parts. EXP-M1a scores P8 on SommBench WFC's Alko wines for four fields: still sweetness band, sparkling dosage, acidity and body. Its inputs are masked to menu fill rates, and the go/no-go is in `LAB-PROGRAM.md` §10.6. EXP-M1b measures how often the gate at `apps/api-gateway/src/analytics/insights/insight-generator.service.ts:1331` (`lift > 1.3 && pValue < 0.1`, no correction) fires on taste-blind data. Rejected: (b) has no consuming route, and lacks 2 of its 3 inputs (X-Wines has no price). **SommBench FWP is retired as a pairing yardstick.** Every one of its 482 recipes carries a single label, and a model that reads only the recipe scores MCC 0.629 [0.535, 0.714]. That is above the best LLM's 0.39 (EXP-0003, `results/phase1/fwp_shortcut.v1.0.0.json`; paper Table 4).
11. **Restricted-licence data.** The options were (a) eval-only for anything that ships, or (b) ship after counsel. The founder chose (a). Data under non-commercial, no-derivatives or terms-limited licences (WFC and FWP CC BY-NC, Wine Enthusiast NC-SA, WineSensed NC-ND) may score and test models but never train a model that ships. WineSensed is used internally only and never published, after one counsel read on Vivino's terms §6; it is skipped if counsel says no. This settles the "new decision" ruling 5 left open.
12. **Nordic monopoly data.** The founder said yes, after reading the machine-learning clauses. The lab pulls the clauses. Registering the Vinmonopolet key and accepting the Vinmonopolet/Systembolaget terms are the founder's keystrokes.
13. **Model run path.** The founder: *"in session and cowork"*, then the split. In-session subagents run the 20-wine pilot and the iteration. Cowork scheduled tasks run the scored 1,000-wine test once, and only that run counts as the P8 number, because the in-session model versions differ from P8's.
14. **Taste gold.** The founder chose a paid sommelier, plus opening `/studio/queue` to `certified_contributor`. Today the queue admits only `developer` and `review_admin` (`apps/web/src/App.tsx:255`). That is a product change and needs its own ADR, which is owed and is not written by the lab. Rejected: developers only, because they cannot taste-verify, so nothing would clear G6.
15. **Flavor space 1.1.0.** The founder locked rulings 6–8 and both splits now, and the aroma families after M2. `bitterness_tannin` becomes `bitterness` and `astringency`: different sensations, with different ground truth. `heat_spice` becomes `alcohol_warmth` and `pungency`: ethanol potentiates capsaicin (Trevisani 2002, cited in the design evidence), so a pairing term needs both as separate inputs. Recorded as PROP-002 in `~/Projects/shared/PROPOSALS.md`.
16. **A `data_origin` label on production rows.** The founder: yes, as its own product ADR. Production rows and tenants get a write-time real/sim/fixture label before any in-house evaluation. The Tuzlu Rüzgar simulation sits in production unlabelled today. That ADR is owed and is not written by the lab.
17. **Wine fat, salt, umami and pungency** *(Proposed)*. All three designs said these should be blank for wine, never 0; rule 7 says fat and salt are 0.0. Asked which holds, the founder said: *"do the most SOTA research and decide"*. A research workflow is running (four angles, three adversarial lenses, a judge). Its decision is recorded here and in `docs/evidence/design/ABSENT-DIMS-DECISION.md`.

Deferred, not asked: OD-164's "equal quality" definition waits until M3 reaches substitution.

## Decision

The lab lives at `research/flavor-lab/` on branch `ws/wine-inventory-6051ef`. One session runs it for now. It scopes wine, then drinks, then food, and publishes to a private Artifact until the founder points `research.mudavym.com` at it. **Every dataset carries a card**, and the lab enforces it in code (`flavorlab/provenance.py`):

- **Origin** is `real`, `derived` or `synthetic`. A generator must fit the origin, so `llm` can never produce `real`. A simulator dataset must record its seed.
- **No laundering.** Anything built from a synthetic parent stays synthetic. `check_registry()` fails on a `derived` or `real` card with a synthetic parent.
- **Licence class** is one of `open`, `share_alike`, `non_commercial`, `no_grant`, `unknown`, `internal`. Every source is allowed in the lab. A model trained on a `non_commercial` source carries that class forward and cannot ship into the product without a new decision.
- **Mudavym's own profiles are weak labels.** They are features or pretraining signal, never an evaluation target.

Round 3 adds the program: ground-truth-first, M1 as in ruling 10, nothing past M1 scheduled until a re-plan checkpoint, and every display still gated by ADR 0163's human checks. Lab metrics are evidence and never a display licence.

What carried it: the corpus had no truth in it, so the only way the lab can avoid repeating the product's failure is to make "where did this number come from" a field that a test checks, not a sentence in a doc.

## Consequences

- Easier: every number the lab reports can be traced to a card, a version and a hash. A mislabelled dataset fails `python -m flavorlab check-registry` and a unit test (`tests/test_space_and_wine_adapter.py::test_registry_blocks_laundering`, mutation-checked).
- Easier: R93's wine-only product scope and the lab's wider scope no longer collide.
- Harder: the best real data is often non-commercial, so a model the product could ship may be weaker than the lab's best model. That gap will be reported, not hidden.
- Given up: shared files outside git (`~/Projects/shared/`) are not reviewable in a PR. Only the board, the experiment log and proposals live there, and every result they cite lives in the repo.
- Revisit when: a second lab session starts (the board's claim rules get tested); the founder points the subdomain (hosting moves); a real taste dataset with a commercial licence is found (the licence rule stops binding the shipped model); or phase 5 shows the confidence priors are badly miscalibrated (rule 8 is replaced by measured calibration).

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-10-02 | Founder (AskUserQuestion, two rounds) | Rulings 1–5 given |
| 2026-10-02 | — | Created by session 6051ef; rules 6–9 Proposed |
| 2026-10-02 | Design workflow (3 programs, 6 attacks, judge) | `docs/evidence/design/`; FWP shortcut found |
| 2026-10-02 | Founder (AskUserQuestion, rounds 3–4) | Rulings 6–8, 10–16 given; ruling 7's wine-side clause delegated to research (17) |
| 2026-10-02 | Session 6051ef | EXP-0003 re-measured the FWP shortcut from the pinned file; the design's 480-row component is 480 by wine URL and 442 by wine name |
