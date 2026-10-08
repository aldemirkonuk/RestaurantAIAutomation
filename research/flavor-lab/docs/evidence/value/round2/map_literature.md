# Round 2 — literature map: non-taste predictions that move restaurant decisions

Scratch file, written 2026-10-03. Read-only research: no repo files were edited, no data was downloaded, and no relation between a signal and a label was computed on real data.

## Evidence tags

| Tag | Meaning |
|---|---|
| [R] path:line | On origin/main `ba9704b59`, unless another worktree path is named. |
| [W] URL "quote" | The quote is verbatim and under 25 words, at most one per source. |
| [C] | A command I ran. Most are `grep -n` or `sed -n` over a `pdftotext` extract under `round2/p_*.txt`. The extracts came from open PDFs fetched with WebFetch. |
| UNVERIFIED | I did not read the number in the source. Usually it came from a search snippet, or the paper was paywalled (403). |

**Terms used below**
- **sNaive** is the seasonal naive forecast: the same day last week or last year.
- **ES_bu** is a bottom-up exponential-smoothing benchmark, one of the M5 competition's baselines.
- **Off-trade** sales are retail sales of drinks for drinking elsewhere. **On-premise** sales are drinks served in a bar or restaurant.

**How to read every effect size.** Each one is a *prior*, not a test. None of these sources is a Mudavym house. Rule A2 (the strongest free baseline) and rule A3 (a pre-registered minimum effect in decision units) still have to be met on a house's own data before anything ships. That data is the ADR 0111 slice-9 history or the founder-run `export_prod_v1.py`.

---

## 0. Bottom line by topic

| # | Topic | Direction of the evidence | Size | Quality | Round-1 killer most likely to fire |
|---|---|---|---|---|---|
| 1 | Weather → covers and sales | Real but small next to weekday and calendar effects | +2 to 4 pp accuracy, about +3.5 pp r², about 4% more variance explained | Weak for restaurants (n = 1 to 3 houses). Moderate for retail (673 to 2,043 stores). | **Label not in hand.** Covers exist on 26 days; 0 of 14 houses have coordinates. **ADR already answers.** ADR 0111 §2b fixes the design. |
| 2 | Weather → drink mix | Beer, liquor, red and white respond to temperature off-trade. Rosé and sparkling do not. | Effect sizes UNVERIFIED | One large retail panel, off-trade only. Nothing found on-premise. | **Label not in hand.** No real house stocks wine. **No consumer.** No drink-mix consumer on origin/main. |
| 3 | Forecast accuracy against sNaive | At item-store level sNaive is a *weak* baseline. Exponential smoothing captures most of the gain. | M5 level 12: about 25% below sNaive, but only about 3% below ES_bu. Posch: GAM ≈ ETS. | Strong (M5, IJF) | **ADR already answers.** ADR 0111 gates on RMSSE against seasonalNaive; ADR 0048 bans MASE/MAPE selection. |
| 4 | Newsvendor and waste | Better forecasts lower cost, but no ML method dominates. Measured waste cuts come from measurement programmes, not forecasts. | Kitchens: −26% waste weight in year 1, uncontrolled | Meta-analysis is negative on ML claims. The field data has no controls and vendor involvement. | **Closed arithmetic already ships.** `newsvendorOrder` exists. **Label not in hand.** Waste labels unknown. |
| 5 | Supplier price and lead time | The random walk is hard to beat for prices. Lead-time ML helps in manufacturing. | Food away from home: ERS 1-month hit rate 79%. Lead time: about 30% lower MSE (not food). | Thin for food service; lead time has no food study. | **ADR already answers.** ADR 0111 §2c "a trend, never a quote" and §2d. **Label not in hand.** 2 orders, 0 dated. |

---

## 1. Weather and restaurant covers or sales

### 1.1 Bujisic, Bogicevic and Parsa (2017)

