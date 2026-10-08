## 9. Value round 2 (2026-10-03)

Ruling 27 ran the value track's next step: a new find, attack and judge round. It covers "decisions the product makes today and targets that are not taste, weather included" (`0263-*.md:197`) [R].

- Four maps (decisions, labels, sources, literature) fed eleven candidates, H16 to H26.
- One adversary attacked each candidate.
- Four more candidates were dropped at merge (§9.4).

How the judge checked the record:
- Each decisive file:line was re-opened on origin/main 8c673db4b.
- The arithmetic was re-run in `round2/judge_arith.py` and `round2/h21_judge_bar.py` [C; synthetic only].
- No real data was read. No signal was related to any label.

### 9.0 Result: null for alpha

- **Tier 1:** no member. The BH family is empty (m = 0), so q = 0.10 binds nothing this round.
- **Tier 2:** one new entry, H21 COUNT-RANK.
- **Killed:** ten entries, H16 to H20 and H22 to H26. The judge upheld every adversary verdict. Two adversary objections are downgraded (§9.7).
- **Tier 0:** unchanged. P0-1 is the only gate (§8.1).
- **Why nothing survives.** Three reasons recur.
  - **No real house holds the label.** "No real house stocks a wine" (`LAB-PROGRAM.md:60`) [R]. Production counts stay unknown until the founder runs the preflight (`0263-*.md:196`) [R].
  - **The decision already ships, or a Locked ADR owns the method.** A model would only re-derive a closed rule. This applies to H17, H19, H20, H22 and H25.
  - **The value of information is below the cost of acting at a median house.** This applies to H16, H18, H23, H24, H25 and H26, and to H21's parking.
- A null round is a valid result (A11). Nothing was run, so nothing is inconclusive.

### 9.1 Tier 1: decision-bearing (inside the BH family)

None. No candidate has all three of these at once: a consumer, a label in hand and a decision-sized value.

### 9.2 Tier 2: parked

#### H21 · COUNT-RANK: an empirical-Bayes count list against the flat 21-day rule [PARKED (round 2)]

**Decision.** Which items staff count next.
- /inventory flags an item that was never counted, or was last counted more than 21 days ago (`apps/web/src/pages/inventory/command/bits.tsx:36`, `:46`) [R].
- The recon flag steers counts too (`bits.tsx:44`) [R]. The finder missed it.

**Defects that held** (adversary H21-D1 to D8; D9 and D10 are minor)
- **The label is not in hand.**
  - stock_counts arrived in 0209c23a9 on 2026-09-02 [C: git log origin/main -- supabase/migrations/20260902190000_a_count_is_a_record.sql].
  - A 26-week gate cannot pass before 2027-03-03 [C: judge_arith.py].
  - Export v1 does not export the table (`research/flavor-lab/sql/export_prod_v1.py:39-50`), and its preflight cannot count it (`:52-58`) [R].
- **Stockout dollars are never observed.** No table records a stockout or a lost sale [C, adversary: git grep]. Only ranking skill can be identified.
- **The value is small at a median house.** With a 50/50 prior on concentration, EVPI is about $6-12 per house-month at w = 0.2. At a house with no stock it is $0 [C, adversary: h21_adversary_sim.py; synthetic].
- **Where the gain is large, the cause is unmapped POS lines, not loss.**
  - An unmapped line's sales "will queue in pos_unresolved_lines until a human sets a volume" (`supabase/migrations/20260825120000_pos_sale_volume_contract.sql:84-86`) [R].
  - An unmapped-first rule takes 83-85% of the EB saving [C, adversary: h21_adversary_sim_b_out.txt; synthetic].
- **The shape-≥-1 precheck misfires.** With late-landing sales, it kills a true shape-0.5 signal 97% of the time [C, adversary: h21_precheck_power_sim_out.txt; synthetic].
- **A triggered count cannot be told from a scheduled one.** `source` is NOT NULL with two values, and `reason` is nullable free text (`20260902190000_a_count_is_a_record.sql:95-96`) [R].
- **Two label hazards.**
  - Live and shadow counts "must not collapse into one another" (`:67-69`) [R].
  - restaurant_inventory columns are export-time snapshots (`supabase/migrations/20260805000000_baseline_from_production.sql:3259-3320`) [R, adversary].
