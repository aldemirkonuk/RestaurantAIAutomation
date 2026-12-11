# F3: behavioural history and achieved model accuracy

Finder key: F3-behaviour-history-and-model-accuracy. Date: 2026-11-11. Companion data: `F3-behaviour-history-and-model-accuracy.json` (same content, machine-readable, with design, outcome, caveats and confidence per index).

Effects are in each study's native metric. "Opened" means I read the abstract or full text this session; "no" means the number came from a search snippet or memory. "Observable" is whether a restaurant could see the predictor before the guest tastes.

## Indexes

### A. Behavioural history and recommender accuracy

| ID | Index | Effect | Design / n | Source | Opened | Observable |
|---|---|---|---|---|---|---|
| F3-01 | Latent-factor model on user x item ratings (beer, wine, packaged food) | MSE on 0-5 rescaled ratings, most-recent test: BeerAdvocate 0.452, RateBeer 0.496, CellarTracker wine 0.055, Amazon Fine Foods 1.582; random held-out 0.430, 0.492, 0.049, 1.425 | Offline held-out; 0.57M to 2.9M ratings per set; users under 50 ratings pooled | McAuley & Leskovec 2013, WWW, arXiv:1303.4402 | yes | yes (rating history) |
| F3-02 | Experience trajectory and community models on top of latent factors | Experience model MSE 0.400 (BeerAdvocate), 0.406 (RateBeer), 0.045 (CellarTracker), 1.475 (Fine Foods); community model 0.427, 0.458, 0.051, 1.527; authors report 5-20% MSE reduction vs latent factors | Same data as F3-01 | McAuley & Leskovec 2013 | yes | yes |
| F3-03 | Recipe collaborative filtering vs popularity | nDCG@5: LDA 0.0395, WRMF 0.0365, MostPop 0.0294, user-kNN 0.0240, item-kNN 0.0178, random 0.0029 | Allrecipes crawl, LibRec; n not read | Trattner & Elsweiler 2017 survey, arXiv:1711.02760 | yes | yes |
| F3-04 | Knowledge-graph and neural recipe recommenders, warm users | Hit@10 0.0650 (Food.com), 0.0430 (Allrecipes); best neural baseline 0.0581, 0.0406 | 5,634 and 8,702 users; likes = rating 4 or 5; 10 splits | RECipe, arXiv:2308.04579 | yes | yes |
| F3-05 | Zero-shot new users (cold start) | Hit@10 0.0289 (Food.com), 0.0239 (Allrecipes); average-of-users embedding 0.0252, 0.0198 | Same samples; 10 splits | RECipe, arXiv:2308.04579 | yes | yes |
| F3-06 | Wine rating from label metadata only | Test R2 0.640 (MLP), 0.608 (tree); test MSE 0.0469, 0.0520 | 124,397 Vivino wines with 75+ ratings; 75/25 split; item level | Kotonya et al. 2018, ASONAM, arXiv:1804.10982 | yes | yes |
| F3-07 | Per-user preference classifier (Vivino) | Accuracy 79.8% (71.8% in a 10-country variant) | 147k users crawled; class definition and baseline not given | Kotonya et al. 2018 | yes | yes |
| F3-08 | Visual taste quiz for cold-start profile | Acceptance 0.725 vs 0.508 (42.6% relative gain, p = 8.6e-10); RMSE of accept/reject 0.448 vs 0.665 | 60-person within-subject study; 227-user field study | Yang et al. 2017, ACM TOIS, arXiv:1605.07722 | yes | yes (quiz) |
| F3-09 | Next-item prediction from order history | 75% of test baskets hit at least 1 of 3 suggestions (fast-food CF; provenance unclear); no ceiling value in the iFood paper | Offline | ICDATA 2023 student paper; iFood arXiv:2508.03670 | no | yes (POS) |
| F3-10 | Bias-only baseline (global + user + item) for food and drink ratings | No peer-reviewed number found (value null) | n/a | n/a | no | yes |

### B. Sensory and chemistry models of liking