"The effect of weather factors on restaurant sales." J. Foodservice Business Research 20(3):350-370. Online 2016-08-05; 25 citations per the Semantic Scholar API.

- **Sample.** One full-service hotel restaurant in Central Florida, over 47 days of POS data.
  - [W] https://www.restaurantdive.com/news/fair-weather-diners-how-temperature-influences-consumer-cravings/549897/ "his team reviewed 47 days of POS data at a full-service restaurant attached to a hotel in Central Florida". The same page also says humidity altered behaviour in Florida more than temperature did.
  - A separate study by the same team coded 3,200+ comments from 32 fast-casual restaurants (Restaurant Dive, same page).
- **Effect.** The press summary says rain did not move sales and temperature mattered most, with warmer days meaning fewer lunches.
  - Coefficients of +0.208% per °C and −0.00437% per 1% rain are **UNVERIFIED**. They come from a search snippet only, and the Crossref and Semantic Scholar abstracts are elided.
  - Uncertainty is not read.
- **Out of sample?** No, in-sample regression (UNVERIFIED that no holdout exists, but none is described).
- **Weight.** This is ADR 0111's most-cited restaurant source [R .planning/decisions/0111-the-calendar-is-the-houses-day-book.md:257-275]. Its effective N is one house: 47 days of autocorrelated data cannot separate weather from week-of-season.

### 1.2 Badorf and Hoberg (2020)

"The impact of daily weather on retail sales: An empirical study in brick-and-mortar stores." JRCS 52:101921.

- **Sample.** 673 stores of one retailer. This is retail, not restaurants.
- **Effect.** Weather effects reach up to 23.1% by location and up to 40.7% by sales theme. Weather variables add about 4.1% of variance explained.
  - Forecast weather improves the sales forecast up to about 7 days ahead. The gain shrinks with horizon and is significant to about 4 days.
  - The numbers were seen in search snippets and in Rose and Dolega's citation, not the paper body. Treat them as **UNVERIFIED**, except that ADR 0111 cites the paper [R 0111:257-262].
- **Out of sample?** Yes, for the forecast-horizon result. It used real weather *forecasts*, not observed weather. This is the only source found that prices the forecast-versus-same-day gap.

### 1.3 Rose and Dolega (2021)

"It's the Weather: Quantifying the Impact of Weather on Retail Sales." Applied Spatial Analysis and Policy, doi 10.1007/s12061-021-09397-0.

- **Sample.** One UK high-street retailer, 2,043 stores, April 2012 to March 2014, daily [C `grep -n 2043 p_itstheweather.txt` → :384].
- **Effect.** Random-forest r² for total sales rises from 0.8591 (control) to 0.8942 (with weather), a gain of +0.0351 [C `p_itstheweather.txt:549`].
  - By season: spring +3.7, summer +3.9, autumn +2.4, winter +2.6 pp.
  - Wind ranked as the most important weather variable.
  - The parentheses in the table are standard deviations across stores.
- **Out of sample?** Only partly. The split was a random 70:30, not chronological, and it used observed same-day weather. Treat it as an upper bound on usable forecast value.

### 1.4 Roth Tran (FEDS 2019-067; Management Science 2023)

"Weather and Retail Sales" ("Business as Usual").

- **Sample.** Daily store-level data for an apparel and sporting-goods brand, 100+ stores, 2010 to 2013. Not restaurants.
- **Effect.** [C `sed -n 38,50p p_feds2019067.txt`] "Over four weeks, a one-standard deviation one-day weather shock shifts sales by about 10 percent."
  - Intertemporal substitution is small.
  - Sensitivity falls where weather is historically more variable, which implies adaptation.
  - A moderately bad day costs about a quarter of a day's sales (FRBSF Economic Letter; not quoted here).
- **Out of sample?** No. This is causal-panel identification, not forecasting.
- **Relevance.** It supports modelling weather as a *deviation from the local norm*, which ADR 0111 already does with temperature deviation. It also suggests lost covers are not recovered later, so the decision cost is real.