- **There may be nothing to rank, and nothing to watch.** A full weekly stock-take leaves nothing to rank. No count-list exposure event exists (D8) [R, adversary].

**Ruling: park, not kill.**
- The question is real, and its label will exist.
- The identifiable metric has power. Ranking skill reaches power 0.84-0.98 at K = 50 with 13 + 13 weeks, where loss is concentrated (shape 0.5 or less) [C, adversary: h21_precheck_power_sim2_out.txt; synthetic].
- It is not decision-sized today.

**Revival condition.** All five must hold. Each is read from the founder-run v2 preflight; the lab never reads production.
1. **Counts in hand.** A real house has at least 300 live stock_counts rows over at least 26 weeks, with at least 40 items in one unit family counted at least 4 times each.
   - "Real" means real under ruling 16, attested by id (fork R2-a).
   - This cannot hold before 2027-03-03 [C].
2. **There is a choice to make.** On at least 50% of count-days, the house counts less than half its active items.
3. **The gap is loss, not unrecorded sales.**
   - Unresolved POS lines on the counted items are under 5% of their sales.
   - At least 70% of counts can be classified as scheduled.
4. **The decision is worth making.** EVPI clears the bar below. It is computed from dev means with the pre-registered simulator.
5. **The founder has ruled on an OD.** The OD asks whether the count-due surface may carry a ranked list, and whether a count-list exposure event may be added.
   - The R4 /inventory lane is paused, so this is a founder ruling, not lab work.
   - No fork opens now.

If condition 4 fails at every real house once conditions 1-3 hold, H21 is killed, not parked again.

**Bar: cost of a wrong call, derived before any outcome is seen**
- **A wrong ship has two costs.**
  - When loss is not concentrated, the ranked list does worse than the free order. In the synthetic it loses $4-79 per house-month at w = 1, which is up to $16 at w = 0.2 [C: h21_judge_bar_out.txt; finder ordering_sims3_out.txt].
  - It also carries a one-off product cost B: an OD, a build on the paused lane, a gate review and an exposure event. B is UNVERIFIED. The sketch assumes B = $1,200 over H = 24 house-months at one real house, so B/H = $50 per house-month.
- **The bar is the larger of the two costs:** $50 per house-month at w = 0.2, which is $250 at w = 1.
- **In decision units**, the bar is m = (B/H) / (w · n_c · v_b). It counts extra bottles of book error found per count, over the best free baseline.
  - n_c = 69.3 counts a month (K = 50, with a budget of K/3 a week) [C: h21_judge_bar_out.txt].
  - v_b = $14.3-25.1 of stockout margin saved per extra bottle found [C: h21_judge_bar_out.txt; synthetic, p_d = 0.7].
  - So m = 0.14-0.25 bottles per count [C: judge_arith_out.txt].
  - In the synthetic, only the cell with shape 0.2 and mean loss 0.40 clears it (+0.258). The cell with shape 0.5 and mean loss 0.15 gives +0.031.
- **At revival, three inputs are recomputed:**
  - H, from the attested real-house count (more real houses lower B/H);
  - n_c, from the house's own count rate;
  - v_b, from the pre-registered simulator at the house's own margin.
- The bar is committed with its derivation before any test read.

