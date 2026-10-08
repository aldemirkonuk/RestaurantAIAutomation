# Round 2 / sources: public data that could be a signal or an external label

Written 2026-10-03. This round was read-only: no repo file was touched, no data file was downloaded, no production query was run, and nothing was signed into. Every row below comes from documentation pages, licence pages, papers and repo text.

**Evidence tags:**
- [R]: a repo `path:line` (on `origin/main` unless the worktree is named).
- [W]: a URL plus a short verbatim quote. Quotes are kept under 15 words.
- [C]: a command run in this session.
- UNVERIFIED: not confirmed.

**Licence class:**
- **open**: public domain, CC0 or CC BY. A ship licence, with attribution where the licence asks for it.
- **eval-only**: research or non-commercial terms, or terms not read in full. Never a ship licence (A12).
- **blocked**: the terms forbid this use.

---

## 0. Bottom line

1. **Weather needs no new account.**
   - ERA5-Land time series covers the founder's CDS gap. Ruling 26 says ERA5-Land was "Not checked". It is 0.1°, CC BY and on the same CDS account. Its nearest cell is 6.0 km from the Palo Alto test point; ERA5's 0.25° cell is 11.4 km away [C].
   - GHCN-Daily already carries a Palo Alto COOP station plus the CoCoRaHS network. That fixes the gap KPAO leaves, since KPAO does not report rain at all [R].
   - Both arms meet the same two walls:
     - The only consumer, ADR 0111 slice 9's weather regressor on covers, is gated by the founder's rule at 180 of the house's own days, never pooled.
     - The window the export can see (August to October in Palo Alto) has close to zero rain variance.
2. **Calendars and events are the only new signal family that has a live consumer today.** That consumer is the `sales_below_weekday_baseline` rule.
   - The labels that would judge it (dismissals and manager day-exclusions) are not in export v1. Getting them needs v2 (F11).
   - Inside the window the effective N is tiny: about one U.S. public holiday and three Stanford home games.
3. **Price indices are open and cheap, but ADR 0111 fork E already decides their shape:** a separate register, never beside a vendor quote. They change no decision the product makes today.
4. **Demand proxies:**
   - OpenTable is blocked.
   - Ticketmaster is blocked for storage.
   - Google Trends allows only a manual CSV, because robots.txt disallows `/trends/explore?`; the official API is a gated alpha.
   - Census MARTS and QCEW are national or county aggregates with no per-house decision.
5. **Beverage sales, new beyond the ledger:**
   - TTB wine statistics (U.S. federal, so public domain).
   - Turkey's TADAB monthly category sales (all rights reserved, so eval-only).
   - Oregon OLCC liquor-store sales (licence UNVERIFIED).
   - None of them has a consumer at a real house, because no real house stocks wine (`research/flavor-lab/docs/evidence/design/LAB-PROGRAM.md:60`, worktree) [R].

---

## 1. Not repeated: already in the ledger

`VALUE-PROGRAM.md:98-135` (worktree `wine-inventory-6051ef`, `research/flavor-lab/docs/evidence/value/`) [R] already holds the following. This map adds nothing about them except where a row below says "adds".

- Ashenfelter and AAWE WP04.
- GHCN-Daily FR000007510.
- ERA5 single levels via the CDS.
- ARCO-ERA5; Open-Meteo S3 and hosted (both excluded).
- Daux, Corsi, ARPA Piemonte, E-OBS, the Vinmonopolet vintage table, Puga 2022.
- GeoNames, UC Davis AVA, INAO, xclim.
- BCLDB, Alko, X-Wines, Kopsacheilis, Dearden 2021.
- The menu corpus, annotation_inbox, stage1 producer research.
- PLCB; Iowa liquor sales 1051/1249-1263; Iowa 1029.
- Texas naix-2893 and 8f4g-cpk9; Montgomery County DLC v76h-r7br.
- Vinmonopolet API, Systembolaget, Wine Enthusiast.
- Vivino, Wine-Searcher, CellarTracker.
- The Mudavym production export.

