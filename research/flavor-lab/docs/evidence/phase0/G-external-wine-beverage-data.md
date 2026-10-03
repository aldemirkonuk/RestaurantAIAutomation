# G — External wine & beverage data: what a flavor lab could train or validate on

Pass date: 2026-10-02. Read-only: no repo files changed, no production queries, no sign-ins.
Method: every dataset page was fetched (WebFetch, curl, the public Kaggle metadata API
`https://www.kaggle.com/api/v1/datasets/view/<ref>` / `.../list/<ref>`, the GitHub API via `gh api`,
the Hugging Face API). Only small files (under 1 MB) were pulled to scratch to measure distributions.
Nothing large was downloaded. Kaggle raw metadata is saved in `scratchpad/lab-phase0/kmeta/`.

**This is not legal advice.** Every "commercial use" cell below quotes the license or terms text
that was found. Whether Mudavym's internal R&D counts as "commercial" is a question for counsel
(see Open questions).

---

## 0. Repo check: nothing external is in the repo yet

- `git ls-tree -r --name-only origin/main | grep -iE 'winemag|x-?wines|vivino|winequality|wine_quality|winesensed|beeradvocate|ratebeer|whisk|coffee|cqi|sake|cocktail|brewer'`
  matched only app code: `apps/web/src/pages/cellar/next/CocktailRegister.tsx`, `scripts/migrate_cocktails.py`,
  `supabase/migrations/20260817090000_cocktails.sql`, `supabase/migrations/20260817100000_catalogue_items_cocktails.sql`.
  None of the datasets below is checked in.
- The top level of the working-tree `datasets/` (`ls datasets/`) has `wine_menus`, `wine_labels`, `wine_invoices`,
  `menu_corpus`, `scraped`, `sim` and so on. None of the names matches an external sensory or rating corpus.
  The contents of those folders were not inspected; other G-tasks own them.

---

## 1. Provenance labels used in this map

The lab has to tag every row **real / derived / synthetic**. This map splits those three labels more finely,
because "real" covers very different kinds of evidence:

