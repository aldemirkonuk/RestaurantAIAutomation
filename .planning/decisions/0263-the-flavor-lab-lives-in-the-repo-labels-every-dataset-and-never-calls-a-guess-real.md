# 0263 — The flavor lab lives in the repo, labels every dataset, and never calls a guess real

- **Status:** Locked for rulings 1–8, 10–16, 19 and 20 (the founder's answers of 2026-10-02 and 2026-10-03). Rulings 17 and 18 were delegated by the founder and are decided by research (2026-10-03); the founder can overturn either. Ruling 21 is Locked in the founder's words, with one open edge (see 21). Ruling 22 was delegated and is decided by research. Ruling 23 is Locked in the founder's words; its arm design is decided under ruling 22's delegation. Ruling 24 is Locked for its downloads, price and test-family answers; its weather route was delegated and is decided. Ruling 25 is Locked for F3, F6, F7, F9, F10 and F11 and for the re-attack; its F1 bars were delegated and are set by research before each pre-registration. Ruling 26 is Locked in the founder's words. Ruling 27 is Locked in the founder's words; its known-answer window is decided under ruling 25's delegation. Ruling 28 is Locked in the founder's words. Ruling 29 is Locked in the founder's words for its scope, its basis and its verification bar; the route itself is still open. Ruling 30 is Locked in the founder's words. Ruling 9 waits on M2 evidence.
- **Date:** 2026-10-02
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** flavor lab, flavor prediction, taste, pairing, wine, drinks, food, flavor space, FlavorVector, dataset card, provenance, real derived synthetic, licence class, non-commercial, research artifact, research.mudavym.com, weak labels, ground truth, unknown versus absent, alcohol warmth, astringency, value track, price prediction, vintage, weather, alpha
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
7. **Unknown versus absent** *(Locked, round 3, except the wine-side clause: see 17)*. `None` means unknown and must have confidence 0. `0.0` means known absent: wine's fat and salt are 0.0 at confidence 0.9 (physical fact), but its umami is `None`, because nothing measures it. [Corrected 2026-10-03 by ruling 17: wine's fat and salt are blank too (`None`, confidence 0, basis `unknown:not_assessed`), never 0.0. The rest of rule 7 stands.]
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
17. **Wine fat, salt, umami, pungency and bitterness are blank** *(decided under delegation, 2026-10-03)*. All three designs said these should be blank for wine; rule 7 said fat and salt are 0.0. Asked which holds, the founder said: *"do the most SOTA research and decide"*. A research workflow (four angles, three adversarial lenses, a judge) and a fresh recheck decided it:
    - These dims are `None` with confidence 0 and basis `unknown:not_assessed`. They are never 0.0.
    - Why: a 0.0 claims a measurement nobody made. The "known zero" also fails its own test. Wine's lipid content clears the 10× margin the decision set for "absent" only by 5.0–9.6×. And 93 of 1,993 menu wines carry fat-texture words, so a hard 0 contradicts their own menu text. [Corrected 2026-10-03 by ABSENT-DIMS-RECHECK §3.8: the margin falls short of 10× (4.8–9.6×: 27–35 mg/L of C6–C10 is 0.157–0.301 mM against 1.45–1.5 mM), and the count is 92 of 1,993 in-scope wines (74 white, 18 sparkling), measured with `\b(cream|creamy|lanolin)\b` over texture, finish, flavor_profile and the aroma lists. The 93 was not reproduced. The ruling stands.]
    - The schema stays honest by stating where each value came from, not by inventing zeros. Each dim gets one `{d}_basis` field: either `val:<method>@<n>` or `unknown:<reason>`, where the reason is `generator_unknown`, `not_assessed`, `not_extracted` or `unmapped`. Origin stays on the dataset card. This is PROP-003, reduced from a fuller design.
    - Rejected:
      - 0.0 at confidence 0.9 (rule 7 as written);
      - a `rule:` basis that would let a physical argument stand in for a measurement (the prefix is reserved and raises);
      - censored values (`censored:` is reserved and raises);
      - putting an origin token inside the basis, which would duplicate the card.
    - Evidence: `research/flavor-lab/docs/evidence/design/ABSENT-DIMS-DECISION.md` and `ABSENT-DIMS-RECHECK.md`. The recheck supersedes the decision's Part B. Both were rebuilt from workflow transcripts after the 2026-10-03 restart wiped their scratch copies.
