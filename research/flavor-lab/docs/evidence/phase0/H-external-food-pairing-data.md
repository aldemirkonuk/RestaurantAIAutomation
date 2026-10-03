# H — External food-flavour and food–drink pairing data (Phase 0 map)

Pass date: 2026-10-02. Read-only mapping pass. No repo file edited, no sign-in, no production
query, **no dataset file downloaded**. Licences and metadata were read from landing pages,
dataset cards and registry APIs. The one exception is the 3.5 KB README.txt of the Dutch SVT
taste database, which was read through the DANS Dataverse access API.

## Evidence legend

| Tag | Meaning |
|---|---|
| **V** | Verified this pass. I fetched the URL or API given, and it said this. |
| **P** | Partial. The only source was a search-engine summary or a secondary page, not the primary page. |
| **UNVERIFIED** | Not confirmed. Do not rely on it. |

## Provenance classes

Every source below gets one of these labels. **The lab should label datasets real / derived /
synthetic from this column.**

| Class | Real / derived / synthetic | Meaning |
|---|---|---|
| `MEASURED-LAB` | real | Values come from chemical analysis of food samples (e.g. USDA Foundation Foods, TürKomp). |
| `MEASURED-PANEL` | real | A trained human sensory panel rated intensities on a calibrated scale (e.g. Dutch SVT). |
| `CONSUMER-STUDY` | real | A controlled sensory experiment with consumers. Data stays in papers and is usually not released. |
| `EXPERT-LABEL` | real but subjective | A sommelier or expert judged it. Often a single annotator. |
| `UGC-SCRAPED` | real behaviour, noisy | User ratings and reviews scraped from websites (Food.com, Allrecipes, Vivino). |
| `LIT-COMPILED` | derived | Compiled from handbooks or papers. Usually says a compound is *present*, not how much (e.g. FlavorDB, Ahn/Fenaroli). |
| `LABEL-DECLARED` | derived | Manufacturer label values (e.g. FDC Branded Foods, Open Food Facts). |
| `MODEL-DERIVED` | derived | Embeddings or graph outputs computed from other sets (e.g. FlavorGraph, WineGraph). |
| `LLM/SYNTHETIC` | synthetic | Model-generated or simulated. **Never counts as a measurement.** |

---

## 1. One-screen summary