| ID | Index | Effect | Design / n | Source | Opened | Observable |
|---|---|---|---|---|---|---|
| F3-11 | Beer chemistry (226 properties) to consumer appreciation | Held-out R2 0.67 (gradient boosting; Table 1 GBR 0.69, lasso 0.64, PLS 0.57, linear regression -11.02); adding style 0.66 vs 0.67; pooled with panel data 0.26 (0.42 with dataset ID) | 250 Belgian beers, 175 train / 75 test; 181,025 RateBeer reviews; target = beer-level mean | Schreurs et al. 2024, Nat Commun, doi:10.1038/s41467-024-46346-0 | yes | partly (style yes, chemistry no) |
| F3-12 | Trained panel as proxy for consumer appreciation | Overall appreciation R2 0.09 (panel) vs 0.67 (RateBeer); panel R2 0.05-0.22 across algorithms; panel vs RateBeer Spearman 0.29 | 16 panelists x 50 attributes | Schreurs et al. 2024 | yes | no |
| F3-13 | Fruit metabolomics to liking (tomato, blueberry) | Cross-validated r 0.46 (tomato overall liking, linear) to 0.87 (blueberry sourness); volatiles explain 42% and 56% of liking variance; 70-tomato subset r 0.45 vs -0.11 for genomic prediction | 147 tomato genotypes, 63 blueberry accessions; 10-fold CV x10; variety means | Colantonio et al. 2022, PNAS, doi:10.1073/pnas.2115865119 | yes | no |
| F3-14 | Volatiles beyond sugar and acid (strawberry) | At least 25% more variation in liking explained than sugar-and-acid models | 148 samples, 7 years, panels of 100+ | Fan et al. 2021, Hortic Res, doi:10.1038/s41438-021-00502-5 | yes | no |
| F3-15 | Coffee sensory drivers to liking and segments | No metrics in abstract (value null); drivers JAR acidity, JAR flavor intensity, CATA sweetness | 118 consumers x 27 coffees | Gunning et al. 2026, npj Sci Food, doi:10.1038/s41538-026-00779-7 | yes | partly |
| F3-16 | Wine physicochemical tests to panel grade | Recalled, unverified: MAD about 0.45-0.46 grade, 62-65% within 0.5 | 1,599 red, 4,898 white; expert grade, not consumer liking | Cortez et al. 2009, Decis Support Syst, doi:10.1016/j.dss.2009.05.016 | no | no |
| F3-17 | Preference mapping: share of consumers fitted individually | Can be below 50% of consumers (secondary snippet) | Lager beer study, not identified | search snippet | no | no |
| F3-18 | Odor chemistry to pleasantness, individual vs population | Pleasantness r 0.41 individual vs 0.71 population; intensity 0.56 vs 0.78 | 49 people, 476 molecules, 69 hidden test | Keller et al. 2017, Science, doi:10.1126/science.aal2014 | yes | no |

### C. Overstated or null claims

| ID | Index | Effect | Design / n | Source | Opened | Observable |
|---|---|---|---|---|---|---|
| F3-19 | Wine label and review embeddings plus flavor-similarity data | Coarse attribute accuracy 0.28 vs 0.11 chance; triplet agreement 0.91 vs 0.50 chance; no individual preference evaluated | 256 participants, 108 wines, 824k reviews | Learning to Taste (WineSensed), NeurIPS 2023, arXiv:2308.16900 | yes | yes |
| F3-20 | Commercial taste-prediction claims (Tastry-style) | No peer-reviewed validation found; vendor claims about 80% (value null) | n/a | trade press | no | yes |
| F3-21 | LLMs as predictors of tasted liking | No human-correlation figure found (value null); positivity bias reported | case studies | arXiv:2503.04734; press | no | yes |

### D. Ceilings: reliability of hedonic ratings

| ID | Index | Effect | Design / n | Source | Opened | Observable |
|---|---|---|---|---|---|---|
| F3-22 | Adult test-retest of liking | Pearson r 0.66 and 0.64 (sucrose, lab, home); 0.67 and 0.72 (vanilla milk); participants carry 51% of variance in optimal sucrose level | 21 adults | Cheung et al. 2022, Nutrients, doi:10.3390/nu14020370 | yes | no |
| F3-23 | Test-retest ICC for liking of individual foods | ICC 0.34 (cookie) to 0.93 (cherry tomatoes) | 61 children, 9 items, 2 sessions | Keller et al. 2022, Appetite, doi:10.1016/j.appet.2022.105946 | yes | no |
| F3-24 | Replicate reliability of experienced wine judges | About 10% replicate within a medal group; about 10% span Bronze to Gold; reliability exceeds consensus and both are low | 65-70 judges per year, triplicate pours | Hodgson 2008, J Wine Econ 3(2); JWE 2012 | yes | no |
| F3-25 | Rating noise and the magic barrier | Netflix RMSE 0.8647 (kNN with re-rating pre-processing) vs 0.8800 (SVD), inside the barrier interval | Movies, analogy only | Jasberg & Sizov 2018, arXiv:1802.05895 | yes | no |