### 1.5 Holmberg and Halldén (2018), Uppsala MSc thesis with Caspeco

- **Sample.** Three Swedish restaurants with 1,268, 1,494 and 959 daily rows.
- **Metric.** The share of days forecast within 15%.
- **Baseline.** Caspeco's heuristic: the equivalent day last year plus an uplift.
- **Effect.**
  - XGBoost and LSTM beat the baseline by about 10 to 15 pp.
  - Dropping the weather features cost 2, 4 and 2 pp, leaving 61%, 43% and 46% [C `p_holmberg.txt:2222-2232`, "As the weather features were not important"].
- **Out of sample?** There is a holdout. Whether the split was chronological is **UNVERIFIED**.
- **Weight.** This is the closest restaurant analogue to ADR 0111 slice 9. Weather adds roughly 2 to 4 pp on a within-15% metric.

### 1.6 Evans (2020), MSU Denver student paper

- **Sample.** One brewery taproom, 653 days from May 2018 to March 2020.
- **Effect.** +$24.06 per °F of maximum temperature ("about three and a half pints"). Adjusted R² is 0.64 with day-of-week dummies [C `p_evans_beer.txt:438-440`].
- **Precipitation.** Not significant. 442 of 653 days had zero precipitation [C :462].
- **Out of sample?** No, in sample. Not peer-reviewed.

### 1.7 Murray, Di Muro, Finn and Popkowski Leszczyc (2010), JRCS 17(6)

- **Sample.** One tea store over about 6 years, plus lab work.
- **Effect.** Sunlight raises spending, mediated by negative affect.
- **Out of sample?** No.
- **Relevance.** Peripheral. The text is extracted at `p_murray.txt`.

### 1.8 Food delivery

- **Nature Cities (2024), 100 Chinese cities, 2017 to 2023.** Lunch delivery orders rose by more than 12.6% from 20 to 35 °C and by 21.4% at 40 °C. These are **UNVERIFIED** (search snippet; the page redirected to a sign-in IdP, which I did not follow).
- **Yang et al. (2023), Theor. Appl. Climatol., 3 cities.** Qualitative only.

### 1.9 Industry and vendor claims

High publication-bias risk:
- Tenzo claims +5.2% sales on warm days and −2.6% on rainy days (**UNVERIFIED**; vendor blog).
- Foursquare foot-traffic blog posts.
- 7shifts shows weather beside its forecast without published accuracy figures.

All are unreviewed, with no baseline and no holdout.

### Mapping topic 1 against round one

- **Consumer.** One exists, but it is Proposed and unbuilt.
  - ADR 0111 slice 9: covers are gated on 90 observed days and the weather regressor on 180 [R 0111:505].
  - The floors are ruled per restaurant and never pooled [R 0111:16].
  - A Pearson/Spearman "driver" association metric is registered [R apps/api-gateway/src/analytics/metric-registry.ts:386]. That is a descriptive surface, not a decision.
- **ADR already answers.** Mostly yes for the *design*: Holt-Winters plus a ridge on the residual with temperature deviation, its square, and log(1 + mm) rain [R 0111 §2b, about :276-305]. It is open only for the *empirical* question of whether the weather term earns its place per house. Nothing in the literature changes the design. Rose and Dolega's wind finding is the one variable ADR 0111 does not use (UNVERIFIED whether 0111 considered wind).
- **Label not in hand.** Yes.
  - pos_checks.covers has 173 rows across 26 distinct days, 22 of them at one restaurant [R 0111:142-143].
  - 0 of 14 houses have coordinates [R 0111:142-143].
  - VALUE-PROGRAM requires a real house with at least 90 days [R wine-inventory-6051ef/research/flavor-lab/docs/evidence/value/VALUE-PROGRAM.md:159].
