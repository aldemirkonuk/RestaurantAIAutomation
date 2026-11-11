# A1: adversarial check of the person-side and product-side claims

Date: 2026-11-11. Lens: stated or questionnaire liking presented as tasted liking; candidate-gene effects that did not replicate in a GWAS; in-sample R2.

## Method

I checked 18 claims. They are the largest effects, the figures a weighting would rely on, and every claim marked opened=false that carries a number (F1-07, F2-16, F4-04). I read each source myself:

- full text on PMC for May-Wilson 2022, Schreurs 2024, Wanich 2018, Keller 2017, Gunning 2026, Melis 2013, Byrnes 2013 and Byrnes 2016;
- PubMed abstracts for Pallister 2015, Hofmann 2010, Nolden 2024, Jaeger 2013 and Keller 2007;
- the arXiv full text for Eriksson 2012;
- a public mirror of the Cortez 2009 PDF, read in memory and not saved;
- the INSEAD abstract page and an AMA interview for Daviet and Nave 2024 (the publisher page returned 403);
- the bioRxiv page and the IDEAS/RePEc record for Zhu et al.

Europe PMC returned 503 for the whole session, so I used PMC and NCBI E-utilities in its place. I saved no PDFs or datasets.

## Verdicts

| id | verdict | what the source actually says |
|---|---|---|
| F1-01 Pallister twin patterns | confirmed | h2 0.36 / 0.58 / 0.52 / 0.44 with the stated CIs; 26% of variance; n=2,107. **Outcome: online questionnaire liking of named foods, not tasted.** |
| F1-04 SNP h2 liking vs consumption | confirmed | Mean SNP h2 about 0.08 for liking vs about 0.04 for consumption; exceptions are dried fruit and tea. The liking was an **online 9-point questionnaire on food names; pictures were removed; nothing was tasted.** Common SNPs therefore cap any polygenic predictor of *stated* liking near 8% variance. |
| F1-06 replication | confirmed | 61/235 (26%) replicated; 194 (82.5%) matched in direction, binomial p=5e-25; up to 26,154 people (median 15,736) in 11 cohorts. Only 235 of the 1,401 associations could be tested. The authors could not replicate any earlier vegetable–bitter-receptor association, and broccoli pointed weakly the opposite way. |
| F1-07 Daviet & Nave PGS | unverifiable | I could not open the paper (403). Secondary sources disagree: 10.5–12.5% (journal-abstract summary) vs 10.9–12.5% (AMA interview). The ">5 million training sample" condition comes from an abstract summary; the INSEAD abstract says genetic data *should* improve prediction at current sample sizes. So the 10–12% looks like a **projection to GWAS sizes no one has collected yet, not a held-out R2 achieved in about 182k people.** The relative-gain figures also differ between secondary sources. The outcome is UK Biobank **questionnaire** liking, collapsed into 7 taste dimensions. |
| F1-08 Zhu alcohol choice | corrected | The bioRxiv preprint does say 74.7% accuracy and AUC 0.85. The **peer-reviewed version** (China Agric Econ Rev 2023;15(4):685-707, doi:10.1108/CAER-09-2022-0214) reports XGBoost at 77.36% with genetic plus socio-demographic data, beating socio-demographic-only (permutation p=0.033). The socio-demographic-only accuracy is not given in the abstract, so the size of the genetic increment is still unknown. Outcome: DCE choice, n=484, not liking. |
| F1-12 TAS2R38 / gustin | corrected | Nolden: about 29% and about 7–8%, n=243, confirmed. Melis: n is **64, not 63**. 49.75% and 6.18% are from an **in-sample stepwise regression**. The outcome is PROP bitterness intensity, not liking. |
| F1-19 cilantro | corrected | OR 0.81 (soapy) and 0.92 (preference) confirmed. However, the paper says the SNP explains **only about 0.5% of variance** in soapy perception. The common-SNP h2 of 0.087 has **p=0.08 and a 95% CI of -0.037 to 0.211**, so it is not significant. I found no "about 10% of preference" figure in the paper. |
| F1-20 OR5A1 beta-ionone | confirmed | The abstract says >96% of the phenotypic variation in **odour sensitivity**. The downstream liking and choice effects are described only qualitatively. I could not verify "nearly 200" from the abstract. |
| F2-09 sensation seeking, spicy | confirmed | r=0.50 / 0.45 / 0.25 / 0.39, n=97. Liking was measured by a **generalized Degree-of-Liking questionnaire**, not by tasting. |
| F2-16 Bornstein r=.26 | unverifiable | I could not open the primary source; only Wikipedia-type secondary sources, which are consistent with each other. The stimuli were mostly non-food. Montoya 2017 (F2-17) supersedes the linear reading. |
| F2-24 evaluative conditioning | confirmed | d=.52 (CI .466–.582), 214 studies, about 70% true heterogeneity. The effects are **stronger with contingency awareness and on self-report measures than on implicit ones**, which is a ceiling caution for unaware diners. |
| F2-31 FLQ vs tasted ICC | confirmed | Table 4 matches: 0.22–0.82, n=70, mean age 19. Chilli sauce (0.29) and tom yum (0.31) were both matched to one generic FLQ item. **This is the only direct "stated predicts tasted" evidence in the set, and it is poor for specific or unfamiliar products.** |
| F2-32 tasted retest ICC | confirmed | Lab retest ICC 0.55–0.85; FLQ retest ICC 0.41–0.75; one-week interval; n=70. |
| F4-01 beer chemistry to RateBeer | corrected | 0.67 is the gradient-boosting R2 on a held-out 75-beer test set for **appreciation**. The 0.69 in Table 1 is the **multi-output R2 across all RateBeer review scores**, not appreciation alone. Further caveats: the paper reports 231 chemical measurements, not 226. The target is a **non-blind crowd mean** that correlates with price (rho 0.49) but correlates only rho 0.29 with the blind trained panel. The importance of ethanol is inflated by non-alcoholic beers. |
| F4-02 beer, trained panel | confirmed | R2 0.09; combined 0.26; with a dataset identifier 0.42. |
| F4-04 Cortez wine | corrected | SVM accuracy is 62.4% (red) and 64.6% (white) at **T=0.5**, and 89.0% / 86.8% at T=1.0. Multiple regression reaches 59.1% / 51.7% and 88.6% / 84.3%, so SVM gains little at T=1.0. The target is the **median of at least 3 blind expert assessors**, on 6–7 heavily centred classes; this is product-level, not individual liking. I could not open Hjertholm 2025. |
| F4-05 DREAM olfaction | confirmed | Pleasantness r=0.71 (population) and 0.41 (individual) on 69 hidden molecules, 49 raters. The stimuli were single pure odorants, not foods. Individual r=0.41 is about R2 0.17. |
| F4-30 coffee liking | corrected | The figures are right (R2 0.47 with 5-fold CV and holdout, per-consumer R2 0.28 CV / 0.15 holdout, accuracy 0.75 vs 0.58). However, the three predictors are **the same consumer's own JAR and CATA answers given while tasting the same cup**. That makes this concurrent, post-taste explanation, **not pre-taste prediction**. |