## 2. Already shipped or already decided in the product (so not a new source)

| Thing | State | Evidence |
|---|---|---|
| NWS forecast ingest behind `WeatherProvider` | Shipped; fork A decided "NWS now" | [R] `.planning/decisions/0111-the-calendar-is-the-houses-day-book.md:13`; `apps/api-gateway/src/weather/nws.provider.spec.ts:26` (test point 37.4419, -122.143) |
| Forecast issuance kept per (restaurant, business_date, issued_at), with issuer and unit | Shipped | [R] `supabase/migrations/20260903162000_a_forecast_names_its_issuer.sql` |
| Forecast scored against KPAO observations | Shipped. The first accuracy_score is the absolute error of the daily high in °C. This is closed arithmetic. | [R] ADR 0111:56; `supabase/migrations/20260904140000_an_observation_scores_the_forecast.sql:33` ("`precipitationLastHour.value = null` — that station does not report rainfall") |
| Weather history accrues only when the page is read | Shipped behaviour. It refreshes on read with a 60-minute max age, so a house nobody opens accumulates no history. | [R] ADR 0111:94-97 |
| Covers forecast: Holt-Winters plus a weather ridge regressor on the residual | Decided. Not before 90 own days, weather term not before 180. **Fork F: per RESTAURANT, never pooled.** | [R] ADR 0111:16, :301, :505 |
| Public commodity indexes (USDA My Market News) | Decided (fork E): a separate register that never sits beside a vendor quote. Unbuilt. | [R] ADR 0111:15, :313-314 |
| Alcohol posted-price registry | Shipped: CA ABC, Iowa, OLCC, Michigan, DEFRA, HMRC, ONS RPI, GİB ÖTV, İBB hal | [R] `apps/api-gateway/src/price-index/price-index.registry.ts`; :442 records data.ibb.gov.tr returning HTTP 403 |
| Manager-ruled closed days dropped from the series | Shipped table `analytics_day_exclusions` | [R] `supabase/migrations/20260903091000_days_the_engine_must_not_count.sql` |
| Soft-day rule: `sales_below_weekday_baseline` (effectPct < -0.08 vs same weekday, urgency "now") | Live consumer | [R] `apps/api-gateway/src/analytics/recommendations.service.ts:268-290` |

**Export v1 coverage.** v1 exports `pos_checks`, `sales_events`, `server_sales`, `wine_menu_prices` and others. It does **not** export the following, which would need export v2 after v1's preflight (ADR 0263 F11; [R] worktree `.planning/decisions/0263-*.md:147`):
- `weather_readings`;
- `weather_observations`;
- `analytics_day_exclusions`;
- `recommendation_actions`;
- restaurant lat/lon/timezone.

Evidence: [R] worktree `research/flavor-lab/sql/export_prod_v1.py:38-49`.

---

## 3. Weather