- **VOI too small.** Likely, but I did not compute it, because there is no house data. The literature prior is 2 to 4 pp on within-15% days (Holmberg) and about +3.5 pp r² (Rose and Dolega). Those gains sit on top of a weekday and calendar model that already captures most of the variance.
- **Licence.** CDS ERA5 is CC BY 4.0 but is *reanalysis*, meaning observed weather. Training on it gives a perfect-foresight upper bound, not the value a forecast-driven product can deliver (Badorf and Hoberg). An honest test needs archived forecasts.
  - Mudavym already pairs each forecast with the recorded day: PAIRING_TYPE `weather_forecast_vs_recorded_trading` [R apps/api-gateway/src/calendar/day-record.service.ts:1-60].
  - The NWS gridpoint forecast covers 7 days [R 0111:1058], which matches Badorf and Hoberg's useful horizon.
  - GHCN-Daily is usable for U.S. stations such as Palo Alto, and eval-only for non-U.S. stations.
- **Design note.** This is reasoning, not evidence. With 180 days, a temperature *deviation* is estimated over half an annual cycle, so season and anomaly are partly confounded. Roth Tran's deviation-from-norm approach needs a climatology from ERA5 or GHCN, not the house's own history.

---

## 2. Weather and drink mix

### 2.1 Hirche, Haensch and Lockshin (2021)

"Comparing the day temperature and holiday effects on retail sales of alcoholic beverages – a time-series analysis." IJWBR 33(3); Emerald Outstanding Paper 2022.

