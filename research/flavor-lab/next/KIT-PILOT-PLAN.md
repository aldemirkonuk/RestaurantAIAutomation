# Measurement-kit pilot plan

Status: plan only. Written 2026-11-11. No pilot runs until the founder answers OD-263.

## Why this plan exists

- The founder ruled "Yes, plan a pilot" for a measuring kit: a pH meter, an acid titration and a
  sugar refractometer, used on opened bottles in one real house. The plan must cover cost, procedure
  and consent first, and the pilot waits on ruling 28's attested-real list.
  Source: `git show ws/wine-inventory-6051ef:.planning/decisions/0263-the-flavor-lab-lives-in-the-repo-labels-every-dataset-and-never-calls-a-guess-real.md`, lines 239-241.
- ADR 0364 puts this plan in the lab's first batch of work and gates the pilot on OD-263's four answers
  (`.planning/decisions/0364-the-lab-runs-its-no-house-work-first-and-a-guest-tasting-waits-on-four-founder-answers.md:32`, `:37-39`).
- The lab's research judge called the kit "the only measured key" for Turkish wines, since no open
  dataset covers them, and said its cost and procedure were unchecked.
  Source: `git show ws/wine-inventory-6051ef:research/flavor-lab/docs/evidence/routes/judge.md`, lines 37, 69-71, 79.

## 1. What is measured, and what is not

Measured (chemistry only):

- **pH.** How acidic the wine is, on a log scale. Lower is more acidic. Wine is usually around 3 to 4.
- **Titratable acidity (TA).** The total amount of acid, in grams per litre (g/L) as tartaric acid.
  "Titration" means adding a measured base drop by drop until the acid is used up.
- **Sugar, by refractometer.** A refractometer reads how much light bends in the liquid, shown as
  degrees Brix. Caveat: alcohol also bends light. In finished wine the Brix reading is NOT residual
  sugar. It must be corrected with the label's alcohol figure, and even then it is only an estimate.
  For dry wines it may not separate "dry" from "off-dry" at all. This is not established for our use
  and the validation step (section 4) must test it.

Not measured:

- **Perceived taste.** How sour or sweet a wine tastes depends on the balance of acid, sugar,
  alcohol and tannin, and on the person. ADR 0263 ruling 29 says perceived taste answer keys are
  panel judgments, while acid in g/L is objective (same `git show` as above, line 230). Line 241 says the kit
  "measures chemistry, not perceived taste".
- **Liking.** The kit says nothing about whether guests like a wine.

What the liking study found about item features (what an item is made of):

- Features explain crowd popularity, but for an item nobody has rated, features alone scored
  0.528 to 0.645, "below the crowd's own ratings in 3 of 5 sets"
  (`research/flavor-lab/liking-study/FINDINGS.md:143`).
- So features are a head start only for items nobody has rated yet. Once guests rate an item, their
  ratings win (`FINDINGS.md:203`, `:227`).
- The kit adds features (chemistry). It does not replace guest ratings.

## 2. Equipment and cost

All prices are **estimates found by web search on 2026-11-11**, from retailer listings in USD unless
marked. Every price must be re-quoted from a local (Turkish) supplier before any purchase. No purchase
is made by this plan.

| Item | What it does | Accuracy needed | Calibration | Consumables | Estimated price (2026-11-11) |
|---|---|---|---|---|---|
| Benchtop or handheld pH meter with a wine-suited electrode | Reads pH | 0.01 pH resolution; plus or minus 0.02 pH | Two-point buffer calibration (pH 4.01 and 7.00) at the start of each session | Buffer solutions, electrode storage solution; electrodes wear out (often within a year, not established for this use) | Included in combined kits below; standalone price not established |
| Titration set (meter-endpoint kit, or a mini-titrator) | Measures TA in g/L | Plus or minus 0.1 g/L, or 5% of reading | Check the base strength (standardise) when a new bottle of reagent is opened | Sodium hydroxide titrant (about 0.1 N), deionised water, pipettes, beakers | Combined pH and TA kit: about 375 to 395 USD (includes reagents for about 30 tests). Mini-titrator: about 780 to 1,060 USD |
| Refractometer (Brix) with automatic temperature correction | Reads Brix | 0.1 Brix for digital; 0.2 Brix for optical | Zero with distilled water at the start of each session | Distilled water, lint-free wipes | Optical handheld: about 22 to 41 USD. Digital: about 235 USD |
| Small kit | Sampling | Not applicable | Not applicable | 10 ml and 25 ml pipettes or syringes, sample cups, labels, gloves, thermometer, waste jug | Not established |
| Option: low-cost TA strip/colour kit | Rough TA | Lower than a meter | None | Single-use tests | About 39 to 53 USD per 10-test pack |

