# F4 Product, intrinsic properties: evidence inventory

Finder key F4-product-intrinsic. Compiled 2026-11-11. Online sources only. Effects are in the metric each source reports.

## Indexes

| ID | Index | Effect (native metric) | Design / n | Source | Opened | Observable pre-taste |
|---|---|---|---|---|---|---|
| F4-01 | Beer: 226 chemical properties to mean consumer rating; style label adds nothing | R2 0.67 (text) / 0.69 (Table 1), gradient boosting; Lasso 0.64, RF 0.62, PLS 0.57, neural net 0.46, OLS -11.02; with style 0.66 | 250 Belgian beers (75 test), 181,025 reviews | Schreurs et al. 2024, Nat Commun 15:2368, doi:10.1038/s41467-024-46346-0 | yes | partly (ABV, IBU, style yes; full chemistry needs lab) |
| F4-02 | Beer: same chemistry to a small trained panel's own appreciation | R2 0.09 vs 0.67 for crowd mean; combined 0.26 (0.42 with dataset ID) | 250 beers | Schreurs et al. 2024 | yes | no |
| F4-03 | Tomato, blueberry: sugars, acids, volatiles to panel liking | r 0.46 (linear, tomato liking) up to 0.87 (XGBoost, best trait); volatiles explain 42% (tomato) / 56% (blueberry) of liking variance; sugars alone 43% / 18% | 147 tomato accessions, 63 blueberry genotypes, about 80 panelists per sample | Colantonio et al. 2022, PNAS 119:e2115865119, doi:10.1073/pnas.2115865119 | yes | no |
| F4-04 | Wine: lab chemistry to expert score (Cortez) and Vivino rating (Hjertholm) | SVM accuracy 62.4% red, 64.6% white (tolerance unconfirmed); Hjertholm no R2 seen | 1,599 red + 4,898 white; 89 German whites | Cortez et al. 2009, Decis Support Syst 47:547, doi:10.1016/j.dss.2009.05.016; Hjertholm et al. 2025, Food Chem 492:145376 | no (secondary) | partly |
| F4-05 | Odorant molecular features to rated pleasantness | r 0.71 population model; r 0.41 individual-level | 69 hidden test molecules | Keller et al. 2017, Science 355:820, doi:10.1126/science.aal2014 | yes | no |
| F4-06 | Food nutrient composition (and ultra-processed status) to liking | About 20% of variance in liking; beliefs add 6-33%; UPF adds 0-7%; carb:fat ratio adds 0 | 3,364 UK adults, 436 food photos | Finlayson et al. 2025, Appetite 213:108029, doi:10.1016/j.appet.2025.108029 | yes | yes |
| F4-07 | Recipe flavour-compound profile to recipe rating class | Accuracy up to 66% (chance 50%), 54% cross-culture | about 25,000 recipes per culture | Zhang et al. 2025, Foods 14(8):1411, doi:10.3390/foods14081411 | yes | yes |
| F4-08 | Shared flavour compounds (food-pairing hypothesis), tested on recipes | Positive in N. American and W. European recipes; negative in East Asian, S. European, all 8 Indian cuisines | 56,498 recipes, 381 ingredients, 1,021 compounds | Ahn et al. 2011, Sci Rep 1:196, doi:10.1038/srep00196; Jain et al. 2015, PLoS ONE 10:e0139539 | yes | yes |
| F4-09 | Aromatic similarity in a pairing, tested on people | Shared-aroma pair preferred in one experiment; liking no or marginal effect in the second; tea-cookie pairings liked about equally | about 50; 30 panelists + 89 consumers | Eschevins et al. 2018, Food Qual Pref 65:18, doi:10.1016/j.foodqual.2017.12.005; Romeo-Arroyo et al. 2023, Curr Res Food Sci 6:100432 | yes | yes |
| F4-10 | Sweetness: sucrose liking-curve shape | 3 patterns: rising, inverted-U (peak 0.25 M), falling | 148 young adults | Iatridi et al. 2019, Nutrients 11:129, doi:10.3390/nu11010129 | yes | partly |
| F4-11 | Sweetness in chocolate pudding: segments | 62.3% rising with sweetness; 37.7% inverted-U or not rising | 2,258 Italians (2,246 classified) | Endrizzi et al. 2021, Foods 11(1):5, doi:10.3390/foods11010005 | yes | partly |
| F4-12 | Saltiness: inverted-U; optimum tracks habitual intake | 88.0% inverted-U, 12.0% rising (recomputed from counts); soup optimum 0.76 to 0.33% NaCl on 12-month low-sodium diet (unverified source) | 2,251 classified | Endrizzi et al. 2021 | yes | partly |
| F4-13 | Sourness; sweet-sour balance | Pear juice: 81.2% falling, 9.1% flat, 9.8% rising; acid-sugar mixtures: SWEET, SOUR, inverted-U clusters | 2,240; 172 females | Endrizzi et al. 2021; Chen et al. 2026, doi:10.1016/j.crfs.2026.101408 | yes | partly |
| F4-14 | Pungency (capsaicin) | Tomato juice: 61.0% falling, 17.2% flat, 21.9% rising; sensation seeking linked to spicy-food liking (r not retrieved) | 2,233 | Endrizzi et al. 2021; Byrnes and Hayes 2013, Food Qual Pref | yes | partly |
| F4-15 | Wine residual sugar | Maximal liking 8 g/L; range 4.8-21.9 g/L; sweet-disliker, sweet-liker, indifferent patterns | 114 consumers | Sena-Esteves et al. 2018, Food Res Int 106:38, doi:10.1016/j.foodres.2017.12.043 | yes | yes |
| F4-16 | Umami (MSG) at reduced salt | MSG 0.1% preferred in chicken soup; salt cut 0.9% to 0.3% without palatability loss; 68% of consumers in 2 of 3 clusters liked MSG dishes | small single-food tests | Wang et al. 2019, Foods 8:71, doi:10.3390/foods8020071; Walker et al. 2023 | yes | yes |
| F4-17 | Fat level in milk | A non-trivial segment prefers low-fat over full-fat; share not given | 100 adults | Bakke, Shehan, Hayes 2016, Food Qual Pref 49:92, doi:10.1016/j.foodqual.2015.12.001 | yes | partly |
| F4-18 | Fat plus carbohydrate combination | Higher bids, independent of liking (outcome is valuation, not liking) | not in abstract | DiFeliceantonio et al. 2018, Cell Metab 28:33, doi:10.1016/j.cmet.2018.05.018 | yes | yes |
| F4-19 | Texture and mouthfeel | Texture about as important as taste for gum candies; no variance share found | 147 consumers, 12 products | Izaber-Ludwig et al. 2026, Food Sci Nutr, doi:10.1002/fsn3.72267 | yes | partly |
| F4-20 | Serving temperature (black coffee) | Over 50% just-about-right up to 70 C; slight correlation with liking; 58-66 C maximises acceptance | over 3,000 tastings, 56-71 C | Ristenpart et al. 2022, Sci Rep 12:20621, doi:10.1038/s41598-022-23904-4 | yes | yes |
| F4-21 | Carbonation level | null (no primary quantification found) | n/a | PubMed 34399511 and summaries | yes | yes |
| F4-22 | Colour as intrinsic cue | null; effects on flavour intensity inconsistent, expected liking moves more than tasted liking | review | Spence 2019, Exp Psychol 66:99, doi:10.1027/1618-3169/a000439 | yes | yes |
| F4-23 | Sensory complexity and balance (Berlyne inverted-U) | 1 of 14 hedonic papers found an inverted-U; 1 of 4 consumer groups in a dessert test | 55 articles; 145 consumers | Palczak et al. 2019, doi:10.1016/j.foodqual.2018.06.002; 2020, doi:10.1016/j.foodqual.2020.103957 | yes | partly |
| F4-24 | Wine price to blind liking | Small negative correlation for non-experts; about 4 points lower (100-pt) per tenfold price; non-negative for trained tasters | 6,175 observations, 17 tastings | Goldstein et al. 2008, J Wine Econ 3(1):1 | yes | yes |
| F4-25 | Expert/competition scores and trained-panel terms to consumer liking | Panel terms explained experts, not consumers (27 Cabernets); beer preference mapping 78.14% variance (7 beers, in-sample) | 27 wines; 7 beers, 85 consumers | Hopfer and Heymann 2014; Weil 2001; Rodriguez-Velazco et al. 2026, doi:10.1016/j.foodres.2026.119037 | yes | partly |
| F4-26 | Judge and competition reliability | About 1 in 10 judges repeat own award tier; 84% of gold winners won nothing elsewhere | 65-70 judges/year; 2,440 wines | Hodgson 2008, J Wine Econ 3(2):105; Hodgson 2009, 4(1):1 | yes | partly |
| F4-27 | Alcohol by volume within a style | Sherry at 14% ABV matched 15% and was preferred; 13% lowered acceptance | 557 consumers | Vega-Espinar et al. 2026, Foods, doi:10.3390/foods15203625 | yes | yes |
| F4-28 | Alcoholic-beverage liking segments | 12% spirit-lovers, 44% beer/wine lovers, 44% mild-drink lovers | 2,388 Italians | Cravero et al. 2020, Foods 9:1131, doi:10.3390/foods9081131 | yes | partly |
| F4-29 | Cocktail composition; whisky and spirit clusters | null for liking; 3 clusters of bitter-cocktail lovers; alcohol content alone did not set perceived complexity | n/a | Monteleone et al. 2019, doi:10.1016/j.foodqual.2019.03.010; Pierguidi et al. 2020 | yes | partly |
| F4-30 | Coffee: sensory features to an individual's liking; opposite segments | R2 0.47 per rating (3 features); per-consumer holdout R2 0.15; accuracy 0.75 vs 0.58 baseline; 2 segments (57 / 61) | 118 consumers x 27 coffees | Gunning et al. 2026, npj Sci Food, doi:10.1038/s41538-026-00779-7 | yes | no (inputs are post-tasting ratings) |