| # | Source | Class | Size | Licence | Commercial use? | Best validation use |
|---|---|---|---|---|---|---|
| 1 | **Dutch SVT taste DB** (Wageningen) | MEASURED-PANEL | 627 foods × 6 attributes (mean/SD/SE/n) | CC BY-SA 4.0 **V** | Yes, but share-alike applies | **Ground truth for food taste-intensity prediction** (sweet/sour/bitter/umami/salt/fat) |
| 2 | USDA FoodData Central | MEASURED-LAB (Foundation, SR Legacy) + LABEL-DECLARED (Branded) | Foundation + SR Legacy + FNDDS + Branded (≈3.1 GB CSV all) | CC0 1.0 **V** | Yes | Inputs (fat/sugar/sodium/protein/alcohol/caffeine). Composition proxies for taste |
| 3 | USDA FNDDS 2021–23 | Calculated from SR/Foundation via recipes | 5,431 dishes / 18,584 ingredient rows (repo-measured) | US gov / CC0 umbrella **P** | Yes | Dish = Σ ingredient prior. Mixed dishes |
| 4 | TürKomp (Türkiye) | MEASURED-LAB | ~63,000 values, 100 components, >500 foods **V** | Free web access; "data set sales" to companies **V** | Paid dataset licence | Turkish-specific composition for tenant dishes |
| 5 | FlavorDB / FlavorDB2 | LIT-COMPILED | 25,595 molecules; 936 ingredients; 34 categories **V** | CC BY-NC-SA 3.0 **V** | **No** | Aroma-compound priors (presence only) |
| 6 | FooDB | LIT-COMPILED + some measured | >28k compounds, >1k foods **P**; CSV 952 MB **V** | CC BY-NC 4.0 **V** | **No** | Compound priors |
| 7 | Ahn et al. 2011 flavour network | LIT-COMPILED (Fenaroli) + UGC-SCRAPED recipes | 56,498 recipes; 381 ingredients; 1,021 compounds **V** | Zenodo data CC BY 4.0 **V**; article CC BY-NC-SA 3.0 **V** | Data: yes (attribution) | Test "shared compounds ⇒ pairing" (contested) |
| 8 | FlavorGraph (Park et al. 2021) | MODEL-DERIVED | built on Recipe1M + FlavorDB + HyperFoods **V** | Code Apache-2.0 **V**; data inherits NC/research-only | **Effectively no** | Baseline embeddings only |
| 9 | Recipe1M / Recipe1M+ | UGC-SCRAPED | ~1M recipes (+13M images, UNVERIFIED count) | Access "only for research purposes to universities and research institutions" **V** | **No** | None for us |
| 10 | RecipeNLG | UGC-SCRAPED | 2,231,142 recipes **V** | Non-commercial research/education terms **V** | **No** | None for us |
| 11 | Food.com (Majumder 2019, Kaggle) | UGC-SCRAPED | 180K+ recipes, 700K+ reviews **V** | Kaggle: "Data files © Original Authors" **V** | **No clear grant** | Recipe-level liking (not taste dimensions) |
| 12 | Allrecipes-derived (Trattner 2015 crawl, MealRec, tastyR) | UGC-SCRAPED | 60,983 / 7,200+ / 16,644 recipes **P/V** | Varies; tastyR says CC0 **V** but holds scraped content | Doubtful | Popularity/rating priors |
| 13 | **SommBench FWP** | EXPERT-LABEL (one master sommelier) | 1,000 wine×recipe pairs, 500/500 **V** | HF data CC BY-NC 4.0 **V**; code Apache-2.0 **V** | **No** (data) | **The only public expert-labelled pairing test set found** |
| 14 | X-Wines | UGC-SCRAPED ("open Web", site not named) | 100,646 wines; 21,013,536 ratings **V** | GitHub CC0-1.0 **V** | Yes on its face (origin unnamed) | `Harmonize` food-category list per wine = weak pairing labels |
| 15 | WineSensed (NeurIPS 2023) | UGC-SCRAPED (Vivino) + MEASURED-PANEL subset | 897k images, 824k reviews, 350k vintages; >5k pairwise flavour distances from 256 participants **P** | Data licence UNVERIFIED (paper CC BY-NC-ND **P**) | Unclear | Wine–wine flavour similarity (not food) |
| 16 | Wine Enthusiast reviews (Kaggle zynicide) | UGC-SCRAPED (winemag.com critics) | 130k reviews; 182 MB **V** | CC BY-NC-SA 4.0 **V** | **No** | Text descriptors only |
| 17 | Amazon Fine Food Reviews (SNAP/Kaggle) | UGC | 568,454 reviews **V** | Kaggle tag CC0 **V** | Kaggle tag says yes; underlying Amazon rights UNVERIFIED | Food descriptor text (used by WineGraph/Schuring) |
| 18 | RecipeDB (IIIT-D) | UGC-SCRAPED + LIT-COMPILED links | 118k recipes; 23.5k ingredients **V** | CC BY-NC-SA 3.0 **V** | **No** | — |
| 19 | Open Food Facts | LABEL-DECLARED (crowd) | Size not stated on page | ODbL + DbCL; images CC BY-SA **V** | Yes (share-alike on DB) | Branded TR/EU product composition |
| 20 | FDA "Approximate pH of Foods" table | LIT-COMPILED (regulatory) | several hundred items **P** | US-gov origin (mirror only) **P** | Probably yes | **Food acidity**, which FDC barely covers |
| 21 | TasteAtlas | UGC (site votes, filtered by the site's own validation) | e.g. "590,228 valid ratings for 18,912 foods" (TasteAtlas post on X) **P** | ToS returned 403 → UNVERIFIED | Assume **no** | Not usable |
| 22 | Wine Folly charts | Editorial | — | "protected under copyright" **V** | Licence only via Folly Enterprises **V** | Not ingestible |
| 23 | *What to Drink with What You Eat* (Dornenburg & Page, Bulfinch 2006, ISBN 9780821257180) | Editorial expert compilation | 368 pp **P** | Copyrighted book | **No** | Cannot redistribute |

---

## 2. Food composition, as model inputs (real measured, mostly)

### 2.1 USDA FoodData Central (FDC)

- **URL:** https://fdc.nal.usda.gov/ (API guide `https://fdc.nal.usda.gov/api-guide/`, downloads `https://fdc.nal.usda.gov/download-datasets/`)
- **Licence (V, api-guide):** CC0 1.0 Universal, public domain. Requested citation: "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019."
- **API (V):** `/food/{fdcId}`, `/foods`, `/foods/list`, `/foods/search`. Needs a data.gov API key. 1,000 req/h per IP by default. DEMO_KEY is limited to 30/h and 50/day. HTTP 429 when throttled.
- **Data types and latest releases (V, download page):**
  - Foundation Foods, Dec 2025: CSV 3.4 MB zipped
  - SR Legacy, Apr 2018 (final, frozen): CSV 6.7 MB zipped
  - FNDDS 2021–2023, Oct 2024: CSV 200 MB zipped
  - Branded, Dec 2025: CSV 427 MB zipped
  - All types together: 458 MB zipped / 3.1 GB unzipped
- **Provenance:**
  - Foundation: all values are "based on analyses conducted by USDA under NFNAP or provided by other USDA units or external organizations" (V, Foundation docs). This is **MEASURED-LAB**.
  - Branded: values "that appear on the product label … received from food industry data providers" (V, FAQ). This is **LABEL-DECLARED**, not measured.
  - FNDDS: calculated from ingredient recipes plus retention factors. This is **derived**.
- **Taste-relevant nutrient IDs (V, FNDDS 2021–23 documentation, Appendix K, p.45: legacy code → FDC nutrient ID):**

  | Nutrient | Legacy code | FDC nutrient ID |
  |---|---|---|
  | Protein | 203 | 1003 |
  | Total fat | 204 | 1004 |
  | Carbohydrate | 205 | 1005 |
  | Energy | 208 | 1008/2047 |
  | Alcohol | 221 | 1018 |
  | Water | 255 | 1051 |
  | Caffeine | 262 | 1057 |
  | Theobromine | 263 | 1058 |
  | Sugars, total | 269 | 2000/1063 |
  | Fibre | 291 | 1079 |
  | Sodium | 307 | 1093 |
  | Iron | 303 | 1089 |
  | Saturated fat | 606 | 1258 |

- **What it can validate:**
  - Nothing about taste directly. It is the **input side** (sugar → sweet, sodium → salt, fat → fat sensation, protein/glutamate → umami proxy).
  - It is the join key for the bound-driven taste model (§3.2).
- **Pitfalls:**
  - There is no titratable acidity or pH for most foods, so acid has to come from elsewhere (§2.4).
  - Total glutamic acid in amino-acid profiles is **protein-bound** glutamate, not the free glutamate that drives umami (UNVERIFIED whether FDC carries free glutamate anywhere).
  - Branded values are label claims.
  - SR Legacy is frozen at 2018.
  - These are US foods and preparations.

### 2.2 FNDDS ingredients as a dish prior (already in the repo)

The repo already measured FNDDS: 18,584 ingredient rows, 5,431 dishes, 976 with a non-zero
moisture change. See `origin/main:.planning/07-reference/FOOD-REASONING-GRAPH.md:144-167`.
It also already records the licence traps for RecipeNLG, Recipe1M+ and Food.com at
`FOOD-REASONING-GRAPH.md:169-172` and `.planning/decisions/0048-domain-quant-under-research-math.md:102`.
**This pass confirms those three traps from primary sources** (§5).

### 2.3 TürKomp — Türkiye national food composition DB

- **URL:** www.turkomp.gov.tr. Description fetched from `https://mam.tubitak.gov.tr/en/turkeys-national-food-composition-database/` (V).
- **Contents (V):** "approximately 63000 data for 100 components of more than 500 foods". 13 food groups.
- **Provenance (V):** determined "by advanced laboratory analysis techniques", with unprocessed foods sampled across Türkiye for 2 years. This is **MEASURED-LAB**.
- **Licence (V):**
  - Free web access for users.
  - Commercialisation is via "sector brand membership" and "data set sales" for companies, so bulk or commercial use is **paid**.
  - Traditional-food composition data **cannot be shared** until a pending law is enacted (V).
- **Why it matters:** the first tenant is Turkish (Antalya), so FDC's US preparations are a poor fit for meze, kebab and similar dishes.
- **Pitfall:** exact licence terms for a purchased dataset are UNVERIFIED.

### 2.4 Food acidity — FDA "Approximate pH of Foods and Food Products"

- **Mirror only (V):** https://webpal.org/SAFE/aaarecovery/2_food_storage/Processing/lacf-phs.htm. It returns a pH-range table (e.g. abalone 6.10–6.50, baked apple 3.20–3.55) and references 21 CFR 114.90.
- **Origin:** the original FDA/CFSAN URL (`cfsan.fda.gov/~comm/lacf-phs.html`) has no Wayback snapshot via the API I queried. **FDA authorship is P, not V.**
- **Use:** coarse food acidity for the "wine at least as acidic as the food" rule.
- **Pitfalls:**
  - These are ranges, not means.
  - pH is not titratable acidity, and perceived sourness tracks titratable acidity more than pH (UNVERIFIED in this pass).

### 2.5 Umami — free glutamate tables

- **Primary literature (V via Crossref):**
  - Ninomiya, "Natural occurrence", *Food Reviews International* 14:177–211 (1998), doi:10.1080/87559129809541157
  - Yamaguchi & Ninomiya, "Umami and food palatability", *J Nutr* 130:921S (2000), doi:10.1093/jn/130.4.921s
- **Values:** the numbers circulating online (e.g. Parmesan ≈1,200 mg/100 g, tomato ≈140–250 mg/100 g, kombu 1,600–3,400 mg/100 g) come from secondary web pages in this pass. **UNVERIFIED against the primary tables.**
- **Class:** LIT-COMPILED from lab measurements.

### 2.6 Open Food Facts

- **URL:** https://world.openfoodfacts.org/data
- **Licence (V):** database ODbL, contents DbCL, images CC BY-SA.
- **Exports (V):** JSONL, CSV (~9 GB), Parquet on Hugging Face, Mongo dump.
- **Class:** crowd-entered LABEL-DECLARED.
- **Use:** branded Turkish/EU products (salt/sugar/fat per 100 g).
- **Pitfall:** ODbL share-alike applies to derived *databases*.

---

## 3. Measured food taste intensity — the real ground truth for "how does this food taste"

This is the most important finding of the pass. **Trained-panel taste-intensity databases
exist, and one is openly licensed.**

### 3.1 Dutch "Taste, Fat and Texture Database — taste values Dutch Foods" (SVT)

- **DOI:** 10.17026/dans-xst-ughm. Resolves to `https://lifesciences.datastations.nl/dataset.xhtml?persistentId=doi:10.17026/dans-xst-ughm` (V, curl).
- **Creators (V, README):** Mars, de Graaf, Teo, van Langeveld (Wageningen UR). Published 2020-12-22.
- **Licence (V, Dataverse API `license.name` = `CC-BY-SA-4.0`).** Files are not restricted (`restricted: False`):
  - `20170202 Sensory database v004.tab` (165,656 B)
  - codebook (100,198 B)
  - explanation PDF (1.08 MB)
  - README.txt
- **Contents (V, README):**
  - 627 food products, including 25 reference foods and 8 control foods.
  - Identifier and description fields: `Food_code`, `NEVO_code`, `Product_description_EN`, `Food_group_EN`, `Serving_methods`, `Preparation_method`.
  - Per attribute (sweet, sour, bitter, umami, salt, fat): `no_*` (n assessors), `m_*` (mean), `sd_*`, `se_*`.
- **Method (V, README):** "A sensory panel was trained to objectively analyze and profile the taste intensity of foods based on the 5 basic tastes … and fattiness."
- **Scale:** Spectrum™ 0–100 (P; stated by Tagkopoulos et al. 2026, §3.2).
- **Class:** **MEASURED-PANEL, real.**
- **What it can validate:** any model that predicts a dish's or food's sweet/sour/bitter/umami/salt/fat intensity from composition or recipe. It has per-item SE, so it supports error bars.
- **Pitfalls:**
  - Dutch foods and brands, keyed to NEVO 2016 codes. Mapping to FDC or TürKomp and to Turkish dishes is manual, and coverage of meze and grilled-meat dishes is low (UNVERIFIED count).
  - Intensities are relative to the Dutch food space.
  - There is no aroma or flavour dimension.
  - CC BY-SA means any **adapted** database we publish must stay CC BY-SA. Internal use is fine.
- **Related papers (V, README DOIs):** 10.1016/j.foodres.2016.06.016; 10.1016/j.foodqual.2017.11.011; 10.1038/s41430-018-0300-1; 10.1017/S0007114518000715; 10.1016/j.foodqual.2019.103730; 10.1093/ajcn/nqaa296.

### 3.2 A published model validated on SVT — Tagkopoulos et al. 2026, "Predicting food taste with bound-driven optimization"

- **URL:** arXiv 2604.20206 (V)
- **Data:**
  - 70 recipes decomposed into 209 ingredient-level taste references, with trained-panel ground truth from SVT (V).
  - Plus "83 additional ingredients … scored from published sources (USDA FoodData Central, NEVO 2021, peer-reviewed sensory studies)". **That subset is derived, not panel-measured.** Treat it separately.
- **Method:** Hashin–Shtrikman / Reuss–Voigt mixing bounds, plus 8 chemistry-proxy features (Maillard, caramelisation, evaporation, hydrolysis, nucleotide synergy).
- **Metrics (V, MAE on the 0–100 scale, HS midpoint → hybrid):**

  | Taste | HS midpoint | Hybrid |
  |---|---|---|
  | Sweet | 13.0 | 7.6 |
  | Sour | 8.6 | 6.3 |
  | Umami | 12.8 | 6.1 |
  | Salt | 24.2 | 9.3 |

  - That is a 27–62 % reduction.
  - 77 % of actual taste values exceeded the HS upper bound (26 % bitter … 97 % salt). Cooking concentrates taste beyond linear mixing.
- **Code:** https://github.com/Pagkratios/Predicting-food-taste-from-ingredients (P; repo licence UNVERIFIED).
- **Lab use:** a ready-made **baseline to beat** and a protocol for "dish taste from recipe" with real ground truth.

### 3.3 Other panel databases (exist; open availability UNVERIFIED)

- **French:** Martin, Visalli, Lange, Schlich, Issanchou, "Creation of a food taste database using an in-home 'taste' profile method", *Food Qual Pref* 36:70–80 (2014), doi:10.1016/j.foodqual.2014.03.005 (V). The search summary says 590 foods on Spectrum-inspired scales, with panellists trained 63 h (P). Data availability is UNVERIFIED and not found as an open dataset.
- **Australian (CSIRO Sensory-Diet DB):** Lease, Hendrie, Poelman, Delahunty, Cox, *Food Qual Pref* 49:20–32 (2016), doi:10.1016/j.foodqual.2015.11.010 (V). 377 foods originally, later >720 linked to AUSNUT 2011–13 (P). Open availability UNVERIFIED.
- **Malaysian and Singaporean panels** were trained on the same protocol as the Dutch panel (P; ScienceDirect S0950329317302914). Open data UNVERIFIED.

---

## 4. Flavour-compound databases (literature-compiled presence data, not sensory measurements)

### 4.1 FlavorDB / FlavorDB2 (CoSyLab, IIIT-Delhi)

- **URL:** https://cosylab.iiitd.edu.in/flavordb2/ (V)
- **Size (V):** 25,595 molecules, of which 2,254 are linked to 936 natural ingredients in 34 categories.
- **Licence (V, site footer):** "Creative Commons Attribution-NonCommercial-ShareAlike 3.0 Unported". **Not usable commercially.**
- **Sources (V, arXiv 2205.05451):** FooDB, Flavornet, SuperSweet, BitterDB, Fenaroli's Handbook. Flavour profiles are **text descriptors** (e.g. "sweet, juicy, fresh, pineapple, fruity"), not intensities.
- **Download:** per-molecule Mol2/SDF/JSON (P, search summary of the paper). No official bulk export found (UNVERIFIED).
- **Papers:** Garg et al., *NAR* 46:D1210 (2018), doi:10.1093/nar/gkx957. Goel et al., *J Food Sci* 89:7076 (2024), doi:10.1111/1750-3841.17298 (V Crossref).
- **Pitfalls:**
  - Presence/absence only, with no concentrations and no odour thresholds per food.
  - Ingredient–molecule links are compiled, not measured on our produce.
  - Third-party GitHub scrapes of FlavorDB inherit the NC licence.

### 4.2 FooDB (Wishart lab)

- **URL:** https://foodb.ca. Behind a Cloudflare challenge, HTTP 403 to curl and WebFetch this pass.
- **Licence (V, KG-Registry and re3data):** CC BY-NC 4.0. **Not usable commercially.**
- **Downloads (V, KG-Registry):**
  - CSV `foodb_2020_4_7_csv.tar.gz` 952.1 MB
  - JSON 86.6 MB
  - MySQL 172.5 MB
  - XML 6.3 GB
  - These are April 2020 builds.
- **Scale:** >28,000 chemicals in >1,000 foods. Sources are textbooks, journals, nutrient/flavour databases, plus measured data from the Alberta Food Metabolome Project (P, Wikipedia).
- **Pitfall:** many food–compound rows are expected or predicted rather than quantified (UNVERIFIED in this pass; check the `status` field before use).

### 4.3 Ahn, Ahnert, Bagrow, Barabási 2011, "Flavor network and the principles of food pairing"

- **Paper:** *Sci Rep* 1:196, doi:10.1038/srep00196. PMC3240947 (V).
- **Data:** Zenodo record 11449658, `flavor_network_data.zip` 829.6 kB, **CC BY 4.0** (V). The article itself is CC BY-NC-SA 3.0 (V, PMC).
- **Contents (V, PMC):**
  - 56,498 recipes from epicurious.com, allrecipes.com and menupan.com (Korean).
  - 381 ingredients and 1,021 compounds, about 51 compounds per ingredient on average.
  - Compounds come from **Fenaroli's Handbook of Flavor Ingredients**.
- **Finding:** North American and Western European recipes favour ingredient pairs that share compounds. East Asian recipes avoid them. A few (5–15) ingredients drive most of the effect.
- **Class:** recipe co-occurrence is UGC-SCRAPED (real cultural behaviour). Compounds are LIT-COMPILED.
- **What it can validate:** whether a compound-sharing score predicts *co-use in recipes*. **Not** taste or liking.
- **Pitfall:** the food-pairing hypothesis itself is contested. Spence 2020 (§7) calls it "now-discredited".

### 4.4 FlavorGraph (Park, Kim, Kim, Spranger, Kang 2021)

- **Paper:** *Sci Rep* 11:931, doi:10.1038/s41598-020-79422-8, PMID 33441585 (V).
- **Code:** https://github.com/lamypark/FlavorGraph, Apache-2.0 (V). Pretrained paths are on Google Drive (209 MB).
- **Built from:** Recipe1M (ingredient–ingredient), FlavorDB and HyperFoods (ingredient–compound) (V, PMC text).
- **Data rights:** the graph inherits Recipe1M's research-only terms and FlavorDB's NC terms. **The code licence does not launder the data.**
- **Evaluation:** clustering and NMI only. The authors state their pairing recommendations have not been scientifically evaluated because no single correct answer set exists (V, paraphrased from PMC7806805). **No sensory or expert validation.**

### 4.5 RecipeDB (IIIT-D)

- **URL:** https://cosylab.iiitd.edu.in/recipedb/ (V)
- **Size (V):** 118k recipes, 23.5k ingredients, 74 countries. Linked to FlavorDB and USDA.
- **Licence (V):** CC BY-NC-SA 3.0. **Not usable commercially.**
- **Companion data:** https://github.com/cosylabiiit/Recipedb-companion-data, with no licence file on GitHub (V, API).

---

## 5. Recipe corpora and user interactions (real behaviour, scraped; licence-blocked mostly)

| Corpus | Facts (evidence) | Licence (evidence) | Verdict |
|---|---|---|---|
| **Recipe1M / Recipe1M+** (Marin et al., TPAMI 43:187, 2021, doi:10.1109/tpami.2019.2927476) | Recipe text plus image tars of ~210 GB each (V, GitHub README). About 50k recipes carry nutrition (V, im2recipe page) | "Access to the dataset is granted only for research purposes to universities and research institutions" (V, `torralba-lab/im2recipe-Pytorch` README) | **Blocked** for a company |
| **RecipeNLG** (Bień et al., INLG 2020, doi:10.18653/v1/2020.inlg-1.4) | 2,231,142 recipes (V, HF `mbien/recipe_nlg`) | Term 1 (HF card): "use the Dataset only for non-commercial research and educational purposes". Term 5 binds a for-profit employer (V) | **Blocked** |
| **Food.com** (Majumder, Li, Ni, McAuley, EMNLP 2019, doi:10.18653/v1/d19-1613) | 180K+ recipes, 700K+ reviews over 18 years. 892 MB (V, Kaggle API) | Kaggle licence field: "Data files © Original Authors" (V). Food.com ToS UNVERIFIED | **No grant**. Research reference only |
| **Allrecipes, Trattner et al. 2015 crawl** | 60,983 recipes (2000–2015), 58,263 with nutrition (P) | Paper CC BY 4.0 (P). Data availability UNVERIFIED | Unclear |
| **MealRec** (arXiv 2205.12133) | 1,500+ users, 7,200+ recipes, 3,800+ meals, from Allrecipes (P) | UNVERIFIED | Unclear |
| **tastyR** (CRAN) | 14,426 + 2,218 Allrecipes recipes with ratings and nutrition (V) | Package says CC0 (V). **An uploader cannot grant rights to scraped Allrecipes content.** Allrecipes ToS could not be fetched (UNVERIFIED) | Treat as no grant |
| **Epicurious** (Kaggle `hugodarwood/epirecipes`) | 20k+ recipes with rating, nutrition and category dummies. "lifted from" epicurious.com (V, Kaggle API) | Kaggle licence "Unknown" (V) | No grant |
| **UCI #911 Recipe Reviews and User Feedback** | — | CC BY 4.0 per search summary (P). The page timed out twice, so source site and size are UNVERIFIED | Re-check before use |
| **Amazon Fine Food Reviews** (SNAP) | 568,454 reviews, 74,258 products, 1999–2012 (V, Kaggle API) | Kaggle tag CC0 (V). SNAP or Amazon underlying terms UNVERIFIED | Text-only descriptor source |

- **What these can validate:** recipe-level overall liking or popularity, and ingredient co-use. None carries per-taste intensity. Ratings mix taste with ease, health and photos.
- **Pitfalls:**
  - Selection bias toward popular recipes.
  - Star inflation (UNVERIFIED distribution for each set).
  - All are US-centric.

---

## 6. Food–drink pairing datasets and evaluated models

### 6.1 SommBench — the only public expert-labelled food-wine pairing test set found

- **Paper:** Brach et al., arXiv 2603.12117, submitted 2026-03-12, LREC 2026 per search summary (P). Paper licence CC BY 4.0 (V).
- **Data:** HF `sommify/sommbench`, config `fwp`, 1,000 test rows with fields `wine`, `recipe`, `true_label`, `wine_url` (V, HF API).
  - **Data licence: CC BY-NC 4.0** (V, HF tag). This differs from the paper (CC BY 4.0) and the code (Apache-2.0, `github.com/sommify/sommbench`, V).
  - The FWP task is English only (V, README).
- **Labelling (V, arXiv HTML):**
  - One professional/master sommelier made the positive pairs.
  - Negatives were random wine–recipe pairs that the same sommelier reviewed.
  - The set is balanced 500 good / 500 bad.
  - The authors note no inter-annotator agreement study was done.
- **Metrics (V, MCC on FWP):**

  | Model | MCC |
  |---|---|
  | gemini-2.5-flash | 0.39 (TPR 0.59 / TNR 0.79) |
  | gpt-4.1 | 0.25 |
  | gemma3:27b | 0.23 |
  | qwen3:30b | 0.20 |
  | gpt-4.1-mini | 0.20 |

  - Overall range is about 0 to 0.39.
  - Positivity bias: GPT-4o-mini said "yes" to 86 % of pairs, with TPR 90 % but TNR 18 %.
- **Lab use:** a held-out **expert benchmark** for any pairing scorer, and a direct comparison against frontier LLMs. The NC licence restricts commercial use. Whether internal R&D evaluation counts is a legal question (§9).
- **Pitfalls:**
  - One annotator means it measures agreement with one person, not "truth".
  - Random negatives are easier than near-miss negatives.
  - Wines are linked by `wine_url` (source site UNVERIFIED).
- **Repo cross-reference:** `origin/main:.planning/decisions/0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements.md:1392` already cites SommBench for wine feature completion.

### 6.2 X-Wines — `Harmonize` field (weak pairing labels)

- **URL:** https://github.com/rogerioxavier/X-Wines, licence **CC0-1.0** (V, GitHub API). The paper is de Azambuja, Morais, Filipe, *BDCC* 7:20 (2023), doi:10.3390/bdcc7010020 (V).
- **Size (V, README):**

  | Version | Wines | Ratings | Users |
  |---|---|---|---|
  | Full | 100,646 | 21,013,536 | 1,056,079 |
  | Slim | 1,007 | 150,000 | 10,561 |
  | Test | 100 | 1,000 | 636 |

  - 17 attributes. Ratings are 1–5 in 0.5 steps, 2012–2021.
  - Full set is on Google Drive (V, Dataset/README.MD).
- **Origin:** "collected on the open Web in 2022" (V). **The source site is not named**, which ADR 0163:835-836 already flags.
- **`Harmonize`:** a list of dish categories that pair with each wine, "provided by producers but openly recommended on the internet by sommeliers and even consumers" (P, search summary of the MDPI paper; MDPI returned 403).
- **Class:** UGC-SCRAPED, with an editorial/producer mix of unknown ratio.
- **Lab use:** a weak, coarse food-category label (e.g. beef, pasta, fish) per wine, for sanity checks only.
- **Usage policy (V):** "We are not responsible for the accuracy of the information … Responsibility for the use … belongs to its users."

### 6.3 WineSensed / "Learning to Taste" (Bender et al., NeurIPS 2023 D&B, doi:10.52202/075280-0321, V Crossref)

- **Size (P):** 897k label images, 824k Vivino reviews, 350k vintages.
- **Real panel data (P):** 256 participants ranked wines by flavour similarity, giving >5k pairwise flavour distances.
- **Hosting:** HF `Dakhoo/L2T-NeurIPS-2023`, with no licence tag (V, HF API). Data licence is UNVERIFIED. ADR 0163:835 treats it as non-commercial.
- **Relevance:** wine–wine flavour similarity, not food pairing. Useful for validating a wine flavour embedding.

### 6.4 Text-derived pairing engines (no expert validation)

- **WineGraph** (Gawrysiak, Żywot, Ławrynowicz, arXiv 2407.00107; Springer 2024) (V):
  - Data: Amazon Fine Food Reviews (500k) plus Kaggle Wine Reviews (130k).
  - Method: word2vec 300-d aroma vectors, 7 non-aroma scalars, and pairing rules from "an academy guide and the Court of Master Sommeliers".
  - **Evaluation was NMI only (0.309 → 0.358). No sommelier or ground-truth evaluation.**
- **Schuring wine_food_pairing** (GitHub `RoaldSchuring/wine_food_pairing`, **no licence**, V):
  - The wine corpus was scraped from winemag.com and foods come from Amazon Fine Food Reviews.
  - It is a rule-based engine. No evaluation was found.
- **Gupta & Katarya**, "A computational approach towards food-wine recommendations", *Expert Syst Appl* 238 (2024), doi:10.1016/j.eswa.2023.121766 (V Crossref):
  - Text mining plus sentiment for flavour/aroma features, and congruent-vs-contrast user preference (P).
  - **Evaluation method and metrics UNVERIFIED** (paywalled; ScienceDirect 403).
- **Meier, "From Food to Wine"**, Stanford CS229 student project 2014 (V, PDF text):
  - Naïve Bayes over 2,521 pairings, 131 wines and 495 dinners.
  - The test set was obtained by email. Metrics could not be extracted cleanly (UNVERIFIED). Not peer-reviewed.
- **Kaggle "Wine Quality and Food Pairing"** (`rehan497/wine-dataset`, P): has `pairing_quality` and `quality_label` columns. The page is now 404 and the API is 403. **Provenance unknown. Treat as synthetic until proven otherwise.**

### 6.5 Adjacent 2026 benchmarks

- **OenoBench** (Khudov, arXiv 2608.20106, V):
  - 3,266 MCQs from 38,104 source-anchored facts (INAO/TTB/OIV/journals/Wikidata). CC BY-SA 4.0.
  - **No pairing task.** o3 led at 83.6 %.
- **FlavourBench** (Chen & Hayretci, arXiv 2608.20574, V abstract): includes pairing/portfolio tasks built on "Epicure" culinary embeddings. **Ground-truth source UNVERIFIED.** It may be model-derived, so do not treat it as real until checked.

---

## 7. Pairing-principles literature (each with its evidence type)

| Principle | Evidence | Source (V = Crossref/PubMed checked) |
|---|---|---|
| Fat ↔ astringency oppose. Alternating mild astringent sips with fatty food lowers both ratings vs water | MEASURED (lab psychophysics) | Peyrot des Gachons … Breslin, *Curr Biol* 22:R829 (2012), doi:10.1016/j.cub.2012.08.017, PMID 23058798 (V abstract) |
| Cheese reduces red-wine astringency, bell-pepper and oak notes. Butter aroma enhanced. No wine × cheese interaction | MEASURED-PANEL (11 trained judges, 8 wines × 8 cheeses) | Madrigal-Galan & Heymann, *AJEV* 57:12 (2006), doi:10.5344/ajev.2006.57.1.12 (V abstract) |
| Cheese shortens dominance of astringency and sourness in Madiran. Liking shifts | CONSUMER-STUDY (TDS, n = 31) | Galmarini, Loiseau, Visalli, Schlich, *J Food Sci* 81:S2566 (2016), doi:10.1111/1750-3841.13500 (V abstract) |
| Ferrous iron in wine drives fishy aftertaste with seafood (38 red + 26 white wines; chelation suppresses it) | MEASURED (sensory + GC-O/GC-MS) | Tamura, Taniguchi, Suzuki, Okubo, *JAFC* 57:8550 (2009), doi:10.1021/jf901656k (V abstract) |
| Ethanol potentiates capsaicin receptor VR1/TRPV1 and lowers its heat threshold from ~42 °C to ~34 °C. Mechanism for "high-alcohol wine amplifies chilli burn" | MEASURED (cellular/animal), not a pairing study | Trevisani et al., *Nat Neurosci* 5:546 (2002), PMID 11992116 (V abstract) |
| Sucrose rinses reduce capsaicin burn over time | MEASURED (psychophysics) | Nasrawi & Pangborn, *Physiol Behav* 47:617 (1990), doi:10.1016/0031-9384(90)90067-e (V citation; finding P) |
| Salt suppresses bitterness more than sweetness, releasing sweetness | MEASURED (psychophysics) | Breslin & Beauchamp, *Nature* 387:563 (1997), doi:10.1038/42388 (V citation; finding P) |
| Binary taste–taste interactions (enhancement at low and suppression at high concentrations; concentration-dependent) | REVIEW of measured studies | Keast & Breslin, *Food Qual Pref* 14:111 (2003), doi:10.1016/s0950-3293(02)00110-6 (V citation, 612 cites; details P) |
| Wine sweetness, acidity and tannin each significantly change perceived match. Expertise changes it too. Best matches: Sauvignon Blanc–chèvre, Chardonnay–brie, Cabernet–spicy salami, Port–milk chocolate | CONSUMER-STUDY | Koone, Harrington, Gozzi, McCarthy, *J Wine Res* 25:158 (2014), doi:10.1080/09571264.2014.899491 (V abstract) |
| Body-to-body and fattiness-to-tannin "deviation-from-match" predicts overall match | CONSUMER-STUDY | Harrington & Hammond, *J Culinary Sci Tech* 5:51 (2006), doi:10.1300/j385v05n01_06 (V abstract). Also Harrington 2005 doi:10.1300/j385v04n01_11 (V) |
| Liking of the components drives liking of the pair. Traditional matches and mismatches replicated | CONSUMER-STUDY | Harrington & Seo, *J Foodservice Bus Res* 18:489 (2015), doi:10.1080/15378020.2015.1093455 (V abstract) |
| Balance: dominance of either component lowers liking and harmony. Complexity correlates with liking when harmony is high. Introduces the "just-about-balanced" scale | CONSUMER-STUDY (soup × craft beer) | Paulsen, Rognså, Hersleth, *IJGFS* 2:83 (2015), doi:10.1016/j.ijgfs.2014.12.003, OA (V abstract) |
| 15 pairing principles elicited from 10 sommeliers + 10 beer experts. Mostly shared across wine and beer | EXPERT-LABEL (qualitative interviews) | Eschevins, Giboreau, Julien, Dacremont, *IJGFS* 17:100144 (2019), doi:10.1016/j.ijgfs.2019.100144, OA (V abstract) |
| Shared aroma raised harmony, and liking in one of two experiments | CONSUMER-STUDY | Eschevins, Giboreau, Allard, Dacremont, *Food Qual Pref* 65:18 (2018), doi:10.1016/j.foodqual.2017.12.005 (V citation; findings P) |
| Critical review: the compound-sharing "food-pairing hypothesis" is "now-discredited". Proposes cognitive vs perceptual pairing principles | REVIEW | Spence, *Food Res Int* 133:109124 (2020), doi:10.1016/j.foodres.2020.109124, PMID 32466920 (V abstract) |
| Shiraz × Cheddar consumer preference segments | CONSUMER-STUDY | Bastian, Collins, Johnson, *Food Qual Pref* 21:668 (2010), doi:10.1016/j.foodqual.2010.02.002 (V citation; findings UNVERIFIED) |
| White wine × blue-mould cheese flavour changes | CONSUMER/PANEL | Nygren, Gustafsson, Johansson, *Food Service Technology* (2002), doi:10.1046/j.1471-5740.2002.00048.x (V citation) |
| Chocolate × beverage hedonics | CONSUMER-STUDY | Donadini, Fumi, Lambri, *Food Res Int* (2012), doi:10.1016/j.foodres.2012.06.009 (V citation) |
| "Flavour styles" model: contracting vs coating mouthfeel × flavour richness, giving 8 styles | Practitioner/academic model, no quantitative validation found | Klosse, *Research in Hospitality Management* 1:5 (2011), doi:10.1080/22243534.2011.11828269, OA (V abstract) |
| Practitioner rules ("wine at least as acidic as the food"; "sweet food → wine at least as sweet"; umami raises bitterness and astringency) | Practitioner. **The umami-increases-astringency claim was not traced to a measured study in this pass (UNVERIFIED)** | WineGraph cites "an academy guide and the Court of Master Sommeliers" (V via arXiv 2407.00107) |

**Gap:** none of these consumer studies released row-level data openly (none found). They
validate *direction of effect*, not a model's numeric output.

---

## 8. Copyrighted references: cite the principle, never ingest the text

- **Wine Folly charts:** "Wine Folly's content, infographics, illustrations, photos, and design … are protected under copyright". Commercial licensing is via Folly Enterprises (V, winefolly.com/content-licensing).
- **What to Drink with What You Eat** (Page & Dornenburg, Bulfinch 2006, ISBN 9780821257180, 368 pp) (P): a copyrighted compilation of sommelier recommendations. It cannot be redistributed or bulk-encoded. Individual facts may be cited and paraphrased.
- **Fenaroli's Handbook of Flavor Ingredients** (CRC Press; 2019 printing doi:10.1201/9780429292897, V): copyrighted. It underlies the Ahn data and FlavorDB.
- **TasteAtlas:**
  - ToS pages return 403 (UNVERIFIED terms).
  - Ratings are site-filtered user votes ("TasteAtlas does not rate anything itself", P via press coverage).
  - The repo already cites TasteAtlas pages as sources in `origin/main:datasets/planning-exports/stage1_producer_research_raw.json:10524,52794,52803`. **That is a citation use, not ingestion.** Keep it that way.

---

## 9. What a lab can actually use (by licence), and the validation ladder

**Usable commercially:**

| Source | Licence | Classification |
|---|---|---|
| USDA FDC / FNDDS | CC0 | real composition |
| Dutch SVT | CC BY-SA 4.0 | **real panel taste** |
| Ahn Zenodo data | CC BY 4.0 | literature + scraped recipe co-use |
| X-Wines | CC0, origin unnamed | scraped, weak pairing labels |
| Open Food Facts | ODbL | label-declared |
| TürKomp | paid dataset sales | real composition, TR |
| Published pairing papers | — | cite findings as directional constraints |

**Non-commercial or research-only:** FlavorDB/2, FooDB, RecipeDB, Recipe1M+, RecipeNLG,
SommBench data, Wine Enthusiast Kaggle. Food.com and Epicurious have no grant at all.

**Validation ladder (strongest first):**

1. **Food taste intensity:** Dutch SVT, 627 foods × 6 tastes with SE. Baseline to beat: Tagkopoulos 2026 hybrid MAE of 6–9 on 0–100.
2. **Food–wine pairing, expert:** SommBench FWP, 1,000 balanced items, one annotator. Baseline to beat: MCC 0.39 (gemini-2.5-flash). NC licence.
3. **Direction-of-effect checks:** the measured studies in §7, used as unit-test-style constraints. For example, adding fat must lower predicted astringency. A wine's iron must raise the seafood clash risk. Higher ABV must raise the chilli-heat clash.
4. **Weak labels:** X-Wines `Harmonize` and Ahn recipe co-use. Use as sanity checks only.
5. **Not ground truth:** FlavorGraph, WineGraph, Schuring, FlavourBench, and any LLM-produced pairing score. These are MODEL-DERIVED or LLM/SYNTHETIC.

---

## 10. Gaps and what was not verified (stated plainly)

**Not verified:**

- Data availability of the French (Martin 2014) and Australian (CSIRO) taste DBs.
- Allrecipes and Food.com ToS.
- UCI #911 details.
- X-Wines source website.
- WineSensed data licence.
- Gupta & Katarya evaluation metrics.
- FlavourBench ground truth.
- FlavorDB bulk export.
- FooDB `status` semantics.
- Primary free-glutamate table values.
- Bastian 2010 and Eschevins 2018 findings, beyond search summaries.

**Not found:**

- No open, row-level **consumer food–wine pairing liking** dataset.
- No public dataset with measured food **acidity (titratable)** at scale.
- No public **capsaicin/heat** intensity table for dishes.
- No **Turkish-cuisine** sensory panel data.

**Not downloaded:** no dataset file was downloaded, per the session's permission rules.
Sizes come from landing pages and APIs, not local measurement. The repo's FNDDS counts
(§2.2) were measured in an earlier session, not this one.
