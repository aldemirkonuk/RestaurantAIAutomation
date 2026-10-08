**Bottom line.** No route is strong. None has evidence that it beats grape and region rules (R1) on the inputs a restaurant actually has (C-menu). Even R1 adds nothing measurable over a type-only guess on acidity (F3) and body (F4) under C-menu [R research/flavor-lab/results/m0/baselines_dev.v2.json, as the identity adversary quoted it]. The measured data in reach is sugar and acidity. These are good answer keys, but they are mostly locked to eval-only use, and none of them covers Turkish wines [R research/flavor-lab/docs/evidence/design/LAB-PROGRAM.md:248].

I checked these sources myself this pass: ruling 29's text [R .planning/decisions/0263-...md:220-232], the constant-dry 0.888 [R LAB-PROGRAM.md:193], the Turkish coverage gap [R LAB-PROGRAM.md:248], the population gap [R P-ground-truth-first.md:413], the baseline priors [R P-ground-truth-first.md:415-418], and the Alko and Villiere rows [R research/flavor-lab/docs/DATA_SOURCES.md:20,22,25,32]. Every other figure below is as the finders and adversaries reported it, under their own tags. I did not re-read those sources.

## (1) Routes ranked, with final verdicts

| Rank | Route | Final | Deciding reason |
|---|---|---|---|
| 1 | 29-edge: tag every answer key by origin and cap claims at its noise ceiling | promising (adopt as a harness rule, not a route) | Panel reliability depends on the attribute and the test range. Astringency ICC is 0.73-0.80, but sweet, sour and bitter within reds are -0.06 to 0.30 [W PMC6352104, via the adversary]. Ceilings have to be re-measured on the lab's own split, not copied from the literature. |
| 2 | R8 lab chemistry: monopoly lab sugar and acidity | promising, as the answer key only | It is the only key that is measured by an instrument and produced independently. Systembolaget states its sweetness clock is perceived sweetness, not sugar content [W systembolaget.se/socker-i-vin, adversary]. Cut by: Alko acidity is private-use, no_grant [R DATA_SOURCES.md:32]; the evidence is cider calibration fits, not holdout [W PMC10252411]; and overlap with the house's list is unmeasured. |
| 3 | R1 grape and region rules | the baseline every route must beat; promising, not strong | Under C-menu: F3 best rung is L0t at 0.344; F4 L1 0.594 against L0t 0.588; F1 0.465 against 0.415 with overlapping CIs; F1 rests on 7 title hits [R baselines_dev.v2.json]. All dev figures are optimistic because the best variant was chosen on the same folds. |
| 4 | R11 staff tastings via an in-app slider | promising for tannin only | It is the only key that is bottle-level and licence-clean. Body has no reliability support in the cited paper. Sweet and sour ICCs are near zero [W PMC6352104]. It needs blinding, anchor wines and repeat pours, and an attested real house first (ruling 28) [R 0263:206-208]. |
| 5 | R3 label reading, LWIN | weak for taste; useful as identity plumbing | 94.7% is closed-set retrieval over 1,000 enrolled classes [W arxiv 2609.33359]. Open-world matching to LWIN is untested. LWIN carries no taste fields. Its CC BY 4.0 licence is clean [W liv-ex.com]. |
| 6 | R4a appellation polygons | promising as plumbing for EU and US imports only | Turkey is in neither the EU PDO set nor the US AVA set. The EuroGeographics terms for the derived files are unread. |
| 7 | 9b Vinmonopolet clocks | weak | ToS PDF unread. Not shown that the API exposes the clocks. There is no per-SKU flag separating panel clocks from importer clocks [R P-ground-truth-first.md:510]. Each trait covers only part of the catalogue (tannin for reds, sweetness otherwise). |
| 8 | R4d vintage weather | weak for the product; open research question on acidity | Evidence is single-site and in-sample (rotundone R² 0.61 on 15 vintages, one block). There is no vintage-keyed panel key [R P-ground-truth-first.md:201]. Crush-report Brix tracks human picking choices. |
| 9 | 15a beer from label facts and chemistry | weak, but the dataset is runnable | Schreurs is the only open CC BY instrument-plus-panel set, but it is 250 Belgian beers. Beer style is filled on 0 of 57 house rows [R LAB-PROGRAM.md:293]. The lab already expects no lift over style. |
| 10 | R2 model memory | weak | SommBench is public since 2026-03 and likely in training data. A post-cutoff vintage still tests memory of the cuvee. The self-tag has no gold set [R research/flavor-lab/flavorlab/adapters/wine_library.py:54-55]. |
| 11 | R6 tech sheets | weak | Coverage unmeasured. The test against Alko is circular, since Alko may publish the supplier's own figure [R ALKO-MEASUREMENT.md:8-10]. Importer libraries bar scraping [W skurnik ToS]. |
| 12 | R7 winemaking choices | weak | Self-declared, sparse, collinear with region. No wine oak clock is available. |
| 13 | 14a aroma compounds | weak | From menu inputs it only restates grape. Open compound databases record presence only and are non-commercial [R H-external-food-pairing-data.md:222-227]. A-TEEM shows replicate leakage. |
| 14 | R4b soil, R4c elevation | weak (kill tests only) | Soil is region re-encoded at 250 m. Elevation reaches taste only through temperature. |
| 15 | 15b spirits | weak | Mash bill is not discriminated by panel (Lahne, [U]). Wishart is distillery-level opinion with a re-uploader's licence. |
| 16 | R10 critics' notes | weak, study only | Notes encode identity. Ruling 29 bars them as a basis [R 0263:223]. |
| 17 | New: e-label sugar; Pradikat terms | weak | E-label values may be calculated, and the <0.5 g rounding is [U]. Pradikat measures ripeness at harvest, not residual sugar. |
| — | R5 vintage charts; 9a Systembolaget; 9c SAQ; 9d LCBO; R12 wine-list neighbours; R13 guest behaviour; V videos; 14b pairing compounds; energy-ABV inversion | blocked | Respectively: critic opinion and proprietary; data closed 2020 for a stated anti-commercial reason; SAQ terms forbid commercial use; LCBO terms forbid it; no admissible key; no attested house; YouTube terms and the captions API; no rated holdout; the error budget exceeds the class boundaries. |