```
PREREG COUNT-RANK v0 (sketch)  | sha: <commit before run>
STATUS     : NOT COMMITTABLE UNTIL THE PREFLIGHT COUNTS ARE IN (v2 preflight; v1 cannot count stock_counts, export_prod_v1.py:52-58)
role       : Tier 2 now | on revival Tier 1, inside BH q=0.10, Holm 0.05 over {vs A2, vs A3} | licence = the house's own records (ruling 20), ship-eligible only at an attested real house; sim houses eval-only (A12)
decision   : may /inventory's count-due surface rank items instead of the flat 21-day rule (bits.tsx:36, :46; recon flag :44) | routed as an OD; the lab changes no product code
label      : per item x test week, margin-weighted |variance_qty| of counts with stock_state='live' (a_count_is_a_record.sql:69, :89) | one unit family (bottle) | drop counts within 48 h of a pos_unresolved_lines resolution, or with unresolved lines in the interval | drop counts whose reason marks a trigger; unclassifiable share reported first | embargo count intervals that straddle the split
baseline   : A2 = best on dev of {shipped oldest-first 21-day order; age x margin; last-variance persistence; unresolved-POS-lines-first} | A3 = the same EB model with no covariates
signal     : Gamma-Poisson EB loss rate per item x age x margin | covariates as of each ranking date from inventory_transactions + pos_checks | restaurant_inventory snapshot columns never used
metric     : share of test total |variance| captured by the dev-ranked top K/3, minus the A2 top K/3's share, stated as extra bottles of book error found per count | stockout $ is a simulator secondary, never decisive
bar        : m = (B/H)/(w*n_c*v_b) | B $1,200 (assumed, UNVERIFIED), H 24 house-months, w 0.2, n_c 69.3, v_b $14.3-25.1 (synthetic) -> m 0.14-0.25 bottles/count | recomputed from attested H, the house's n_c and simulator v_b; committed with derivation before any test read
count gate : attested real house (ruling 16) | >=300 live rows over >=26 weeks (not before 2027-03-03) | >=40 items in one unit family with >=4 counts | >=50% of count-days cover <50% of active items | unresolved POS lines <5% of counted items' sales | >=70% of counts classifiable as scheduled | K<40 -> inconclusive only
precheck   : dev only | residual loss-rate dispersion per unit sold, after the lag filter | pass = residual Gamma shape <1 at simulated false-pass <=0.10 at the house's K | cannot reach that error rate -> inconclusive, never kill (A8)
split      : real time holdout | dev = first >=13 weeks of attested live counts | test = the next >=13 weeks, exported sealed (sha256 in TEST_LOG.jsonl) and opened once after the SHA (A10) | if the export cannot seal it, test = the 13 weeks after the SHA
inference  : item bootstrap for the share statistic + house-week block bootstrap (A7) | one-sided 95% | size calibrated on a planted null at the house's K before the test opens (A6)
power      : simulated at the house's K, n_c and dev mean |variance| before the SHA | <0.80 -> inconclusive only (A8)
controls   : item identities permuted dev->test | planted lag-only world at the house's K (pass rate must be <=0.05) | dev shadow-count variance as the ranker (placebo) | each must fail (A9)
halt       : any control passes -> halt and report | condition 4 fails at every real house once 1-3 hold -> kill | no count-list exposure event -> a pass licenses an OD only
scope      : one house at a time (ADR 0048:196-198, tenant-local) | a pass licenses an OD for a ranked list plus an exposure event; never a UI change, never a display licence (0263-*.md:211)
```

### 9.3 Killed

None of these has a revival. A successor is a new hypothesis, written after its own trigger.

#### H16 · SOFTDAY-TONIGHT: killed
- **The value trap holds** (K1).
  - A brief costs c = $7.50 per fire. It pays only when tonight's shortfall exceeds c/(θ·m), which is $35.7 at θ = 0.3 [C: judge_arith_out.txt].
  - At 7 checks a day, check noise leaves a day-signal share of 0.18 [C].
  - Even at persistence 0.9, the visible shortfall is $28.1, below break-even [C, adversary: h16_adv_voi.py; synthetic].
  - EVPI is $0.00 per fire at 7 and 20 checks a day. It reaches about $40 per house-month only at 40 checks a day [C, adversary].
- **ADR 0111 slice 9 owns the covers forecast** (K2).
  - The method is Holt-Winters plus a ridge residual, withheld below 90/180 days and shown only if it beats seasonalNaive on RMSSE (`.planning/decisions/0111-the-calendar-is-the-houses-day-book.md:285-304`) [R].
  - Slice 9 is "time-gated not effort-gated" (`:505`) [R].
- **Pooling is blocked.** "Default until answered: tenant-local only" (`.planning/decisions/0048-domain-quant-under-research-math.md:198`, Locked) [R].
- **The day is a UTC date**, not the house's (`apps/api-gateway/src/analytics/insights/insight-generator.service.ts:1060-1063`) [R].
- The card's "Tonight" and "now" are a product question (fork R2-b).

#### H17 · ALERT-NULL: killed as a lab entry
- **The null fire rates are closed form.**
  - The soft-day card fires on 0.32-0.50 of ordinary days under pure noise, at day SD 0.15-0.40 and k = 4-12 same-weekday days [C: judge_arith_out.txt]. That matches the adversary's 0.320 and 0.490.
  - The plowhorse and puzzle quadrants fire on 0.757 of 8-item menus and 0.960 of 12-item menus under independent ranks [C: judge_arith_out.txt].