## Strongest counter-evidence the finders missed or underplayed

1. **Stated liking is the outcome in almost every person-side figure.** Every heritability, GWAS, PGS and personality number above (F1-01, F1-04, F1-07, F2-09) predicts questionnaire liking of food *names*. The one study that measured how well stated liking predicts tasted liking (Wanich 2018) found ICC 0.22–0.43 for apple puree, chilli sauce, tom yum and a sweet biscuit, so these ceilings do not carry over to tasted liking.
2. **Common-SNP heritability caps genetics near 8% of stated-liking variance** (May-Wilson). Any PGS will explain less than that out of sample. The 10–12% figure in Daviet & Nave appears to be an extrapolation to training samples over 5M.
3. **Candidate-gene bitter effects on vegetable liking failed in a GWAS of 161k people** (May-Wilson; broccoli pointed weakly the opposite way). Single cilantro variant: about 0.5% variance; common-SNP h2 not significant. Large single-gene effects (OR5A1 >96%, TAS2R38 29–50%) concern *perception*, not liking.
4. **Two product-side headline numbers are not individual-level pre-taste prediction.** Beer (0.67) is a non-blind crowd mean that tracks price. Coffee (0.47) uses the taster's own post-taste ratings. The only blind individual-panel target in the beer study scored R2 0.09.
5. **Personality effects shrink on replication and on tasting.** Sensation seeking with spicy-meal liking fell from r=0.50 to r=0.23 in a new cohort. Against a tasted 12 uM capsaicin jelly it was r=0.30, and at 3 uM it was null (Byrnes 2016). In the same study, remembered liking of a spicy meal predicted tasted 12 uM jelly liking at r=0.49. A direct stated-liking item beats personality and genetics, but only at a matching intensity.
6. **The noise ceiling is the retest reliability of tasted liking itself:** ICC 0.55–0.85 at one week (n=70). No pre-taste predictor can be expected to agree with one tasting better than that tasting agrees with itself a week later.
7. **Evaluative conditioning (d=.52) works mainly when people are aware of the pairing and on self-report measures** (Hofmann 2010), so lab effect sizes overstate what a diner experiences without noticing.

## Shortcuts and limits

- Europe PMC was down (503) for the whole session.
- Daviet & Nave (403) and Bornstein 1989 could not be opened, so both stay unverifiable.
- I did not open Hjertholm 2025 or the full text of Jaeger 2013.
- I did not check the other ~55 claims; they are not verified by this pass.