## (2) Best combination, measured over opinion

**Inputs**, all available at decision time:
- grape, region and type from the menu line;
- the printed sweetness term and ABV, once a label is read;
- LWIN as the identity key in place of normalised-title joins.

**Answer keys**, in priority order:
- (a) Instrument values: stated or lab sugar g/L (WFC sugar, eval-only, real:stated) and lab acidity g/L. Alko Hapot is dev-only and no_grant [R DATA_SOURCES.md:32].
- (b) For Turkish and stocked wines, which no open key covers: house-measured pH, TA and sugar on opened bottles. This is a new route, and the kit cost is [U].
- (c) Tannin only: a blinded, replicated staff panel, scored against its own measured ICC ceiling.

**What to drop as a basis:** clocks, pastilles, critic notes, charts and LLM recall. They are panel or opinion, and ruling 29 says not to base the research on them. Body has no measured key anywhere, so body claims stay panel-tagged ("agrees with panel P") or are not made.

## (3) First experiment

Ready to pre-register, but not to open until harness gaps G1 and G4 are closed: run records gain code_commit and input shas, and the pre-registration gains a machine-readable block. That is roughly harness Phases B and C, about 2 sessions [U]. The `docs/prereg` folder does not exist yet (harness report). That contradicts the finder's "EXP-M1a already pre-registered"; it needs reconciling before anyone cites EXP-M1a.

**EXP-S1: does identity beat type on a measured key at decision-time inputs?**
- Data: frozen wfc_producer_v1 test split, opened once, eval-only (NC licence).
- Inputs: C-menu masking.
- Contenders: the L1 or L-title rung, frozen from dev.
- Baseline: L0t, the per-type median or majority.
- Primary metric: Spearman on log1p stated sugar g/L. I chose continuous sugar because the F1 band is computed from sugar [R F1-LABEL-DECISION.md:19,61, adversary], so predicting the band is partly definitional, and the sweet tail is too thin (9 sweet+ rows in dev).
- Secondary metric: F3 acidity balanced accuracy, tagged "panel key".
- Decision rule: paired producer-cluster bootstrap. The skill CI lower bound must be above 0, with alpha and Holm set before opening.
- Expected outcome: probably a fail or a marginal pass. A fail is still decisive: it means no route that only restates grape and region can win, and future effort goes to measured inputs.

**Not ready:**
- R2 vs R1: no contamination-free holdout exists.
- Schreurs beer: the xlsx contents and brewery count are unknown.
- R4d on Alko acidity: only two snapshots and no_grant.

## (4) Forks that are the founder's call

1. **Vinmonopolet ToS and API key (ruling 12).**
   - Options: (a) read the ToS PDF, then register; (b) drop the clocks.
   - Recommendation: (a), with a read only. Register only if the ML and commercial clauses allow it. It is the only reachable panel set, and still panel, not measured.
2. **Systembolaget, LCBO and SAQ data requests.**
   - Options: (a) email all three; (b) LCBO only; (c) none.
   - Recommendation: (b). LCBO pairs lab sugar with a perceived band. Systembolaget closed its data to commercial use [W ehandel.se, adversary]. SAQ's label is a marketing cluster.