| Label | Meaning | Can it be ground truth for taste? |
|---|---|---|
| **REAL-PANEL** | A trained sensory panel rated attribute intensities under lab protocol (± chemistry) | Yes. The gold standard, but tiny |
| **REAL-EXPERT** | Scores from named experts or certified graders (a critic's points, Q-grader cupping, the median of ≥3 experts) | Yes for *quality/score*. Not an attribute vector, except CQI |
| **REAL-CONSUMER** | Ratings or judgments from untrained users (Vivino-style stars, BeerAdvocate aspects, napping by the public) | Yes for preference and similarity as perceived by consumers. Noisy and biased |
| **DERIVED-TEXT** | Numbers computed from text by a script or NLP (word counts, comment mining) | No. It is a *model output*. Use it as a baseline to beat, never as gold |
| **DERIVED-HAND** | A person hand-coded published tasting notes into a scale or binary features | Weak. It is one curator's reading of other people's notes |
| **PLATFORM-LABEL** | Attribute labels a website shows, with an undisclosed origin (editorial? algorithmic?) | No, until the origin is known |
| **LEXICON** | A vocabulary or hierarchy. Not measurements of products | No. Use it for the parser's label space |
| **COMPOSITION** | Recipes or chemistry only. No sensory values | Inputs only |
| **SYNTHETIC / LLM** | Generated values | **None found in this pass** (see §5) |

---

## 2. Master table

| # | Dataset | Bev. | Size (verified) | Provenance label | License (as found) | Commercial use? | Downloadable now? |
|---|---|---|---|---|---|---|---|
| W1 | UCI Wine Quality (Cortez 2009) | wine | 1,599 red + 4,898 white; 11 physchem + quality | REAL-EXPERT (+ lab chemistry) | CC BY 4.0 | Yes, with attribution | Yes, 89.2 KB zip |
| W2 | UCI Wine (Aeberhard & Forina 1992) | wine | 178 wines × 13 chemistry, 3 cultivars | COMPOSITION | CC BY 4.0 | Yes | Yes, 10.5 KB |
| W3 | Wine Enthusiast "winemag-data" (Kaggle zynicide/wine-reviews) | wine | 130k (v2) + 150k (first) rows; 181.97 MB total | REAL-EXPERT (critic points) + review text | Kaggle uploader: CC BY-NC-SA 4.0; underlying text belongs to Wine Enthusiast | No (NC), and upstream rights are unclear | Yes (Kaggle login) |
| W4 | X-Wines (Azambuja et al. 2023) | wine | 100,646 wines; 21,013,536 ratings; 1,056,079 users | REAL-CONSUMER ratings + PLATFORM-LABEL attributes | GitHub: CC0-1.0; Kaggle Slim mirror: ODbL | CC0 says yes; the **upstream source is unnamed**, so the risk is UNVERIFIED | Test version on GitHub; Full on Google Drive (link resolves) |
| W5 | WineSensed (Bender et al., NeurIPS 2023) | wine | 897k label images, 824k reviews, 350k+ vintages; napping: 256 people, 108 wines, >5k pairwise distances; ~1.01 GB | REAL-CONSUMER (Vivino reviews) + REAL-CONSUMER perceptual similarity (napping) | CC BY-NC-ND 4.0, plus Vivino ToS | **No** (NC-ND; Vivino ToS bans ML use) | Yes (Hugging Face) |
| W6 | Vivino scrapes on Kaggle (e.g. budnyak/wine-rating-and-price, mrbridge/vivino-wine-ratings-2026) | wine | ~1.16 MB / 10,344 wines, etc. | REAL-CONSUMER aggregates | Licenses chosen by uploaders (CC BY-NC-ND, CC BY-SA …) | **No.** Vivino ToS §6 bans scraping and ML training | Yes, but tainted |
| W7 | SNAP CellarTracker | wine | 2,025,995 reviews | REAL-CONSUMER | n/a | n/a | **No.** "removed as requested by CellarTracker" |
| W8 | Zenodo 1213610 (Villière et al. 2018): 16 French reds, sensory + GC-MS + GC-MS-O | wine | 16 wines × 33 descriptors × 16 trained panelists (3 ortho + 2 retro reps); 45 VOCs; 81 odorants; 265.6 kB xlsx | **REAL-PANEL** + lab chemistry | CC BY 4.0 | Yes, with attribution | Yes |
| W9 | FactoMineR `wine` (INRA Angers) | wine | 21 Loire wines × 29 sensory descriptors (+ label, soil) | REAL-PANEL (panel details UNVERIFIED) | Shipped in a GPL R package | UNVERIFIED (GPL code license applied to data) | Yes (CRAN) |
| W10 | SensoMineR `napping` | wine | 10 French wines × 11 panelists (x,y on a 60×40 sheet) + word frequencies | REAL-PANEL (napping) | GPL-2/GPL-3 package | UNVERIFIED | Yes (CRAN) |
| L1 | UC Davis Wine Aroma Wheel (Noble et al. 1987, AJEV 38(2):143–146) | wine | 3-tier aroma vocabulary (term count not verified) | LEXICON | "Copyright © 2020– InnoVinum LLC, all rights reserved"; sold | Wheel: no. Individual words are common vocabulary | Purchase only |
| L2 | Schuring descriptor mapping (GitHub RoaldSchuring/wine_food_pairing) | wine | 1,014 raw descriptors → level_3/2/1, aroma vs non-aroma, primary taste | LEXICON (DERIVED-HAND) | **No license file** (GitHub API `license: null`) | No (all rights reserved by default) | Yes |
| L3 | Lefever/Hendrickx wine-review corpora (ACL 2016; LREC 2018) | wine | 76,585 reviews (scraped Feb 2015) / 76,410 reviews from 33 experts, from winemag.com | REAL-EXPERT text | Not released (no release statement in either PDF) | n/a | **No** |
| L4 | EMNLP-Findings 2025 cross-cultural wine reviews | wine | 8k Chinese + 16k English professional reviews | REAL-EXPERT text | Paper CC BY-NC-SA; no data link found | UNVERIFIED | UNVERIFIED |
| L5 | "Lambrecht" wine-review dataset | wine | — | — | — | — | **UNVERIFIED: no dataset by this name found** |
| B1 | BeerAdvocate (McAuley et al. 2012) | beer | 1,586,259 reviews; 33,387 users; 66,051 beers; 1998–2011 | REAL-CONSUMER (5 aspects + text) | None stated ("please cite") | **UNVERIFIED.** BeerAdvocate asked SNAP to remove it | Yes, from UCSD: 448.6 MB gz (HTTP 200) |
| B2 | RateBeer (McAuley et al. 2012) | beer | 2,855,232 reviews (UCSD page; SNAP says 2,924,127); 40,213 users; 110,419 beers | REAL-CONSUMER (5 aspects + text) | None stated | **UNVERIFIED.** RateBeer asked SNAP to remove it | Yes, from UCSD: 398.9 MB gz (HTTP 200) |
| B3 | Kaggle rdoume/beerreviews (BeerAdvocate re-upload) | beer | ~1.5M reviews; 180.2 MB CSV | REAL-CONSUMER | "Unknown" | Unknown | Yes |
| B4 | Kaggle ruthgn/beer-profile-and-ratings (+ stephenpolozoff/top-beer-information) | beer | 3,197 beers, 934 breweries; 11 "tasting profile" columns | **DERIVED-TEXT** (word counts over ≤25 reviews) + REAL-CONSUMER averages | CC BY 4.0 (uploader) | Uploader says yes; upstream is BeerAdvocate (unclear) | Yes |
| B5 | Brewer's Friend recipes (Kaggle jtrofe/beer-recipes) | beer | ~75,000 recipes, 176 styles; 13.9 MB | COMPOSITION (user-entered) | CC0 (uploader) **vs** Brewer's Friend ToS: no copying "without the written approval" | Conflict, UNVERIFIED | Yes |
| S1 | Wishart "Whisky Classified" 86 malts × 12 flavours | whisky | 86 rows × 12 dims (0–4) + location | **DERIVED-HAND** (coded from tasting notes in 10 books, 1995–97) | Kaggle koki25ando: CC0 (re-uploader, not the owner) | UNVERIFIED (book-derived) | Yes (Kaggle; GitHub mirrors; Strathclyde page refuses HTTPS) |
| S2 | Lapointe & Legendre 1994: 109 malts × 68 binary descriptors | whisky | 109 × 68 (colour 14, nose 12, body 8, palate 15, finish 19) | **DERIVED-HAND** (presence of words in Michael Jackson's *Malt Whisky Companion*, 1st ed. 1989) | None; authors ask "Please let us know of the analysis you have performed" | UNVERIFIED | Yes: ScotchData.zip (209,470 B); also R `adespatial::ScotchWhiskey` |
| S3 | Whisky Advocate reviews (Kaggle koki25ando/22000-scotch-whisky-reviews) | whisky | ~2.2k reviews (points + text) | REAL-EXPERT | CC0 by re-uploader; scraped from whiskyadvocate.com | UNVERIFIED (upstream copyright) | Yes |
| C1 | CQI coffee (jldbc 2018 scrape) | coffee | 1,311 arabica + 28 robusta rows (measured) | REAL-EXPERT (CQI cupping, per-attribute) | Repo MIT (scraper code); data belongs to CQI | UNVERIFIED (CQI terms not found) | Yes (GitHub, 650 KB) |
| C2 | CQI coffee May-2023 (fatih-boyar / Kaggle fatihb) | coffee | 207 arabica rows (measured) | REAL-EXPERT | Repo MIT; Kaggle says "Other (specified in description)", but the description specifies none | UNVERIFIED | Yes |
| C3 | WCR Sensory Lexicon v2.0 (Kansas State Sensory Analysis Center) | coffee | 110 attributes with intensity references | LEXICON (panel-developed) | "free to all for downloading and printing of personal-use copies" | Personal use only, as worded | Yes |
| C4 | SCA/WCR Coffee Taster's Flavor Wheel (2016) | coffee | wheel | LEXICON | "© 2016 SCA AND WCR" (in PDF); CC BY-NC-ND 4.0 per a search summary, not confirmed on a primary page | No (if NC-ND holds) | Purchase or PDF |
| K1 | Sakenowa data API | sake | 3,295 brands; 1,366 six-axis flavour charts (0–1) | **DERIVED-TEXT** (mined from user comments) | Free; "商用、非商用を問わず利用できます" (commercial and non-commercial OK) with mandatory attribution | **Yes**, with attribution | Yes, live JSON API |
| X1 | SensoMineR `cocktail` | juice "cocktails" | 16 mixes of mango/banana/orange/lemon; 12 panelists × 13 descriptors; 100 consumers × hedonic 0–10 | REAL-PANEL + REAL-CONSUMER | GPL package | UNVERIFIED | Yes (CRAN) |
| X2 | Hotaling & Co. cocktails (Kaggle shuyangli94) | cocktail | 258.9 KB CSV, ~600+ recipes (count from a search summary) | COMPOSITION | "Data files © Original Authors" | No | Yes |
| X3 | TheCocktailDB (API + Kaggle CC0 re-uploads) | cocktail | — | COMPOSITION (crowd-sourced) | FAQ: commercial use "Yes! But we expect you to sign up on Patreon"; production key needed | Yes, via the paid key | Yes |
| P1 | FlavorGraph (GitHub lamypark/FlavorGraph) | food–chem graph | — | DERIVED (co-occurrence + chemistry) | Apache-2.0 | Yes | Yes |
| P2 | WineGraph (arXiv 2407.00107) | pairing | 130k wine reviews + 500k food reviews (per abstract) | DERIVED-TEXT + rules | Paper CC BY 4.0; **no data or code release found** | n/a | No |

---

## 3. Per-dataset detail

### W1. UCI Wine Quality — the only big public set that joins chemistry to a sensory score
- **URL:** https://archive.ics.uci.edu/dataset/186/wine+quality · DOI 10.24432/C56S3T · names file
  https://archive.ics.uci.edu/ml/machine-learning-databases/wine-quality/winequality.names
- **Size/fields (measured):** red 1,599 rows and white 4,898 rows. Header: `fixed acidity, volatile acidity, citric acid,
  residual sugar, chlorides, free sulfur dioxide, total sulfur dioxide, density, pH, sulphates, alcohol, quality`
  (semicolon-separated).
- **Origin of the sensory value:** the names file says the output is the "median of at least 3 evaluations made by wine experts",
  on a 0–10 scale. The wines are Portuguese *Vinho Verde*. Grape, brand and price were withheld "due to privacy".
  → REAL-EXPERT score plus lab physicochemistry.
- **License:** "Creative Commons Attribution 4.0 International (CC BY 4.0) … for any purpose, provided that the appropriate
  credit is given" (UCI page). Commercial use is OK with attribution.
- **Validates:** a chemistry→quality model, and the *calibration* of any quality score. It does **not** validate a notes→vector
  parser (there is no text) or flavour similarity.
- **Pitfalls (measured on the downloaded CSVs):**
  - Scale compression. Red counts {3:10, 4:53, 5:681, 6:638, 7:199, 8:18}: 82.5% sit in 5–6. White counts
    {3:20, 4:163, 5:1457, 6:2198, 7:880, 8:175, 9:5}: 74.6% sit in 5–6. Only 3–9 of the 0–10 range is used.
  - Exact duplicate rows: **240 red, 937 white**. Deduplicate before any train/test split, or the split leaks.
  - One appellation only, so a model will not transfer to other styles.
  - Kaggle mirrors (e.g. `uciml/red-wine-quality-cortez-et-al-2009`) carry ODbL. Cite UCI's CC BY original instead.

### W2. UCI Wine (1992)
https://archive.ics.uci.edu/dataset/109/wine. 178 Italian wines, 13 chemistry features, 3 cultivars, CC BY 4.0.
**There are no sensory variables.** It is useful only as a chemistry-input sanity set.

### W3. Wine Enthusiast "winemag-data" (Kaggle zynicide/wine-reviews)
- **URL:** https://www.kaggle.com/datasets/zynicide/wine-reviews (Kaggle API: creator zackthoutt, 181,972,334 bytes,
  last updated 2017-11-27, 366,809 downloads).
- **Files:** `winemag-data-130k-v2.csv` (52.9 MB), `winemag-data-130k-v2.json` (79.3 MB), `winemag-data_first150k.csv` (49.8 MB).
- **Fields (TidyTuesday 2019-05-28 data dictionary):** country, description, designation, points, price, province, region_1,
  taster_name, title, variety, winery. The Kaggle description also mentions taster_twitter_handle and a title with the vintage
  in v2. Not every column was verified, because Kaggle file-level column metadata came back empty.
- **Origin:** "scraped from WineEnthusiast during the week of June 15th, 2017", then re-scraped November 22nd, 2017
  (Kaggle description). Points come from a single named critic per review → REAL-EXPERT. The description is that critic's
  tasting note.
- **License:** the Kaggle field says "CC BY-NC-SA 4.0". That is the *uploader's* choice; the review text is Wine Enthusiast's.
  Wine Enthusiast's terms page returned HTTP 403 → **UNVERIFIED**. The scraper repo `zackthoutt/wine-deep-learning` has no license.
- **Validates:** text→points regression; text→variety/region classification; the best public **free-text input** for testing
  that a notes→vector parser produces *consistent* vectors per variety. There is no gold vector, so it cannot validate
  vector correctness.
- **Pitfalls:**
  - Truncated scale. Wine Enthusiast publishes only 80–100. This comes from a search summary; wineenthusiast.com/ratings
    returned 403 → secondary. Expect a heavy 85–92 mass.
  - Per-taster bias: normalise by `taster_name`.
  - Duplicates in the 150k file. The author's own note says the re-scrape "should also fix the duplicate entry issue",
    so use v2 only, and still dedupe on description text.
  - Prices are missing for some rows (UNVERIFIED count).

### W4. X-Wines
- **URL:** https://github.com/rogerioxavier/X-Wines (GitHub API: `license.spdx_id = CC0-1.0`, repo 196 MB, last push 2024-05-19).
  Paper: de Azambuja, Morais, Filipe, *Big Data Cogn. Comput.* 7(1):20, 2023, DOI 10.3390/bdcc7010020. The paper itself is
  CC BY (Semantic Scholar `openAccessPdf.license = CCBY`).
- **Versions (Dataset/README.MD):** Test 100 wines / 1,000 ratings; Slim 1,007 / 150,000; Full 100,646 / 21,013,536 ratings /
  1,056,079 users. Full has "Multiple user-wine rating = Yes". Full is hosted on Google Drive
  (https://drive.google.com/drive/folders/1LqguJNV-aKh1PuWMVx5ELA61LPfGfuu_, HEAD → 200).
  Kaggle Slim mirror: `rogerioxavier/x-wines-slim-version`, ODbL, 50.4 MB including label images.
- **Fields (read from `XWines_Test_100_wines.csv`):** `WineID, WineName, Type, Elaborate, Grapes, Harmonize, ABV, Body, Acidity,
  Code, Country, RegionID, RegionName, WineryID, WineryName, Website, Vintages`.
  Ratings: `RatingID, UserID, WineID, Vintage, Rating, Date`, with Rating in {1, 1.5, …, 5}.
  - `Body` in the test sample: Very light / Light / Medium / Full / Very full-bodied. `Acidity`: Low / Medium / High.
  - `Harmonize` = **food-pairing tags**: 40 distinct tags in the 100-wine sample (Beef 53, Game Meat 39, Poultry 38, Lamb 36 …).
- **Origin:** "Data were collected on the open Web in 2022" (abstract, README). **The source platform is not named** in the
  README, the abstract, or the repo (`gh search code vivino --repo rogerioxavier/X-Wines` → 0 hits). The MDPI full text was
  unreachable (403). The field shapes look like a Vivino-style wine page, but that is an **inference and UNVERIFIED**.
  - Ratings → REAL-CONSUMER. Body/Acidity/Harmonize → **PLATFORM-LABEL**: how they were assigned is unknown, so they must not
    be treated as measured.
- **License nuance:** CC0 on GitHub. The README's usage policy says "Responsibility for the use of this free dataset belongs to
  its users". The paper "must be mandatorily cited". If the upstream is Vivino, Vivino's current ToS (W6) would conflict.
  Treat it as a legal open question.
- **Validates:** consumer-preference models (collaborative filtering); a coarse body/acidity classifier, held against
  PLATFORM-LABEL truth only; **pairing-tag prediction** — the only large public wine→food-category label set found.
- **Pitfalls:** half-star consumer ratings cluster high (distribution not measured in this pass); repeat user-wine ratings in
  Full; categorical labels with unknown provenance; 62 countries but Brazil-heavy authorship (UNVERIFIED skew).

### W5. WineSensed ("Learning to Taste", NeurIPS 2023 D&B)
- **URLs:** https://arxiv.org/abs/2308.16900 · project https://thoranna.github.io/learning_to_taste/ ·
  data https://huggingface.co/datasets/Dakhoo/L2T-NeurIPS-2023 (HF API lastModified 2025-02-13).
- **Contents:** 897k label images, 824k reviews, 350k+ vintages "curated from the Vivino platform" (abstract), annotated with
  year, region, rating, alcohol, price and grape. `napping.csv` fields: `session_round_name, event_name, experiment_no,
  experiment_id, coor1, coor2, color`. `images_reviews_attributes.csv`: `vintage_id, image, review, experiment_id, year,
  winery_id, wine, alcohol, country, region, price, rating, grape`.
- **Origin of the flavour signal:** 256 **non-expert** participants, mostly in Denmark, tasted 108 wines across events. They
  placed wines on paper by perceived similarity (napping) → >5k pairwise distances. Ethics approval is stated on the project
  page. → REAL-CONSUMER perceptual similarity. This is the **only large human taste-similarity gold set found**.
- **License:** "licensed under a CC BY-NC-ND 4.0 Licence" (project page and HF card). Non-commercial, no derivatives.
  On top of that, Vivino's ToS (W6) bans ML use of Vivino-derived data.
- **Validates:** flavour-similarity embeddings (rank correlation against napping distances), but only under NC terms.
- **Pitfalls:** lay tasters with no training; 5 wines per session, so the distances are local, not global; Danish palate;
  ND forbids distributing adapted material; Vivino ratings carry the consumer biases in W6.

### W6. Vivino-derived scrapes (and Vivino's terms)
- **Vivino ToS** (https://www.vivino.com/terms, "Effective as of 18 May 2026 for existing users"), §6, verbatim excerpts:
  - "access or attempt to access the Vivino Platform through automated means, scraping tools, crawlers, or bots …"
  - "use any data, content, metadata, or other information obtained from the Vivino Platform to train, fine-tune, benchmark,
    or otherwise develop machine learning or artificial intelligence models, systems, or products, except to the extent
    expressly permitted by applicable law or authorized in writing by Vivino."
  - The search-engine carve-out "does not permit any use of Vivino Platform data for … AI/ML model training or development."
  - Fetch note: retrieved via WebFetch. A direct curl got HTTP 403 (bot wall), so the text could not be byte-checked.
- **Kaggle examples (API-verified):** `budnyak/wine-rating-and-price` (CC BY-NC-ND 4.0; "decided to scrap data from Vivino.com";
  Red/White/Rose/Sparkling/Varieties CSVs, 1.16 MB); `mrbridge/vivino-wine-ratings-2026` (CC BY-SA 4.0; 10,344 wines, "collected
  in early 2026 using the MrBridge Vivino Wine Scraper"); `joshuakalobbowles/vivino-wine-data` (Unknown);
  `nikitatkachenko/vivinoredwine` (CDLA-Permissive).
  Uploader-chosen licenses do not override Vivino's terms.
- **Pitfalls:** Vivino hides wines with fewer than 25 ratings (budnyak description), so the data is survivor-biased; the averages
  are compressed into roughly 3.5–4.5 (UNVERIFIED, not measured here).
- **Verdict:** exclude from training. Use at most as a non-shipped sanity reference, pending counsel.

### W7. SNAP CellarTracker
https://snap.stanford.edu/data/web-CellarTracker.html: 2,025,995 reviews, 44,268 users, 485,179 wines.
"The dataset was removed as requested by CellarTracker." **Unavailable.** Listed so nobody hunts for mirrors.

### W8. Zenodo 1213610 — trained-panel sensory data plus chemistry (the best "real" wine find)
- **URL:** https://zenodo.org/records/1213610 (published 2018-04-06; Villière, Symoneaux, Roche, … Guérin).
- **Contents:** 16 French red wines (Pinot Noir, Cabernet Franc); 16 trained panelists; 33 descriptors; orthonasal ×3 and
  retronasal ×2 repetitions; 45 VOCs quantified by HS-SPME-GC-MS; 81 odour-active compounds by GC-MS-O. One xlsx, 265.6 kB.
  The companion Data in Brief article is PMC6468180 (found by search; the DOI was not confirmed on the Zenodo page).
- **License:** CC BY 4.0. Commercial use is OK with attribution.
- **Validates:** whether the lab's **descriptor axes** line up with trained-panel axes; chemistry→sensory mapping;
  panel-repeatability ceilings (an upper bound on achievable accuracy).
- **Pitfalls:** n=16 wines, so it is a validation set, never a training set. French panel vocabulary has to be mapped onto ours.

### W9 / W10. FactoMineR `wine`, SensoMineR `napping`
- FactoMineR `wine`: "21 wines of Val de Loire", 31 columns (label, soil, 29 sensory descriptors), source "Centre de recherche
  INRA d'Angers" (https://rdrr.io/cran/FactoMineR/man/wine.html). Panel size and scale are **not documented** → UNVERIFIED.
- SensoMineR `napping`: "10 different French wines evaluated by 11 panelists … on a tableclothe of dimension (60,40)",
  plus `napping.words` (word frequencies). Source: Institut Agro.
- **License:** inside R packages licensed GPL-2 | GPL-3 (SensoMineR 1.28, CRAN). Whether GPL governs the data is unclear → UNVERIFIED.
- **Validates:** small-n panel structure; a second napping set to cross-check W5's methodology.

### L1–L5. Wine descriptor lexicons and NLP corpora
- **L1, Noble Aroma Wheel.** Noble, Arnold, Buechsenstein, Leach, Schmidt & Stern (1987), *Am. J. Enol. Vitic.* 38(2):143–146
  (Semantic Scholar). The current wheel is sold by InnoVinum LLC ("Copyright © 2020– InnoVinum LLC, all rights reserved",
  winearomawheel.com). No open license. The lab should build its own hierarchy, citing Noble 1987 for the category structure,
  and should not copy the wheel artwork.
- **L2, Schuring mapping.** `descriptor_mapping_tastes.csv`: 1,014 data rows (705 aroma, 309 non-aroma). Columns `raw descriptor,
  level_3, level_2, level_1, type, primary taste, combined`. The repo also holds `wine_aroma_wheel.PNG`, so the mapping is
  wheel-inspired. No license, so it cannot be reused. It is a good *design reference* for parser output shape.
- **L3, Lefever & Hendrickx corpora.**
  - ACL 2016 "Very quaffable and great fun": "gathered a total of 76,585 wine reviews" from winemag.com; "Downloading took place
    in February 2015" (pdftotext lines 151–170).
  - LREC 2018 "Discovering the Language of Wine Reviews": "76,410 unique reviews from 33 experts" (line 136–138).
  - Neither PDF has a release link (grep for available/download/github: none relevant). **Not released.**
- **L4.** arXiv 2509.12961 (EMNLP Findings 2025): a parallel 8k Chinese + 16k English professional review corpus. No data link
  was found on the abstract page → UNVERIFIED availability.
- **L5, "Lambrecht".** WebSearch for "Lambrecht wine reviews dataset NLP tasting notes" returned no such dataset → **UNVERIFIED /
  possibly a misremembered name** (Lefever? Lefever et al. 2018 is the closest match).

### B1–B3. BeerAdvocate and RateBeer multi-aspect reviews
- **SNAP pages:** web-BeerAdvocate: "As per request from BeerAdvocate the data is no longer available." web-RateBeer: "The dataset
  was removed as requested by RateBeer."
- **But the UCSD McAuley lab still serves both:** `https://mcauleylab.ucsd.edu/public_datasets/data/beer/beeradvocate.json.gz`
  (HEAD: 200, 448,628,940 B, last-modified 2025-01-17) and `.../ratebeer.json.gz` (200, 398,899,185 B). The page offers no license,
  only "Please cite" (McAuley, Leskovec & Jurafsky ICDM 2012; McAuley & Leskovec WWW 2013).
- **Fields (example record on the UCSD page):** `beer/name, beer/beerId, beer/brewerId, beer/ABV, beer/style, review/appearance,
  review/aroma, review/palate, review/taste, review/overall, review/time, review/profileName, review/text`.
  RateBeer scales in that example: appearance /5, aroma /10, palate /5, taste /10, overall /20.
  BeerAdvocate's per-aspect scale was **not verified** in this pass.
- **Origin:** REAL-CONSUMER. Aspect scores are self-reported by enthusiasts; the text is free-form.
- **Validates:** this is the **best public weak supervision for a notes→vector parser**. Parse `review/text` into aroma and taste
  vectors, then test whether the parsed aspects predict the user's own `review/aroma` and `review/taste` scores.
  It also suits per-aspect quality models and rater-drift studies (McAuley 2013 is about expertise evolution).
- **Pitfalls:**
  - The sites asked SNAP to remove the data, and BeerAdvocate's terms page returned 403, so its terms are **UNVERIFIED**.
    Treat commercial use as not cleared.
  - The two platforms use different scales, so normalise per platform.
  - Inter-aspect halo correlation is likely. That is a hypothesis to measure, not a verified fact.
  - Data ends in Nov 2011, so styles have drifted since (hazy IPA etc.).
  - The Kaggle re-upload `rdoume/beerreviews` (license "Unknown", ~1.5M rows, 180 MB) is a flattened copy.

### B4. Beer tasting profiles (ruthgn / stephenpolozoff), a DERIVED baseline, not gold
- 3,197 beers. The 11 profile columns (Astringency, Body, Alcohol, Bitter, Sweet, Sour, Salty, Fruits, Hoppy, Spices, Malty) "are
  defined by word counts found in up to 25 reviews of each beer". The word lists are in `Beer Descriptors Simplified.xlsx`.
  Min/Max IBU are **style** ranges, not per-beer values. CC BY 4.0 (uploader). The source text is BeerAdvocate's.
- **Use:** a ready-made "dumb parser" baseline. Our parser must beat word counting on correlation with the aspect scores in B1.

### B5. Brewer's Friend recipes
- Kaggle `jtrofe/beer-recipes`: CC0, `recipeData.csv` 13.9 MB, `styleData.csv`. "75,000 homebrewed beers with over 176 different
  styles. Beer records are user-reported." It has at least OG, FG, ABV, IBU and Color. The full column list is UNVERIFIED.
- **Brewer's Friend Terms** ("Last updated Apr 8, 2021"): "No portion of the Website (html, images, text content, source code) may
  be mirrored, retransmitted, copied, duplicated, reposted, or otherwise used without the written approval." This conflicts with
  the uploader's CC0.
- **Use:** composition inputs (bitterness and colour proxies) for beer-style vectors. Many values are software-calculated from
  ingredients, not measured.

### S1. Wishart "Whisky Classified": 86 malts × 12 flavours
- **Attribution correction:** the task brief credited the 86-distillery, 12-dimension set to Lapointe & Legendre. It is
  **David Wishart's** (St Andrews). Lapointe & Legendre is the separate 109 × 68 binary set (S2).
- **Origin:** "Tasting notes in 10 recently published books on malt whisky were analyzed for 86 readily available single malt
  whiskies" (Arthur, Broom, Jackson, Lerner, MacLean, Milroy, Murray, Nown, Shaw, Tucek & Lamond, 1995–97). About 500 aromatic
  descriptors were collapsed into 12 categories scored 0–4 (phylonetworks.blogspot.com, 2014). St Andrews news describes
  "12 dimensions … incorporate over 400 commonly used malt whisky terms" and a "review of malt whisky literature, distillery
  visits … whisky tastings and discussions with industry experts". → **DERIVED-HAND**: expert coding of published notes, not a panel.
- **Measured from a GitHub mirror** (`ctphoenix/Python-Course-Material/datasets/whiskies.txt`):
  - 86 rows. Header `RowID, Distillery, Body, Sweetness, Smoky, Medicinal, Tobacco, Honey, Spicy, Winey, Nutty, Malty, Fruity,
    Floral, Postcode, Latitude, Longitude`.
  - Value counts across all 1,032 cells: {0:229, 1:287, 2:404, 3:87, 4:25}. The scale is compressed, with only 2.4% at 4.
  - **Pitfall:** the "Latitude/Longitude" columns hold values like `286580, 749680` (Aberfeldy). These look like British
    National Grid eastings and northings, not degrees, so re-project before any geo use.
- **License:** Kaggle `koki25ando/scotch-whisky-dataset` says CC0, but the uploader is not the owner. Its acknowledgement reads
  "Original data was collect by WhiskyClassified.com". The original Strathclyde page
  (http://outreach.mathstat.strath.ac.uk/outreach/nessie/nessie_whisky.html) 302-redirects to HTTPS, which refuses connection,
  and the Wayback Machine returned 429 → UNVERIFIED terms.
- **Validates:** a whisky notes→12-dim parser, *if* matching notes are collected separately; similarity baselines (the classic
  cosine/Pearson-network demo).

### S2. Lapointe & Legendre (1994), *Applied Statistics* 43:237–257
- https://www.numericalecology.com/data/scotch.html: 109 distilleries; binary descriptors in five blocks (Body 8, Color 14,
  Nose 12, Palate 15, Finish 19 = 68) + geography + distance matrix. ScotchData.zip is 209,470 B (HEAD 200).
  The R `adespatial::ScotchWhiskey` copy computes distances as D = (1 − S4)^0.5 (simple matching).
- **Origin:** the 68 descriptors are words used ≥5 times in Michael Jackson's *The Malt Whisky Companion* (1st ed., 1989),
  according to whiskyscience.blogspot.com (2011). The reprint PDF on numericalecology.com is image-only (pdftotext found no text),
  so the primary confirmation is **UNVERIFIED**.
- **Terms:** none. "Please let us know of the analysis you have performed, especially if you intend on publishing them."

### S3. Whisky Advocate reviews (Kaggle)
`koki25ando/22000-scotch-whisky-reviews`: CC0 (uploader), "scraped from Whisky Advocate". Fields: name, category, review.point,
price, currency, description. REAL-EXPERT points + text. Upstream copyright → UNVERIFIED for commercial use.

### C1–C4. Coffee (CQI)
- **C1, jldbc 2018 (https://github.com/jldbc/coffee-quality-database, MIT on the code).**
  - The README says "1312 arabica and 28 robusta … from the Coffee Quality Institute's trained reviewers". Measured counts:
    arabica_data_cleaned.csv has **1,311** rows, robusta 28. The off-by-one against the README is unexplained.
  - Arabica attributes: Aroma, Flavor, Aftertaste, Acidity, Body, Balance, Uniformity, Clean.Cup, Sweetness, Cupper.Points,
    Total.Cup.Points, Moisture, defect counts, plus farm and processing metadata. Robusta uses a different form
    (Fragrance/Aroma, Salt/Acid, Bitter/Sweet, Mouthfeel …).
  - Scraping needed "a login for the CQI site" (README). The data belongs to CQI, and CQI's T&C page was not read
    (database.coffeeinstitute.org shows only "© 2014 - 2026 Coffee Quality Institute") → UNVERIFIED.
- **C2, May-2023 re-scrape** (https://github.com/fatih-boyar/coffee-quality-data-CQI, MIT code; Kaggle `fatihb/coffee-quality-data-cqi`):
  207 arabica rows measured. It has the same attribute set plus `Overall`. The Kaggle license field says "Other (specified in
  description)", but the description specifies no license.
- **Origin:** REAL-EXPERT. These are per-attribute cupping scores by CQI graders. "Trained reviewers" per jldbc; the claim that
  they are Q-grader certified was not verified.
- **Pitfalls (measured, C1 arabica Total.Cup.Points):**
  - min 0.0 (a junk row), p05 77.92, median 82.5, p95 85.5, max 90.58. Heavy compression into an ~8-point band.
  - "Total Cup Points is literally the total of 10 features" (fatihb). Predicting the total from the parts is leakage.
  - Producer-submitted lots means selection bias toward specialty grade.
- **C3, WCR Sensory Lexicon** (https://worldcoffeeresearch.org/resources/sensory-lexicon): "110 flavor, aroma, and texture
  attributes … and provides references for measuring their intensity". "Created at the Sensory Analysis Center at Kansas State
  University". Terms: "free to all for downloading and printing of personal-use copies". A strong label-space reference.
  Commercial reuse is not granted by that wording.
- **C4, SCA/WCR Flavor Wheel:** the PDF carries "© 2016 SCA AND WCR". The CC BY-NC-ND 4.0 claim came only from a search summary;
  the SCA store page refused connection → UNVERIFIED.

### K1. Sakenowa (sake)
- **API:** `https://muro.sakenowa.com/sakenowa-data/api/{areas,brands,breweries,rankings,flavor-charts,flavor-tags,brand-flavor-tags}`.
  Measured: `brands` has 3,295 entries and `flavorCharts` 1,366, each with `brandId, f1..f6` floats in [0,1].
  The axes are 華やか (floral), 芳醇 (mellow), 重厚 (rich), 穏やか (mild), ドライ (dry), 軽快 (light). Tags are Japanese words
  (酸味, 辛口, 旨味, フルーティ …).
- **Origin:** "ユーザーの感想コメントを解析してフレーバーを数値化しています" ("we analyse users' comment text to turn flavour into
  numbers"). → **DERIVED-TEXT**. The algorithm is undisclosed and the underlying comments are not released.
- **License (page text, line 39 of the stripped HTML):** "商用、非商用を問わず利用できます" ("usable for commercial and non-commercial
  purposes"). It is free and adaptable. Attribution such as "さけのわデータを利用しています" with a link to sakenowa.com is
  mandatory, and use must not damage Sakenowa's image.
- **Use:** the only commercially licensed six-axis beverage flavour vectors found. They serve as a sake *target space*, but they
  are a model output, so label them DERIVED.

### X1–X3. Cocktails
- **X1, SensoMineR `cocktail`** (https://rdrr.io/cran/SensoMineR/man/cocktail.html): 16 cocktails made from mango, banana,
  orange and lemon juices (`compo.cocktail`, 16×4); 12 panelists × 13 descriptors (`senso.cocktail`, averages); 100 consumers
  hedonic 0–10 (`hedo.cocktail`). Source: Agrocampus Rennes. It is **non-alcoholic** juice blends, but it is the only public
  composition → panel → liking chain found for mixed drinks. GPL package.
- **X2, Hotaling & Co.** (Kaggle `shuyangli94/cocktails-hotaling-co`): "Data files © Original Authors", recipe text only.
- **X3, TheCocktailDB:** FAQ says "Commercial use? Yes! But we expect you to sign up on Patreon"; a test key `1` is for development.
  Kaggle re-uploads (`pxxthik/...`, `ai-first/cocktail-ingredients`) are CC0 by their uploaders. They are recipes and
  ingredients only, with **no sensory values**.

### P1–P2. Pairing-adjacent
- **FlavorGraph** (GitHub lamypark/FlavorGraph): Apache-2.0 (GitHub API). It is a food-ingredient and chemical-compound graph.
  WineGraph extends it.
- **WineGraph** (arXiv 2407.00107): the abstract describes adding wine to FlavorGraph using "taste descriptors derived from review
  data" and "sommelier-defined pairing rules". No data or code link was found on the abstract page.
- **X-Wines `Harmonize`** (W4) is the largest public wine→food-category label set found.

---

## 4. What each validation need can actually use

| Lab need | Best REAL gold available | Commercially clear? | Notes |
|---|---|---|---|
| Notes → flavour-vector parser | No public set pairs free text with trained-panel vectors for the same products (**none found in this pass**) | — | Proxy: B1/B2 text ↔ the same user's aspect scores (consumer, unclear license); W3 text consistency (NC) |
| Descriptor axes / label space | W8 (33 trained-panel descriptors), C3 (110 coffee attributes) | W8 yes; C3 personal-use only | L1 is copyrighted art. Build our own hierarchy |
| Quality / score model | W1 (chemistry → expert median), C1/C2 (attributes → total), W3 (text → critic points) | W1 yes; C uncertain; W3 NC | All three are scale-compressed; evaluate with rank metrics |
| Flavour similarity | W5 napping (256 people, 108 wines); W10 (10 wines, 11 panelists) | W5 **no** (NC-ND); W10 unclear | S1/S2 are DERIVED-HAND similarity baselines |
| Pairing | X-Wines `Harmonize` (PLATFORM-LABEL) | CC0, but upstream unknown | No REAL pairing-liking data found for wine × food |
| Sake | K1 Sakenowa (DERIVED-TEXT) | **Yes**, with attribution | Never label it "real" |
| Coffee | C1/C2 cupping (REAL-EXPERT) | Unclear (CQI terms) | — |
| Beer | B1/B2 (REAL-CONSUMER) | Unclear; removal requested | B5 recipes as composition inputs |
| Whisky | S1 (DERIVED-HAND), S3 (REAL-EXPERT text + points) | Unclear | — |

---

## 5. Synthetic / LLM-generated check

No dataset in this map is described by its publisher as LLM-generated or simulated. Every one is traced above to a lab panel,
a named expert or critic, platform users, or a text-mining script.

Caveat: Kaggle hosts many re-uploads and "cleaned / normalized / labeled" forks (e.g. `saeedomranpour/red-and-white-wine-quality`,
Apache 2.0). These can carry undocumented transformations. **The lab should ingest only from the primary URLs in §2**, never from
forks.

---

## 6. Evidence log (commands and fetches)

- UCI distributions: `curl …/winequality-{red,white}.csv` → Python Counter over `quality`, and `len(rows)-len(set(rows))` for
  duplicates. Results are in W1.
- Kaggle metadata: `scratchpad/lab-phase0/kmeta/kq.sh <owner/slug>` (public API, no auth), with raw JSON saved alongside.
  The search listing came from `https://www.kaggle.com/api/v1/datasets/list?search=<q>&sortBy=votes`.
- GitHub: `gh api repos/<repo>` (license.spdx_id), `gh api repos/<repo>/contents/<path>` (headers and small CSVs).
- UCSD beer: `curl -sI` on the two `.json.gz` URLs gave 200 with the content-lengths shown above.
- Sakenowa: `curl …/api/flavor-charts | python3 -c …len(flavorCharts)` gave 1366; `…/api/brands` gave 3295.
- LREC/ACL wine PDFs: WebFetch saved the binaries, then `pdftotext | grep -n`.
- CQI: `curl raw.githubusercontent…/arabica_data_cleaned.csv | csv.DictReader` gave the counts and quantiles.
- Whisky: `curl raw.githubusercontent…/ctphoenix/…/whiskies.txt` gave the header and value counts.

## 7. Could not verify (403 / refused / not found)
- The MDPI X-Wines full text (403). The source platform of X-Wines is therefore UNVERIFIED.
- wineenthusiast.com ratings and terms (403); beeradvocate.com terms (403); the SCA store page (connection refused); CQI T&C
  (not reached); the Strathclyde whisky page (HTTPS refused, Wayback 429).
- The Lapointe & Legendre reprint is image-only, so the Michael Jackson attribution rests on a secondary source.
- "Lambrecht" dataset: not found.
- The BeerAdvocate per-aspect scale; full column lists for the Kaggle CSVs (Kaggle column metadata was empty and download
  needs a login).