Estimated starting cost: about 400 to 650 USD for one combined pH/TA kit, one digital refractometer
and the small kit. A lab-grade titrator route is about 1,000 to 1,300 USD. Consumables per bottle:
not established. Shipping, import duty and Turkish lira prices: not established.

Note: there are also combined Brix-and-acid pocket meters. One listing was about 1,021 in a currency
that is probably not USD; its USD price is not established.

## 3. Procedure per bottle

Only bottles **already opened for service** are sampled. No bottle is opened for the pilot.

1. **When.** Sample within 2 hours of opening, before the bottle is put back for later service.
   Write down the opening time and the sample time. (Why: wine changes once open. The 2-hour window is
   a proposal, not established.)
2. **Sample size.** Take about 50 ml in total: about 10 ml for pH, 5 to 10 ml per TA run (two runs),
   and a few drops for the refractometer. The rest of the sample is discarded, never served.
   The 50 ml is a cost to the house; it is paid for or agreed in the consent (section 6).
3. **Sparkling wine.** Remove the bubbles first, because gas (carbon dioxide) is an acid and raises TA.
   Pour the sample into a clean cup and stir or swirl for about 5 minutes until no bubbles rise.
   Degassing method and time must be checked against the kit's manual.
4. **Temperature.** Let the sample reach room temperature, about 20 C. Write down the sample
   temperature. The pH meter and refractometer should have temperature correction switched on.
5. **Calibrate.** At the start of each session: pH meter on two buffers, refractometer zeroed on
   distilled water. Write down the calibration readings. If calibration fails, stop the session.
6. **Measure, twice.** Two readings for each of pH, TA and Brix. If the two readings differ by more than
   0.05 pH, 0.2 g/L TA or 0.2 Brix, take a third and keep all three.
7. **Clean.** Rinse the electrode and the refractometer prism with distilled water between wines.
8. **Write it down.** One row per reading, in the format in section 5.
9. **Time.** About 15 to 20 minutes per wine, plus about 15 minutes of calibration per session.
   These are estimates, not established. The pilot measures the real time.

## 4. Validation before trusting the kit

Before any house wine is measured:

- Buy or use 5 wines whose producer publishes lab values (pH, TA in g/L, residual sugar in g/L, alcohol)
  on a technical sheet. Include at least one sparkling and one sweet or off-dry wine if possible.
- Measure each one with the full procedure (section 3), twice, on two different days.
- Compare with the producer's values.
- Pass bar (proposal, not established): pH within 0.1, TA within 0.5 g/L. For sugar, report how far the
  corrected Brix estimate lands from the published residual sugar; if it cannot tell a dry wine
  (under 4 g/L) from an off-dry one, the refractometer is dropped for still wines and sugar stays unknown.
- Caveat: a producer's sheet describes a batch, and a bottle can differ. Sheets that do not say which
  vintage they describe are not used.
- These validation wines are bought at the lab's cost and are not house stock.

## 5. Record format

One row per single reading. ADR 0263 requires every value to carry its origin so a guess is never
called real (title and keywords "real derived synthetic", same `git show`, lines 1 and 6;
line 13 records that Mudavym holds "no measured taste at all").