- **There is no lab consumer.** "Lab metrics are evidence and never a display licence" (`0263-*.md:211`) [R]. Synthetic instruments serve I-1 and I-2 only (`LAB-PROGRAM.md:170`) [R].
- Its findings become product defects (§9.5).

#### H18 · WX-COVERS-ASISSUED: killed
- **No staffing consumer.** Slice 9 is unbuilt and time-gated (`0111:505`) [R].
- **Too few days.** Production held 173 pos_checks rows over 26 distinct days, 22 of them at one restaurant (`0111:143`) [R]. The 90/180-day floors are per restaurant and never pooled (`0111:16`) [R].
- **Small value even if built:** $1-35 per house-month [C, adversary: h18_voi_integer_out.txt; synthetic].
- One finder claim is corrected: NWS does publish QPF (§9.7).

#### H19 · STOCKOUT-CAL: killed
- **A one-line fix takes the gain.**
  - The shipped code returns 1 − Φ((onHand − μ)/σ), which is P(D > onHand) with no continuity correction (`apps/api-gateway/src/analytics/engine/inventory-science.ts:219-229`) [R].
  - The card says "chance of stocking out" (`apps/api-gateway/src/analytics/recommendations.service.ts:315`) [R].
  - Against a continuity-corrected normal, NB gains −$5.70 to +$1.58 per house-month [C, adversary: h19adv/voi_redo_out.txt; synthetic].
- **A Locked ADR owns the method.**
  - ADR 0048 requires a distribution, a computed critical ratio in place of the 0.95 hardcode, and scoring by RMSSE plus pinball, never MAPE (`0048:143-151`) [R].
  - The hardcode is at `apps/api-gateway/src/analytics/analytics.service.ts:573` [R].
- **No real house reaches it.** Rows without a masterWineId are skipped (`analytics.service.ts:588`) [R]. VoI at the median real house is $0 [C, adversary].
- Its three product questions are handed off (§9.5).

#### H20 · PAR-QUANT: killed
- **The consumers were misattributed.**
  - reorder_suggested compares on_hand with GREATEST(1, ceil(velocity_per_day × 10)) and has no threshold_min (`baseline_from_production.sql:3378-3382`) [R].
  - Recurring orders send `template.quantity`. The code says "no schedule has ever been created successfully" (`apps/api-gateway/src/procurement/recurring-orders.service.ts:418-420`) [R].
- **A Locked ADR reserves the rule.** The PAR quantity is "an order-up-to level ... the exact rule is set when the setting is built" (`.planning/decisions/0174-email-is-a-paper-sheet-and-the-house-signs-it.md:34`) [R].
- **The free usage rule ties the model.** Pooled NB gains −$15 to +$18 per house-month over it [C, adversary: h20adv_sim2_voi_out.txt; synthetic].

#### H22 · LEAD-TIME: killed
- **The literal 7 is already forbidden.**
  - "No component ships a literal standing in for a computation" (`.planning/decisions/0051-rebuilt-pages-show-live-data-only.md:65`, Locked) [R].
  - ADR 0116 cites lead_time_days DEFAULT 7 (`.planning/decisions/0116-a-threshold-stops-an-order-and-a-default-is-not-an-answer.md:45`, Locked) [R].
  - Replacing `leadTimeDays ?? 7` (`analytics.service.ts:574`) is a product fix, not a test.
- **No label.**
  - Production held 2 orders, 0 of them with dates (`0111:145`) [R].
  - The adversary found no live writer for expected_delivery_date [R, adversary].
- **Too few vendors for valid inference.** At 3-5 vendors, a cluster bootstrap's size is 0.115-0.175 at a nominal 0.05 [C, adversary: h22adv/h22_adv_sim_out.txt; synthetic].
- **Small value.** At the minimum effect, the carry is $2.50-15 per month [C, adversary: h22_voi_out.txt].

#### H23 · BUY-NOW-REVERT: killed
- **The box ships already, with no buy wording.** "The one thing it never does is offer to buy" (`apps/web/src/pages/notifications/next/MarketPricePanel.tsx:4-7`) [R].
- **The label is structurally empty.** vendor_price_observations held 0 rows (`0111:144`) [R].
- **The primary passes under pure noise.** P(lift ≥ 3 pp) = 1.00 at 3% noise with no promotion [C, adversary: h23_adv/sim_h23_out.txt; synthetic].
- **The producer contradicts the box.** Its "A good time to buy, on price alone." (`apps/api-gateway/src/notifications/producers/market-price.producer.ts:384`) goes to the founder (fork R2-c).