18. **Alcohol warmth is ABV ÷ 100** *(decided under delegation, 2026-10-03)*. The founder: *"research and you decide"*.
    - `alcohol_warmth = round(ABV / 100, 4)`, computed by one shared function. It is `None` outside 0–100. Basis: `val:abv_vfrac@1` from a stated alcohol percentage (confidence: base × 0.6), or `val:alcohol_level_vfrac@1` from a stated level (base × 0.4). [Corrected 2026-10-03 by ABSENT-DIMS-RECHECK §3.8: the level basis is `val:wine.alcohol_level_vfrac@1`, because it reads the wine-calibrated level table. Neither input is stated: they are the generator's alcohol percentage and level, and 0 of 2,097 wines carry ABV in `extracted`.]
    - Why: ABV is a stated fact on almost every bottle, and the volume fraction adds no free parameter. [Corrected 2026-10-03: it is the generator's ABV, not a stated fact (89.6% sit on 0.5% steps). The reason that stands: it is treated like every other wine cell, and it has no free parameter.]
    - Rejected:
      - the 1.0.0 clamp, (ABV − 9) ÷ 7. It invents two parameters, sets the 8 wines with 0 < ABV ≤ 9 to 0, and saturates the 15 at 16% or more;
      - leaving the dim blank, which throws away a real stated value [corrected 2026-10-03: the generator's value, which every other wine cell keeps];
      - a power-law perception curve, whose exponent nobody has measured for wine.
    - Cost, stated plainly: ABV ÷ 100 has a narrow spread (SD 0.0114 on the corpus, against 0.1389 under the clamp). Models must standardise it, and a display must not read it as "how warm".
19. **Non-red astringency comes from the menu's tannin claim** *(Locked, founder, 2026-10-03: "Use the claim")*.
    - A stated "none" maps to 0.0, with basis `val:wine.tannin_ordinal@1`. The raw claim is kept in `extras.tannin_claim`.
    - Measured: 697 wines state "none" (551 white, 135 sparkling, 7 dessert, 4 rosé).
    - Caveat: the wine category is itself LLM-written (`apps/api-gateway/src/menus/parsers/scan-parser.service.ts:69-75`; `scripts/extract_menu_corpus.py:47`). So "non-red" is a guessed scope, and the value is a stated claim, never a measurement. [Corrected 2026-10-03 by ABSENT-DIMS-RECHECK §3.8: the claim is the enrichment LLM's (claude-haiku-4-5 plus 144 in-session rows, `research/flavor-lab/flavorlab/__main__.py:50` at bf111eab2), not the menu's: 0 of 2,097 wines carry tannin in `extracted`. The stored value does not change, and the lock stands.]
    - Rejected: blank for every non-red (drops a stated claim); 0.0 for every non-red by category (trusts the guessed category over the claim).
20. **A value track runs beside M1** *(Locked, founder, 2026-10-03)*.
    - The founder chose to add it now rather than queue it for the re-plan checkpoint, make it the main target, or research first.
    - Both tracks are in scope: *borrowed tasting* (predict real tasting-derived labels such as critic scores, consumer ratings and monopoly lab measurements from non-taste data) and *non-taste targets*.
    - The non-taste targets are price and value for money, vintage quality from weather, drinking window, demand, substitution and critic score. In the founder's words: *"take this as quant and research every aspect until you actually find a significant alpha"*, with weather data and Mudavym's own wine library included.
    - "Alpha" counts only out of sample, against a stated naive baseline, on a group-aware or forward test, under the lab's existing pre-registration and open-once rules. The rules are what make a found effect real when the search is wide.
    - The program comes from research workflow `wf_4311ba35-7aa` and lands in `research/flavor-lab/docs/evidence/value/VALUE-PROGRAM.md`. Ruling 10 is unchanged: M1 still leads the taste work.
    - Measured: the menu corpus holds 26 real restaurant lists, 4,499 items, 3,888 with a bottle price, and 3,015 with price, vintage and region (`datasets/menu_corpus/enriched/enriched.json`).
    - Rejected: queue it for the re-plan checkpoint; replace taste with value; research only, then pick.
21. **Every source is approved** *(Locked, founder, 2026-10-03: "based on anything from the web and any sources (approved to all)")*. This extends ruling 5. Ruling 11 still binds: restricted-licence data is eval-only for anything that ships. The session still makes no production reads and creates no accounts. Key registration and terms acceptance remain the founder's keystrokes. Open edge: whether "all" reaches sources whose terms forbid scraping or machine learning (Vivino's §6). The session treats that as not approved, and will ask with specifics if such a source proves decisive. Mudavym's `master_wine_library` lives only in production, so using it needs either an export or a read the founder authorises.
22. **M1's still-sweetness label (F1) is `wfc_eu_term_still_v2`** *(decided under delegation, 2026-10-03)*. The founder: *"you decide, you have only objective, to thrive for our best results use any info as any given circumstance"*.
    - Construct: the Reg. (EU) 2019/33 Annex III Part B term of a still wine (white, red or rosé; dessert and fortified out), scored as dry, medium dry, or sweet+ (medium sweet and sweet merged).
    - Label: the classes the law allows for the stated integer sugar, assuming nearest rounding and total acidity ≥ 3.5 g/l. That is ≤5 {D}, 6–9 {D, MD}, 10–13 {MD}, 14–18 {MD, S+} and ≥19 {S+}. A one-class set is the label. In a two-class set, Alko's band decides if it lies inside the set. Otherwise the row is excluded, and it is counted and reported.
    - Baseline: B*_F1 gains L-title, a title-term regex frozen on dev. Two descriptives carry no badge: strict v1, for continuity, and a sugar-identified-only Δ that drops every Alko call. The memorisation probe also asks for Alko's own sweetness word.
    - Why: the law fixes the term only given sugar *and* acidity, and WFC has no acidity, so the truth is a set. Strict v1 falls outside the legal set on 12 of 189 dev still rows and contradicts "Trocken" on 3 titles, so L1 was learning label noise. Alko's band lies inside the set on 101 of 104 white and rosé rows, and it decides only 15 dev window rows.
    - Power, pre-registered: the minimum detectable gain is 0.074–0.194 (one-sided α 0.0125, 80% power). A NO-GO on F1 is the honest price of the right construct.
    - Declared: the label was chosen after the M0 dev validation and dev-only power simulations, with no P8 output seen. The v2 card inherits the post-design-peek flag (`results/TEST_LOG.jsonl` line 3). No F1 label or baseline may change once any P8 output exists, the 20-wine pilot included.
    - Rejected:
      - strict v1 as primary, which scores legal answers as wrong;
      - Alko's band on white and rosé only, which drops 85 dev reds (minimum detectable gain 0.133–0.266);
      - set-valued scoring, where a constant beats 1/3;
      - the driest legal reading, which overwrites Alko's 4 medium-dry calls;
      - a binary split, or a g/l regression, which would change what P8 emits;
      - sugar-identified only as primary (kept as the robustness descriptive);
      - exact Part B from Alko's price-list acidity. That needs a download and a terms check, so it is a separate fork, researched from 2026-10-03. [2026-10-03: answered by ruling 23. It runs as a second arm, never as the primary.]
    - Unverified: how Alko assigns its band; WFC's rounding (truncation would move 5 and 13 g/l into two-class sets); whether the EU floor binds non-EU wines; whether sugar and band come from one vintage.
    - Evidence: `research/flavor-lab/docs/evidence/design/F1-LABEL-DECISION.md` (judge of workflow `wf_e5cae580-f60`).
23. **F1 runs with and without Alko's acidity** *(Locked, founder, 2026-10-03: "use with it and without it"; arm design decided under ruling 22's delegation)*.
    - Source: Alko's price list, from two Wayback copies (2021-12-19 and 2022-10-01).
      - Downloaded at the founder's word ("Both copies") into the gitignored `data/raw/alko_pricelist_wayback/`, and sha-pinned.
      - Card `alko_pricelist_wayback_v1`: `no_grant`, eval-only.
      - alko.fi is not fetched again, because its robots.txt disallows ClaudeBot.
      - WFC stays eval-only under Alko's terms, unchanged. The founder: *"keep going no chnage"*.
    - Without it: v2, unchanged (ruling 22). It stays the primary F1 test.
    - With it: v2 with one override. The override applies where a price-list row:
      - matches the product number and vintage;
      - states acidity;
      - states WFC's sugar (a blank means "<1 g/l", so it matches WFC's 0 or 1);
      - and Part B gives one scored class over the rounding interval (sugar ±0.5 g/l, acidity ±0.05, nearest rounding assumed as in v2).

      Then that class is the label. Otherwise the row keeps v2. A stated 9 g/l is therefore never certainly dry.
    - Testing is a fixed sequence. "With it" is tested at ruling 22's α only if "without it" passes, so the family's error stays at ruling 22's α. The same B*_F1 rule is refit on the arm's own dev labels.
    - Baseline (`research/flavor-lab/results/m0/baselines_dev_alko_with.v1.json`): B*_F1 under C-menu is 0.420 [0.278, 0.558] on 181 dev rows, against v2's 0.465 [0.337, 0.565] on 176. The arm has 3 more medium-dry rows (two reds that v2 excluded, one white moved from dry), and balanced accuracy weights that 17-row class as heavily as the 155-row one, so a few rows move it. Given v2's labels, the same code reproduces v2's file exactly (tested).
    - Dev measurement (`research/flavor-lab/results/m0/alko_acidity_check.v1.json`), over 189 dev still rows:
      - 125 match on number and vintage, all with acidity. Of these, 122 give one class and 85 also state WFC's sugar.
      - The arm labels 181 rows against v2's 176. One label changes: a white at 9 g/l with TA 6.4 goes from Alko's "dry" to medium dry. Five reds that v2 excluded are added: 3 dry, 2 medium dry.
      - Alko's own band lies inside its own Part B set on 11 of 13 window rows.
      - Dropping the sugar check, the arm agrees with v2 on 110 of 114 rows.
    - Why: the arm tests whether ruling 22's set-valued construct costs anything, using the one source that has acidity. The two arms differ on 6 of 181 dev rows, so the arm is a robustness check, not a new construct.
    - Rejected:
      - "with it" as primary: its coverage rests on 2021–22 snapshots, and later vintages cannot match;
      - the price list's pair whatever the sugar: on 40 of 125 matches the sugar differs from WFC's, which means another analysis or lot;
      - the point value of Part B: it claims an exactness that integer sugar does not carry, and it would flip one more dev row (white, 9 g/l, TA 6.8);
      - both arms at α/2: this halves power for an arm that differs on 3% of rows;
      - matches on number alone: acidity changes with the vintage;
      - zero-filling a blank sugar: forbidden by `test_no_zero_fill`. The blank is read as Alko's stated interval.
    - Unverified:
      - that `Hapot g/l` is total acidity as tartaric [inferred];
      - whether the published number is the supplier's or ACL's;
      - that the price list rounds to the nearest whole number;
      - the power of the arm, which was not re-simulated (it differs from v2 on 6 dev rows).
    - Evidence:
      - `research/flavor-lab/docs/evidence/design/ALKO-MEASUREMENT.md`;
      - `flavorlab/alko_pricelist.py`;
      - `tests/test_alko_pricelist.py` (42 tests);
      - `tests/mutate_alko.py` (21 of 21 mutations RED).