### E. Expected against experienced liking

| ID | Index | Effect | Design / n | Source | Opened | Observable |
|---|---|---|---|---|---|---|
| F3-26 | Self-forecast of liking change with repeated use | Little or no correlation between predicted and actual change; change under-estimated (coefficient not in abstracts) | Yogurt, ice cream, music; 40 people, 8 days | Kahneman & Snell 1992; Rozin et al. 2006 | yes | no |
| F3-27 | Expectation-satisfaction link | r = 0.29 (95% CI 0.24 to 0.34), no contrast effect | 150 records, N = 58,597; non-food | Schiebler et al., J Acad Mark Sci, doi:10.1007/s11747-024-01078-x | no | partly |
| F3-28 | Assimilation and contrast with mismatched labels | Assimilation t(89) = 5.645; contrast t(89) = 3.186 | 90 men, 10 drinks, 36 tastings | Davidenko et al. 2015, Appetite, doi:10.1016/j.appet.2015.03.006 | yes | partly |
| F3-29 | Liking after smelling predicts liking after use | Group r 0.84; mean within-person r 0.51 (range -0.27 to 0.87) | 48 people x 25 e-liquids (not food) | Krusemann et al. 2020, Nicotine Tob Res, doi:10.1093/ntr/ntz155 | yes | partly |
| F3-30 | Price as a predictor of blind liking | Small negative correlation among non-experts; non-negative for trained tasters (no coefficient in abstract) | 6,000+ blind tastings | Goldstein et al. 2008, J Wine Econ 3(1) | yes | yes |

## What this angle says about predictability

Mean liking of a product is predictable before tasting. Beer chemistry reached held-out R2 about 0.67 against RateBeer means, and wine label fields reached 0.64 against Vivino wine means (item level, 124k wines). Adding beer style to chemistry added nothing.

A given person's liking is much less predictable. Chemistry predicted odor pleasantness at r 0.71 for the population but 0.41 within individuals, and smelling predicted liking after use at r 0.84 for group means but 0.51 within people. Personalising rating models cut MSE by only about 5 to 20 percent; the best recipe ranker beat a popularity list by about a third in nDCG. A short image quiz raised acceptance from 0.51 to 0.73 in a 60-person study, which is a choice, not tasted liking.

Reliability sets the ceiling. Short-interval test-retest r is about 0.65 to 0.7 for simple stimuli and ICC runs 0.34 to 0.93 across children's foods. If reliability is 0.65, no predictor can correlate above about 0.8 with a single rating (my derivation).

Expectation helps modestly (non-food meta-analysis r 0.29). Self-forecasts of change are poor. No peer-reviewed accuracy exists for Tastry-style or language-model claims.

## What I could not verify

- Any food or drink bias-only baseline (global, user, item mean) with matrix-factorisation comparison: none found, so error left after the bias baseline is unmeasured here.
- Individual-level cross-validated R2 for liking from chemistry or sensory data: none found; the 2026 coffee study abstract has no metrics.
- Tieman 2017 (Science) liking variance: text unreadable. Cortez 2009 numbers are recalled.
- Adult wine, beer and spirits test-retest values: the 2022 beer ICC study reports no numbers in its abstract.
- Magic-barrier estimates from the original movie papers.
- Within-person correlation of expected (name, photo, smell) and tasted liking for food: not located; a 0.43 to 0.64 name-versus-sample claim seen in a snippet could not be traced and is excluded.
- Spirits and cocktails: no peer-reviewed prediction accuracy found.
- Cold-start on wine or beer ratings (Vivino thesis PDF unreadable); peer-reviewed variance shares for consumer, product, interaction.
- Method note: the fetch tool saved some PDFs automatically; remaining copies were deleted.
