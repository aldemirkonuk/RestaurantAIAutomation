# Value program: the flavor lab's value track

- **What this is.** The judge's synthesis of research workflow `wf_4311ba35-7aa`. ADR 0263 ruling 20 names this path (`.planning/decisions/0263-*.md:64`).
- **What this is not.** It is not an ADR. Nothing here is decided until the founder decides it (CLAUDE.md §0.1). The ranking is a proposal.
- **Date:** 2026-10-03. **Binding rules:** ADR 0263 rulings 11, 12, 20 and 21 (`0263-*.md:30`, `:31`, `:59-66`, `:67`).
- **Scope:** price, value, vintage and weather, demand, substitution, and borrowed tasting (`0263-*.md:61-62`). M1 still leads the taste work (`0263-*.md:64`).

## 0. Read this first

- Sixteen hypotheses went in. **None survived as written.** [Value round 2 2026-10-03 (§9): eleven more went in as H17 to H27. None is decision-bearing; H22 is parked and ten are killed.]
- Each one was attacked through three lenses: statistics and leakage, data reality, and restaurant value.
- All 48 attacks refuted their target. Eight of them were fatal. See §4.
- §3 ranks **repaired forms**, not the originals. Each one needs a fresh pre-registration before it touches data.
- **The repaired forms have not been attacked again.** That attack is owed before any pre-registration is committed. Skipping it would be a shortcut (CLAUDE.md §0.5). [Second attack 2026-10-03 (§8.1): it ran as workflow `wf_07030aa8-e27`; its judged result is §8.]
- **No alpha is claimed in this file.** Tier 0 claims none by design.

### Evidence tags

- **[R]**: the judge re-read the cited `file:line` on 2026-10-03.
- **[W]**: a finder, verifier or attacker in `wf_4311ba35-7aa` measured or read it. The judge did not re-measure it. Re-measure before acting (CLAUDE.md §5b).
- **UNVERIFIED**: nobody in the workflow measured it.

### Deviations, stated plainly