| Source | Licence quote [W] | Class | Size / coverage | Access | Account | Notes |
|---|---|---|---|---|---|---|
| **ERA5-Land hourly time series (NEW)**, https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land-timeseries | "CC-BY licence" | open | Title: "ERA5 Land hourly time-series data from 1950 to present". Grid "0.1˚ x 0.1˚", land only. About 672,816 hourly rows per variable per point to 2026-10-03 [C]. Includes "Total precipitation (m)", 2 m temperature, dewpoint and solar radiation. | CDS point time-series request. Format "NetCDF and CSV". | Same CDS account as ruling 26 | Fills ruling 26's "Not checked". Nearest cell (37.4, -122.1) is 6.0 km from the test point [C]. |
| ERA5 single-levels time series (ruling 26; adds detail only), https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries | "CC-BY licence" | open | "1940 to present"; "0.25˚ x 0.25˚"; about 760,488 hourly rows per point [C] | CDS | yes (CDS) | **Adds:** latency "about 5 days". ERA5T "could be different from the final release 2 to 3 months later", so any label window must exclude the last 3 months or re-pull. Nearest cell (37.5, -122.25) is 11.4 km away [C]. Whether that cell is land: UNVERIFIED. |
| **GHCN-Daily, U.S. stations (adds to the ledger's French station)**, https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt | U.S. data unrestricted (see ISD row). CoCoRaHS subset: "released under a Creative Commons Attribution 3.0 License" (https://www.cocorahs.org/Content.aspx?page=datausagepolicy) | open (U.S.); CC BY 3.0 for CoCoRaHS | Station USC00046646 PALO ALTO exists (seen in a normals URL in a search result; start date UNVERIFIED). Readme: "PRCP = Precipitation (tenths of mm)". Network code "1 = Community Collaborative Rain, Hail,and Snow (CoCoRaHS)". | NCEI HTTPS and AWS (ledger) | no | **Fixes KPAO's missing rain** [R]. Which CoCoRaHS stations lie near Palo Alto: UNVERIFIED (not listed, because no station file was downloaded). |
| NOAA ISD / Global Hourly, https://registry.opendata.aws/noaa-isd/ | "open to the public and can be used as desired" (NODD). The NCEI landing page says "The non-U.S. data cannot be redistributed for commercial purposes". | open for U.S. stations; **eval-only for non-U.S.** (WMO Res. 40) | 35,000+ stations, from 1901 | S3 `noaa-isd-pds`, `noaa-global-hourly-pds`, anonymous | no | Turkish or English stations, if those houses are real, are eval-only. The NCEI quote came from a search snippet of the landing page (gov.noaa.ncdc:C00532). |
| NWS API, https://www.weather.gov/documentation/services-web-api | "intended to be open data, free to use for any purpose" | open | U.S. only; 7-day forecast; no forecast archive | HTTPS; User-Agent required | no | Already shipped (§2). It cannot answer forecast-versus-actual history on its own. |
| **NDFD archive (forecast vs actual)**, https://www.ncei.noaa.gov/products/weather-climate-models/national-digital-forecast-database ; https://registry.opendata.aws/noaa-ndfd/ | NODD open, as above. NCEI coverage: "6 Jun 2004–Present". | open | CONUS grids, GRIB2. AWS copy from 2020-04-16. | HTTPS, THREDDS, AIRS (before 2008-10-06), S3 `noaa-ndfd-pds` | no | Could back-fill NWS forecasts the product never stored, which removes the "accrues only on read" gap. Its consumer is the accuracy score, which is closed arithmetic (§9). |
| NBM (National Blend of Models), https://registry.opendata.aws/noaa-nbm/ | NODD open | open | "Once per hour" | S3 `noaa-nbm-pds`, `noaa-nbm-grib2-pds` | no | Archive start about 2020: UNVERIFIED. Includes precipitation quantity, which the NWS gridpoint product lacks [R ADR 0111 / migration 20260903162000]. |
| IEM AFOS text archive, https://mesonet.agron.iastate.edu/info/datasets/ | "Some data back to 1996". Footer: "All rights reserved." | eval-only (the underlying NWS text is public domain; the IEM copy is not licensed) | AFD and zone forecast text | HTTPS | no | Only a fallback for text forecasts. |
| Meteostat, https://dev.meteostat.net/license | Current page: CC BY 4.0, "for any purpose, even commercially". An older summary said CC BY-NC 4.0. | eval-only until resolved | Station aggregates; inherits WMO Res. 40 outside the U.S. | API / bulk | no | **Licence conflict:** UNVERIFIED which version governs. Adds nothing over GHCN/ISD for the U.S. |
| EPA AirNow (wildfire smoke), https://www.airnow.gov/about-the-data/ | "not subjected to the full validation used to officially submit and certify data" | open (U.S. federal) | Real-time AQI; 500 requests per hour | API key | **yes** | Smoke days are a plausible covers shock in the Bay Area. Count of smoke days in the window: UNVERIFIED. |
| EPA AQS API, https://aqs.epa.gov/aqsweb/documents/data_api.html | "You must sign up to obtain a key to use the API." | open (17 USC 105) | "It can take 6 months or more" for data to reach AQS | API, 10 requests per minute | **yes** | Too late for this round's window. |

**Seasonality wall.** Palo Alto's 1991-2020 normals give July "0.00", August "0.03" and September "0.15" inches (https://usclimatedata.com/climate/palo-alto/california/united-states/usca0830) [W]. The export window (pos_checks from 2026-08-03 [R ADR 0111:143], at most 62 days to today [C]) therefore has almost no rain variance. Only temperature varies.

## 4. Calendars

| Source | Licence quote [W] | Class | Coverage | Access | Account | Notes |
|---|---|---|---|---|---|---|
| python-holidays (vacanza), https://github.com/vacanza/holidays | "MIT license" | open (code); dates are facts | US with subdivision CA; TR, citing Law 2739 and Law 2429. Islamic holidays hardcoded 1936-2032 with an `islamic_show_estimated` flag; half-days (28 Oct from 13:00, arife). | Python library | no | Needs a pinned-dependency yes from the founder. It will **not** contain ad-hoc Turkish bridge days (next row). |
| Nager.Date, https://github.com/nager/Nager.Date | "MIT license"; commercial offline use "require a license key" | open (public API); paid for offline commercial use | 100+ countries | Public API, no key | no | Redundant with python-holidays. |
| Turkish holiday law and official texts: Law 2429; FSEK art. 31 (mevzuat.gov.tr/mevzuatmetin/1.3.5846.pdf; extracted to `round2/fsek.txt:428-430` [C]) | "...işlenmesi veya her hangi bir suretle bunlardan faydalanma serbesttir." | open (official texts are free to use) | Law 2429: Kurban from arife 13:00, 4.5 days (search, lexpera) | Statute | no | |
| Turkish idari izin bridge days | News reports: 2026 Kurban had 25 May full plus 26 May half day, making 9 days (yozgathakimiyet / yenisafak) | open (Presidential circulars, FSEK 31) | Declared ad hoc, often weeks before | Resmî Gazete / news | no | Must be transcribed by hand per year. Not in any library. |
| Diyanet 2027 dates | News: Ramazan Bayramı 9-11 Mar 2027; Kurban Bayramı 16-19 May 2027 | facts | 2027 | news / Diyanet | no | Not read on diyanet.gov.tr itself: UNVERIFIED at source. |
| MEB 2025-26 school calendar, https://meb.gov.tr/2025-2026-egitim-ogretim-yili-takvimi-aciklandi/haber/37198/tr | "Birinci dönem ara tatili, 10-14 Kasım arasında yapılacak." Footer: "Tüm Hakları Saklıdır". | facts; transcribe, do not copy the page | Yarıyıl 19-30 Jan 2026; second break 16-20 Mar 2026; school ends 26 Jun 2026 | HTML | no | 2026-27 calendar not read: UNVERIFIED. |
| PAUSD 2026-27, https://resources.finalsite.net/images/v1728448938/pausdorg/wrwwwr7oxxyenp7ysq7a/SchoolYearCalendar2026-27.pdf (extracted to `round2/pausd.txt` [C]) | "Aug 13 First Day of School"; "Nov 23-27 Thanksgiving Break"; "Apr 5-9 Spring Break" | facts | Also Local Holidays Feb 11, Feb 12 and Mar 15; "June 3 Early Release/Last Day of School" | PDF | no | No licence on the PDF. Dates are facts. |
| Stanford 2026-27 academic calendar, https://studentservices.stanford.edu/calendar-events/academic-calendars/future-academic-calendars/stanford-academic-calendar-2026-2027 | "September 22 (Tue) First day of quarter; instruction begins." | facts ("© Stanford University" on the page) | Thanksgiving recess Nov 23-27; finals Dec 7-11; Commencement June 13 | HTML / PDF, no ICS | no | Stanford term start is a plausible Palo Alto demand step. In the window it is one event (N = 1). |

## 5. Local events

| Source | Licence quote [W] | Class | Coverage | Access | Account | Notes |
|---|---|---|---|---|---|---|
| Stanford football 2026 home schedule, https://gostanford.com/news/2026/1/26/complete-2026-schedule-unveiled | Sidearm terms (search snippet): content "for personal, noncommercial use" | facts only, hand-transcribed; the page itself is eval-only | Home games Aug 29, Sep 4 (Fri), Sep 26, Oct 17, Oct 23/24, Nov 28 | HTML | no | Three home games fall inside the window to today. |
| Ticketmaster Discovery API, https://developer.ticketmaster.com/support/terms-of-use/ | Forbids: "Cache or store any Event Content other than for reasonable periods" | **blocked** (for a lab dataset or label history) | "default quota of 5000 API calls per day" | API | **yes** (key) | Historical events availability: UNVERIFIED. |
| PredictHQ, https://www.predicthq.com/pricing | commercial; 14-day trial | **blocked** (paid, not open) | events plus attendance estimates | API | yes, paid | Out unless the founder buys it. |
| City of Palo Alto Open Data, https://data.paloalto.gov/home | "freely accessible to anyone and can be viewed online and downloaded" | open (homepage claim); Terms of Use page not read | No events or parking dataset found | Socrata-style portal | no | ToS UNVERIFIED. |
| Caltrans PeMS (traffic as a footfall proxy) | (search) free account, 5-minute data | UNVERIFIED | Freeways near Palo Alto (US-101, I-280) | Web | **yes** | Licence UNVERIFIED. |

## 6. Food and beverage prices

| Source | Licence quote [W] | Class | Coverage / cadence | Access | Account | Notes |
|---|---|---|---|---|---|---|
| BLS CPI and PPI, https://www.bls.gov/opub/copyright-information.htm | "everything that we publish ... is in the public domain" | open (cite BLS) | CPI national series: food away from home (CUUR0000SEFV), full-service meals (…SEFV01), alcoholic beverages away from home (…SEFX). SF all items CUURS49BSA0 "is published bi-monthly". PPI: WPU0261, WPU02610441, WPU026104411, PCU312130312130. | API v1: 25 queries/day, 10 years, no key. v2: 500 queries/day, 20 years, registered key (https://www.bls.gov/developers/api_faqs.htm) | v2 needs a key | Series IDs read from BLS and FRED pages; quotes not kept, so re-read before use. **Trap:** "BLS did not issue an October 2025 CPI news release" (https://www.bls.gov/cpi/additional-resources/2025-federal-government-shutdown-impact-cpi-faq.htm). The even-month SF bimonthly series is affected. |
| USDA ERS Food Price Outlook, https://www.ers.usda.gov/data-products/food-price-outlook | USDA policy (quoted-search match): "considered public domain information and may be freely distributed" | open | "forecasts annual food price changes up to 18 months in the future"; monthly around the 25th | XLSX / CSV | no | Annual national forecast. No per-house decision. |
| FAO Food Price Index, https://www.fao.org/worldfoodsituation/foodpricesindex/en/ ; terms https://www.fao.org/contact-us/terms/db-terms-of-use/en/ | "Creative Commons Attribution-4.0 International licence (CC BY 4.0)"; third-party data "may not be redistributed or reused without the consent" | open, **if** FFPI counts as a corporate database (UNVERIFIED) | Monthly from 1990; five sub-indices; 2026 releases 2 Oct, 6 Nov, 4 Dec | Excel / CSV | no | Global. Meat revisions mean the series must be re-pulled each time. |
| TÜİK (Turkish CPI), https://www.tuik.gov.tr/Kurumsal/Yasal_Uyari | "kaynak gösterilmek suretiyle herhangi bir izine gerek duymaksızın yeniden kullanımı mümkündür" | open (attribution) | Monthly CPI incl. restaurants and hotels | Web / tables | no | Only relevant if the Muğla or Antalya houses are real (§10). |
| USDA AMS My Market News (wholesale produce), https://mymarketnews.ams.usda.gov/mymarketnews-api/faqs | Search snippet: "Unregistered users are limited to pulling 5000 rows of data per request" | open (U.S. federal) | Terminal markets; migrated from December 2023 | API `marsapi.ams.usda.gov/services/v1.2/reports` | **yes** (eAuth plus key) | **ADR 0111 fork E already decides it:** a separate register. The FAQ page timed out, so the quotes come from search snippets. |
| İzmir hal prices, https://acikveri.bizizmir.com/tr/dataset/sebze-ve-meyve-hal-fiyatlari | "Creative Commons Atıf 4.0 Uluslararası Lisansı ile İzmir Büyükşehir Belediyesi tarafından lisanslanmıştır" | open (CC BY 4.0) | Daily min/max/mean; CSV 2006-2025 plus API | CSV / API | no | The TR analogue of AMS. Only relevant if a TR house is real. The İBB (Istanbul) hal feed was last updated 04/04/2022 and returned 403 to the product [R registry:442]. The İBB licence allows commercial use ("ticari olarak ve ticari olmayan şekilde", https://data.ibb.gov.tr/license). |

## 7. Restaurant demand proxies

| Source | Licence quote [W] | Class | Coverage | Access | Account | Notes |
|---|---|---|---|---|---|---|
| Google Trends, https://support.google.com/trends/answer/4365538 | "You can use any information from Google Trends, subject to the Google Terms of Service." | **manual-only**. Automated pulls are blocked: robots.txt has "Disallow: /trends/explore?" and the Google ToS forbids automated access against machine-readable instructions. | Relative 0-100 by DMA (San Francisco-Oakland-San Jose) | Manual CSV export; official API is an application-gated alpha (announced 2025-07-24) | no for manual; application for the API | DMA-level and weekly at a horizon of months, so it is far coarser than a house. |
| OpenTable State of the Industry, https://www.opentable.com/c/state-of-industry/ ; terms https://www.opentable.com/c/legal/terms-and-conditions/ | Terms (search snippet) forbid "any deep-link, robot, spider, scraper, generative AI or other AI technology" | **blocked** unless licensed | YoY seated diners from online reservations, cities with 50+ restaurants | Web page only | n/a | No licence found. The terms page was read only through a search snippet. |
| Census MARTS / MRTS food services (NAICS 722), https://www.census.gov/retail/marts/about_the_surveys.html | API terms: "uses the Census Bureau Data API but is not endorsed or certified" | open (U.S. federal) | National only; "about 9 working days after the close of the reference month". The state-level MSRS has no 722. | API / XLS | API key optional | National monthly. No per-house decision. |
| BLS QCEW, county NAICS 722 (Santa Clara) | BLS public domain (row above) | open | Quarterly, about 6 months' lag | API / CSV | no | Too late to be a signal, and too coarse to be a label. |

## 8. Beverage sales (new beyond the ledger)

| Source | Licence quote [W] | Class | Coverage | Access | Account | Notes |
|---|---|---|---|---|---|---|
| TTB wine statistics, https://www.ttb.gov/regulated-commodities/beverage-alcohol/wine/wine-statistics | No licence on the page. 17 USC 105: "Copyright protection under this title is not available for any work of the United States Government". | open (federal work) | National and state, monthly and yearly. "Monthly Reports are generated approximately 45 days after the due date". | CSV / XLSX / JSON | no | Production and removals, not retail sales. "Data for all prior periods are refreshed with each posting", so vintage the pull. |
| Turkey TADAB, https://www.tarimorman.gov.tr/TADAB/Menu/23/Alkol-Ve-Alkollu-Ickiler-Daire-Baskanligi | "Tüm Hakları Saklıdır." | **eval-only** (reuse terms UNVERIFIED; FSEK 31 covers legal texts, not statistics) | "Kategori Bazında Aylık Satış Verileri", Jan 2023 to Aug 2026; market statistics annual 2004-2025, monthly 2012-2025 | XLSX | no | |
| Oregon OLCC Distilled Spirits Sales: Liquor Store Sales, https://data.oregon.gov/business/OLCC-Distilled-Spirits-Sales-Liquor-Store-Sales/gyqr-vac8 | Licence field not shown on catalog.data.gov | UNVERIFIED, so treat as eval-only | About 23.4K rows (search summary); first published 2026-07-27, updated 2026-09-20 | Socrata | no | Spirits only. The product already uses OLCC pricing [R registry]. |

---

## 9. Kill screen: round one's reasons applied to each family

| Family | Consumer | Label in hand? | Expected kill |
|---|---|---|---|
| Weather to covers | ADR 0111 slice 9 weather regressor [R :505] | `pos_checks.covers` is in v1, but there were 22-26 days on 2026-09-05 [R :143], so at most 62 days today [C], below the 180-day floor | **An ADR already answers the question** (fork F: 180 own days, never pooled [R :16]) **and the label is not in hand.** Dry season, too. |
| Forecast vs actual (NDFD / NBM vs GHCN / CoCoRaHS) | ADR 0111 accuracy_score [R :56] | Observations are external and open | **Closed arithmetic that already ships.** No decision changes with forecast skill. |
| Holidays, school breaks, events to the soft-day rule | `sales_below_weekday_baseline` [R recommendations.service.ts:268-290]; `analytics_day_exclusions` [R] | Sales are in v1. Dismissals and exclusions are **not** (v2, F11). | **Label not in hand**, plus power. In the window, Labor Day (7 Sep 2026) is the one CA public holiday on python-holidays' list (UNVERIFIED until run); there are 3 home games and 1 term start. Effective N is the number of clusters (A7), so about 5. |
| CPI / PPI / ERS / FAO to price marks | ADR 0111 fork E register [R :15] | n/a | **An ADR already answers the question.** Monthly national data, so the value of information is small. |
| AMS wholesale produce | fork E | n/a | **ADR answers it**; account required |
| Trends, OpenTable, MARTS, QCEW | none named | none | **No consumer.** OpenTable and Ticketmaster: **licence blocks.** |
| TTB, TADAB, OLCC | none at a real house (no real house stocks wine [R worktree research/flavor-lab/docs/evidence/design/LAB-PROGRAM.md:60]) | none | **No consumer.** TADAB: eval-only. |

## 10. Unknowns

- Row and day counts for covers, sales and weather_readings are unknown until v1's preflight runs, and the founder runs it.
- **Which houses are real is contested.**
  - ADR 0126:592-595 [R] records the founder answering that the fifteen census houses, including the Illinois trio and ADMIN 1 / Sim Bistro, are "all real".
  - This round's task says at most two are real.
  - If the census answer holds, the geography adds Illinois, Michigan, England and Muğla (ADR 0128:88-104 [R]). That brings ISD/GHCN non-U.S. stations (eval-only under WMO Res. 40), TÜİK, İzmir hal and MEB into play.
- Sim Bistro's location is "(none) / USA" [R ADR 0128:97].
- Meyhouse's stored coordinate is unknown. Lat/lon were 0 of 14 populated at ADR 0111:142 [R]; the fork-B backfill state is UNVERIFIED.
- Whether the ERA5 0.25° cell at 37.5N, 122.25W is land is UNVERIFIED.
- The NBM archive start date, the OLCC sales licence, TADAB reuse terms, the governing Meteostat licence, whether FFPI falls under the FAO database terms, the Palo Alto portal ToS and the PeMS licence are all unverified.
- Whether Ticketmaster offers historical events is unknown.
- Nearby CoCoRaHS station ids and their record lengths are unknown, because no station file was downloaded.
- AirNow smoke-day count in the window: UNVERIFIED.

## 11. Shortcuts and deviations (CLAUDE.md §0.5)

- Several quotes come from **search snippets**, not page fetches, because the page timed out or returned 403:
  - My Market News FAQ;
  - OpenTable terms;
  - the USDA policies page;
  - the Sidearm ToS;
  - the NCEI ISD landing page.
- WebFetch auto-saved two PDFs (the FSEK law and the PAUSD calendar). I ran `pdftotext` on them into `round2/`. These are documents, not datasets.
- The BLS and PPI series IDs were read on BLS and FRED pages, but no verbatim quote was kept per ID.
- The CA-holidays-in-window claim is from general knowledge. python-holidays was not run.
- No relation between any signal and any label was computed. No data file was fetched.