#### H24 · EGG-GATE: killed
- **It attacks the wrong gate.** "Printed state only, until the egg backtest" gates arming the spend floor, which is the tenth condition, not the alert (`.planning/07-reference/commodity-signals-plan.md:709-718`) [R].
- **It is already ruled.** In batch 63, the founder ruled that a person records 40 reports going forward, with no archive batch, and the gate is revisited at 40 (`:787`) [R].
- **The design fails its own null.** A naive z test has a false-positive rate of 0.100 at a nominal 0.05, with a design effect of 1.65 [C, adversary: h24/h24_sim_out.txt; synthetic].
- **The value ceiling is tiny.** The spend-floor gate's VoI is at most $16 a year [C, adversary: h24_voi_out.txt].

#### H25 · RECEIVE: killed
- **The A2 baseline already ships.** 'Lines as ordered' takes "One verdict per order line: the latest door event that carries an outcome" (`apps/api-gateway/src/providers/scorecard/vendor-scorecard.ts:749`) [R].
- **There is no consumer, and value and power are low.**
  - The model gains $0.16-9.00 per house-month over A2 [C, adversary: h25_voi.out].
  - Power at one house is 0.01-0.52 [C, adversary: h25_power_sim.out; synthetic].
- Its label table leaks a person column (§9.6).

#### H26 · MIX-PREP: killed
- **The input column does not exist.** calendar_events has no guest_count column. The only hit is a read (`apps/api-gateway/src/communications/scheduled-tasks.service.ts:823`) [C: git grep].
- **There is no consumer.** By-the-glass bottles are opened as needed.
- **A free baseline wins.** Against a trailing-share baseline, same-learner power is 0.01-0.47 [C, adversary: h26_mixprep_sim_out.txt; synthetic].

### 9.4 Dropped at merge

Each was dropped for having no decision and no label, by its own finder's statement.

- **PERISH (shelf-life newsvendor).**
  - Food lines are not depleted, and nothing records waste.
  - Revival needs: a waste-capture path, a real house with perishable stock, 26 weeks of waste events on 20 items, and a named consumer.
  - Kitchen is last in the locked sequence (`.planning/PROJECT.md:91`) [R, merge].
- **VOID-WATCH (void-rate anomaly).**
  - A void is not a loss, and no confirmed-loss label exists.
  - Revival needs: a founder ruling that the decision should exist, at least 2,500 pos_checks at a real house, and at least 12 weeks with at least 30 voids.
  - A per-server variant needs a privacy ruling.
- **BREW-TASTE (beer and spirits tasting).**
  - No decision reads a beer or spirit taste attribute. The beer and whiskey filters are display filters.
  - Revival needs: a decision with its own ADR, at least 30 such SKUs at a real house, and a label source with a quoted licence.
- **H2 CA-POSTED-AHEAD (California beer price postings).**
  - The filing date is read but never stored.
  - The obvious consumer is forbidden without a new ADR (`0111:15`) [R, merge].
  - Revival needs: a founder ADR, a collector change, at least 40 increase events, and 6 months of real beer purchase lines.

### 9.5 Product hand-offs (not lab work; the applier files them in v3.0-TECH-DEBT.md or as ODs)

None of these needs a test.

1. **The soft-day find has no category filter** (`recommendations.service.ts:268-272`) [R].
   - `overall.purchase_spend.vs_same_weekday` exists (`insight-implementations.ts:61`) [R], so a dip in purchase spend can fire the floor brief.
   - By contrast, weekly_demand_slide filters on `category === "sales"` (`:290-295`) [R].