- **Sample.** 37,346 stores in 651 U.S. counties, 2013 to 2015. Weekly SARIMAX on off-trade (retail) sales [W https://api.crossref.org/works/10.1108/IJWBR-07-2020-0035 abstract].
- **Effect.** [W same] "off-trade retail sales of beer, liquor, red and white wine are temperature sensitive throughout the year".
  - Rosé, sparkling and other wines are not temperature sensitive.
  - In warm regions, liquor and white wine do not respond.
  - Holidays (Easter, Thanksgiving, Christmas, New Year) raise all categories.
  - Beer +10.2% per +10 °C (+5.9% in northern counties) and +11.4 L per °C per store are **UNVERIFIED** (search snippet; the full text is paywalled).
- **Out of sample?** The paper builds forecasting models. Whether it reports holdout accuracy is **UNVERIFIED**.
- **Transfer gap.** Off-trade is not on-premise. A restaurant's drink mix is shaped by its menu and server suggestion. No study found tests this transfer.

### 2.2 Kiosk hot and cold drinks (J. Applied Statistics 2025, PMC12872089)

- **Sample.** Three UK transit kiosks.
- **Effect.** Weather is significant for hot and cold drinks. No standard accuracy metric is reported, and the usable horizon is about 5 days. Magnitudes were not read: **UNVERIFIED**.

### 2.3 Modern Restaurant Management / MSA industry note

About one more iced coffee per store per °F, and hot coffee falls past 65 °F. **UNVERIFIED**; industry claim.

### 2.4 IJPE (2017), "systematic changes in weather on supply and demand of beverages" (S092552731730244X)

Not read (403).

### 2.5 Gaps

I found no peer-reviewed *on-premise* study of cocktails against weather, or red against white wine by weather in restaurants.

### Mapping topic 2 against round one

- **Label not in hand.** Fires for wine, since no real house stocks it (hard fact). Beer and cocktail sales labels may exist in `sales_events` for Meyhouse. I did not check, and I must not compute on them.
- **No consumer.** No drink-mix or weather consumer on origin/main. A `git grep -il weather` over `apps/api-gateway/src` and `services` returned only the calendar, weather, auth and settings files plus metric-registry.ts [C].
- **Recommendation.** Park until a real house stocks the category *and* a purchasing decision consumes the forecast. The memory note "all beverages, then foods" means beer and whiskey would be the first candidates.

---

## 3. Restaurant and foodservice demand-forecast accuracy

### 3.1 M5 Accuracy

Makridakis, Spiliotis and Assimakopoulos (2022), IJF 38(4).

- **Sample.** Walmart data: 42,840 series (3,049 products × 10 stores, aggregated), 1,969 days from 2011-01-29 to 2016-06-19, 28-day horizon. Grocery retail, not restaurants.
- **Effect.**
  - 1,972 teams (35.8%) beat sNaive; 415 (7.5%) beat ES_bu [C `p_m5.txt:597-600`].
  - WRMSSE: sNaive 0.847, ES_bu 0.671, winner 0.520 [C :1972, :1982, :738]. The winner is 22.4% better than ES_bu and 38.6% better than sNaive (computed [C]).
  - At level 12 (product × store, the level a kitchen orders at): sNaive 1.176, ES_bu 0.915, winner 0.884. So the winner is about 25% better than sNaive but only about 3.4% better than ES_bu.
  - Promotion and event regressors helped classical models (ESX vs ES_td about 6%; ARIMAX vs ARIMA about 13%).
  - Weather was not provided.
- **Out of sample?** Yes: a forward 28-day test on a hidden partition.
- **Implication.** sNaive is a *weak* baseline at item level. Rule A2's "strongest free naive" baseline should be exponential smoothing or Holt-Winters itself, not sNaive.

### 3.2 Posch, Truden, Hungerländer and Pilz (2022)

"A Bayesian approach for predicting food and beverage sales in staff canteens and restaurants." IJF 38(1):321-338; arXiv 2005.12647.

- **Sample.** One Vienna casual restaurant and one Dutch staff canteen, about 20 months each, daily menu-item counts.
- **Effect.** Restaurant A category tables [C `p_posch.txt:934-975`]:
  - WAPE is about 0.51 to 0.86 for *all* methods. Mains: NegBinom 0.506 vs ETS 0.518.
  - MASE7 (scaled by the weekly naive) is about 0.73 to 0.87. Starters 0.758 vs 0.745; mains 0.783 vs 0.805.
  - NegBinom gave the best interval scores (MSIS).
- **Out of sample?** Yes: 15-fold rolling-origin CV with 14-day tests.
- **Implication.** Even at about 20 months of history, a restaurant's item forecasts beat the weekly naive by only about 15 to 25%. A Bayesian GAM roughly ties ETS on point accuracy and wins on intervals, which is what a newsvendor needs (ADR 0048). There was no weather by design.

### 3.3 Malefors, Strid, Hansson and Eriksson (2021)

Sustainable Production and Consumption 25:162-172 (CC BY).

- **Sample.** 21 Swedish school kitchens, 2010 to 2019, with a forward test on 2019.
- **Effect.** The abstract gives business-as-usual MAPE of 20 to 40% and the best case about 2 to 3% [C `p_malefors2021.txt:38-40`].
  - Table 2 shows that simple methods capture most of the gain. Kitchen 16: benchmark 24.6, last value 15.8, MA(5) 11.2, neural net 8.9 [C :482].
  - The neural net was best in 11 of 21 kitchens.
  - Weighted MAPE fell from about 16% to about 5%.
- **Out of sample?** Yes, forward.
- **Caveat.** School meals are pre-booked, so attendance is far more predictable than walk-in covers. The waste reduction (overcatering 20% → 15%) is *simulated*, not measured.

### 3.4 Chae, Sheu and Park (2024)

"The value of data, machine learning, and deep learning in restaurant demand forecasting." Decision Support Systems.

- **Sample.** A large U.S. restaurant chain; details **UNVERIFIED**, since the abstract is empty in the Semantic Scholar API [C] and the paper is paywalled.
- **Claim.** External data "significantly enhances" accuracy, with errors under 20%. Both are **UNVERIFIED**.

### 3.5 Korean chain study (PMC12528577)

- **Sample.** One restaurant, 384 items, 822 days, chronological 80/20 split.
- **Effect.** Mean r of 0.7945.
- **Weight.** No naive baseline and no with/without-weather comparison, so it is uninformative for rule A2.

### 3.6 Recruit Restaurant Visitor Forecasting (Kaggle 2018)

- **Sample.** 829 restaurants.
- **Effect.** The winner's private RMSLE was about 0.50. The baseline value is **UNVERIFIED**.
- **Weight.** A competition, not peer-reviewed.

### 3.7 Lasek, Cercone and Saunders (2016)

A survey of restaurant forecasting with 7 method categories. No pooled effect sizes.

### History length

No study found measures restaurant accuracy as a function of history length (a learning curve).
- The available history spans run from about 20 months (Posch) and 3 to 4 years (Holmberg) to 5.4 years (M5) and 9 years (Malefors).
- Huber et al. (2019) report that ML beats traditional methods only "if the dataset is large enough" (search snippet; **UNVERIFIED** quote).
- **The ADR 0111 floors of 90 and 180 days are neither supported nor refuted by the literature.**

### Mapping topic 3 against round one

- **Consumer.** Exists.
  - `holtWintersAdditive` [R apps/api-gateway/src/analytics/engine/forecasting.ts:120] and `seasonalNaive` [R :184].
  - `getDemandForecast` [R apps/api-gateway/src/analytics/analytics.service.ts:795] is consumed at advanced-analytics.service.ts:658/680, analytics.controller.ts:262 and report-cutting-reader.service.ts:86.
- **ADR already answers.** Yes:
  - ADR 0048: "Never select models on MASE or MAPE" plus RMSSE and pinball loss at τ = the critical ratio [R .planning/decisions/0048-domain-quant-under-research-math.md:148-151].
  - ADR 0111: a forecast is "not shown" unless it beats `seasonalNaive` on RMSSE [R 0111:304].
- **Gap the literature exposes.** M5 level 12 and Posch both say sNaive is the *easy* bar. "Beats seasonalNaive" will pass almost any ETS. The bar that matters for the weather term is Holt-Winters without weather against Holt-Winters with weather: the same learner, which is rule A2's same-learner baseline. That is a possible amendment to ADR 0111 §2b. It is the founder's call (CLAUDE.md §0.1), not mine.
- **Metric translation.** The literature reports MASE, WAPE and MAPE, which ADR 0048 bans for selection. Only M5's WRMSSE (an RMSSE family) maps directly onto the house metric.

---

## 4. Perishables ordering and food waste

### 4.1 Buttler, Philippi, Stein and Pibernik (2022)

"A meta analysis of data-driven newsvendor approaches." ICLR 2022 ML-Eval workshop.

- **Sample.** Bakery (3 × 5, N 1,215 days), Restaurant (7 ingredients × 1, 765 days, a defrost decision, calendar and lag features plus weather), the M5 Foods subset (10 × 10, 1,942), and SID (50 × 10, 1,826) [C `p_ddnv_meta.txt:299`].
- **Method.** Chronological 75/25 split, base service level 0.9, costs normalised to SAA [C :349-351].
- **Effect.** [C :29] "Our results do not support the findings and claims of most of the recent papers". No method dominates across datasets. Magnitudes are shown in figures only, so they are **UNVERIFIED**.
- **Out of sample?** Yes.
- **Implication.** Gains from data-driven newsvendor methods over the SAA baseline (sample average approximation, the plain empirical-distribution order) are dataset-specific and often near zero. The restaurant dataset is closest to Mudavym's decision.

### 4.2 Huber, Müller, Fleischmann and Stuckenschmidt (2019)

"A data-driven newsvendor problem: From data to decision." EJOR 278(3):904-915, doi 10.1016/j.ejor.2019.04.043 [W Crossref metadata; the abstract there is truncated].

- **Sample.** A German bakery chain with more than 150 stores; 1-day shelf life.
- **Effect.** ML beats traditional methods on large data, and most of the benefit comes from the forecast rather than the optimisation. "Up to 30% cost savings vs human planners" is **UNVERIFIED** (search snippet).
- **Out of sample?** Yes, per the snippet; **UNVERIFIED**.

### 4.3 Champions 12.3, WRI and WRAP (Feb 2019)

"The Business Case for Reducing Food Loss and Waste: Restaurants."

- **Sample.** 114 restaurant sites in 12 countries; pre-consumer kitchen waste [C `p_champions_rest.txt:8, :60`]. Site food sales run from $400k to $17.3M, median $5.2M [C :368].
- **Effect.**
  - Waste weight fell on average by 26% in year 1 and by 58% over about 3 years [C :300, :304].
  - The cost of food waste fell 61% on average [C :311].
  - The median site's cost of food waste fell by 2 pp of COGS [C :305, :325].
  - The median benefit-cost ratio was 7:1, with a range from 0:1 to 27:1 [C :12, :214].
  - 76% of sites recouped their investment within 1 year and 89% within 2 [C :17-19].
- **Out of sample?** Not applicable. This is an observational before/after study with **no control group**.
- **Bias.** Sites self-selected. The smart-scale vendors (LeanPath and Winnow) supplied data and reviewed the report. The intervention is *measurement and behaviour*, not forecasting.

### 4.4 Malefors et al. (2022)

"Testing interventions to reduce food waste in school catering." Resources, Conservation and Recycling 177:105997.

- **Effect.** Forecasting and plate-waste-tracker interventions cut serving waste by about 34 and 38 g per portion, against 11 g in the reference group. **UNVERIFIED**: search snippet only; the abstract is empty in the Semantic Scholar API [C].
- **Weight.** The only controlled field comparison found where *forecasting* is one arm.

### 4.5 Lei et al. (2024), JHTR 48(4)

- **Sample.** A staff canteen.
- **Effect.** High mean temperature and SO2 and O3 raise unserved food. The effect size was not read: **UNVERIFIED**.

### 4.6 Newsvendor arithmetic

Under normal demand, expected mismatch cost scales linearly with σ: (cu + co) × φ(z*) × σ. So a forecast that cuts σ by x% cuts mismatch cost by about x% at a fixed critical ratio. This is a standard textbook result I did not read in a source this session: **UNVERIFIED**.

It is closed arithmetic. `newsvendorOrder` already computes the critical ratio cu/(cu+co) and z [R apps/api-gateway/src/analytics/engine/inventory-science.ts:281-299].

### Mapping topic 4 against round one

- **Consumer.** Exists.
  - `newsvendorOrder` [R inventory-science.ts:281]; `safetyStock` and `reorderPoint` [R :154, :175].
  - The live `serviceLevel = 0.95` hardcode is the shortcut ADR 0048 calls wrong [R 0048:145].
- **Closed arithmetic already ships.** Yes, for the order rule. The open quantity is the forecast distribution's σ, so this collapses into topic 3.
- **Label not in hand.** Waste labels depend on whether `inventory_transactions` carries waste or discard types for a real house. I did not check, and must not compute. The export carries the table without notes or performed_by [R wine-inventory-6051ef/research/flavor-lab/sql/export_prod_v1.py:38-50].
- **VOI.** The meta-analysis says the gain over SAA is often near zero. The waste business case says *measuring* waste pays (median 7:1) independently of forecasting. That points toward a measurement surface rather than a predictive model, which is a fork for the founder, not a decision.

---

## 5. Supplier price and lead time

### 5.1 Buck, Hinz, Jiang, Wen and Kuethe (2023)

Purdue PAER-2023-21. An evaluation of the USDA ERS Food Price Outlook, 2004 to 2022.

- **Effect.** Prediction-interval hit rates by horizon (18 months → 1 month):
  - all food: 22% → 95%;
  - food at home: 56% → 89%;
  - food away from home: 6% → 79%.
  - The authors find ERS is better at predicting grocery prices than menu prices.
- **Out of sample?** Yes, real-time forecasts against realised CPI.
- **Weight.** Aggregate CPI, not a vendor's case price. Tag: the numbers were read in the earlier session and are not re-quoted here.

### 5.2 Commodity price forecasting

- The random walk is the customary hard benchmark. The MDPI Forecasting 3(2):27 abstract was not read (403).
- **Publication bias.** Many ML commodity papers report no random-walk baseline (UNVERIFIED as a count).

### 5.3 Reiners, Haubitz and Thonemann (2025), Production and Operations Management

- **Sample.** A global equipment manufacturer; not food.
- **Effect.** ML plan lead times are more than 30% more accurate (MSE) than current plan lead times, and inventory investment falls by about 7% [W Crossref abstract, read in the earlier session].
- **Out of sample?** Yes, per the abstract.

### 5.4 J. Intelligent Manufacturing (2023), small-batch lead time

About 50% error reduction against the planning department. **UNVERIFIED** (snippet).

### 5.5 GE lead-time paper (arXiv 2304.14902)

No numbers.

### 5.6 Gap

I found no peer-reviewed lead-time prediction study for food service.

### Mapping topic 5 against round one

- **ADR already answers.** Yes:
  - ADR 0111 §2c: "a trend, never a quote", a 30-day median per (item, vendor) with at least 5 observations, and USDA AMS excluded in v1 [R 0111:308].
  - ADR 0111 §2d: p50 and p90 of delivered_at minus expected_delivery_date [R 0111:329-340].
- **Label not in hand.** Yes:
  - There are 2 procurement orders, 0 with either date [R 0111:145].
  - `providers.lead_time_days` is set on 11 of 21 providers, and 4 of those equal the column default of 7 [R 0111:145].
  - Export v1 lacks `vendor_price_observations` and `price_index_postings` (fork F11) [R VALUE-PROGRAM.md:161].
- **VOI.** The random walk is the bar for prices. ERS shows menu (away-from-home) prices are less predictable than grocery prices. The lead-time literature is non-food. Park.

---

## 6. Publication bias and quality notes, all topics

1. **Vendor-sourced numbers dominate the restaurant weather claims** (Tenzo, 7shifts, Foursquare). The one peer-reviewed restaurant study (Bujisic) is one house over 47 days.
2. **Null weather results are rare in journals but common in theses.** Holmberg's "not important" result appears only in a thesis. This is classic file-drawer asymmetry.
3. **The newsvendor ML literature is overturned by its own meta-analysis** (Buttler et al.).
4. **Waste-reduction field numbers are uncontrolled and vendor-reviewed** (Champions 12.3). The one controlled study (Malefors 2022) is in schools, with numbers UNVERIFIED.
5. **Transfer gaps.** Retail to restaurant (Badorf and Hoberg, Rose and Dolega, Roth Tran, M5); off-trade to on-premise (Hirche); schools to walk-in covers (Malefors).
6. **Observed weather versus forecast weather.** Most studies use observed weather, which overstates deployable value. Only Badorf and Hoberg test real forecasts.

## 7. Statistical family

None of the sources above is a test inside the Mudavym family; each is a prior.

When a house reaches the ADR 0111 floors, the weather term (topic 1) and the sigma reduction (topics 3 and 4) are *within-decision* contrasts, so they fall under Holm at 0.05. Each decision's surviving entry then joins the BH q = 0.10 family across entries (VALUE-PROGRAM A4).

The literature priors (2 to 4 pp) suggest that rule A7 (80% power at the minimum effect) will need far more than 180 days at a single house. I did not compute this, because it needs the house's own variance.

## 8. Not done in this pass

- I did not read paywalled full texts: Bujisic, Hirche, Huber, Chae, Malefors 2022 and Lei. Their numbers stay UNVERIFIED.
- I did not follow the Springer and Nature IdP redirects.
- I did not check whether real-house `sales_events` hold beer or cocktail lines, or whether `inventory_transactions` hold waste types. Both would need the founder-run export, and must not be related to any signal.
- No VOI dollar figure was computed for any topic, because there is no house data.