3. **In-restaurant measurement kit** (pH meter, TA titration, refractometer).
   - Options: (a) pilot in one real house; (b) no.
   - Recommendation: (a). It is the only measured key for Turkish wines. It measures chemistry, not perceived taste, and its cost and procedure are unchecked.
4. **Staff tasting slider (route 11).**
   - Options: (a) build it under an ADR as a blinded, tannin-only pilot; (b) defer.
   - Recommendation: (a), but only after the ruling 28 attested-real list exists, with consent wording and the prediction hidden until after rating.
5. **Supplier tech sheets under a written reuse grant.**
   - Recommendation: yes, to fill measured cells for stocked wines. They cannot serve as an evaluation key.
6. **Does a "calculated" e-label or label value count as measured?**
   - Recommendation: no. Card it as stated:calculated.
6b. **Scope: Turkish wines.** No open key covers them.
   - Options: (a) accept that display for Turkish grapes waits for house measurements; (b) widen the search.
   - Recommendation: (a). This is the population gap the lab already records [R P-ground-truth-first.md:413].
7. **Non-commercial sources** (WFC, FlavorDB, FooDB, WineSensed-derived sets).
   - Recommendation: allow them for research and evaluation only. The harness should enforce the licence class down the lineage (kind 11); today it is only a code comment [R research/flavor-lab/flavorlab/provenance.py:29-32].
8. **Per-file download yeses (ruling 24).**
   - Recommendation, in this order: Schreurs xlsx (to inspect its contents), LWIN (CC BY), Villiere Zenodo 1213610.
   - Hold the EU PDO geopackage until its derived-data terms are read.
   - Say no to Open Food Facts, because of ODbL share-alike.
9. **Harness forks.** I agree with all five recommendations: no real Lean; linter on lab docs and the site first; block new untagged figures; quote plus URL plus date with no snapshots; a second implementation only for each primary metric. Add: no test split opens before Phases B and C.
10. **Auto-saved PDFs.** WebFetch saved PDFs to `/Users/aldemirkonuk/.claude/projects/-Users-aldemirkonuk-Projects-restaurant-ai-automation/fce0db18-3e9b-4036-b58b-67a238d50d85/tool-results/`:
    - webfetch-1791212188798-43j45z.pdf, webfetch-1791212252797-5km51s.pdf and webfetch-1791212184169-jsmbrb.pdf are named in the reports.
    - The winery finder says one SAQ PDF was auto-saved and read there.
    - The chemistry finder says two more (the Lahne author copy and the Uark pairing PDF) were auto-saved, not read.
    - That is about 6 files in all; the last three were not named.
    - These breach the no-download rule, although nobody requested them. Recommendation: delete them.

## Record corrections found (not applied; read-only)

- **Schreurs misquote.** Both adversaries say the paper gives consumer appreciation R² 0.67 against 0.09 for the trained panel, and that 0.75 is the best single-feature value [W PMC10966102]. The lab record says "consumer appreciation R² up to 0.75 from chemistry". I saw that wording myself at P-ground-truth-first.md:418, and the adversaries cite :127 as well. Both lines need fixing.
- **Croijmans figures in conflict.** One reading gives colour F 91.5% and grape 84.9%; the other gives 84.4% and 79.3%. Unresolved, so cite neither until someone checks.
- **Systembolaget GT-W3 status is stale.** The record lists it as "eval, and train if terms clear" [R P-ground-truth-first.md:57], but the data closed in 2020.

## (5) What was not checked

- **Licence and terms documents:** Vinmonopolet ToS PDF; Systembolaget API terms; SAQ, LCBO, NASS and TTB terms; the EuroGeographics derived-data terms; the figshare licences; the LWIN download fields and registration; ISVV reuse terms.
- **Coverage, never counted:** tech sheets by price tier and country; Turkish wines in any monopoly, in LWIN or in the menu-to-clock join; how often menu lines state a vintage.
- **Data never opened:** the Schreurs xlsx (per-beer panel table, brewery count); A-TEEM replicate handling; the pos_raw_data contents (production was not queried).
- **Summarised, not read verbatim:** all [W] figures came through WebFetch's summariser. This includes SommBench per-field numbers, PMC6352104's ICCs, and the soil and vintage figures.
- **Snippet-only claims:** Lahne, Phetxumphou, Worch, Marchal, the rotundone and IBMP thresholds, Pradikat law, EU nutrition rounding, and the kcal factors behind the energy-ABV inversion.
- **Not done:** no test split was opened, no pytest was run, and no file was written.
- **My own reads:** only ruling 29 and the six lab lines cited at the top. I did not open baselines_dev.v2.json; its figures are as the adversaries quoted them.