## What this angle says about predictability

Product properties carry real signal, but how much depends on the target. When the target is a product's mean liking pooled over many raters, composition models reach R2 about 0.4 to 0.7 (beer 0.67; volatiles alone 42 to 56% in tomato and blueberry). When the target is a small panel or one person, the same inputs fall away: beer panel R2 0.09, odour pleasantness r 0.41 for individuals against 0.71 for the population, coffee R2 0.15 per consumer.

The gap has a visible cause. For sweet, sour, pungent and fat, large shares of people (roughly 10 to 60 percent) have liking that rises where the majority's falls, so a mean-optimum or inverted-U is an average of distinct curves. Coffee and cocktail work show the same split.

Experts and price are weak proxies: blind liking relates slightly negatively to price for non-experts, and judges rarely repeat themselves. Pairing by shared compounds and Berlyne complexity are contested and mostly unsupported by liking data.

For a restaurant, product traits alone fit a defensible prior on mean liking; individual prediction needs a person variable, ideally a segment, which is not in this angle.

## What I could not verify

- Cortez 2009 accuracy figures and tolerances (primary text unreadable; secondary summaries only).
- Goldstein 2008 exact correlation coefficient; participant and wine counts are secondary.
- Tieman 2017 variance explained; Colantonio best tomato-liking model number; blueberry overall-liking accuracy.
- Endrizzi 2021 shares: extracted text and table disagreed, so I recomputed shares from counts.
- Any published product / consumer / interaction variance split for hedonic data: none found.
- Cocktail sugar-acid balance and dilution; whisky and spirit consumer segments; carbonation optimum; colour effect size on tasted liking: no primary quantification found.
- Texture's 70% share is an unsourced company claim and is not used.
- Salt diet study authors (0.76 to 0.33% NaCl), Shepherd 1984, Drewnowski 1983 and 1985: search summaries only.
- Keller 2017 and Eschevins 2018 numbers are from search-result quotes; Khan 2007 numbers not seen; Weil 2001 and Hopfer and Heymann 2014 are second-hand.
- Hjertholm 2025 R2, original bliss-point data, and tea consumer-segment studies not retrieved.
- The fetch tool reported auto-saving three PDFs outside the project; I could not locate them to delete.