2. **The forward tracker measures the wrong thing.** It records `wine_revenue` for this card (`apps/web/src/pages/recommendations/next/rec-forward.ts:131-136`) [R], but the card fires on any category.
3. **The soft-day day is UTC** (`insight-generator.service.ts:1060-1063`) [R]. Key it to the house's timezone instead; 14 of 14 houses carry one (`0111:142`) [R].
4. **The advice assumes wine.** "run one by-the-glass feature" (`:276`) and "staff tasting" (`:299`) [R] do not fit a house that sells none.
5. **The two quadrant cards fire under pure chance.** They fire at 0.757 (N = 8) and 0.960 (N = 12) [C: judge_arith_out.txt]. They need a null-aware rule before they claim a finding.
6. **Two H17 claims were not re-opened by the judge:** the unbounded pos_checks read, and staff_spread confounding [adversary; UNVERIFIED].
7. **Stockout card questions under ADR 0048 (Locked).**
   - Is a stockout D ≥ onHand? If so, z = (onHand − 0.5 − μ)/σ (`inventory-science.ts:229`).
   - Should items at 0 on hand be excluded?
   - The 0.4 fire threshold and `serviceLevel ?? 0.95` (`analytics.service.ts:573`) should become the computed critical ratio (`0048:143-147`).
8. **The literal lead time breaks ADR 0051:65.** Both `leadTimeDays ?? 7` (`analytics.service.ts:574`) and "before a 7-day replenishment" (`recommendations.service.ts:315`) use it. The measured vendor lead time (`apps/api-gateway/src/vendor-terms/term-inference.ts`) has no consumer [R, decisions map].

### 9.6 Export v1 leaks a person column (lab-side; fix before the full export runs)

- **signed_by_initials is a person column.** The schema calls procurement_receipt_events.signed_by_initials "Who signed at the door. Initials" (`supabase/migrations/20260901220000_door_facts_are_columns.sql:147-148`) [R].
- **v1 lets it through.**
  - v1 does not drop it (`export_prod_v1.py:47`) [R].
  - The PERSON regex at `:34` does not match it [C: python3 re.search on 'signed_by_initials' -> False].
  - So the fail-closed guard at `:91-94` passes it in silence.
- **A second free-text risk.** procurement_order_items.rejection_reason is free text (`baseline_from_production.sql:4496`). v1 drops only `notes` from that table (`:46`) [R]. Whether it carries names is UNVERIFIED.
- **The fix is technical and delegated** (ruling 25 F11's "same ... person-column guard"):
  - drop signed_by_initials;
  - drop rejection_reason, or bucket it;
  - widen PERSON to `initials|signed|_by_`;
  - add a free-text guard, so a `notes|reason|comment|description` column must be dropped or explicitly allowed.
- `--preflight` sends no rows, so it is safe to run now. The full export waits for the fix.

### 9.7 Judge's corrections to the record

- **Scope.** ADR 0263:197 widens scope to "decisions the product makes today". The adversaries' scope objections (H22-M6, H24-m4) are therefore minor, and no kill rests on them.
- **NWS QPF.** NWS does publish QPF, on the raw /gridpoints layer [W, adversary H18; not re-fetched by the judge, UNVERIFIED]. The H18 finder's claim otherwise is withdrawn.
- **ADR 0111 status.** ADR 0111 is Proposed (`0111:3`). Only its 90/180-day floors are a founder ruling (`:16`). Cite it as Proposed.
- **Which houses are real is contested.** The records disagree:
  - ADR 0126 records the founder saying that all fifteen census houses are real, ADMIN 1 / Sim Bistro included (`.planning/decisions/0126-a-price-behind-a-licence-is-not-a-posting.md:592-595`) [R].
  - ADR 0163 puts every stocked wine at a "Sim" row or at a house "the founder ruled not real" (`.planning/decisions/0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements.md:296-304`) [R].
  - ADR 0135 calls Sim Bistro a simulator house (`.planning/decisions/0135-the-nightly-reports-four-states-and-walks-the-gated-pages.md:44`) [R].
  - LAB-PROGRAM.md:60 follows ADR 0163.
  - Every count gate depends on which reading holds (fork R2-a).

### 9.8 Forks and limits

- **Three forks open now:**
  - R2-a: which houses are real, attested by id;
  - R2-b: the soft-day card's "Tonight" and "now";
  - R2-c: the producer's buy sentence.
  - The applier gives each one the next free F number at application, as in §8.1.
- **Downloads:** none requested.
- **What the judge did not do:**
  - It re-ran no adversary simulator. Every [C, adversary] figure was read from its output file.
  - Citations tagged [R, merge] or [R, decisions map] were not re-opened.
  - B in the H21 bar is an assumption.
- **What drew no candidate:** decisions-map entries #4 (promotion take-or-skip), #6 (dead stock and clearance), #7 (fair-price prior), #8 (pairing-test multiplicity) and #10 (demand-aware pricing). They are the next round's first targets.