| Field | Example | Note |
|---|---|---|
| `measurement_id` | `kit-0001` | Unique |
| `restaurant_id` | an attested-real id | Must be on the ruling 28 list |
| `wine_ref` | an internal wine id, or producer + wine + vintage | No guest data |
| `opened_at`, `sampled_at` | ISO date-time | House local time |
| `quantity` | `pH`, `TA_g_per_L_tartaric`, `brix`, `sugar_estimate_g_per_L` | The last is derived |
| `value` | `3.42` | |
| `replicate` | `1`, `2`, `3` | |
| `sample_temp_c` | `20.5` | |
| `degassed` | `true` / `false` / `not_applicable` | |
| `truth_label` | `measured` | `derived` for the sugar estimate; never `guessed` |
| `instrument` | instrument class and serial number | Not a person |
| `calibration_ref` | id of that session's calibration row | |
| `date` | `2026-12-01` | |
| `operator` | **not recorded** | No names and no initials |
| `notes` | free text | Must not contain names |

Calibration and validation readings go in the same file with `quantity` set to `calibration` or
`validation`, so they are never mixed with house readings by accident.

## 6. Consent and permissions

- **House owner's written yes.** A short signed note saying: which bottles may be sampled (opened only),
  how much wine is taken (about 50 ml per bottle), who pays for it, how long the pilot runs, that the
  values stay in the lab, and that the owner can stop it at any time.
- **Who handles the wine.** Staff of the house who already serve wine, or a lab person the owner
  approves. Who it is is an OD-263 answer. The record never names them.
- **Food safety.** Reagents (sodium hydroxide, buffers) are kept away from service areas and food.
  Sampled wine is never returned to the bottle or served. Gloves and eye protection for the titrant.
  Measuring happens away from the bar during service. Waste is disposed of as the reagent's safety
  sheet says.
- **Alcohol handling.** No one tastes the samples as part of the pilot.
- **Not collected.** No guest data of any kind: no names, orders, payments, ratings or images.
  No staff names.
- **Legal: not checked.** Turkish rules on alcohol handling, workplace chemicals, food-safety
  inspection and any licence question are not checked. Any written agreement wording is not checked by
  counsel.

## 7. Pilot size and stop rule

- **Size: 20 wines** in one house, over about 4 weeks, as opened for service. The 20 matches the lab's
  earlier 20-wine pilot size for its model run (ADR 0263 line 32, same `git show`). The lab HANDOFF
  names a "kit pilot plan" as next work but gives no kit size
  (`git show ws/wine-inventory-6051ef:research/flavor-lab/HANDOFF.md`, lines 13 and 24).
- Aim for a mix: at least 5 Turkish wines, plus whites, reds, rosé and sparkling as the house pours them.
- **Worth scaling if all hold** (proposal, not established):
  - validation (section 4) passed;
  - repeat readings agree within the section 3 limits on at least 18 of 20 wines;
  - at least 5 Turkish wines measured, which no open dataset covers;
  - the house owner says the time cost is acceptable;
  - the measured values change at least one wine's acidity or sweetness label the lab would otherwise
    have guessed from grape and region.
- **Kill it if any holds:**
  - validation fails twice after re-calibration;
  - repeat readings disagree on more than 5 of 20 wines;
  - the house withdraws, or service is disturbed;
  - a safety incident with reagents;
  - the time per wine is above about 30 minutes in practice.

## 8. Not established, and questions for the founder

Not established:

- Turkish supplier prices, shipping, duty and lira cost of every item.
- Consumable cost per bottle, and electrode life at this use rate.
- Whether the refractometer, after the alcohol correction, can separate dry from off-dry wines.
- The degassing time for sparkling wine with this equipment.
- The real time per wine.
- Any legal or regulatory point (section 6).

Questions for the founder (the first four are OD-263, per ADR 0364 line 37-39):

1. Which house ids are attested real (ruling 28)?
2. Which one house runs the pilot?
3. Who handles the wine and the kit?
4. Does the owner's consent note in section 6 cover what you want?
5. Who pays for the wine used (about 1 litre over 20 bottles), and the kit?
6. Do you accept the proposed pass bars in sections 4 and 7, or set your own?