24. **Value-track answers, round 9** *(Locked, founder, 2026-10-03, except the weather route, which was delegated)*.
    - Downloads: the value workflows saved about 2 GB to the session scratchpad without a per-file yes. That includes one alko.fi page fetched despite the robots.txt block. The founder: *"keep everything I allow use everyhting, my responsibility"*.
      - All of it may be used.
      - None of it is committed.
      - Each file gets a card before any result cites it.
      - New downloads still need a per-file yes. alko.fi is still not fetched.
    - Weather route (delegated: *"choose whichever is the best, or all?"*): **both**.
      - ERA5 is the gridded source, read anonymously from Google's public ARCO-ERA5 Zarr copy. That adds pinned `xarray`, `zarr` and `gcsfs` to the lab only. [Bracketed 2026-10-03: superseded by ruling 26. The store holds one global hour per chunk (`2m_temperature` chunks `[1, 721, 1440]`), so a point time series reads whole fields, about a terabyte for P0-1 alone.]
      - GHCN-Daily stations, already in hand, serve as the station check on ERA5 in P0-1 and P0-3.
      - Rejected: the Copernicus CDS account, because it needs the founder's sign-up and terms keystrokes for the same reanalysis; stations alone, because they are too sparse in many wine regions. [Bracketed 2026-10-03: the founder chose the CDS in ruling 26.]
      - Unverified: the data licence of the ARCO copy (the repository states only the code's Apache-2.0); the store's date range (the repository says it updates monthly with a 3-month delay). [Bracketed 2026-10-03, checked: Copernicus data has been CC BY 4.0 since 2025-07-02; the store's `.zattrs` give 1940-01-01 to 2026-06-30, ERA5T to 2026-09-27.]
    - Price prior (VALUE-PROGRAM F2): **(a)**. A cross-venue price curve is the "market average" that ADR 0193 rejects, so the reprice audit uses only the house's own cost and menu price.
    - Test family (F4): **(a)**. The value track's Tier 1 forms one BH family at q = 0.10, and M1 keeps its own Holm families.
    - Still open in VALUE-PROGRAM §7: F1 (thresholds), F3, F5–F7 and F9–F11. They are asked after the repaired hypotheses are attacked again. [Bracketed 2026-10-03: they were asked before that attack, in round 10, and are answered in ruling 25. F5 is still open. The attack itself was approved in the same round and runs before any pre-registration is committed.]

25. **Value-track answers, round 10** *(Locked, founder, 2026-10-03, except the F1 bars, which were delegated)*.
    - F1 bars (delegated: *"you set both bars, and become a researcher, scientist deeg dive"*): the lab sets the minimum effects for TRUST-SWEET (P1-1) and VINT-SUB (P1-2) by research. That means simulated power on the real row counts plus the cost of a wrong call at each decision. Each bar goes into its pre-registration with its derivation, before any outcome is read. Until then, the working 25% proposal for P1-1 binds nothing.
    - Re-attack: approved (*"Yes, run the workflow"*). The six repaired entries (P0-1..3, P1-1..3) are attacked a second time by a multi-agent workflow before any of their pre-registrations is committed. Its output amends VALUE-PROGRAM.md §3–4.
    - F6, X-Wines: **yes, eval-only**. It may serve as the lab's internal test label for P1-2. Nothing trained on it ships, and a shipped vintage prior needs a licensable label. ADR 0163's "as sourced" rejection still governs product use. The 1.05 GB file still needs a per-file yes before it is fetched.
    - F9, Daux et al. 2012: **ratified as open with citation, eval-only**. P0-2 may run. Every result that uses it cites DOI 10.25921/2xg2-mt70.
    - F7, the menu corpus: **eval-only for now**. The lab may measure on it but trains nothing that ships. The product-wide licence ruling is a later, separate ADR, because it is retroactive for production.
    - F3, a Pennsylvania, Texas or Norwegian house: **not known yet**. H09 and H05 stay parked and H10 stays killed. Re-ask when a second real house is onboarded.
    - F10, Wine Enthusiast: **do not ask**. The points stay blocked.
    - F11, export v2: **after v1's preflight**. The lab writes v2 once v1's preflight shows what is really there, with the same read-only, person-column guard. The founder runs it.
    - Still open: F5 (retire-to-write for VALUE-PROGRAM.md). [Bracketed 2026-10-03: answered in ruling 26.]

26. **Weather source, a disclosed API use and F5, round 11** *(Locked, founder, 2026-10-03)*.
    - Disclosure: value workflow `wf_4311ba35-7aa` called Open-Meteo's hosted archive API (`archive-api.open-meteo.com`), whose free tier is for non-commercial use only.
      - Four of its agents attempted 21 requests: 10 one-off probes and 11 from one agent's scripts. Some were refused by the API's per-minute limit.
      - They pulled daily ERA5 for Bordeaux and Burgundy cells, 1939–1980. Their numbers are P0-1's "observed gate outcomes" in VALUE-PROGRAM.md.
      - The workflow's own source note said never to use the hosted API. The question put the count at "about 15–20"; the 21 here is counted from the agent transcripts.
    - Founder: *"Keep, my responsibility"*. The numbers stay as labelled context, with their source and terms. They are not a gate result: P0-1's bars were set after its outcomes were seen. So P0-1 is pre-registered again with fresh bars, and its weather is read again from the CDS.
    - Weather route: **the Copernicus CDS** (the founder's pick, over the recommended Open-Meteo S3 copy). It supersedes ruling 24's ARCO route.
      - Product: *ERA5 hourly time-series data on single levels from 1940 to present* (`reanalysis-era5-single-levels-timeseries`, published 2025-03-18).
        - It serves point series at 0.25°, from the nearest grid point, as netCDF or CSV.
        - It includes 2 m temperature, total precipitation and 2 m dewpoint.
        - The CDS calls it experimental and "not recommended for use operational systems". The lab is not an operational system.
        - The full `reanalysis-era5-single-levels` entry is the fallback.
      - Licence: CC BY 4.0. Every result that uses it cites Copernicus.
      - The founder's keystrokes: creating the CDS account, accepting the dataset's licence on its page, and writing their own access token to `~/.cdsapirc`. The lab never sees, types or stores the token. [Bracketed 2026-10-03: the founder pasted their token into the chat (*"don't worry about the key exposure for this only"*), so the lab has now seen it. The lab still does not write or store it: the safety rules forbid entering API keys, whatever the user authorises. The founder writes the file with a hidden-input command, and may regenerate the token on their CDS profile page.]
      - Owed before the first read: a per-file yes for the `cdsapi` client (pinned, lab-only), and the size of each request. [Bracketed 2026-10-03: the founder made the account, accepted the licence, wrote `~/.cdsapirc` and installed the pinned client themselves. The lab checked that the file exists with mode 600, and did not read it. Still owed: the size of each request.]
      - GHCN-Daily stays as the station check.
      - Not checked: the ERA5-Land time-series entry (0.1°) and its variables.
      - Rejected:
        - Open-Meteo's S3 copy: CC BY 4.0 and anonymous, but it needs a GPL-2.0 reader, and the founder chose the canonical source.
        - ARCO: reads at terabyte scale.
    - F5: **retire nothing**. VALUE-PROGRAM.md stands as an exemption from retire-to-write, because ruling 20 mandated the value track.

27. **Second attack, cellar band, P0-1's read and the value track's next step, round 12** *(Locked, founder, 2026-10-03, except the known-answer window, which falls under ruling 25's delegation)*.
    - The second attack (`wf_07030aa8-e27`) ran under ruling 25. Its judged result is VALUE-PROGRAM.md §8:
      - P0-1 survives with repair.
      - P0-2 and P1-3 are killed.
      - P0-3, P1-1 and P1-2 are parked.
      - Tier 1 has no live member.
      - It is applied as inline brackets plus §8, so no line was deleted.
    - Cellar band: **ADR 0163 Q8 binds** (*"Q8 binds: hide it"*).
      - The staff bottle page hides the legacy LLM-recalled sweetness band until P8 re-derives it (`apps/web/src/pages/cellar/next/BottleLeaf.tsx:171` on `origin/main` ba9704b59). ADR 0160's "show, labelled honestly" does not keep it.
      - The sentence "These notes are recorded facts about this bottle" (`cellar-format.ts:102`) is false for LLM-filled fields, so it changes too.
      - Both are product changes on their own branch. The lab does not change product code.
      - Q8 covers the legacy profiles as a whole. Whether body, acidity and tannin on the same page come from those cells is for the product session to check, and to put to the founder.
      - P1-1 stays parked.
    - P0-1's read: **the known-answer part now** (*"Known-answer part now"*).
      - Order:
        1. Build and test the known-answer runner.
        2. Log the earlier looks in `results/TEST_LOG.jsonl`.
        3. Commit the v2 pre-registration (a fresh yes).
        4. Plan the CDS request and give its size (a yes).
        5. Get a per-file yes for the GHCN station file, which the lab does not hold.
        6. Run.
      - The blind part (BG) stays sealed until an entry that uses it comes back.
      - Decided under delegation: the known-answer part reads ERA5 only for the vintages already pulled (1952–1980), so BG-1's Mérignac window (1981–2006) stays unseen. The judge's KA-3 line "1981-89 against the table" is dropped for that reason.
    - Value track: **both in parallel** (*"Both in parallel"*).
      - The founder runs `sql/export_prod_v1.py --preflight`.
      - The lab runs a new find, attack and judge round. It covers decisions the product makes today and targets that are not taste, weather included.
      - Survivors take their labels from the export. Nothing is pre-registered before its label's counts are known.

28. **Value round 2's forks, round 13** *(Locked, founder, 2026-10-03)*.
    - Value round 2 (`wf_b05487f5-a2a`: four maps, four generators, a merge, an adversary per candidate and a judge; 21 agents) ran under ruling 27. Its judged result is VALUE-PROGRAM.md §9:
      - no Tier 1 member;
      - H22 COUNT-RANK is parked;
      - ten candidates are killed and four were dropped at merge.
      - Its ids run H17 to H27, one above the workflow's own, because round one already used H16.
    - F12, which houses are real: **attest by id** (*"Attest by id"*).
      - When the founder reports `preflight.txt` done, they mark each restaurant id as real, sim or fixture. The lab records that list here as an amendment. The list is ruling 16's first input.
      - Count gates read only ids attested real. Until the list exists, every count gate in §9 stays unread.
      - The list settles the conflict between ADR 0126:592-595, ADR 0163:296-304 and ADR 0135:44. None of the three is superseded.
    - F13, the soft-day card: **informational** (*"Informational"*).
      - The card states a past day's gap, such as "<weekday> ran N% under your usual <weekday>". It drops urgency "now" and keeps the levers as optional suggestions.
      - The category filter and the house-local day are fixed with it.
      - It is a product change on its own branch. The lab changes no product code.
    - F14, buy wording: **buy advice allowed** (*"Buy advice allowed"*).
      - The producer's "A good time to buy, on price alone." stands (`apps/api-gateway/src/notifications/producers/market-price.producer.ts:384` on origin/main 8c673db4b).
      - What changes is the box's comment that it "never does … offer to buy" (`apps/web/src/pages/notifications/next/MarketPricePanel.tsx:4-7`). It is a code comment, not an ADR [C: git grep on origin/main's `.planning/decisions`].
      - The founder chose this against the lab's recommendation. The question stated that no test supports buy advice today.
      - H24 BUY-NOW-REVERT stays killed. There is still no label, and its primary test passed under pure noise (§9.3). This ruling is a product-scope call and licenses no lab claim.

29. **Routes to taste prediction, round 14** *(Locked, founder, 2026-10-05)*.
    - The founder asked to brainstorm before choosing a route. Their land-and-weather idea was "just an example", and no route is chosen yet.
    - Scope: research **all 15 routes** brainstormed in chat. They are grape and region rules, a model's memory, label reading, land and weather, vintage reports, winery tech sheets, winemaking choices, lab chemistry, state-shop taste scales, critics' notes, staff tastings, wine-list neighbours, guest behaviour, aroma compounds, and the same method for beer and spirits.
    - Basis: **measured data over opinion**. Vivino and critics' or shops' tasting notes may be studied, but the research is not to be based on that user data. The founder named these as important: vintage weather, winery tech sheets, winemaking choices, lab chemistry and published datasets.
    - Added by the founder:
      - sommelier-built restaurant menus, to learn how wines are combined and described;
      - videos in which a person explains a set of wines, to understand the method;
      - beer and spirits alongside wine.
    - Verification: a heavy guardrail harness, with "a chain of verifications" on every claim, modelled on how Lean checks proofs ("a proof maker").
      - Lean checks deduction, not measurement, so the lab's reading is: every claim is machine-checkable against its source and its pre-registration, in the way `tests/test_value_ledger.py` re-reads VALUE-PROGRAM.md. How far this goes is for the research to propose.
    - Open edge, for the research to surface: the taste the lab predicts (perceived body, tannin and sweetness) is itself a panel judgment. Measured chemistry such as acidity in g/L is objective, but most taste answer keys are expert panels, not instruments.
    - Nothing is downloaded under this ruling. Every fetch still needs a per-file yes (ruling 24), and licences are checked before use.
    - Research run `wf_fb2eb501-b1e` (6 finders, 6 adversaries, a harness design, a judge; 14 agents). Its raw outputs are in `research/flavor-lab/docs/evidence/routes/`, with the judged result in `judge.md`. No route is strong: none has shown that it beats grape and region rules on menu inputs. The only answer key both measured and independent is lab sugar and acidity, which is eval-only, and no open key covers Turkish wines. Its forks are unasked as of this line. Its figures are the agents' readings through WebFetch summaries, not verified by the lab.

30. **The routes research's forks, round 15** *(Locked, founder, 2026-10-05)*.
    - First step: **the harness, then EXP-S1** (*"Harness, then EXP-S1"*).
      - Run records gain a code commit and input hashes, and the pre-registration gains a machine-readable block (harness Phases B and C in `docs/evidence/routes/harness.md`).
      - No test split opens before those exist.
      - EXP-S1 then asks whether grape and region predict stated sugar (Spearman on log1p g/L) better than wine type alone, on the frozen `wfc_producer_v1` test split under C-menu. It needs its own pre-registration yes.
    - A measuring kit: **plan a pilot** (*"Yes, plan a pilot"*).
      - The kit is a pH meter, acid titration and a sugar refractometer, used on opened bottles in one real house.
      - The plan comes first, covering cost, procedure and consent. The pilot waits on ruling 28's attested-real list. It measures chemistry, not perceived taste.
    - State-shop scales: **read Vinmonopolet's terms and ask LCBO** (*"Read Vinmonopolet terms + ask LCBO"*).
      - The lab reads Vinmonopolet's terms. Registering is a separate yes.
      - The lab drafts an LCBO data request. Sending it is the founder's act.
      - Systembolaget and SAQ are not pursued.
    - The 15 PDFs (about 13 MB) that WebFetch auto-saved on 2026-10-05: **kept at the founder's responsibility** (*"Keep, my responsibility"*), as ruling 24 did with the earlier downloads. They are disclosed here, and each needs a dataset card before a result cites it.
    - Not asked yet: the staff tasting slider, supplier tech-sheet grants, calculated e-label values, the Turkish-wine scope, non-commercial sources, the other per-file downloads, and the harness's five sub-forks (judge.md §4, items 4-9).

Deferred, not asked: OD-164's "equal quality" definition waits until M3 reaches substitution.

## Decision

The lab lives at `research/flavor-lab/` on branch `ws/wine-inventory-6051ef`. One session runs it for now. It scopes wine, then drinks, then food, and publishes to a private Artifact until the founder points `research.mudavym.com` at it. **Every dataset carries a card**, and the lab enforces it in code (`flavorlab/provenance.py`):

- **Origin** is `real`, `derived` or `synthetic`. A generator must fit the origin, so `llm` can never produce `real`. A simulator dataset must record its seed.
- **No laundering.** Anything built from a synthetic parent stays synthetic. `check_registry()` fails on a `derived` or `real` card with a synthetic parent.
- **Licence class** is one of `open`, `share_alike`, `non_commercial`, `no_grant`, `unknown`, `internal`. Every source is allowed in the lab. A model trained on a `non_commercial` source carries that class forward and cannot ship into the product without a new decision.
- **Mudavym's own profiles are weak labels.** They are features or pretraining signal, never an evaluation target.

Round 3 adds the program: ground-truth-first, M1 as in ruling 10, nothing past M1 scheduled until a re-plan checkpoint, and every display still gated by ADR 0163's human checks. Lab metrics are evidence and never a display licence. Round 4 (2026-10-03) adds the value track beside M1 (ruling 20), whose labels are market facts and other people's tastings, not Mudavym's guesses.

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
| 2026-10-03 | Research workflows (ruling 17: four angles, three lenses, judge; then a fresh recheck) | Ruling 17 decided blank under delegation; PROP-003 reduced to one basis per dim |
| 2026-10-03 | Founder (AskUserQuestion, rounds 5–6) | Ruling 19 given; ruling 18 delegated, then decided ABV ÷ 100; rulings 20–21 given |
| 2026-10-03 | Session 6051ef | Ruling 7 bracketed in place; rulings 17–21 written |
| 2026-10-03 | Fresh recheck of the 1.1.0 build (`ABSENT-DIMS-RECHECK.md`) | Rulings 17–19 bracketed in place for wording; no outcome changed |
| 2026-10-03 | Founder (AskUserQuestion, round 7) | F1 label delegated; ruling 22 decided `wfc_eu_term_still_v2` |
| 2026-10-03 | Founder (AskUserQuestion, round 8) | Alko price list: "use with it and without it", "keep going no chnage", both copies downloaded; ruling 23 written |
| 2026-10-03 | Founder (AskUserQuestion, round 9) | Downloads kept at the founder's responsibility; weather delegated, F2 (a), F4 (a); ruling 24 written |
| 2026-10-03 | Founder (AskUserQuestion, round 10) | F1 bars delegated; re-attack workflow approved; F6 yes eval-only, F9 ratified, F7 eval-only, F3 not known, F10 do not ask, F11 after v1 preflight; ruling 25 written |
| 2026-10-03 | Founder (AskUserQuestion, round 11) | Hosted Open-Meteo API use disclosed, kept as labelled context; weather from the Copernicus CDS; F5 retire nothing; ruling 26 written |
| 2026-10-03 | Second attack `wf_07030aa8-e27` (a finder and an adversary per entry, bar research, a judge) | VALUE-PROGRAM.md §8: P0-1 repaired; P0-2 and P1-3 killed; P0-3, P1-1 and P1-2 parked |
| 2026-10-03 | Founder (AskUserQuestion, round 12) | Q8 binds for the cellar band; P0-1's known-answer part now; preflight and a new round in parallel; ruling 27 written |
| 2026-10-03 | Value round 2 `wf_b05487f5-a2a` (four maps, four generators, a merge, eleven adversaries, a judge) | VALUE-PROGRAM.md §9: null for alpha; H22 COUNT-RANK parked; ten killed; four dropped at merge |
| 2026-10-03 | Founder (AskUserQuestion, round 13) | F12 attest by id; F13 informational; F14 buy advice allowed, against the recommendation; ruling 28 written |
| 2026-10-05 | Founder (AskUserQuestion, round 14) | Brainstorm before choosing; research all 15 taste routes; measured data over opinion; Lean-style verification chain; menus, videos, beer and spirits added; ruling 29 written |
| 2026-10-05 | Routes research `wf_fb2eb501-b1e` (14 agents) | docs/evidence/routes/judge.md: no route strong; measured key is lab sugar and acidity, eval-only; no open key for Turkish wines |
| 2026-10-05 | Founder (AskUserQuestion, round 15) | Harness then EXP-S1; kit pilot planned; read Vinmonopolet terms and draft LCBO request; 15 auto-saved PDFs kept; ruling 30 written |