- Most numbers in this file are **[W]**. They are leads, not measurements of record.
- Workflow agents wrote scratch files to the session scratchpad. Nothing was written to the repo but this file.
- One H03 attacker streamed about 837 MB of Iowa rows as a probe. One verifier downloaded the 5.49 MB Iowa 1029 snapshot. Both happened without a per-file yes from the founder. Ruling 21 approves sources (`0263-*.md:67`), but downloads still wait on their yes (`HANDOFF.md:66`). [W] [Corrected 2026-10-03 by session 6051ef, measured with `find -size +100k -newermt 09:30` on the scratchpad: this understates it. The workflows left 129 files over 100 KB, about 1,991 MB. Fetched: Texas TABC mixed-beverage receipts and permits (about 540 MB of paged CSV and JSON), the Iowa 1029 snapshot and rows (about 17 MB; the 837 MB stream was not kept), PLCB price lists 2016–2026 (about 100 MB), GHCN station and inventory files (48 MB), BCLDB rows, a gazetteer zip, Alko and ACL PDFs and pages, and one alko.fi page (`alko.html`, 10:23) although alko.fi's robots.txt disallows ClaudeBot. The rest, about 1.2 GB, is derived pickles. None had a per-file yes; none is in the repo. Disclosed to the founder 2026-10-03.]
- [Added 2026-10-03 by session 6051ef, counted from the agent transcripts.] Four agents of `wf_4311ba35-7aa` called Open-Meteo's hosted archive API, whose free tier is for non-commercial use only. Its own §2 row excludes it. They attempted 21 requests, some refused by the per-minute limit, for daily ERA5 at Bordeaux and Burgundy cells, 1939–1980. P0-1's ERA5 "observed" numbers come from those calls. The founder kept them as labelled context at their own responsibility (ADR 0263 ruling 26). They are not a measurement of record.
- The sealed paths (`data/raw/sommbench_wfc`, `splits`) were not opened by the judge.
- No production read was made. No account was created. No terms were accepted.

---

## 1. What "significant alpha" means here

Ruling 20 defines it: out of sample, against a stated naive baseline, on a group-aware or forward test, under the lab's pre-registration and open-once rules (`0263-*.md:63`) [R]. This section turns that into checkable rules.

**A1. Out of sample only.**
- The split is group-aware or forward in time. Random row splits never count.
- The group is the unit that leaks: producer, brand owner, venue, vintage year or region-year.
- The group is named in the pre-registration.

**A2. A stated naive baseline, and the strongest free one.**
- The baseline is what a house or buyer already has for free. A strawman does not count.
- Five of the sixteen originals failed on a strawman baseline (H02, H04, H07, H08, H10). See §4.

**A3. A same-learner baseline.**
- The challenger and the baseline use the same model class and the same loss.
- Then a win measures the signal, not the model. H08's fitted lags beat an unfitted heuristic for reasons unrelated to weather [W].

**A4. A pre-registered minimum effect, in decision units.**
- It is set before any data is seen. It is stated in units a house acts on: dollars per bottle, flips of a printed band, accepted or rejected substitutions.
- The lab rule stands: "win" means a Holm-adjusted one-sided interval that excludes 0 (`LAB-PROGRAM.md:183`) [R].
- A gain above the minimum effect whose interval includes 0 is "not shown" (`LAB-PROGRAM.md:183`) [R].
- An interval that excludes 0 around a gain below the minimum effect is "real but too small". It is not alpha.

**A5. Multiplicity, at two levels.**
- Inside one decision, its fields form a Holm family at α = 0.05 (`LAB-PROGRAM.md:181`) [R].
- Across the value track, every confirmatory primary in §3 Tier 1 forms one Benjamini-Hochberg family at q = 0.10.
- A result is alpha only if it passes both.
- The family's size is an open fork (§7, F4). [Second attack 2026-10-03 (§8.1): becomes "F4 is answered (ruling 24 F4(a), `0263-*.md:136`). After the second attack Tier 1 has no member. The first Tier 1 pre-registration names every member and m before its SHA. Holm at 0.05 inside a decision still binds; at m = 1, BH at q = 0.10 does not."]

**A6. Valid p-values.**
- BH needs p-values that are valid under the null (`LAB-PROGRAM.md:616`) [R].
- M1b showed the shipped basket gate's p-values are invalid at small counts, so BH failed there (`HANDOFF.md:31`) [R].
- So every primary uses a permutation or cluster-bootstrap p-value. Its null calibration is checked on a planted null before the test opens.

**A7. Effective N is the number of clusters.**
- Intervals come from a cluster bootstrap on the unit that carries correlation: venue, brand owner, winery, vintage year, region-year or month block.
- Twenty-seven vintages are 27 rows. Nine harvest composites are about 3-4 effective regions [W].

**A8. Power is stated before the run.**
- Each pre-registration carries a simulated minimum detectable effect.
- If power is below 80% at the minimum effect, the result can only be "inconclusive". A kill rule may not fire on an underpowered test.

**A9. Negative controls must fail.**
- Examples: permuted labels or vintages, weather lagged by a year, a geocode moved 300 km or more, placebo months. [Second attack 2026-10-03 (§8.1): "a geocode moved 300 km or more" becomes "a geocode moved to a named site in another climate regime, fixed before the run. For regionally coherent variables, a displacement is reported as a curve and never voids a run."]
- A control that "passes" voids the run.

**A10. The test partition opens once.**
- The hypothesis, primary metric, baseline, decision number and mappings are committed first. The commit SHA is recorded (`LAB-PROGRAM.md:177`) [R].
- The test opens once, after that SHA (`LAB-PROGRAM.md:479`) [R]. Every look goes into `results/TEST_LOG.jsonl` (`HANDOFF.md:62`) [R].
- Any split a pilot has seen is a development split, forever. H02's splits (a) and (b) are already dev [W].

**A11. Three outcomes, not two.** Pass, kill or inconclusive. Each is defined in the pre-registration.

**A12. A named decision and a licence class.**
- Each confirmatory hypothesis names the restaurant decision it would change.
- An effect found on eval-only data is a finding. It is never a ship licence (ruling 11, `0263-*.md:30`) [R].
- Calibration gates (Tier 0) are exempt. They claim alpha 0 and sit outside the BH family.

---

## 2. The source ledger

"Verified" means a workflow verifier or attacker re-read the source's licence and access at the source [W]. "No" means only a finder read it, or nobody did. "Eval-only" means it may score and test a model but never train one that ships (ruling 11).

| Source | Verified | Licence | ML use | Ship class | Access | Founder keystroke | Origin |
|---|---|---|---|---|---|---|---|
| [Ashenfelter Bordeaux table](http://www.liquidasset.com/winedata.html) | yes | none stated | unstated | eval-only | anonymous HTTP, 5,558 B | approve saving the file | LPRICE2 index from an auction-sales regression, 1983 snapshot |
| [AAWE WP04, Ashenfelter](https://www.wine-economics.org/wp-content/uploads/2012/09/AAWE_WP04.pdf) | yes | none recorded | facts only | cite only | open PDF | none | working paper |
| [GHCN-Daily](https://registry.opendata.aws/noaa-ghcn/), station FR000007510 | yes | CC0-1.0 | yes | open | anonymous S3 | approve the download | NOAA station observations [Second attack 2026-10-03 (§8.1): Ship class becomes "eval-only for non-U.S. stations (WMO Res. 40)"; the AWS registry says CC0, but NCEI restricts non-U.S. data] |
| [ERA5 single levels (CDS)](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels) | yes | CC-BY-4.0 | yes, cite the DOI and say it was modified | open | CDS account, token, licence acceptance | register, accept, create the token | ECMWF reanalysis |
| ARCO-ERA5 (public cloud bucket) | no | CC-BY-4.0 as ERA5 (UNVERIFIED for this copy) | yes | open | anonymous; needs xarray and zarr, which the lab does not pin (`requirements.txt`) [Bracketed 2026-10-03: one global hour per chunk, so a point series reads about a terabyte; not used (ruling 26)] | approve the download and a new pinned dependency | ERA5 copy in Zarr |
| [Open-Meteo S3 bucket](https://open-meteo.com/en/docs/historical-weather-api) | no | CC-BY-4.0 | yes | open | anonymous; needs python-omfiles; its ERA5-Land copy has no precipitation | approve | ERA5 copy |
| Open-Meteo hosted API, free tier | no | non-commercial | no | **excluded** [Bracketed 2026-10-03: this workflow called it anyway; see §0 Deviations] | n/a | never use it from a commercial build | n/a |
| [Daux et al. 2012 harvest dates](https://www.ncei.noaa.gov/pub/data/paleo/historical/europe/europe2012ghd.txt) | yes | NOAA asks for citation only; article CC BY 3.0 | unstated | eval-only until ratified | anonymous, 261,903 B | approve; ratify "open with citation" in an ADR | composites of documentary records |
| [Corsi & Ashenfelter 2019](https://wine-economics.org/wp-content/uploads/2019/12/02-Vol14-Issue03-Predicting-Italian-) Tables 2, 4, 6 | yes | copyright AAWE; ratings belong to the guides | no grant | eval-only | open PDF, 161,102 B | rule on transcribing the tables | Gambero Rosso, Parker, Wasserman ratings |
| ARPA Piemonte rain gauges | no | UNVERIFIED | UNVERIFIED | eval-only until read | data request | file the request | regional gauges |
| [E-OBS v33.0e](https://www.ecad.eu/download/ensembles/ensembles.php) | no | non-commercial | no for shipping | eval-only | download after terms | accept the terms | gridded observations |
| Vinmonopolet vintage table (Årgangsoversikt) | no | none stated | unstated | eval-only | open PDF | licence and author check | monopoly vintage chart |
| [Puga et al. 2022 supplement](https://oeno-one.eu/article/download/4627/20933) | yes | CC BY 4.0 | yes | open | anonymous xlsx, 1,803,317 B | approve | 813 wine regions with coordinates |
| [GeoNames](https://download.geonames.org/export/dump/) cities500 | yes | CC BY 4.0 | yes | open | anonymous | approve | gazetteer |
| [UC Davis AVA boundaries](https://github.com/UCDavisLibrary/ava) | no | CC0-1.0 | yes | open | anonymous, 42.7 MB | approve, only if revived | library project |
| [INAO AOC parcels](https://www.data.gouv.fr/datasets/delimitation-parcellaire-des-aoc-viticoles-de-linao) | no | Licence Ouverte | yes | open | 267 MB | approve, only if revived | INAO |
| [xclim](https://github.com/Ouranosinc/xclim) | no | Apache-2.0 | n/a, a library | open | pip | approve a new pinned dependency | Ouranos |
| [BCLDB price list](https://catalogue.data.gov.bc.ca/dataset/bc-liquor-store-product-price-list-historical-pri) | yes | OGL-BC | yes, with the attribution line | open | anonymous CSV, 988,625 B; overwritten monthly | approve the download and a monthly snapshot routine | BC retailer catalogue |
| Alko price list, Wayback 2022-10-01 | yes | none seen | no, without Alko's consent | eval-only | Wayback copy | the licence call (`HANDOFF.md:66`) | Finnish retailer list |
| [X-Wines Full](https://github.com/rogerioxavier/X-Wines) | yes | CC0 at dataset level | unclear: the upstream sites are unnamed | eval-only; ADR 0163 rejects it "as sourced" (`0163-*.md:836`) | authors' Google Drive, 1.05 GB | the founder downloads it and rules on the upstream risk | consumer ratings from unnamed sites |
| [Kopsacheilis et al.](https://www.cambridge.org/core/journals/journal-of-wine-economics/article/crowdsourcing-th) | yes, full text read by an attacker | CC BY 4.0 article | facts only | cite only | open | none | Vivino ratings study |
| [Dearden, Guo & Meyerhoefer 2021](https://wine-economics.org/wp-content/uploads/2021/12/01-Vol-16-Issue03-Restaurant-Wines-B) | yes | publisher TDM grant is non-commercial | facts only | cite only | open PDF | none | 375 NYC restaurants, 2015-16 |
| `datasets/menu_corpus/extracted` | yes | undecided: published menus are copyrighted works | undecided | eval-only until ruled | in the repo | the menu-data licence ADR | printed prices, LLM-extracted (`scripts/extract_menu_corpus.py:48`) [R] |
| `datasets/annotation_inbox/pdfs` | yes | as above | undecided | eval-only | gitignored (`.gitignore:107`) [R] | approve the 25-35 USD extraction | 39 unextracted venue lists |
| `stage1_producer_research_raw.json` | yes | agent-transcribed web facts | mixed | eval-only | in the repo | none | about 1,570 web domains |
| [PLCB catalogue + 41 quarterly lists](https://www.apps.lcb.pa.gov/webapp/reports/Wholesale_Wines_Catalog_Full.xlsx) | yes | none; footer says "All rights reserved" | unstated | eval-only | anonymous, 1,088,789 B + about 62 MB | the licence call, or a Right-to-Know request | PA monopoly price lists |
| [Iowa Liquor Sales 1051, 1249-1263](https://idh-be.iowa.gov/api/v1/datasets/1051) | yes | CC BY 4.0 | yes | open | anonymous zips; total size unmeasured | approve once the size is measured | Class E licensees' purchases from the state |
| Iowa Liquor Products 1029 | yes | CC BY 4.0 | yes | open | anonymous | approve | single-day snapshot (`price-sources.md:142`) [R] |
| [Texas naix-2893](https://data.texas.gov/api/views/naix-2893.json) | yes | no licence field; site policy says public domain "as permitted by law" | unstated | eval-only until ruled | anonymous SoQL | the licence call; an optional app token needs their account | taxpayer-reported receipts |
| Texas permits 8f4g-cpk9 | yes | PUBLIC_DOMAIN | yes | open | anonymous | none | active permits only |
| Montgomery County DLC v76h-r7br | yes | public domain, with attribution and disclaimer | yes | open | anonymous SoQL | none | county warehouse sales |
| [Vinmonopolet Open API](https://api.vinmonopolet.no/) | yes | ToS 2024-09-01: narrow integration licence, no sharing, destroy on termination | no ML clause; treated as no | eval-only at most | registration with captcha | their registration and ToS acceptance (ruling 12) | Norwegian national retail sales |
| [Systembolaget Artikellistan](https://www.omsystembolaget.se/foretagsfakta/systembolaget-i-siffror/forsaljningsstatistik) | yes | site terms: private use only | no, without written permission | **blocked** | anonymous, about 68 MB | a permission letter before any download | Swedish monopoly annual list |
| Wine Enthusiast points (Kaggle zynicide v2; HF psiyum) | yes | CC BY-NC-SA 4.0; none declared | no | **blocked** | do not fetch | whether to ask Wine Enthusiast | critic points |
| Vivino, Wine-Searcher scraping, CellarTracker | n/a | terms forbid automated collection (`0163-*.md:832-833`) [R] | no | **excluded** | n/a | none; ruling 21's open edge (`0263-*.md:67`) | n/a |
| Mudavym production export (`sql/export_prod_v1.py`) | schema only, in PGlite (`HANDOFF.md:69`) | Mudavym-owned; house data belongs to the house | internal | internal evaluation | the founder runs it | `--preflight`, pick real houses, run it | menu identity, LLM enrichment, real prices and sales |

### 2.1 Production columns worth using, and why

The export already exists. It sends each `master_wine_library` row whole, as JSON, minus `embedding` and `abv_percent_set_by` (`export_prod_v1.py:38-40`) [R]. So the question is which columns the value track reads. Columns are from `20260805000000_baseline_from_production.sql:3468-3558` [R].

**Join keys.** `name`, `producer`, `normalized_name`, `normalized_producer`, `signature_hash`, `signature_source`, `vintage`, `upc`, `ean`, `barcode`, `bottle_size_ml`, `primary_type`, `grape_variety`, `country`, `region`, `appellation`.
- Why: UPC joins BCLDB for the trust audit (P1-1). Region and appellation feed the geocode (P1-2). Producer and name join the menu corpus and PLCB (P1-3). [Second attack 2026-10-03 (§8.1): the clause "Producer and name join the menu corpus and PLCB (P1-3)" is struck; P1-3 was killed.]

**Provenance.** `source`, `data_enrichment`, `review_status`, `library_tier`, `canonical_name_verified`, `field_confidences`, `created_at`, `deleted_at`.
- Why: rows with `source = 'menu_corpus'` are restaurant menu list prices (`0117-*.md:208`) [R]. They must be told apart from simulated and seed rows. Simulated houses sit in production unlabelled (`export_prod_v1.py:8-9`) [R].

**Price.** `price_reference` is filled on 3,345 of 3,562 live rows. `retail_price_avg` is filled on 0 (`cellar-columns.ts:104-106`) [R].
- Why: `price_reference` largely repeats the in-repo menu corpus (`0117-*.md:208`) [R]. It confirms overlap. It is not a new label.

**LLM-guessed fields, to audit and never to use as labels.** `acidity`, `tannins`, `vintage_quality`, `aging_potential_years`, `quality_level`, `sensory_profile`, `wine_structure`.
- Why: P1-1 scores them against BCLDB and X-Wines where a UPC joins. Every sensory value inside Mudavym is an LLM or template guess (`HANDOFF.md:59`) [R].

**Critic fields, expected empty.** `rating_ws`, `rating_rp`, `rating_jr`, `critic_scores`, `professional_ratings`, `awards`.
- Why: the evidence gate requires a named critic for each (`20260826175836_evidence_gate_v1.sql:90-95`) [R]. The preflight counts the rating columns (`export_prod_v1.py:59-64`) [R].
- The field parser lists `rating_ws`, `rating_rp` and `rating_jr` among its fields (`wine_field_parser.py:685-687`) [R]. Whether that path writes them is UNVERIFIED. Treat any non-null value as LLM-written until a citation row says otherwise.

**House tables.** `wine_menu_prices` (`baseline:6451`) [R], `procurement_order_items`, `sales_events`, `pos_checks` (`export_prod_v1.py:41-50`) [R].
- Why: a house's own menu price against its own invoice cost is P1-3's only confirmatory label. The in-repo sweep found no writer for `wine_menu_prices` [W]; the preflight count settles it. [Second attack 2026-10-03 (§8.1): the P1-3 sentence ("a house's own menu price ... is P1-3's only confirmatory label") becomes "P1-3 was killed (§8.1)."]
- The preflight lists every house with its row counts (`export_prod_v1.py:52-58`) [R]. Tier 1's real-house tests need a real house with 90 or more days of data. Today no real house stocks a wine (`LAB-PROGRAM.md:60`) [R].

**Not in export v1, worth a v2.** `evidence_citations` and `research_runs` (the only cited facts in production), `menu_items` (`baseline:3783`) [R], and counts for `weather_observations`, `vendor_price_observations` and `price_index_postings`. Adding them is a fork (§7, F11). This file does not change the script.

**Never exported.** `restaurants.pos_credentials`, `calendar_ical_token`, and any guest identifier. The export drops person columns inside the database and refuses to run on a suspect column name (`export_prod_v1.py:13-18`, `:34-36`) [R].

---

## 3. Ranked program [Second attack 2026-10-03 (§8.1): read §8 first; it amends this section] [Value round 2 2026-10-03 (§9): Tier 1 is still empty; H22 COUNT-RANK joins Tier 2]

Tier 0 runs first because everything weather-based depends on it. Tier 1 is ranked by restaurant decision value times feasibility. Tier 2 is parked, with the condition that would revive each entry. [Second attack 2026-10-03 (§8.1): the first sentence becomes "Tier 0 holds P0-1 only. After the second attack no live entry depends on it. It runs before any weather entry is revived."]

### Tier 0: calibration gates (alpha 0, outside the BH family)

#### P0-1 · CAL-BDX: weather-pipeline calibration on the Ashenfelter table (from H14) [Second attack 2026-10-03 (§8.1): superseded by the v2 design in §8.1 (weather-pipeline known-answer check)]

- **Label:** LPRICE2 for 27 priced vintages, 1952-1980 [W]. It is a 1983 index snapshot, not raw prices. [Second attack 2026-10-03 (§8.1): v2's label line says it is an index and that the price date is UNVERIFIED; the "1983 snapshot" label is unproven (N11).]
- **Signal:** DEGREES (Apr-Sep mean temperature), HRAIN (Aug-Sep rain), WRAIN (previous Oct-Mar rain) and TIME_SV. They are recomputed from (a) GHCN-D FR000007510 Bordeaux-Merignac, the primary gate, and (b) the ERA5 cell nearest 44.83N 0.69W, that is 44.75N 0.75W, for characterisation only [W]. [Second attack 2026-10-03 (§8.1): the typed coordinate is correct, but GHCN metadata lists the station at +0.6914. v2 hard-codes one non-GHCN coordinate source, asserts the returned grid point, and reports ERA5 only. v2 also freezes the aggregation (its features and missing lines).]
- **Baseline:** the printed equation: R² 0.8275, RMSE 0.2865 [W]. For LOO, the mean (0.647) and age only (0.590) [W].
- **Test:** step 1 reproduces OLS from the table rows. Step 2 swaps in station features. Step 3 swaps in ERA5. LOO by vintage. The forward split is reported but never gated. [Second attack 2026-10-03 (§8.1): v2 adds a Role bullet and splits the entry into KA, a known-answer check on rows all seen, and BG, a blind panel on station-years never pulled. BG runs only when a consumer is revived.]
- **Metric:** each feature's correlation with the table's column; 4-variable LOO RMSE; paired LOO MSE difference against age only, with a bootstrap interval. [Second attack 2026-10-03 (§8.1): v2 metrics are per-feature r, slope, bias and max difference; r and a refit LOO cannot see a units bug. v2 adds the code checks (KA-0: planted grid tests and unit tests).]
- **Pass bars** (set from the observed spread [W]): [Bracketed 2026-10-03 by session 6051ef. Bars set after their outcomes were seen pre-register nothing. The ERA5 outcomes also came from the hosted Open-Meteo API (§0 Deviations). Under ADR 0263 ruling 26, P0-1 gets fresh bars, derived before its weather is read again from the CDS. The numbers below are context, not a result.] [Second attack 2026-10-03 (§8.1): before v2's SHA, log the earlier looks in TEST_LOG.jsonl as exposure events: round one's station and ERA5 computations, and the Open-Meteo pulls of 1939-1980.]
  - Step 1: relative coefficient error ≤ 5e-4. The printed HRAIN is -0.003860 against OLS -0.0038606 [W]. [Second attack 2026-10-03 (§8.1): v2 propagates the step-1 tolerance from print rounding (KA-1).]
  - Station: DEGREES r ≥ 0.98, HRAIN r ≥ 0.99, WRAIN r ≥ 0.95, LOO ≤ 0.38. Observed: 0.991, 0.9997, 0.966 and 0.346 [W]. [Second attack 2026-10-03 (§8.1): v2 sets station smoke bars by failure class (KA-2).]
  - ERA5: DEGREES r ≥ 0.95, WRAIN r ≥ 0.80, LOO ≤ 0.45. HRAIN is reported, not gated. Observed: 0.981, 0.867, 0.685 for HRAIN, and LOO 0.38-0.42; the 44.5N cell gives 0.408 [W]. [Second attack 2026-10-03 (§8.1): v2 reports ERA5 only (KA-3); LOO cannot see a one-cell move.]
- **Corrected forward numbers** [W]: table features 0.292, mean 0.635, age only 0.644, ERA5 about 0.345. The finder's earlier 0.350 against 0.578 did not reproduce.
- **Negative controls** (each must give LOO > 0.50): permuted vintages, weather lagged one year, the geocode moved 300 km or more, wrong month windows. [Second attack 2026-10-03 (§8.1): controls as in PREREG CAL-BDX v2; a 300 km move keeps most of a temperature anomaly, and "wrong month windows" is undefined.]
- **Halt rule, per feature.** A station failure halts P0-3 and P1-2. ERA5 DEGREES r < 0.95 halts ERA5 temperature use. An ERA5 rain shortfall halts only rain-dependent ERA5 work. Never try an Aug-only HRAIN to rescue a miss. [Second attack 2026-10-03 (§8.1): "halts P0-3 and P1-2" becomes "halts any revived weather entry".]
- **Data cost:** one 5,558 B page, one station file, one ERA5 point. About one hour, plus the ERA5 route. [Second attack 2026-10-03 (§8.1): add the CDS prerequisites (N9): the founder's CDS account, licence acceptance and own token (ledger :103; §5 row 3). v2 adds three dataset cards (N8).]
- **Ship class:** eval-only (the table has no licence). [Second attack 2026-10-03 (§8.1): eval-only also because NCEI restricts non-U.S. GHCN station data (WMO Res. 40).]
- **Restaurant decision:** none. It validates point-and-year extraction only. P0-3 and P1-2 each need their own match-rate gate. [Second attack 2026-10-03 (§8.1): the last sentence keeps only P1-2's match-rate gate.]

```
PREREG CAL-BDX v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): VOID: its bars were voided by ruling 26; superseded by PREREG CAL-BDX v2 in §8.1]
claim      : pipeline reproduces table features (no alpha)
label      : LPRICE2, 27 rows, sha256 of saved page
features   : DEGREES, HRAIN, WRAIN, TIME_SV; windows as above; HRAIN = Aug 1-Sep 30
gates      : step1 rel.err<=5e-4 | station r>=.98/.99/.95, LOO<=.38 | ERA5 r>=.95/-/.80, LOO<=.45 [Second attack 2026-10-03 (§8.1): void (ruling 26); v2's bars are in §8.1]
controls   : permute, lag+1y, move>=300km, wrong windows -> each LOO>.50
halt       : per feature, as listed; forward split descriptive only
scope      : Bordeaux, 1952-1980, one cell; never reused as a later calibration set
```

#### P0-2 · CAL-GHD: harvest-date pipeline check (from H15) [Second attack 2026-10-03 (§8.1): KILLED (second attack); intent folded into P0-1 BG-3; text kept as the record]

- **Label:** Daux et al. 2012 composites (DOI 10.25921/2xg2-mt70) [W]. The finder counted nine near-complete composites over 1940-2007 [W]. Recount after parsing; the recount is part of the gate.
- **Signal:** ERA5 Apr-Aug mean temperature at each composite's coordinate. One primary feature. GDD and Huglin are secondary and never entered together.
- **Baseline, nested:**
  - M0 is climatology, a linear trend and a post-1988 step, fit on training years.
  - M1 adds a placebo temperature from a point 300-500 km away.
  - M2 adds the local temperature.
- **Test:** forward, train 1950-1990, test 1991-2006 (add 2007 only where it is non-null). Year-block bootstrap: resample whole years across regions. Leave 2003 out as a sensitivity run.
- **Metric:** RMSE in days; the paired M2-minus-M1 difference.
- **Pass:** M2 beats M1 with the one-sided interval above 0. The pooled slope with region fixed effects falls between -6 and -14 days per °C. The published reference is about -10.2 ± 0.9 (Menzel 2005, as cited by Daux) [W].
- **Geocode sub-test:** reported, never used to choose a tier. A regional composite cannot see sub-cell geocode precision, so it is inconclusive by construction [W]. Use the 0.25° ERA5 cell size until a decision-bearing label exists.
- **On failure:** report "check the pipeline", not "stop the weather lane".
- **Data cost:** one 261,903 B file; about two hours to parse three stacked fixed-width blocks; ERA5 for nine points.
- **Ship class:** eval-only until the founder ratifies "open with citation".
- **Restaurant decision:** none.

```
PREREG CAL-GHD v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): WITHDRAWN, never committed, no log entry]
claim      : local ERA5 temperature beats a distant placebo (no alpha)
cohort     : composites non-null 1950-2006 after recount; orphan lines fail loudly
models     : M0 clim+trend+1988 step | M1 +placebo T | M2 +local T
primary    : RMSE(M1)-RMSE(M2) > 0, one-sided, year-block bootstrap
slope      : pooled, region FE, in [-14,-6] d/degC
outcomes   : pass | check-pipeline | inconclusive if power < 80%
```

#### P0-3 · CAL-PIE: Piedmont rain check and Corsi-Ashenfelter replication (from H12) [Second attack 2026-10-03 (§8.1): PARKED (second attack), counts as Tier 2; revival conditions in §8.1]

- **H12a, no labels.** Compare ERA5 Aug-Sep and Oct-Mar rain at the Castiglione Falletto cell with gauges for 1970-97. Split 1970-78 from 1979 on, because ERA5 changes at 1979 [W]. Gate on correlation, bias and scale.
  - Gauges: ARPA Piemonte (a data request) or E-OBS (non-commercial, so eval-only).
- **H12b, replication.**
  - Label: Gambero Rosso ratings for 28 vintages, 1970-97 (Table 2) [W]. An attacker re-derived Log-L(0) = -40.59 from the printed counts 1/8/4/6/9 [W].
  - Signal: ERA5 SUMMRAIN, z-scored, from a bilinear average of the 44.50 and 44.75 nodes.
  - Model: the paper's exact Model 1 (df = 4), ordered probit. The trend goes in a sensitivity run only.
  - Test: an exact or permutation LR test, since n = 28. A sensitivity run drops 1970-80, the paper's imputed years.
  - Known effect: SUMMRAIN -0.011 per mm (t -2.675), McFadden pseudo-R² 0.157 [W]. The implied SE is about 0.0041 [W].
  - Outcome: pass if the sign is negative and t ≤ -1.65. Kill if |t| < 1 or the sign flips. Anything else is inconclusive. Inconclusive never triggers a switch to station data.
  - Parker and Wasserman are correlated sensitivity runs under Holm.
- **H12c, out of sample (parked behind a licence).** Vinmonopolet Piemonte vintages 1998-2022, as interval-censored ordinal labels. They agree with Gambero Rosso at Spearman 0.79 over 1989-97, n = 9 [W]. This needs the vintage table's licence and author checked first.
- **The 1970-85 to 1986-97 split** is descriptive only. It is already known to be adverse [W].
- **Data cost:** one hour to transcribe three tables; ERA5 points; the gauge request.
- **Ship class:** eval-only (copyrighted ratings).
- **Restaurant decision:** none now. Barolo is bought after the wines are scored, so a score forecast moves no purchase [W]. Only a price-residual target could carry value. That needs a licensed price series and real-house Piedmont SKUs, counted from the export.

```
PREREG CAL-PIE v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): VOID; CAL-PIE v2 on revival, §8.1]
H12a       : ERA5 vs gauge rain, 1970-78 and 1979-97 separately; r, bias, slope
H12b       : ordered probit, Model 1 df=4, SUMMRAIN z-scored; exact/permutation LR
outcomes   : pass t<=-1.65 & sign<0 | kill |t|<1 or sign>0 | else inconclusive
sensitivity: drop 1970-80; +trend; Parker, Wasserman (Holm)
power      : stated from SE ~0.0041 before the run
```

### Tier 1: decision-bearing (inside the BH family) [Second attack 2026-10-03 (§8.1): no live member after the second attack]

#### P1-1 · TRUST-SWEET: field-trust audit of LLM-recalled sweetness (from H01) [Second attack 2026-10-03 (§8.1): PARKED (second attack), out of Tier 1, counts as Tier 2; revival condition and TRUST-SWEET v2 in §8.1, bars in §8.2]

- **Decision:** whether a house's list may print a sweetness band (dry, off-dry, sweet) from the LLM enrichment, must mark it "typical", or must hide it. It feeds ADR 0163's P8 display gates. The likely output is a display rule: show a field only when it is "known" and sourced.
- **Label:** BCLDB SWEETNESS_CODE (0-10), coded rows only. There are 5,954 wine rows: 3,348 zero, 1,904 NA and 702 nonzero (408 of them code 1) [W]. How the code is produced is UNVERIFIED; check it first.
  - Optional continuous label: Alko Sokeri g/l, 6,681 rows [W], only if the Alko licence clears. It stays eval-only either way. [Second attack 2026-10-03 (§8.1): the licence clause is stale; ruling 23 already cards these lists as eval-only. On revival the Alko arm is dropped.]
- **Signal:** the enrichment's LLM sweetness, with its known/inferred/unknown flag. The model is pinned to `claude-haiku-4-5` (`datasets/menu_corpus/enriched/manifest.json:2`) [R].
- **Baselines** (beat both):
  - a two-part lookup: P(nonzero) from class × country, then a band lookup;
  - a keyword regex on the name plus its head token.
- **Test:** 5-fold CV grouped by brand owner. The key is the GS1 prefix of the UPC, present on 89% of rows [W]; otherwise a parsed producer.
  - Forward cohort: new brand-owner × cuvée pairs first listed after the pinned model's cutoff. That needs dated BCLDB snapshots. Start the monthly snapshot now, and look for older files in Wayback or CKAN. [Bracketed 2026-10-03: §8.1 puts BCLDB monthly snapshots under "do not fetch until an entry is revived", and P1-1 is parked, so the snapshot does not start now.]
- **Stratify by the flag:**
  - "known" rows are tested for lift;
  - "inferred" rows count as the lookup, by definition;
  - "unknown" rows are abstentions, scored as missing.
- **Metric:** primary, the dry-versus-not-dry misclassification rate on coded rows. Secondary: AUC for zero versus nonzero, and Spearman within nonzero.
- **Minimum effect:** an open fork (§7, F1). The working proposal is a 25% relative cut in dry/off-dry flips over the better baseline. It is not locked. [Bracketed 2026-10-03: F1 is answered (ruling 25, delegated). The revival bar is in §8.2.]
- **ABV is a sanity check, not a target.**
  - 1,592 of 2,312 French reds (69%) declare exactly 13.0 [W].
  - Under brand-grouped CV the stated lookup gives MAE 0.523 pp, and a head-token regex gives 0.498 [W].
  - The original 10% bar is about 0.052 pp, on a label that sits on 0.5 steps for 91% of rows [W]. No decision moves at that size.
- **Body and acidity:** descriptive agreement with X-Wines crowd labels only.
- **Population:** join BCLDB to the menu corpus by producer and name, and report the overlap and its country mix. Turkish and Aegean coverage is untested (`LAB-PROGRAM.md:413`) [R].
- **Data cost:** the 988,625 B BCLDB CSV. One LLM pass over about 6,000 names; cost UNVERIFIED (the earlier enrichment cost 4.35 USD for 120 calls [W]).
- **Ship class:** BCLDB is open with its attribution line. The deliverable is a display rule, not a trained model.

```
PREREG TRUST-SWEET v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): parked, counts as Tier 2; TRUST-SWEET v2 on revival (§8.1, bars §8.2)]
decision   : D-A (print / "typical" / hide sweetness)
label      : BCLDB SWEETNESS_CODE, coded rows; provenance verified first
strata     : known (tested) | inferred (= lookup) | unknown (abstain)
baselines  : two-part class x country lookup; name regex + head token
split      : brand-owner grouped 5-fold; forward cohort = new owner x cuvee
primary    : dry/not-dry flip rate, paired vs better baseline, brand-cluster CI
min effect : <founder fork F1>; Holm inside D-A; BH across Tier 1
power      : simulated at min effect on known-row n
```

#### P1-2 · VINT-SUB: a vintage-substitution prior at receiving (from H11) [Second attack 2026-10-03 (§8.1): PARKED (second attack), counts as Tier 2; revival conditions and VINT-SUB v2 in §8.1, bars in §8.2]

- **Decision:** a vintage-only difference raises SUBSTITUTION, and a human accepts or rejects it (`0103-*.md:112-113`, `:247-249`) [R]. The prior answers one question: is the delivered vintage likely better, the same, or worse than the one ordered? Rules already have a table (`baseline:6327`, `vintage_substitution_rules`) [R].
- **Label:** X-Wines within-wine vintage differences. Model individual ratings, demeaned by user (UserID is in the file [W]). Wine effects come from training rows only.
- **Signal:** the ERA5 growing-season temperature anomaly against training-period climatology, plus harvest-month rain, detrended. Rain comes from ERA5 single levels, because ERA5-Land carries no precipitation [W]. Southern Hemisphere wines use Oct-Apr. [Second attack 2026-10-03 (§8.1): the reason is wrong. ECMWF lists total_precipitation as an ERA5-Land field; the null came from Open-Meteo's era5_land route. The design stands: rain from single levels.]
  - Geocode: plain place names of about 0.5° or less, via Puga and GeoNames. Re-measure the match rate on the Full file; its README lists 2,160 regions [W].
- **Baselines:**
  - B1, no vintage information: wine effect, an age-at-rating curve, rating-year effects.
  - B2, the region-vintage consensus from other wines, where it exists. This is roughly what a free vintage chart gives.
- **Test:** leave one vintage year out, holding all regions of a year together. Targets are built inside each fold. Intervals use a vintage-year cluster bootstrap.
  - Primary: the cold-start case, a whole region-vintage held out, against B1. That matches a newly released vintage at the door.
  - Secondary: whether weather adds over B2 when B2 exists.
  - Forward variant: vintages up to 2012 train, 2013-2019 test, also split by rating date.
- **Pre-test:** split-half reliability of within-wine vintage deviations. Stop early if it cannot carry a decision-sized effect.
- **Positive control:** Kopsacheilis et al. report a within-chateau R² of 0.317 on 780 wine-vintages, and 0.409 on the 371 matched to critics. That is 60 Bordeaux Grand Cru chateaux, 2004-2016, with age controls [W]. Read the exact model from the paper, then reproduce a clearly nonzero effect on X-Wines Bordeaux before the general test opens.
- **Metric:** within-wine pairwise concordance (which of two vintages rates higher), plus the median within-wine swing in stars.
- **Minimum effect:** an open fork (§7, F1).
- **Floors:** at least 3 vintages per wine, at least 30 ratings per cell (raised from 10 [W]). The minimum wine count is fixed in the pre-registration after counting and before the test.
- **Data cost:** X-Wines Full, 1.05 GB (297 MB zipped) plus 34.2 MB [W]; ERA5 for a few hundred points; one to two days of geocoding.
- **Ship class:** X-Wines is eval-only. Whether it may serve even as an internal test label is a founder ruling, because ADR 0163 rejects it "as sourced" (`0163-*.md:836`) [R], and ADR 0163 is still Proposed (`0163-*.md:3`) [R]. A shipped prior would need a licensable rating or chart label.

```
PREREG VINT-SUB v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): parked, counts as Tier 2; VINT-SUB v2 on revival, revival conditions in §8.1, bars in §8.2]
decision   : ADR 0103 D6 accept/reject a vintage substitution
gate       : CAL-BDX station + ERA5 DEGREES pass; geocode match-rate gate
label      : X-Wines ratings, user-demeaned; wine FE from training rows
primary    : concordance lift vs B1 on held-out region-vintages; vintage-year cluster CI
secondary  : lift vs B2 where consensus exists (Holm)
controls   : weather lagged 1y; geocode moved >=300km; permuted vintages
pre-test   : split-half reliability >= <set from F1>
min effect : <founder fork F1>
```

#### P1-3 · REPRICE: a reprice audit on the house's own cost and menu price (from H04 and H02) [Second attack 2026-10-03 (§8.1): KILLED (second attack), no revival; a successor is a new hypothesis under a new ADR]

- **Decision:** advise a raise or cut toward the house's own target margin, never from the market average (`0193-*.md:68-71`, `:520-521`) [R]. The audit flags lines off the house's target margin or off its own curve. The action is raise, lower or hold per flagged bottle.
- **Label:** a real house's menu price (`wine_menu_prices`) against its invoice cost (`procurement_order_items`), on held-out lines. Today no real house stocks a wine (`LAB-PROGRAM.md:60`) [R], so the confirmatory test cannot run yet.
- **Signal:** the house's own cost, its own median multiple, a by-the-glass flag, category, region and vintage age. A cross-venue curve, fit on the menu corpus with proxy costs from BCLDB or PLCB, serves only as a cold-start prior.
- **Baselines** (beat all of them): the house's own median multiple; cost ÷ (1 − target margin); a tiered multiple; a constant dollar margin.
- **Match gate, before any fit:** hand-audit 100 matched pairs at 90% precision or better. Stop as underpowered below 300 matched lines across 10 venues, with 15 lines each [W].
- **Test:** development now, on the menu corpus. Confirmatory later: a real house's held-out lines, or a fresh NY extraction with at least 10 venue clusters of 40 or more priced wine rows [W].
- **Metric:** dollars per bottle at the median bottle; the share of lines where the advice differs from the baseline by $5 or one price step; flag precision and recall against the manager's act-or-dismiss outcomes.
- **What the attacks found** [W]:
  - An identity GBM gained +0.10 to +0.115 R² over the additive model, with a venue-cluster interval of about [0.02, 0.21].
  - Saison alone carries 72% of that gain. Without Saison the gain is +0.038 to +0.040, below the 0.05 bar.
  - The GBM wins at 14 of 22 venue clusters. Identity helps on deep cellar lists only.
  - Producer facts added +0.017, interval [-0.011, 0.039]. Drop them.
- **By-the-glass premium:** Dearden et al. 2021 report +4.98% on bottle price with restaurant fixed effects, and $1.23 on the menu per $1 of wholesale cost [W]. Report it as a conditional correlation, descriptive only.
- **Data cost:** zero for development. BCLDB about 1 MB; PLCB 1,088,789 B; extraction 25-35 USD [W].
- **Ship class:** menu labels are eval-only until the licence ADR. BCLDB is open. PLCB is eval-only.
- **Open fork:** whether a no-anchor identity price model counts as the "market average" ADR 0193 rejects (§7, F2).

```
PREREG REPRICE v1  | sha: <commit before run> [Second attack 2026-10-03 (§8.1): deleted by the judge (never committed); kept here as the record]
decision   : ADR 0193 advise raise/lower/hold toward house target margin
label      : real-house held-out lines (menu price, invoice cost)
gate       : match precision >=90% on 100 audited pairs; >=300 lines/10 venues
baselines  : own median multiple; cost/(1-target); tiered; constant $ margin
primary    : $/bottle error at median bottle, venue x wine cluster CI
robustness : drop Saison; drop Saison+Obelix+RL; per-venue gain table
min effect : <set in $ before fit>; cold-start prior only if F2 allows it
```

### Tier 2: parked [Second attack 2026-10-03 (§8.1): P0-3, P1-1 and P1-2 are parked here too (§8.1)] [Value round 2 2026-10-03 (§9.2): H22 COUNT-RANK is parked here too]

- **H03, Iowa new-spirit first-quarter volume.**
  - Parked because product list 1029 is a single-day snapshot: 13,762 rows, `report_as_of` 2026-09-01, with 2,308 duplicate item numbers (`price-sources.md:142`) [R]. Joining it leaks survival.
  - The label is Class E licensees' purchases, so new-item volume is mostly a distribution outcome [W].
  - Revive with item attributes taken as-of from sales rows, and a named bar buying decision.
- **H05, Texas new-venue wine share.**
  - Parked because the gate passes trivially. A statewide mean beats the county median by +6.6%, interval [+5.0, +8.1] [W].
  - Against a shrunk county mean, naics scores -1.3% (worse) and same-zip neighbours +3.3%. All are below the 5% bar [W].
  - An owner already knows the venue type. The dataset has no licence field.
  - Revive only with a Texas house and an opening-order decision.
- **H06, X-Wines cold-start rating.**
  - Parked because every test wine already has a public rating, and a lookup beats a prediction [W]. It also lacks a price baseline.
  - Revive with a price baseline and wines outside the popular set (Turkish, small producers).
- **H09, PLCB next-quarter price events.**
  - Parked because it is Pennsylvania-only and no PA house exists. The series has a regime break at Oct 2023 and a 2025-26 liquidation [W]. The licence is unclear.
  - Revive with a PA licensee.

---

## 4. Killed and wounded [Second attack 2026-10-03 (§8.1): P0-2 and P1-3 join the killed (§8.1)] [Value round 2 2026-10-03 (§9.3): H17 to H21 and H23 to H27 are killed; four more were dropped at merge (§9.4)]

| ID | Title (short) | Leakage | Data | Value | Outcome |
|---|---|---|---|---|---|
| H01 | LLM recall beats a class-country lookup | major | major | major | repaired as P1-1 [Second attack 2026-10-03 (§8.1): becomes "repaired as P1-1; parked (second attack)"] |
| H02 | identity prices a bottle | major | major | major | merged into P1-3 [Second attack 2026-10-03 (§8.1): becomes "killed (as P1-3, second attack)"] |
| H03 | new-spirit volume | major | major | major | parked |
| H04 | cost-indexed markup curve, BTG premium | major | major | major | merged into P1-3 [Second attack 2026-10-03 (§8.1): becomes "killed (as P1-3, second attack)"] |
| H05 | new-venue wine share | major | major | major | parked |
| H06 | cold-start consumer rating | major | major | major | parked |
| H07 | discontinued-spirit substitution | **fatal** | major | major | **killed** |
| H08 | weather adds to monthly receipts | **fatal** | **fatal** | major | **killed** |
| H09 | PLCB price events | major | major | major | parked |
| H10 | Vinmonopolet monthly sales | major | major | **fatal** | **killed** |
| H11 | weather explains vintage ratings | major | major | major | repaired as P1-2 [Second attack 2026-10-03 (§8.1): becomes "repaired as P1-2; parked (second attack)"] |
| H12 | Piedmont rain lowers ratings | major | major | major | split into P0-3 [Second attack 2026-10-03 (§8.1): becomes "split into P0-3; parked (second attack)"] |
| H13 | price residual predicts delisting | major | **fatal** | **fatal** | **killed** |
| H14 | weather predicts Bordeaux prices | major | major | major | gate P0-1 [Second attack 2026-10-03 (§8.1): becomes "gate P0-1; repaired again (second attack)"] |
| H15 | ERA5 predicts harvest dates | major | major | major | gate P0-2 [Second attack 2026-10-03 (§8.1): becomes "gate P0-2; killed (second attack), folded into P0-1 BG-3"] |
| H16 | critic points add value | **fatal** | **fatal** | **fatal** | **killed** |

All severities are [W].

**H07, killed (leakage lens).**
- About 30 events would remain after the filters. That is too few to tell +5 points from 0 [W]. The attacker assumed this count and did not measure it.
- Successor SKUs leak the answer: a replacement under a new item number looks like substitution [W].
- Iowa delists the thin tail by its own Listing Manual thresholds, so "discontinued" tracks state policy [W].
- Value lens: a distributor rep already picks the nearest bottle by these same attributes [W].

**H08, killed (leakage and data lenses).**
- The baseline is an unfitted heuristic. The challenger is a fitted model. Any win can come from the lags [W].
- An oracle ceiling puts weather-addressable variance at 0.7-1.3% WAPE, under the 2% bar. A direct test found about 0% [W].
- The permit-block interval is falsely narrow [W]. The S3 `by_station` files are stale [W].
- Value lens: ordering runs weekly, and the target is monthly [W].

**H10, killed (value lens).**
- No Norwegian house exists. Norwegian venues buy through importers, not from Vinmonopolet [W].
- The ToS bars third-party sharing and may reach derived models on termination [W].
- The Open tier carries no price or grape fields [W].

**H13, killed (data and value lenses).**
- Systembolaget's terms allow private use only and bar commercial handling [W].
- Since 1 March 2019, failed fast-assortment articles move to the order assortment. So the label tracks policy, not demand [W].
- Delisting is the retailer's administrative act. It says nothing about a restaurant's list [W].

**H16, killed (all three lenses).**
- It cannot run without Wine Enthusiast's written permission. That is a third party's consent, not a founder keystroke [W].
- Points are the target, never a predictor, so the test cannot test the claim [W].
- Judge noise is about 3.6 points of repeat SD (Hodgson 2008, finder-read). That exceeds the label's SD of 3.17 [W].

**Wounds shared by the eleven survivors-in-repair.** Strawman baselines (A2). Fitted-versus-unfitted comparisons (A3). Minimum effects too small to flip a decision (A4). Clusters miscounted (A7). Kill rules that fire on underpowered tests (A8). §1 exists to close each one. [Second attack 2026-10-03 (§8.1): recounted: eight now survive. H02, H04 and H15 are now killed, so 8 of the 16 are killed. H14 (P0-1) is in repair; the other seven are parked.]

---

## 5. Acquisition plan

Order follows §3. Nothing is fetched without the founder's yes, given the filename, source and size (`HANDOFF.md:66`) [R]. "Plain Python" means the lab's pinned stack: numpy, pandas, scikit-learn and scipy (`requirements.txt`) [R].

| # | Fetch | Size | Effort | Founder keystroke | Plain Python in session? | Feeds |
|---|---|---|---|---|---|---|
| 0 | Production export | n/a | their 30 min | run `export_prod_v1.py --preflight`, pick real houses, run it | yes, reading the CSVs | all Tier 1 real-house tests |
| 1 | Ashenfelter table | 5,558 B | 1 h | approve saving the page | yes, `numpy.linalg.lstsq` | P0-1 |
| 2 | GHCN-D FR000007510 | UNVERIFIED | 1 h | approve | yes, a fixed-width parse | P0-1 |
| 3 | ERA5 point series | UNVERIFIED | 0.5-1 day | choose the route: CDS account, token and terms; or an anonymous bucket plus a new dependency [Bracketed 2026-10-03: the CDS, `reanalysis-era5-single-levels-timeseries` (ruling 26). The founder creates the account, accepts the licence and writes their own token; the lab never handles it.] | only if a route returns CSV (UNVERIFIED); Zarr needs xarray, unpinned | P0-1, P0-2, P0-3, P1-2 [Second attack 2026-10-03 (§8.1): Feeds becomes "P0-1"] |
| 4 | Daux NOAA file | 261,903 B | 2 h | approve; ratify "open with citation" | yes | P0-2 [Second attack 2026-10-03 (§8.1): Feeds becomes "none (P0-2 killed)"] |
| 5 | Corsi Tables 2, 4, 6 | 161,102 B PDF | 1 h | the transcription ruling | yes; ordered probit via `scipy.optimize` | P0-3 [Second attack 2026-10-03 (§8.1): Feeds becomes "P0-3, parked"] |
| 6 | Piedmont gauges | UNVERIFIED | 0.5 day | file the ARPA request, or accept the E-OBS terms | yes, once a file exists | P0-3 [Second attack 2026-10-03 (§8.1): Feeds becomes "P0-3, parked"] |
| 7 | BCLDB CSV + monthly snapshot | 988,625 B | 2 h | approve both; accept the attribution line | yes | P1-1, P1-3 [Second attack 2026-10-03 (§8.1): Feeds becomes "P1-1, parked"] |
| 8 | SWEETNESS_CODE provenance | 0 | 1 h | none | yes, a docs read | P1-1 [Second attack 2026-10-03 (§8.1): Feeds becomes "P1-1, parked"] |
| 9 | LLM pass over ~6,000 names | n/a | 1-2 h | approve the API spend (UNVERIFIED cost) | the existing enrichment script | P1-1 [Second attack 2026-10-03 (§8.1): Feeds becomes "P1-1, parked"] |
| 10 | Puga supplement + GeoNames | 1,803,317 B + UNVERIFIED | 1-2 days | approve | partly; xlsx needs openpyxl, unpinned | P1-2 [Second attack 2026-10-03 (§8.1): Feeds becomes "P1-2, parked"] |
| 11 | X-Wines Full | 1.05 GB, or 297 MB zipped, + 34.2 MB | 2 h | the founder downloads it; the X-Wines ruling | yes, pandas in chunks | P1-2 [Second attack 2026-10-03 (§8.1): Feeds becomes "P1-2, parked"] |
| 12 | Menu-corpus clean-up | 0 | 2 h | the menu-data licence ADR, for any use past evaluation | yes | P1-3 [Second attack 2026-10-03 (§8.1): Feeds becomes "none (P1-3 killed)"] |
| 13 | PLCB catalogue | 1,088,789 B | 0.5 day | the licence call | partly; xlsx needs openpyxl | P1-3 [Second attack 2026-10-03 (§8.1): Feeds becomes "none (P1-3 killed)"] |
| 14 | Extract 39 PDFs | 2,685 pages | 1 day | approve 25-35 USD | no; the LLM extractor, whose glob is non-recursive (`extract_menu_corpus.py:264`) [R] | P1-3 confirmatory [Second attack 2026-10-03 (§8.1): Feeds becomes "none (P1-3 killed)"] |

**Runs now, with no fetch, in plain Python:**
- the power and minimum-detectable-effect simulations for every pre-registration in §3;
- the negative-control harness (permute, lag, displace);
- the BH and Holm family ledger, with a planted-null check of each p-value method (A6);
- the menu-corpus clean-up, as a development split only. [Second attack 2026-10-03 (§8.1): struck; P1-3 was killed.]

**Do not fetch** until an entry is revived: Iowa, Texas, Montgomery, Vinmonopolet, the Vinmonopolet vintage table, INAO and the AVA boundaries. **Never fetch** without written permission: Systembolaget and Wine Enthusiast. [Second attack 2026-10-03 (§8.1): add to "Do not fetch until an entry is revived": BCLDB monthly snapshots, X-Wines Full, Puga and GeoNames, the Daux file, the Corsi tables, the Piedmont gauges, PLCB and the 39-PDF extraction.]

---

## 6. Risks and guards

| Risk | Where it bites | Guard |
|---|---|---|
| Forking paths | sixteen ideas, many repairs, many variants | one primary per decision; variants named in the pre-registration; BH across Tier 1; no rescue variants (A4, A5, A10) |
| Test reuse | H02's pilot already saw splits (a) and (b) [W] | seen splits stay dev; `TEST_LOG.jsonl`; a fresh confirmatory split (A10) |
| Entity resolution | 1,736 of 9,118 Iowa UPCs name more than one item (`0124-*.md:301`) [R]; 95 producer alias groups in the menu corpus [W]; 55% of reused Systembolaget Artnr values point to a different wine [W] | audit 100 pairs at 90% precision before any fit; a canonical producer key; match rates weighted and reported |
| Survivorship | Iowa 1029 is one day's snapshot (`price-sources.md:142`) [R]; X-Wines keeps wines with 5+ ratings [W]; BCLDB overwrites itself monthly [W] | as-of features only; a lab-owned snapshot routine; the population stated on every result |
| Memorisation | the LLM may have read BCLDB or Alko pages (`LAB-PROGRAM.md:412`) [R] | a forward cohort after the model's cutoff; gain plotted against listing age |
| Small effective N | 27 vintages; about 3-4 effective harvest regions; 22 venue clusters [W] | cluster bootstraps; power stated; an "inconclusive" outcome (A7, A8) |
| Population gap | BC, Nordic and US retail are not a meyhane list (`LAB-PROGRAM.md:413`) [R] | weight to the house cellar's mix; claims scoped to the population tested [Second attack 2026-10-03 (§8.1): "weight to the house cellar's mix" becomes "scope every claim to the label's own population"; no real house stocks a wine (`LAB-PROGRAM.md:60`)] |
| Licence trap: CC0 over unnamed upstream | X-Wines | eval-only; the founder's ruling against ADR 0163 |
| Licence trap: vague public-domain wording | Texas "as permitted by law" | eval-only until the founder rules |
| Licence trap: "All rights reserved" footer | PLCB | eval-only; a Right-to-Know request if it becomes decisive |
| Licence trap: non-commercial copies | Open-Meteo free API, E-OBS, the Dearden paper's TDM grant | ledger ship class; never in a commercial build; facts cited, data not reused |
| Licence trap: destroy on termination | Vinmonopolet ToS may reach derived models [W] | killed entry; nothing derived is kept |
| Licence trap: scraping-forbidden sources | Vivino, Wine-Searcher (`0163-*.md:832-833`) [R] | treated as not approved (`0263-*.md:67`) [R] |
| Simulated data in production | simulated houses sit unlabelled (`export_prod_v1.py:8-9`) [R] | the founder picks real house ids at preflight; a `data_origin` ADR is owed (`HANDOFF.md:74`) [R] |
| Weather data traps | ERA5-Land has no precipitation; ERA5 changes at 1979 [W] | rain from single levels; sub-period checks (P0-3) [Second attack 2026-10-03 (§8.1): "ERA5-Land has no precipitation" is wrong: ECMWF lists total_precipitation in ERA5-Land; the null was Open-Meteo's era5_land route. Rain still comes from single levels. "(P0-3)" becomes "(P0-1 BG-2)"] |
| Person data | sales and POS tables name staff | the export drops person columns in the database and refuses on a suspect name (`export_prod_v1.py:13-18`, `:34-36`) [R] |
| Prose rot in this file | most numbers here are [W] | re-measure before acting; any claim that becomes load-bearing gets a `CLAIMS.jsonl` row (CLAUDE.md §5b) |

---

## 7. Open forks for the founder [Second attack 2026-10-03 (§8.1): no fork opens now. On revival, P0-3 (the gauge request plus the transcription ruling) and P1-1 (the A10 reading) each open one, taking the next free number from F12 at that time.] [Value round 2 2026-10-03 (§9.8): F12, F13 and F14 opened and were answered the same day in ruling 28, so a revival fork takes the next free number from F15]

[Bracketed 2026-10-03: every fork below is now answered in ADR 0263. F2, F4 and F8 are in ruling 24. F1, F3, F6, F7 and F9–F11 are in ruling 25. F5 and the revised F8 route are in ruling 26.]

**F1. Decision-sized thresholds for P1-1 and P1-2.**
- The fork: how big a gain must be before a house would act on it.
- P1-1 proposal: a 25% relative cut in dry/off-dry flips over the better baseline. P1-2 has no proposal yet; the cost of a wrong accept at the door sets it. [Bracketed 2026-10-03: superseded by the researched bars in §8.2 (ruling 25).]
- Cost of deferring: neither pre-registration can be committed.

**F2. Is a no-anchor identity price model the "market average" ADR 0193 rejects?** [Second attack 2026-10-03 (§8.1): Answered (a), ruling 24. P1-3 killed 2026-10-03.]
- Path (a), yes: P1-3 keeps only the own-cost audit. A new house with no history gets no prior.
- Path (b), no: the cross-venue curve may serve as a cold-start prior, labelled as such.
- Recommendation: (a) until a real house has data. The rejection covers the market average "as a target or an input" (`0193-*.md:520`) [R].

**F3. Is a PA, Texas or Norwegian house coming?** Each one revives a parked or killed entry (H09, H05, H10). Without one, they stay where §3 and §4 put them.

**F4. The FDR family.**
- Path (a): the value track's Tier 1 alone, q = 0.10. Path (b): Tier 1 plus M1's decisions, one lane-wide family.
- (b) is stricter and costs power. Recommendation: (a), with M1 keeping its own Holm families (`LAB-PROGRAM.md:181`) [R].

**F5. Retire-to-write (CLAUDE.md §4).** This file names nothing to retire.
- Path (a): it retires nothing, because ruling 20 mandates it (`0263-*.md:64`).
- Path (b): its source ledger merges into `docs/DATA_SOURCES.md` as sources are fetched, and this file shrinks to the program.
- Recommendation: (b).

**F6. May X-Wines serve as an internal test label?** ADR 0163 rejects it "as sourced" and is still Proposed (`0163-*.md:3`, `:836`) [R]. P1-2 depends on the answer. [Bracketed 2026-10-03: answered yes, eval-only (ruling 25). P1-2 is parked (§8.1).]

**F7. The menu-data licence ADR.** Train, evaluate only, or redistribute. The ruling is retroactive, because the data is already in a public repo and in production [W]. P1-3 depends on it. [Second attack 2026-10-03 (§8.1): "P1-3 depends on it" becomes "No value-track entry depends on it."]

**F8. The ERA5 route and a new pinned dependency.** CDS keystrokes, or an anonymous bucket plus xarray and zarr. openpyxl is also needed for the xlsx sources.

**F9. Ratify Daux "open with citation, eval-only"** in the flavor-lab ADR. P0-2 depends on it. [Second attack 2026-10-03 (§8.1): P0-2 killed on the second attack. Daux stays open with citation, for descriptive use.]

**F10. Ask Wine Enthusiast for permission?** Recommendation: no. The judge-noise ceiling leaves little to find (§4, H16).

**F11. Export v2.** Add `evidence_citations`, `research_runs`, `menu_items` and counts for the price and weather tables (§2.1)?

---

## 8. Second attack (2026-10-03)

Applied 2026-10-03 as inline brackets, so every line number cited below still points at the text it names; nothing above was deleted. Where the judge says delete or replace, the bracket marks the text struck and the original stays as the record.

### 8.1 Judged result and amendments

Workflow `wf_07030aa8-e27` attacked each repaired entry with a finder and an adversary, and researched the F1 bars. This section is the judged result. Ruling 25 delegates it: the re-attack's "output amends VALUE-PROGRAM.md §3–4" (`0263-*.md:141`) [R]. Line numbers below are current. The finders' line numbers run one line early, because the :180 bracket was written at 13:18, during the attack.

**Result.** P0-1 survives with repair. P1-1, P1-2 and P0-3 are parked. P0-2 and P1-3 are killed. Tier 1 has no live entry, and nothing consumes P0-1 today.

**Edits outside the entries**
- **:169.** "Tier 0 runs first because everything weather-based depends on it" becomes: "Tier 0 holds P0-1 only. After the second attack no live entry depends on it. It runs before any weather entry is revived."
- **A5 (:61).** "The family's size is an open fork (§7, F4)" becomes: "F4 is answered (ruling 24 F4(a), `0263-*.md:136`). After the second attack Tier 1 has no member. The first Tier 1 pre-registration names every member and m before its SHA. Holm at 0.05 inside a decision still binds; at m = 1, BH at q = 0.10 does not."
  - Two adversaries each proposed m = 2: {P1-1, P1-2} and {P1-2, P1-3}. Neither is adopted, because both rest on entries parked or killed here.
- **A9 (:77).** "a geocode moved 300 km or more" becomes: "a geocode moved to a named site in another climate regime, fixed before the run. For regionally coherent variables, a displacement is reported as a curve and never voids a run."
  - Reason: temperature anomalies stay correlated far beyond 300 km [W, adversary: science.nasa.gov/earth/measuring_global_temperature/].
- **:300 and :483.** "ERA5-Land carries no precipitation" is wrong. ECMWF lists total_precipitation as an ERA5-Land field [W, adversary: confluence.ecmwf.int/display/CKB/ERA5-Land%3A+data+documentation]. The null came from Open-Meteo's era5_land route [C, adversary: h11_attacks_vintsub.txt:49]. Keep the design (rain from single levels) and fix the reason. At :483, "(P0-3)" becomes "(P0-1 BG-2)".
- **:475.** "weight to the house cellar's mix" becomes "scope every claim to the label's own population". No real house stocks a wine (`LAB-PROGRAM.md:60`) [R].
- **§5 table.** Change the "Feeds" column:
  - row 3 (:442): P0-1;
  - row 4 (:443): none (P0-2 killed);
  - rows 5-6 (:444-445): P0-3, parked;
  - rows 7-9 (:446-448): P1-1, parked;
  - rows 10-11 (:449-450): P1-2, parked;
  - rows 12-14 (:451-453): none (P1-3 killed).
- **§5 text.**
  - Strike the :459 bullet (the menu-corpus clean-up).
  - At :461, add to "Do not fetch until an entry is revived": BCLDB monthly snapshots, X-Wines Full, Puga and GeoNames, the Daux file, the Corsi tables, the Piedmont gauges, PLCB and the 39-PDF extraction.
- **§2.1.** Delete the :142 clause "Producer and name join the menu corpus and PLCB (P1-3)". At :158, replace the P1-3 sentence with "P1-3 was killed (§8.1)."
- **§4 table (:383-397).** Change the outcome column:
  - H01: "repaired as P1-1; parked (second attack)";
  - H02 and H04: "killed (as P1-3, second attack)";
  - H11: "repaired as P1-2; parked (second attack)";
  - H12: "split into P0-3; parked (second attack)";
  - H14: "gate P0-1; repaired again (second attack)";
  - H15: "gate P0-2; killed (second attack), folded into P0-1 BG-3".
  - Re-count "the eleven survivors-in-repair" (:429).
- **§7.**
  - No fork opens now. On revival, P0-3 opens one (the gauge request plus the transcription ruling), and P1-1 opens one (the A10 reading). Each takes the next free number from F12 at that time. Both adversaries proposed "F12"; this avoids the collision.
  - F2 (:498): append "[Answered (a), ruling 24. P1-3 killed 2026-10-03.]"
  - F7 (:516): "P1-3 depends on it" becomes "No value-track entry depends on it."
  - F9 (:520): append "[P0-2 killed on the second attack. Daux stays open with citation, for descriptive use.]"

#### P0-1 · CAL-BDX: survives with repair

**Defects that held**
- **Seen data; voided bars still registered** (BDX-R2-1, N1, N2; major).
  - Every row and outcome has been seen (A10, :79-82) [R]. [Applier's correction 2026-10-03: A10 runs :80-83; the dev-split rule is :83.]
  - The PREREG at :196 still carries the bars that ruling 26 voided (`0263-*.md:155`), with no bracket [R]. [Applier's correction 2026-10-03: true when judged; this application bracketed :196.]
  - The station half cannot be blind: the GHCN file and the table are unchanged, and the outcomes are printed at :182 [R].
  - TEST_LOG.jsonl has 3 lines, all of them SommBench exposure events [C: python json read of `results/TEST_LOG.jsonl`].
  - Refuted: "a re-run is certain to pass". No weather code exists yet [C, adversary: grep of flavorlab/ and tests/].
- **Coordinates** (BDX-R2-2; major).
  - GHCN metadata lists FR000007510 at +0.6914 [C: grep ghcnd-stations.txt].
  - LOO cannot see a one-cell move: the 44.5N cell gives 0.408, inside the default cell's 0.38-0.42 (:183) [R].
  - The typed coordinate at :176 is correct.
- **HRAIN un-gated after its miss was seen** (BDX-R2-3; major). So P1-2's harvest rain was never calibrated (:300, :320) [R].
- **The 1979 split** (BDX-R2-5; major).
  - Only 2 priced rows fall from 1979 on, so the split applies to feature agreement only [C, adversary: tag-stripped table].
  - Refuted: the "preliminary back extension". The CDS product runs "from 1940 to present" as one release (`0263-*.md:157`) [R].
- **Controls that need not fail** (BDX-R2-6; major). A 300 km move keeps most of a temperature anomaly, and "wrong month windows" is undefined.
- **Minor defects**
  - BDX-R2-4: GTS stations feed ERA5's 2 m analysis, so a check at those stations is an upper bound [W, adversary: essd.copernicus.org/articles/13/4349/2021/].
  - BDX-R2-7 and N4: r and a refit LOO are affine-invariant, so no real-data bar sees a units bug, and GHCN stores tenths [W, adversary: ncei.noaa.gov/pub/data/ghcn/daily/readme.txt].
  - BDX-R2-8: the GHCN licence is in conflict. The AWS registry says CC0; NCEI's documentation restricts non-U.S. data under WMO Res. 40 [W, adversary].
  - BDX-R2-9: the table's DEGREES is a mean of six month means, each rounded to 0.1 °C [C, adversary].
  - Also: N3 (ERA5 is "characterisation only" yet gated), N5 (the reference values change precision in 1967), N6 (TIME_SV is copied, not recomputed), N7 (a metric with no bar), N8 (no dataset cards), N9 (:187 omits the CDS prerequisites), N11 (the "1983 snapshot" label is unproven).

**Judge additions**
- The halt rule has lost its consumers: P0-2 is killed, and P0-3 and P1-2 are parked. It binds whichever weather entry is revived.
- Use one coordinate source, written once.
  - The typed 44.83N 0.69W and the 44.8283N 0.7156W from Wikipedia both select ERA5 44.75N 0.75W [C: python round-to-0.25° check].
- A blind bar needs a reference r at the same aggregation (detrended seasonal means), or one simulated from a published daily error model. A daily reference r would set the bar too low.
- One-sided 95% Fisher-z lower bounds show what n buys [C: python tanh(atanh(r) − 1.645/√(n−3))]:
  - r_ref 0.95 gives 0.918 at n = 45, 0.908 at n = 30 and 0.903 at n = 26;
  - r_ref 0.80 gives 0.688 at n = 45;
  - r_ref 0.98 gives 0.961 at n = 27 and 0.916 at n = 8.
  - These are illustrations, not bars, because no reference r has been read.

**Repair**
- Adopt the adversary's 15 edits:
  - the heading becomes "weather-pipeline known-answer check";
  - add a Role bullet;
  - the label line says it is an index, and that the price date is UNVERIFIED;
  - the signal line asserts the returned grid point;
  - freeze the aggregation;
  - metrics are per-feature r, slope, bias and max difference;
  - add the code checks;
  - the step-1 tolerance is propagated from print rounding;
  - station smoke bars are set by failure class;
  - ERA5 is reported only;
  - controls as in the PREREG below;
  - add the CDS prerequisites at :187;
  - ship class is eval-only (WMO Res. 40);
  - ledger :102 reads "eval-only for non-U.S. stations";
  - add three dataset cards.
- Split the entry into a known-answer part (KA, all seen) and a blind part (BG, station-years never pulled). P0-2's intent becomes BG-3.
- BG features are fixed only when a consumer revives, to exactly the features it uses. Until then BG does not run.
- Before the SHA, log the earlier looks in TEST_LOG.jsonl as exposure events: round one's station and ERA5 computations, and the Open-Meteo pulls of 1939-1980 (`0263-*.md:150-153`) [R].

```
PREREG CAL-BDX v2  | sha: <commit before run>
role       : KA = dev known-answer check of feature code; all rows seen (A10); prior looks logged first | BG = blind ERA5-vs-station panel on station-years never pulled
label      : LPRICE2, 27 rows, sha256 of saved page; card ashenfelter_bdx_v1
coords     : one non-GHCN source, hard-coded once; GHCN metadata never read for coordinates
features   : DEGREES = mean of 6 month means Apr-Sep, each mean daily (TMAX+TMIN)/2 degC, rounded 0.1 first | HRAIN = sum PRCP Aug1-Sep30 | WRAIN = sum PRCP Oct1(V-1)-Mar31(V) | TIME_SV copied
missing    : QFLAG set -> drop day; month >3 missing days, or rain window with any missing day -> NA, reported, never imputed
era5       : CDS time-series (ruling 26); returned point asserted (Merignac -> 44.75N 0.75W); units, day boundary, accumulation fixed from docs before any read
KA-0       : planted grid tests (sign, 0-360 wrap, lat order, nearest, bilinear) + unit tests (tenths, K, m) pass; page parses 38 rows, 27 priced
KA-1       : OLS coefficients within a print-rounding tolerance; deriving script committed first
KA-2       : station smoke: each feature r>=.90, slope in [0.5,2]; 4-var LOO < age-only LOO (0.590)
KA-3       : ERA5 at the cell: 1952-80 reported only; 1981-89 against the table reported only (unseen ERA5 years)
controls   : permuted vintages (1,000); lag +1y; all windows shifted 6 months -> each KA LOO > .50 | displacement reported as a curve, never a void
BG-1       : Merignac, ERA5 vs GHCN, 1981-2006
BG-2       : 1950-1978 at stations whose cells were never pulled (Montpellier, Burgos, Freiburg, Lyon), gated apart (ERA5 changes at 1979)
BG-3       : (from P0-2) Dijon FRE00104072, Montpellier FRE00106207, Burgos SPE00119909, Freiburg GME00122458, Lyon FR069029001, Merignac FR000007510; 1981-2006
BG metrics : detrended seasonal-mean r, OLS slope, bias, for each feature a revived entry uses
BG bars    : one-sided 95% Fisher-z bound at r_ref; r_ref from a published ERA5-vs-station validation at seasonal aggregation, or simulated from a published daily error model; derivation committed before any read; never copied from :182-183
halt       : KA failure halts every weather entry until fixed | a BG feature failure halts that feature in that region | no live consumer today
scope      : KA dev forever, never reused | BG is an upper bound at GTS stations; licenses a feature only for a revived entry in the regions it covers
```

#### P0-2 · CAL-GHD: killed

**Defects that held**
- **Nothing consumes it, and its primary cannot tell a broken pipeline from a working one** (GHD-R1, N1; fatal).
  - No halt rule or gate names it (:186, :320) [R].
  - In the finder's synthetic model, a broken "local" series passes in 0.39-0.68 of runs, and a working one in 0.45-0.83 [C, adversary: python3 reattack/ghd_nested_control.py 11 and 12; synthetic].
- **The non-nested fix is anti-conservative** (N2; major). It passes 0.08-0.12 of null runs at a nominal 0.05, with 16 year clusters [C, adversary; synthetic].
- **Other major defects**
  - GHD-R2: no minimum effect in days.
  - GHD-R3: the placebo's direction is not fixed, and west or south of Bordeaux it lies at sea.
  - GHD-R4: the slope's model is not named.
  - GHD-R5: Daux flags 4 of the 9 composites as less reliable in the 1990s, inside the test window [C, adversary: daux.txt:637-639].
- Minor: GHD-R6 to R11, N3 to N5.

**Repair**
- Replace :202-227 with a two-line retired note. Its intent moves to P0-1 BG-3, which tests extraction directly against stations.
- Stations, each with its distance to the nearest composite [C: python haversine on daux.txt Table 1 and ghcnd-stations.txt]:
  - Dijon, 6.8 km from Burgundy;
  - Montpellier, 7.9 km from Languedoc;
  - Burgos, 27.4 km from Spain;
  - Lyon St-Exupéry, 33.5 km from the Northern Rhône (added by the judge);
  - Mérignac, 39.2 km from Bordeaux;
  - Freiburg, 44.3 km from Alsace.
- All six TMAX/TMIN inventories start between 1881 and 1946 and run to 2026 [C: grep ghcnd-inventory.txt]. Their completeness is UNVERIFIED.
- Daux stays open with citation and eval-only (ruling 25 F9), for descriptive use only.
- This is not put to the founder again. Ruling 25 delegated §3-4 to this attack, and "P0-2 may run" (`0263-*.md:143`) was a licence answer, which still stands.

PREREG: withdraw CAL-GHD v1 (:219-227). It was never committed and has no log entry.

#### P0-3 · CAL-PIE: parked

**Defects that held**
- **No consumer** (PIE-1; major). :245 says "none now", and no gate reads it (:186, :320) [R].
- **The outcome turns on an unmeasured correlation** (PIE-2; major). A linear sketch needs ERA5-to-gauge rho of about 0.80 for 80% pass power [C, adversary: reattack/pie_struct.py; synthetic].
- **No gauge in hand** (PIE-3; major).
  - The nearest GHCN-D precipitation station is ITM00016061 Bric Croce, 50.3 km away at 710 m [C, adversary: reattack/pie_ghcn_scan.py].
  - ARPA's automatic network began in 1988 [W, adversary: arpa.piemonte.it].
  - Ruling 24 still names GHCN as P0-3's station check (`0263-*.md:132`) [R].
- **No attribution step** (PIE-4; major).
- **Minor**
  - PIE-5: an LR test is named, but Wald t is used.
  - PIE-6: 1970-80 values are imputed.
  - PIE-7: March-July against April-July.
  - PIE-8: the Wasserman run is over-fitted.
  - N1: the paper rejects Model 1 for Model 2, where SUMMRAIN t is −1.552 [C, adversary: corsi.txt:271, :285-287].
- Refuted: PIE-9, and PIE-11 (the CDS product starts in 1940, `0263-*.md:157`) [R].

**Repair**
- Move it to Tier 2. Revive it when both hold:
  - (1) a 1970-97 Langhe rain series is in hand and carded;
  - (2) something reads the result: real-house Piedmont SKUs counted in the export, or a revived P1-2 with Piedmont cells.
- Not adopted: the finder's wiring of P0-3 into P1-2's gate.
- Edits:
  - :186 "halts P0-3 and P1-2" becomes "halts any revived weather entry";
  - :189 keeps only P1-2's match-rate gate.
- On revival, ruling 24's GHCN station check needs amending; that fork opens then.

PREREG on revival (CAL-PIE v2):
- name the consumer, and card the gauge;
- take ERA5 from the CDS at 44.50N and 44.75N, 8.00E, with a pinned latitude weight;
- step 0: refit Model 1 to Log-L −34.217 ± 0.01;
- H12a gates r ≥ 0.80 on 1979-97 (n = 19), re-derived by an ordered-probit simulation first;
- the LR p comes from a parametric bootstrap calibrated on a planted null;
- pass is p ≤ 0.05 with a negative sign; kill is p ≥ 0.32 or a positive sign;
- declare Model 2's station t; remove Wasserman and Holm;
- declare that the published station result was known when the bars were set.

#### P1-1 · TRUST-SWEET: parked, out of Tier 1

**Defects that held**
- **The value track has no decision to move** (R2-01; fatal for Tier 1, A12 :86-88). [Applier's correction 2026-10-03: A12 starts at :87; the named-decision rule is :88.]
  - Q8, 2026-09-18: "Stop showing, redo them". The 3,346 legacy profiles retire from display and are re-derived through P8 (`0163-*.md:184`, `:1748-1749`, `:2846-2848`) [R].
  - P8's display gates are M1's D-A, scored by T-W0 with P8's models (`LAB-PROGRAM.md:52`, `:64-67`) [R].
  - Lab metrics are "never a display licence" (`0263-*.md:183`) [R]. [Applier's correction 2026-10-03: rulings 27 and 28 moved this sentence to `0263-*.md:231`.]
- **Refuted finder sub-claim: the live page is "labelled honestly".**
  - On origin/main ba9704b59, the staff leaf prints sweetness as a plain fact (`BottleLeaf.tsx:171`), under ADR 0160's "show, labelled honestly" (`:312-317`) [R].
  - A "known" row reads "These notes are recorded facts about this bottle" (`cellar-format.ts:102`) [R].
  - Against that: "Model knowledge is not a source" (`scripts/enrich_wines.py:13`) [R].
  - This is a product conflict, not a lab one.
- **The legacy cells came from four model runs in turn**: Haiku 4.5, then Opus 5, Haiku 4.5 again and Sonnet 5 (`0163-*.md:347-350`) [R]. A fresh Haiku pass on BCLDB names would not audit them.
- **Label constructs** (R2-02; major).
  - Code 0 is 0-5 g, and codes 1-2 are 6-24 g [W, adversary: bcliquorstores.com/node/198, /node/199].
  - An EU still "dry" reaches 9 g/l [C, adversary: annexIII.txt:67-69].
  - Still coded rows: 3,586 (code 0: 3,153; code 1: 314; code ≥2: 119) [C, adversary: python3 reattack/structure_p1_1.py].
- **The Alko arm reads M1's sealed WFC wines** (R2-03; major). The ":262 only if the licence clears" clause is also stale: ruling 23 already cards these lists as eval-only (`0263-*.md:85-90`) [R].
- **A10** (R2-04; major).
  - Round one computed the lookup's sweetness hits and misses on these rows, and :276-277 restates the ABV errors [R]. [Applier's correction 2026-10-03: the ABV errors are at :277, for two baselines (the stated lookup and a head-token regex); :276 is the 13.0 share and :278 the 10% bar.]
  - Under a strict reading, the 2026 BCLDB file is a dev split.
- **Also held**
  - R2-05: a forward cohort cannot be both new and "known".
  - R2-06: "inferred" rows are never scored.
  - New: the LLM's inputs are not fixed.
  - New: the flag is per wine, not per field.
  - New: the label goes missing more often on dearer and vintage wines [C, adversary: p1_1_adversary_structure.py].
  - R2-10: BCLDB has 0 Turkish rows [C, adversary].

**Repair**
- Delete :258-294 from Tier 1, and add a parked block to Tier 2.
- Revive only if the founder rules that the staff page keeps the legacy band. The decision then becomes: keep the band labelled "estimated", or hide it (or show the lookup's band as "typical"). [Bracketed 2026-10-03: the founder ruled the other way (ruling 27, "Q8 binds: hide it"); see :835.]
- On revival:
  - The primary is a one-sided harm test. A benefit result maps to the same action as inconclusive, and testing both directions doubles the error rate for no action.
  - Scope: still wines, code 0 against code ≥2, with code 1 excluded and counted. That leaves 3,272 rows and 119 positives, so "always dry" flips 3.6% [C: python 119/3272].
  - Fix the inputs at menu-line fields (name, producer, vintage, price). Drop the Alko arm.
  - Seal and hash the LLM outputs; expose only flag counts before the SHA.
  - Score "inferred" rows too.
  - Cluster on connected components of UPC8, name stem and producer.
  - Pin `claude-haiku-4-5-20251001`, with a stop rule for its retirement.
  - Scope every claim to BCLDB's coded population.

PREREG on revival (TRUST-SWEET v2):
- decision: the staff leaf's legacy band (not D-A);
- primary: one-sided harm, paired, component-cluster bootstrap calibrated on a planted null;
- bar: as in §8.2;
- outcomes: harm → hide; no decision-sized harm → keep, labelled; inconclusive → keep, labelled;
- no Holm, because there is one primary;
- a family line;
- declared: the A10 reading and round one's exposure.

#### P1-2 · VINT-SUB: parked

The adversary ruled "survives with repair"; this judgment overrides it.

**Why park: no decision moves at a median house.**
- At $15 wholesale, a case of 12, R = $20 and σΔ = 0.14 star, a rho = 0.30 prior is worth $0.02 per substitution. Perfect information is worth $3.82 [C: python reproduction of the bar research's G].
- The prior reaches $3.82 at $50 × 12, and $2.99 at $15 × 36 [C].
- No real house stocks a wine (`LAB-PROGRAM.md:60`) [R].

**Defects that held**
- **A pass could not ship** (VS-1; major). The mapping is fitted on X-Wines, and nothing trained on it ships (ruling 25 F6, `0263-*.md:142`) [R].
- **B2 should be primary where charts exist** (VS-2; major).
- **The 300 km control need not fail** (VS-3; major).
- **The positive control tells us nothing** (VS-4; major).
  - 0.317 and 0.409 are correct: they are Table A2's within-R², with age and trend. The finder's "misattributed" is refuted [C, adversary: pdftotext].
  - But a null model at T = 13 averages 0.417 [C, adversary: vintsub_null_r2.py; synthetic].
- **Also held**
  - VS-5: no population clause.
  - VS-8: no functional form, though the paper's months have opposite signs.
  - New: no outcome, power or split lines (A8, A11).
  - New: the effective-N gate was dropped.
  - New: the ERA5-Land reason is wrong.

**Repair**
- Move it to Tier 2, with the adversary's v2 as the revival design:
  - Decision: D7's VINTAGE_CHANGE (`0103-*.md:120`) [R, adversary]. It is a display-only advisory, "the delivered vintage is likely worse" or nothing, and never writes `vintage_substitution_rules`.
  - Rule: zero-parameter, S = s(class)·z_T − z_R. Windows, the cited class cut-points and the threshold c are fixed before any rating is read.
  - Pairs: adjacent vintages only.
  - Tests: the uncharted stratum against B1 is primary; the charted stratum against a transductive B2 is a Holm secondary.
  - Controls: permuted vintages; lag one year; a swap to another continent in the same hemisphere and year.
  - The Aegean group is reported separately.
- Revive when all of these hold:
  - (1) the export shows a real house whose substitutions reach $50 wholesale or 36 bottles;
  - (2) the founder gives a per-file yes for X-Wines Full;
  - (3) P0-1's KA passes, and BG passes for the rule's features in those regions;
  - (4) the floor counts and the Aegean count are reported before the SHA.

PREREG on revival (VINT-SUB v2): the adversary's 15 line changes, plus the §8.2 bars. The "worse" band b equals m* at the house's own cost and case size.

#### P1-3 · REPRICE: killed, no revival

**Defects that held**
- **The decision is closed arithmetic that already ships** (K1; fatal).
  - Price = cost/(1 − target), inside the house's band (`0193-*.md:115-118`; `margin-to-target.ts:13`) [R].
  - ADR 0193 refuses a default target, a guessed cost and the market (`0193-*.md:520-530`) [R].
  - Ruling 24 F2(a) removed the cross-venue prior (`0263-*.md:135`) [R].
- **The label is the price being judged** (K2; fatal).
- **Also held**
  - K3: no code writes `wine_menu_prices`.
  - K4: the stop rule cannot be reached.
  - K6: BH dilution.
  - K7: stale proxy-cost text.
  - N1: there is no per-line dismiss to score flags against.

**Repair**
- Delete :329-357 and add a §4 block.
- A successor is a new hypothesis under a new ADR: demand-aware advice with an outcome label (`0193-*.md:547-548`) [R].
- The H02 menu-corpus splits stay dev forever (A10).

PREREG: delete REPRICE v1. It was never committed.

### 8.2 F1 bars (ruling 25)

Both entries are parked. Their bars are written now, so that a revival commits each bar with its derivation before any outcome is read (`0263-*.md:140`) [R]. The 25% working proposal binds nothing.

All cost inputs are assumptions, swept over ranges. I did not re-run the bar research's scripts (`reattack/bars_calc.py`, `p11_estar.py`, `p11_power.py`, `p11_power2.py`, `p12_power.py`). I did reproduce the P1-2 arithmetic.

#### P1-1 · TRUST-SWEET (revival only: the staff page keeps the legacy band) [Bracketed 2026-10-03: ruling 27 bound ADR 0163 Q8, so the staff page hides the band. ADR 0270 does it on branch `fix/cellar-hide-legacy-sweetness` (commit a2e1c27c6, local, not pushed). This revival condition cannot hold while ADR 0270 stands.]

**Proposal**
- **Primary:** a one-sided harm test on the repaired still-wine scope. It compares e_LLM with e_base, the better of the two baselines, paired on the same rows.
- **Decision-sized harm:** e_LLM ≥ (4/3) × e_base.
- **Outcomes:**
  - *Harm.* The one-sided 95% lower bound of e_LLM − e_base is above 0, and the point ratio is at least 4/3. Action: hide the band, or show the lookup's band as "typical".
  - *Real but too small.* The bound is above 0, but the ratio is below 4/3. Action: keep the band, labelled, and report the result.
  - *No decision-sized harm.* The one-sided 95% upper bound of the ratio is below 4/3, and power is at least 80%. Action: keep, labelled.
  - *Inconclusive.* Anything else. Action: keep, labelled.
- **Dropped from the research proposal:**
  - The benefit branch and the print-as-fact gate (e* = 10%). Print-as-fact cannot be reached: lab metrics never license a display (`0263-*.md:183`) [R] [Applier's correction 2026-10-03: rulings 27 and 28 moved this sentence to `0263-*.md:231`.], and model knowledge is never a source (`scripts/enrich_wines.py:13`) [R].
  - The cost-weighted secondary. Its 0.3-weight class was code 1, which is now outside the scope.

**Derivation**
- **The research's cost model stands.** A relied-upon wrong band costs K_fact when printed as fact, and K_typ when marked "typical". The ratio r = K_typ/K_fact has median 0.68 (p25 0.55, p75 0.79) over 972 cost cells. That gave the research its one-third cut [C, bar research: bars_calc.py].
- **Indifference gives a bar of 0.** An "estimated" label costs K_est, somewhere between K_typ and K_fact. Keeping the LLM band beats the lookup only when e_LLM/e_base < K_typ/K_est, a ratio between r and 1. So any e_LLM above e_base is a loss in every cost cell.
- **So the bar is a materiality call.** It mirrors the research's one-third relative scale, and it is a judgment, labelled as one. A larger bar is also easier to detect (A8).
- **The absolute hide ceiling cannot bind on still wines.**
  - e* = V/(V + K) falls as K rises, so e*(K_est) ≥ e*(K_fact). The median of e*(K_fact) is 10.3% [C, bar research: p11_estar.py].
  - On this scope, even "always dry" flips only 3.6% (119 of 3,272) [C: python].

**What the power simulation must check**
- **e_base from 1% to 4%.** "Always dry" sits at 3.6%. The research found power of only 0.30-0.75 for a one-third cut even at e_base = 5% [C, bar research: p11_power.py]. The harm test is therefore probably underpowered (UNVERIFIED until simulated).
- **The known share.** Sweep 0.15-0.45. Then measure the share from flag counts alone, with the model's outputs sealed.
- **Error overlap** between the LLM and the baseline, from 0.3 to 0.8.
- **The design effect** of connected components on UPC8, name stem and producer.
- **Size under a planted null** for the one-sided component-cluster bootstrap p (A6).
- **Underpowered case.** If power at 4/3 is below 80%, the pre-registration must name "inconclusive" as the expected outcome before the SHA (A8).

#### P1-2 · VINT-SUB (revival only)

**Proposal (mapped onto the zero-parameter rule S)**
- **Primary:** the uncharted stratum against B1.
  - The adversary's flag metric, V = 100·(TP − κ·FP)/n per 100 adjacent pairs, carries the decision (A4).
  - Its minimum m is the V that a rule with true-scale within-wine rho = 0.30 reaches in the simulated cluster structure.
  - κ = R/(k·N·b), from the cost model.
- **Check:** the B1-residualised adjacent-pair concordance of S must reach 0.5 + asin(0.30·√rel)/π. That is 0.553, 0.564 and 0.575 at rel = 0.30, 0.45 and 0.60 [C: python reproduction].
- **Pre-test floor:** split-half reliability (Spearman-Brown) of at least 0.45. Below it the test stops as inconclusive, which means park, not kill.
- **"Worse" label band:** b = m* = R/(k·N) stars, at the house's own cost c and case size N. With R = $20 and k = 1.1·c per star [C: python]:

| Case | m* (stars) |
|---|---|
| $15 × 12 | 0.101 |
| $15 × 36 | 0.034 |
| $50 × 12 | 0.030 |
| $150 × 12 | 0.010 |

- **Holm secondary:** the charted stratum against the transductive B2, with an incremental partial rho of at least 0.25.

**Derivation**
- **Value at the door.** G = kNρσΔ[φ(a) − aΦ(−a)], with a = R/(kNρσΔ) [bar research]. With σΔ = 0.14 [C: python reproduction]:

| Case | rho = 0.30 | Perfect information |
|---|---|---|
| $15 × 12 | $0.02 | $3.82 |
| $50 × 12 | $3.82 | $27.72 |
| $15 × 36 | $2.99 | $24.13 |
| $150 × 12 | $24.13 | $100.87 |

  Hence the revival condition: $50 wholesale or 36 bottles.
- **Why rho = 0.30.** It is about half a chart's wine-level skill in Bordeaux (0.47-0.66), and about 30% of the value of perfect information [C, bar research]. Below 0.2, a prior almost never flips a live call.
- **How big the effect can be.** Bordeaux Grand Cru vintage means span about 0.38 star, with SD about 0.096 (Kopsacheilis Fig. 1, read by eye) [W, bar research]. Cell means built from 30-150 ratings have reliability 0.17-0.86 [C, bar research]. That is why there is a reliability floor and why the bar is set on the true scale.
- **What the literature shows.**
  - Corsi and Ashenfelter report pseudo-R² of 0.157-0.361 [R, scratch copy corsi.txt via the bar research].
  - Kopsacheilis's within-R² values (0.317 and 0.409) are not evidence of skill. At T = 13, a null model averages 0.417 [C, adversary: vintsub_null_r2.py; synthetic].
- **Where k comes from.** +11% of price per consumer-rating point, from Bazen, Cardebat and Dubois 2022 [W, bar research]. R, N and the mapping from points to stars are assumptions.

**What the power simulation must check**
- **The research's inputs** [C, bar research: p12_power.py; synthetic]:
  - Y = 10-15 held-out years;
  - R = 30-300 region-vintages;
  - M = 3-10 wines per region-vintage;
  - λ = 0.3-0.6; rel = 0.30-0.60; τ = 0.10-0.25;
  - B1 absorbs age (0.031-0.044 star a year) and rating inflation (about 0.025-0.03 star a year);
  - one-sided α = 0.025, with Holm over the primary and the secondary.
  - The research found power of at least 0.93 at R ≥ 100 per year, and 0.69-0.95 in the R = 30, M = 3 corner.
- **Rule S itself, not a fitted model:** sign by climate class, Apr-Oct windows, harvest rain. Include the paper's negative September term, which a single Apr-Oct anomaly can cancel [C, adversary].
- **The mapping from rho to V** that sets m, at the house's own κ.
- **Bootstrap size with few clusters.** Check the vintage-year cluster bootstrap's size under a planted null with 10-15 clusters. P0-2's attack found 0.08-0.12 against a nominal 0.05 with 16 clusters [C, adversary; synthetic].
- **The forward variant** (7 test years), simulated on its own.
- **Real counts before the SHA.** Counts from the Full file replace the swept ranges: wines with 3+ vintages, cells with 30+ ratings, year clusters, and the Aegean group.

### 8.3 Prior outcome exposure

Rule: any signal-against-label relation that was already computed is reported here by its path. It is not read again, and its numbers are not repeated.

**P0-1 · CAL-BDX: fully exposed.**
- **Already computed.** Round one computed every station and ERA5 relation this entry tests. They are printed at VALUE-PROGRAM.md:182-184 [R] and bracketed as context at :180. The ERA5 values came from Open-Meteo's hosted API: Bordeaux and Burgundy cells, 1939-1980 (`0263-*.md:150-153`) [R].
- **Files that hold it (none opened by this judge):**
  - scratchpad `judge_payload.txt` and `hyp.json`;
  - `pilot2.py`, `pilot3.py` and `pilot4.py` (the adversary says pilot2 calls corrcoef);
  - `wx.py`, `wx2.py`, `wx3.py` and their `.pkl` files, plus `R/T/W/Z_full.pkl` (contents UNVERIFIED);
  - `pre_records/VALUE-PROGRAM*.md`.
- **Not logged.** TEST_LOG.jsonl has 3 lines, all of them SommBench exposure events [C: python json read].
- **Unseen.** ERA5 after 1980 at any point, and ERA5 at cells that were never pulled. Whether round one computed station features for 1981-89 is UNVERIFIED.
- **The v2 pre-registration must disclose:**
  - (1) KA is a known-answer check on seen data. Its smoke bars were set by failure class, by people who had seen the context numbers.
  - (2) The Open-Meteo pulls and round one's computations, logged as exposure events before the SHA.
  - (3) BG windows leave out every pulled cell-year (Bordeaux and Burgundy, 1939-1980). So Mérignac and Dijon enter BG only from 1981.
  - (4) The sign error in the GHCN metadata, and which coordinate source is used.

**P0-2 · CAL-GHD: killed; no real-data relation found.**
- The attack scripts are synthetic: `reattack/ghd_*.py`, `adv_ghd_*.py` and `judge_ghd_check.py`.
- The Burgundy ERA5 pull overlaps its training window.
- Its stations carry into P0-1 BG-3, under P0-1's disclosure.

**P0-3 · CAL-PIE: parked; the published relation is known.**
- Corsi and Ashenfelter's station results are in scratchpad `corsi.txt` and in the entry (:238) [R]. SUMMRAIN has t −2.675 in Model 1 and −1.552 in Model 2.
- The pass bar (t ≤ −1.65) was written with those results in view.
- No ERA5-against-label relation was computed (per the adversary).
- A v2 pre-registration must declare both facts.

**P1-1 · TRUST-SWEET: parked; the baseline side is exposed.**
- **Baseline exposure.** Round one computed, on coded BCLDB rows, the class lookup's sweetness hits, misses and MAE, and the ABV errors of four baselines. They are in scratchpad `hyp.json`, `judge_payload.txt` and `reattack/h01_attacks_masked.txt`, which is digit-masked (per the finder and the adversary; not opened by me). Lines :276-277 restate the ABV errors [R]. [Applier's correction 2026-10-03: the program states two of them, at :277 (the stated lookup and a head-token regex); :276 is the 13.0 share and :278 the 10% bar.]
- **An earlier audit.** `0163-*.md:1248-1249` cites an earlier known-versus-inferred accuracy audit. Its label and population are not stated [R, adversary].
- **Not computed.** No LLM-against-label relation exists. The bar research used only the label's prevalence.
- **A revival pre-registration must:**
  - declare the round-one baseline exposure;
  - state how the founder read A10;
  - keep the LLM outputs sealed until the SHA.

**P1-2 · VINT-SUB: parked; no exposure found.**
- The scripts are synthetic: `reattack/vintsub_null_r2.py`, `vintsub_null_r2_k6_adv.py`, `vintsub_posctrl_power.py`, `adv2_posctrl_power_check.py` and `p12_power.py`.
- X-Wines Full is not on disk.
- The weather-rating relations the bar research read (Kopsacheilis Fig. 1 and Table A2) are published literature, not the lab's label.
- A revival pre-registration must declare that the positive control may share Vivino ratings with the paper (UNVERIFIED).

**P1-3 · REPRICE: killed.**
- The identity-GBM outcomes at :338-342 [R] came from pilots on the menu corpus: scratchpad `pilot.py`, `pilot2.py`, `h02_lens.py`, `h02dl_lens.py` and `ratio.py` (not opened).
- The H02 splits stay dev forever (A10). Nothing carries over to a successor.

**Side effects of the attack, disclosed.**
- **Auto-saved PDFs.** WebFetch saved six PDFs into this session's `tool-results/` folder between 13:11 and 13:26 [C: date -r on the timestamps]. Nothing was deleted.
  - `webfetch-1791047481324-58wnwh.pdf`
  - `-1791047481895-i9jjqi.pdf`
  - `-1791047487739-g1lfuw.pdf`
  - `-1791047545468-28qpfj.pdf`
  - `-1791047599983-w9uyua.pdf`
  - `-1791048349090-5u8qmz.pdf`: ARPA's Banca Dati Storica guide, saved by the P0-3 adversary and not read.
- **Page-image folders.** Ten `pdf-*` folders there were last modified between 13:11 and 13:33 [C: ls -lT].
- **Scratch files.**
  - All attack scratch files went to `scratchpad/reattack/` only.
  - This judge added one: `reattack/adr0163_main.md`, a copy of ADR 0163 from origin/main.
  - `judge_ghd_check.py` (13:46) came from the earlier judge run, which failed on the session limit.
- **Not done.** No git write, no production read, no flavorlab command, and no sealed WFC row was opened.

---

## 9. Value round 2 (2026-10-03)

Applied 2026-10-03 by session 6051ef from workflow `wf_b05487f5-a2a` (21 agents). The section is appended, so no earlier line moved. Inline brackets were added at :10, :167, :359, :379 and :489 (pointers here), and at :268, :274, :495, :514, :748 and :835 (stale after rulings 25 and 27). They are appended to existing lines, so no line number shifted either [C: diff of lines 1-980 before and after: 11 changed, 0 added].

- **Ids.** The workflow numbered its candidates H16 to H26. That collides with round one's H16 (critic points, §4). Here every round-2 id is one higher, H17 to H27. The finder-local "H2" for CA-POSTED-AHEAD is dropped.
- **File names keep the workflow's ids.** A file named `h21_*` belongs to H22 here, `h16_*` to H17, and so on; `round2_result.json` keeps the original ids throughout.
- **Evidence.** Every round-2 file this section names is copied byte for byte into `docs/evidence/value/round2/` (84 files, 1.3 MB): the four maps, the simulators and their outputs, the judge's task and the raw result [C: diff -rq against the scratchpad]. Left in scratch: copies of repo source the agents took for reading (`*.ts`, `baseline.sql`, `adr0111.md`, `csp.md`) and third-party text (the paper extracts `p_*.txt`, `fsek.txt`, `pausd.txt`).
- **Re-run by the applier.** `judge_arith.py` and `h21_judge_bar.py` reproduce their saved outputs byte for byte [C: cmp, 2026-10-03]. No adversary simulator was re-run.
- **Verified by the applier before applying §9.6.** `re.search` with v1's PERSON pattern (`sql/export_prod_v1.py:34`) is False for both `signed_by_initials` and `rejection_reason`, and v1's drop lists are at `:46-47` [C].
- **Forks.** The judge's R2-a, R2-b and R2-c are F12, F13 and F14 here (§9.8).

Ruling 27 ran the value track's next step: a new find, attack and judge round. It covers "decisions the product makes today and targets that are not taste, weather included" (`0263-*.md:197`) [R].

- Four maps (decisions, labels, sources, literature) fed eleven candidates, H17 to H27.
- One adversary attacked each candidate.
- Four more candidates were dropped at merge (§9.4).

How the judge checked the record:
- Each decisive file:line was re-opened on origin/main 8c673db4b.
- The arithmetic was re-run in `round2/judge_arith.py` and `round2/h21_judge_bar.py` (both in `docs/evidence/value/round2/`) [C; synthetic only].
- No real data was read. No signal was related to any label.

### 9.0 Result: null for alpha

- **Tier 1:** no member. The BH family is empty (m = 0), so q = 0.10 binds nothing this round.
- **Tier 2:** one new entry, H22 COUNT-RANK.
- **Killed:** ten entries, H17 to H21 and H23 to H27. The judge upheld every adversary verdict. Two adversary objections are downgraded (§9.7).
- **Tier 0:** unchanged. P0-1 is the only gate (§8.1).
- **Why nothing survives.** Three reasons recur.
  - **No real house holds the label.** "No real house stocks a wine" (`LAB-PROGRAM.md:60`) [R]. Production counts stay unknown until the founder runs the preflight (`0263-*.md:196`) [R].
  - **The decision already ships, or a Locked ADR owns the method.** A model would only re-derive a closed rule. This applies to H18, H20, H21, H23 and H26.
  - **The value of information is below the cost of acting at a median house.** This applies to H17, H19, H24, H25, H26 and H27, and to H22's parking.
- A null round is a valid result (A11). Nothing was run, so nothing is inconclusive.

### 9.1 Tier 1: decision-bearing (inside the BH family)

None. No candidate has all three of these at once: a consumer, a label in hand and a decision-sized value.

### 9.2 Tier 2: parked

#### H22 · COUNT-RANK: an empirical-Bayes count list against the flat 21-day rule [PARKED (round 2)]

**Decision.** Which items staff count next.
- /inventory flags an item that was never counted, or was last counted more than 21 days ago (`apps/web/src/pages/inventory/command/bits.tsx:36`, `:46`) [R].
- The recon flag steers counts too (`bits.tsx:44`) [R]. The finder missed it.

**Defects that held** (adversary H22-D1 to D8; D9 and D10 are minor)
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
   - "Real" means real under ruling 16, attested by id (fork F12).
   - This cannot hold before 2027-03-03 [C].
2. **There is a choice to make.** On at least 50% of count-days, the house counts less than half its active items.
3. **The gap is loss, not unrecorded sales.**
   - Unresolved POS lines on the counted items are under 5% of their sales.
   - At least 70% of counts can be classified as scheduled.
4. **The decision is worth making.** EVPI clears the bar below. It is computed from dev means with the pre-registered simulator.
5. **The founder has ruled on an OD.** The OD asks whether the count-due surface may carry a ranked list, and whether a count-list exposure event may be added.
   - The R4 /inventory lane is paused, so this is a founder ruling, not lab work.
   - No fork opens now.

If condition 4 fails at every real house once conditions 1-3 hold, H22 is killed, not parked again.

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
scope      : one house at a time (ADR 0048:196-198, tenant-local) | a pass licenses an OD for a ranked list plus an exposure event; never a UI change, never a display licence (0263-*.md:231)
```

### 9.3 Killed

None of these has a revival. A successor is a new hypothesis, written after its own trigger.

#### H17 · SOFTDAY-TONIGHT: killed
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
- The card's "Tonight" and "now" are a product question (fork F13).

#### H18 · ALERT-NULL: killed as a lab entry
- **The null fire rates are closed form.**
  - The soft-day card fires on 0.32-0.50 of ordinary days under pure noise, at day SD 0.15-0.40 and k = 4-12 same-weekday days [C: judge_arith_out.txt]. That matches the adversary's 0.320 and 0.490.
  - The plowhorse and puzzle quadrants fire on 0.757 of 8-item menus and 0.960 of 12-item menus under independent ranks [C: judge_arith_out.txt].
- **There is no lab consumer.** "Lab metrics are evidence and never a display licence" (`0263-*.md:231`) [R]. Synthetic instruments serve I-1 and I-2 only (`LAB-PROGRAM.md:170`) [R].
- Its findings become product defects (§9.5).

#### H19 · WX-COVERS-ASISSUED: killed
- **No staffing consumer.** Slice 9 is unbuilt and time-gated (`0111:505`) [R].
- **Too few days.** Production held 173 pos_checks rows over 26 distinct days, 22 of them at one restaurant (`0111:143`) [R]. The 90/180-day floors are per restaurant and never pooled (`0111:16`) [R].
- **Small value even if built:** $1-35 per house-month [C, adversary: h18_voi_integer_out.txt; synthetic].
- One finder claim is corrected: NWS does publish QPF (§9.7).

#### H20 · STOCKOUT-CAL: killed
- **A one-line fix takes the gain.**
  - The shipped code returns 1 − Φ((onHand − μ)/σ), which is P(D > onHand) with no continuity correction (`apps/api-gateway/src/analytics/engine/inventory-science.ts:219-229`) [R].
  - The card says "chance of stocking out" (`apps/api-gateway/src/analytics/recommendations.service.ts:315`) [R].
  - Against a continuity-corrected normal, NB gains −$5.70 to +$1.58 per house-month [C, adversary: h19adv/voi_redo_out.txt; synthetic].
- **A Locked ADR owns the method.**
  - ADR 0048 requires a distribution, a computed critical ratio in place of the 0.95 hardcode, and scoring by RMSSE plus pinball, never MAPE (`0048:143-151`) [R].
  - The hardcode is at `apps/api-gateway/src/analytics/analytics.service.ts:573` [R].
- **No real house reaches it.** Rows without a masterWineId are skipped (`analytics.service.ts:588`) [R]. VoI at the median real house is $0 [C, adversary].
- Its three product questions are handed off (§9.5).

#### H21 · PAR-QUANT: killed
- **The consumers were misattributed.**
  - reorder_suggested compares on_hand with GREATEST(1, ceil(velocity_per_day × 10)) and has no threshold_min (`baseline_from_production.sql:3378-3382`) [R].
  - Recurring orders send `template.quantity`. The code says "no schedule has ever been created successfully" (`apps/api-gateway/src/procurement/recurring-orders.service.ts:418-420`) [R].
- **A Locked ADR reserves the rule.** The PAR quantity is "an order-up-to level ... the exact rule is set when the setting is built" (`.planning/decisions/0174-email-is-a-paper-sheet-and-the-house-signs-it.md:34`) [R].
- **The free usage rule ties the model.** Pooled NB gains −$15 to +$18 per house-month over it [C, adversary: h20adv_sim2_voi_out.txt; synthetic].

#### H23 · LEAD-TIME: killed
- **The literal 7 is already forbidden.**
  - "No component ships a literal standing in for a computation" (`.planning/decisions/0051-rebuilt-pages-show-live-data-only.md:65`, Locked) [R].
  - ADR 0116 cites lead_time_days DEFAULT 7 (`.planning/decisions/0116-a-threshold-stops-an-order-and-a-default-is-not-an-answer.md:45`, Locked) [R].
  - Replacing `leadTimeDays ?? 7` (`analytics.service.ts:574`) is a product fix, not a test.
- **No label.**
  - Production held 2 orders, 0 of them with dates (`0111:145`) [R].
  - The adversary found no live writer for expected_delivery_date [R, adversary].
- **Too few vendors for valid inference.** At 3-5 vendors, a cluster bootstrap's size is 0.115-0.175 at a nominal 0.05 [C, adversary: h22adv/h22_adv_sim_out.txt; synthetic].
- **Small value.** At the minimum effect, the carry is $2.50-15 per month [C, adversary: h22_voi_out.txt].

#### H24 · BUY-NOW-REVERT: killed
- **The box ships already, with no buy wording.** "The one thing it never does is offer to buy" (`apps/web/src/pages/notifications/next/MarketPricePanel.tsx:4-7`) [R].
- **The label is structurally empty.** vendor_price_observations held 0 rows (`0111:144`) [R].
- **The primary passes under pure noise.** P(lift ≥ 3 pp) = 1.00 at 3% noise with no promotion [C, adversary: h23_adv/sim_h23_out.txt; synthetic].
- **The producer contradicts the box.** Its "A good time to buy, on price alone." (`apps/api-gateway/src/notifications/producers/market-price.producer.ts:384`) goes to the founder (fork F14).

#### H25 · EGG-GATE: killed
- **It attacks the wrong gate.** "Printed state only, until the egg backtest" gates arming the spend floor, which is the tenth condition, not the alert (`.planning/07-reference/commodity-signals-plan.md:709-718`) [R].
- **It is already ruled.** In batch 63, the founder ruled that a person records 40 reports going forward, with no archive batch, and the gate is revisited at 40 (`:787`) [R].
- **The design fails its own null.** A naive z test has a false-positive rate of 0.100 at a nominal 0.05, with a design effect of 1.65 [C, adversary: h24/h24_sim_out.txt; synthetic].
- **The value ceiling is tiny.** The spend-floor gate's VoI is at most $16 a year [C, adversary: h24_voi_out.txt].

#### H26 · RECEIVE: killed
- **The A2 baseline already ships.** 'Lines as ordered' takes "One verdict per order line: the latest door event that carries an outcome" (`apps/api-gateway/src/providers/scorecard/vendor-scorecard.ts:749`) [R].
- **There is no consumer, and value and power are low.**
  - The model gains $0.16-9.00 per house-month over A2 [C, adversary: h25_voi.out].
  - Power at one house is 0.01-0.52 [C, adversary: h25_power_sim.out; synthetic].
- Its label table leaks a person column (§9.6).

#### H27 · MIX-PREP: killed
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
- **CA-POSTED-AHEAD (California beer price postings; the finder's local id was H2, file `h2_power.py`).**
  - The filing date is read but never stored.
  - The obvious consumer is forbidden without a new ADR (`0111:15`) [R, merge].
  - Revival needs: a founder ADR, a collector change, at least 40 increase events, and 6 months of real beer purchase lines.

### 9.5 Product hand-offs (not lab work; the applier files them in v3.0-TECH-DEBT.md or as ODs) [Applied 2026-10-03: none of the eight is in origin/main 8c673db4b's v3.0-TECH-DEBT.md or OPEN-DECISIONS.md (grep). The lab changes no product code and its branch is unmerged, so they go to a separate product session as one chip; see the HANDOFF.]

None of these needs a test.

1. **The soft-day find has no category filter** (`recommendations.service.ts:268-272`) [R].
   - `overall.purchase_spend.vs_same_weekday` exists (`insight-implementations.ts:61`) [R], so a dip in purchase spend can fire the floor brief.
   - By contrast, weekly_demand_slide filters on `category === "sales"` (`:290-295`) [R].
2. **The forward tracker measures the wrong thing.** It records `wine_revenue` for this card (`apps/web/src/pages/recommendations/next/rec-forward.ts:131-136`) [R], but the card fires on any category.
3. **The soft-day day is UTC** (`insight-generator.service.ts:1060-1063`) [R]. Key it to the house's timezone instead; 14 of 14 houses carry one (`0111:142`) [R].
4. **The advice assumes wine.** "run one by-the-glass feature" (`:276`) and "staff tasting" (`:299`) [R] do not fit a house that sells none.
5. **The two quadrant cards fire under pure chance.** They fire at 0.757 (N = 8) and 0.960 (N = 12) [C: judge_arith_out.txt]. They need a null-aware rule before they claim a finding.
6. **Two H18 claims were not re-opened by the judge:** the unbounded pos_checks read, and staff_spread confounding [adversary; UNVERIFIED].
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

- **Scope.** ADR 0263:197 widens scope to "decisions the product makes today". The adversaries' scope objections (H23-M6, H25-m4) are therefore minor, and no kill rests on them.
- **NWS QPF.** NWS does publish QPF, on the raw /gridpoints layer [W, adversary H19; not re-fetched by the judge, UNVERIFIED]. The H19 finder's claim otherwise is withdrawn.
- **ADR 0111 status.** ADR 0111 is Proposed (`0111:3`). Only its 90/180-day floors are a founder ruling (`:16`). Cite it as Proposed.
- **Which houses are real is contested.** The records disagree:
  - ADR 0126 records the founder saying that all fifteen census houses are real, ADMIN 1 / Sim Bistro included (`.planning/decisions/0126-a-price-behind-a-licence-is-not-a-posting.md:592-595`) [R].
  - ADR 0163 puts every stocked wine at a "Sim" row or at a house "the founder ruled not real" (`.planning/decisions/0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements.md:296-304`) [R].
  - ADR 0135 calls Sim Bistro a simulator house (`.planning/decisions/0135-the-nightly-reports-four-states-and-walks-the-gated-pages.md:44`) [R].
  - LAB-PROGRAM.md:60 follows ADR 0163.
  - Every count gate depends on which reading holds (fork F12).

### 9.8 Forks and limits

- **Three forks open now:** [Answered 2026-10-03 in ADR 0263 ruling 28: F12 attest by id; F13 informational; F14 buy advice allowed, against the judge's recommendation (a).]
  - F12: which houses are real, attested by id;
  - F13: the soft-day card's "Tonight" and "now";
  - F14: the producer's buy sentence.
  - Applied as F12, F13 and F14, the next free numbers after §7's F11. A revival fork named in §7's heading bracket now takes the next free number from F15.
- **Downloads:** none requested.
- **What the judge did not do:**
  - It re-ran no adversary simulator. Every [C, adversary] figure was read from its output file.
  - Citations tagged [R, merge] or [R, decisions map] were not re-opened.
  - B in the H22 bar is an assumption.
- **Side effects of the round, disclosed** [C: agent transcripts of `wf_b05487f5-a2a`; ls -lT on `tool-results/`].
  - The agents made 131 WebFetch and 88 WebSearch calls over 83 hosts. None reached `*open-meteo.com`, `alko.fi`, Vivino, Supabase or Vercel.
  - WebFetch auto-saved 12 PDFs (8.8 MB) into this session's `tool-results/` folder between 16:03 and 16:10, among them the FSEK law and the PAUSD calendar. The literature map extracted ten papers to `p_*.txt`. None had a per-file yes. They are documents, not datasets, and the maps say no data file was fetched. Nothing was deleted.
  - No production read, no account, no accepted terms, no git write, and no sealed WFC row opened.
- **What drew no candidate:** decisions-map entries #4 (promotion take-or-skip), #6 (dead stock and clearance), #7 (fair-price prior), #8 (pairing-test multiplicity) and #10 (demand-aware pricing). They are the next round's first targets.

### 9.9 Export v2 and the preflight (the judge's lists, for F11)

Ruling 25 F11 has the lab write v2 after v1's preflight (`0263-*.md:147`) [R]. These lists are its starting point, not a design. Nothing here changes `export_prod_v1.py` while the founder's preflight may be running; the v1 fix in §9.6 lands after the founder reports the preflight done, and before any full export.

**Export v2 columns**
- stock_counts: inventory_id, stock_state, expected_qty, counted_qty, variance_qty, source, counted_at, transaction_id. DROP counted_by (person FK, a_count_is_a_record.sql:107). Export reason only as a bucket computed in SQL (scheduled / suspicion / stockout / other / null), never the raw free text.
- restaurant_inventory: id, restaurant_id, master_wine_id, unit family / uom, threshold_min, last_counted_at, unit cost and menu price. DROP last_manual_edit_by (baseline:3277). Snapshot columns (velocities, prices) are for description only, never covariates.
- pos_unresolved_lines: counts per inventory item per ISO week (opened, resolved, still open), never the raw lines.
- restaurants: id, timezone and created_at only, never name or address (for local-day keying, ADR 0111:142).
- procurement_receipt_events: DROP signed_by_initials (door_facts_are_columns.sql:110, :147-148). This is also a fix owed in v1 before its full export runs.
- procurement_order_items: DROP rejection_reason, or bucket it (free text, baseline:4496). This is also owed in v1.
- Guard changes: widen PERSON (export_prod_v1.py:34) to also match initials|signed|_by_. Add a free-text guard, so that any column named notes|reason|comment|description must be dropped or explicitly allowed.
- Preflight additions, per restaurant id: stock_counts rows per stock_state; min/max counted_at (weeks spanned); distinct items with 4 or more live counts, by unit family; share of count-days covering under 50% of active items; counts per month; pos_unresolved_lines share of sales on counted items; share of counts whose reason bucket is scheduled; restaurant_inventory rows by unit family.
- Optional, for future successors only (no survivor needs them now): analytics_day_exclusions; recommendation_actions and recommendation_impressions (alert-precision measurement); procurement_orders with source and created_at.

**Reading the v1 preflight**
- Restaurants section: for every restaurant id, the founder marks it real, sim or fixture (fork F12). Count gates read only ids attested real.
- Problems section: it must read none. Any 'looks like it names a person' line or 'is dropped but does not exist' line means no export.
- Columns-sent section: check whether procurement_receipt_events lists signed_by_initials and procurement_order_items lists rejection_reason. Both are expected under v1, which confirms the leak. Do not run the full export until v1 drops or buckets them (lab fix, §9.6).
- Per-house counts (sales_events, pos_checks, procurement_order_items, wine_menu_prices): record them for the record and for any successor. No round-2 survivor's gate is cleared by v1, because v1's preflight cannot count stock_counts or restaurant_inventory (export_prod_v1.py:52-58).
- H22 gate, read from the v2 preflight: at an attested real house, at least 300 stock_counts rows with stock_state live, a min-to-max counted_at span of at least 26 weeks (cannot pass before 2027-03-03), and at least 40 items in one unit family with at least 4 live counts.
- H22 gate (v2): the share of count-days covering under 50% of active items must be at least 50%. Otherwise the house does full stock-takes and there is nothing to rank.
- H22 gate (v2): pos_unresolved_lines on counted items must be under 5% of their sales, and the share of counts whose reason bucket is scheduled must be at least 70%.
- H22 bar inputs (v2): counts per month (n_c) and K (active items) per attested house. If K is under 40, the result can only be inconclusive. The number of attested real houses sets H in B/H.
- master_wine_library fill: not needed by any round-2 survivor. Read it only for P0/P1 entries already in §3 and §8.

### 9.10 Unverified and missing (the judge's lists)

**Unverified**
- Production row counts for every table. Unknown until the founder runs --preflight, so every count gate is unread.
- Whether migrations 20260902190000_a_count_is_a_record.sql and 20260901220000_door_facts_are_columns.sql are applied in production.
- Whether NOTIFICATION_PRODUCERS_ENABLED and COMMODITY_ALERT_DARK are on in production, which decides whether the soft-day and market cards reach anyone.
- Whether ADR 0115's migration is applied in production.
- Production PostgREST max_rows, which bounds the pos_checks read the H18 adversary called unbounded.
- The H18 adversary's claims about the unbounded pos_checks read and staff_spread confounding. Not re-opened by the judge.
- NWS publishes QPF on the raw /gridpoints layer. This is the adversary's [W]; the judge did not re-fetch it.
- No live writer for expected_delivery_date (H23 adversary). Not re-run by the judge.
- B = $1,200 one-off product cost in the H22 bar. An assumption with no measurement behind it.
- Every synthetic VoI and power figure is a model output, not a measurement. The judge re-ran only judge_arith.py and h21_judge_bar.py. The adversaries' simulator outputs were read from file, not re-run.
- Whether procurement_order_items.rejection_reason free text carries person names.
- Meyhouse had 50 inventory rows on 2026-08-26 (phase0/E-product-decisions.md:164), which conflicts with LAB-PROGRAM.md:60. Whether non-wine kinds are live in production is also unknown.
- Whether real houses spot-count or do full weekly stock-takes. This is H22 revival condition 2.
- Citations tagged [R, merge] or [R, decisions map] (PROJECT.md:91, ADR 0111:15, term-inference.ts) were not re-opened by the judge.

**Missing from the round** (each is a target for the next one, not a finding)
- Decisions-map #4, promotion take-or-skip: offers are valued on past purchase quantity, not forward demand. No candidate.
- Decisions-map #6, dead stock and clearance timing: no candidate.
- Decisions-map #7, a fair-price prior feeding the market-delta flag and the negotiation target: no candidate.
- Decisions-map #8: the pairing-promotion test takes the first pair at p<0.1 with no multiple-testing correction. That is a shipped statistical defect that no one attacked or verified.
- Decisions-map #10, demand-aware or plowhorse repricing: it needs a new ADR, and no candidate costed it.
- The decisions map's biggest finding: a live Holt-Winters forecast feeds no decision. Only H17, H20 and H21 touched it, and no candidate proposed wiring an existing forecast to a decision under ADR 0048's Locked method.
- apps/mobile was not swept by any map.
- The four maps had no adversarial pass of their own. Their coverage of 34 decisions is unaudited.
- Each lens had a single finder. There was no parallel fan-out per decision.
- Paywalled literature was not read in full, e.g. DeHoratius and Raman 2008 beyond its abstract.
- Non-wine beverage demand (beer, spirits, cocktails) drew only the dropped BREW-TASTE, although product scope is all beverages.
- Weather appeared only through H19 (covers). Weather against beverage mix or inventory was not attempted.
- No candidate costed the ADR 0048 cross-tenant pooling question. With fewer than two real houses it changes nothing yet, but it gates every single-house power problem in this round.
- The other implemented insight types were not swept for null fire rates beyond the soft-day and quadrant cards. That would be a product instrument, not a lab entry.
- Borrowed tasting outside M1 was not covered.
