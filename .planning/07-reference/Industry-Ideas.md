# References/Industry-Ideas

Oct 12, 2026

## Overview

About a dozen companies and research groups already use machine learning to predict taste or consumer liking. The closest to our idea are Gastrograph AI (company) and WineSensed (research). Details below come from web search results on 2026-10-12; company claims are self-reported and not independently verified.

## Companies

Eight companies work on predicting taste, preference, or flavor; the first four are closest to predicting liking for a specific person.

| Company | What it does | Relevance to our project |
| --- | --- | --- |
| [Analytical Flavor Systems (Gastrograph AI)](https://agfundernews.com/gastrograph-ai-closes-4m-series-a-to-predict-consumer-flavor-preferences.html) | New York company selling a platform to food and beverage makers. Professional tasters rate 600 to 1,000 variables of aroma, flavor, and texture per tasting, and ML predicts how other demographics will perceive and like a product. Raised a $4M Series A. | Closest commercial match. Built on measured sensory data from trained tasters, which we do not have. |
| [dishq](https://analyticsindiamag.com/food-tech-startup-dishq-raises-400000-in-pre-seed-funding/) | Bengaluru AI startup with a "food brain" that predicts an individual's food preferences and broader industry trends. Clients include food delivery platforms and corporate cafeterias. | Person-level preference prediction, delivered as APIs. |
| [Vivanda FlavorPrint](https://technical.ly/startups/vivanda-flavorprint-personalization-tongue/) | Spun out of McCormick. A 20-question online survey builds a personal flavor profile, which is matched against the flavor profiles of foods. Source article is from 2015. | Very close to our short screener idea. |
| [FlavorWiki](https://thespoon.tech/?p=3783) | Uses analytics to measure consumer taste and dietary preferences. Maps individual consumers' flavor preferences and predicts broader reception of new taste profiles. | Same pairing of person profile and food profile. |
| [Foodpairing](https://venturebeat.com/ai/afs-raises-4-million-for-ai-to-profile-foods-and-beverages) | Builds a sensory map of which foods taste good together using ML and aroma-based data. | Food-to-food flavor similarity, not person-level liking. |
| [Plant Jammer](https://venturebeat.com/ai/afs-raises-4-million-for-ai-to-profile-foods-and-beverages) | Has its own recommendation system that takes personal preferences into account. | Recommendation side of the field. Little detail found. |
| [NotCo (Giuseppe)](https://www.foodnavigator.com/Article/2022/12/12/NotCo-raises-70m-to-offer-AI-platform-to-wider-industry-and-exponentially-accelerate-the-transformation-of-the-plant-based-industry/) | Chilean food-tech company whose AI models flavor compounds at the molecular level to formulate plant-based versions of meat and dairy. Now offers the platform to other companies. | Different problem: it designs recipes rather than predicting a person's liking. Shows industry uses flavor-compound data. |
| [Osmo](https://techstrong.ai/features/ais-nose-knows-odor/) | Google Research spinout whose AI predicts odor descriptions from a molecule's chemical structure alone. Focused on fragrance. | Different problem: odor from chemistry, not liking. |

## Research groups

Four groups have published ML work linking sensory or chemical data to taste, odor, or liking. All of them rely on measured data, not text alone.

| Group | What they did | Data used |
| --- | --- | --- |
| [UC Davis (Tagkopoulos, Innovation Institute for Food and Health)](https://foodandhealth.ucdavis.edu/ai-driven-prediction-of-consumer-liking-of-coffee-from-sensory-data/) | Predicted whether consumers would like black drip coffee from a few sensory measures. Perceived acidity, flavor intensity, and sweetness were the strongest predictors. Also found distinct preference segments. | 118 consumers, 27 coffee preparations |
| [KU Leuven (Nature Communications)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10966102) | Trained 10 ML models to predict beer flavor and consumer appreciation from chemical composition, then improved beers by adding compounds the models flagged. Gradient boosting performed best. | 250 Belgian beers, 200+ chemical properties each, trained tasting panel, 180,000 consumer reviews |
| [Monell Center, Osmo, and collaborators (Science)](https://academicnewsletter.sufe.edu.cn/info/255872) | Built a principal odor map with graph neural networks that predicts odor quality for new molecules. On 400 new odorants it matched the trained panel average better than the median panelist. Author affiliations include Michigan State University. | About 5,000 labeled molecules for training, trained panel for validation |
| [Emily Mayhew lab, MSU](https://www.canr.msu.edu/people/emily-mayhew) | Studies how food composition and structure shape sensory perception and builds models linking the two. Runs alongside the MSU Sensory Evaluation Center. | Sensory methods plus composition data |

## Wine-specific work

WineSensed (2023) already combines Vivino reviews with human flavor annotations, so it overlaps most with our wine module.

| Work | What it does | Data |
| --- | --- | --- |
| [WineSensed, "Learning to Taste" (NeurIPS 2023; DTU, Copenhagen, Caltech, Vivino)](https://proceedings.neurips.cc/paper_files/paper/2023/hash/170035f97007fdfa665880107b56f384-Abstract.html) | A multimodal wine dataset plus a method that embeds reviews and flavor annotations together. The shared embedding improves coarse flavor classification and matches human perception of flavor better than separate embeddings. | 897k label images, 824k Vivino reviews, 350k+ vintages, flavor rankings from 256 tasting participants |
| [BERT, CNN, and BiLSTM on wine reviews (Cambridge)](https://www.cambridge.org/core/product/05625249B1B233E5F631AE2DED6F1084) | Classifies wines into rating classes from review text. BERT reached about 89% accuracy on two classes (90 to 100 vs 80 to 89). | Wine Spectator reviews |
| [Of Wines and Reviews (UCL, 2018)](https://discovery.ucl.ac.uk/cgi/export/eprint/10054622/Simple/discovery-eprint-10054622.txt) | Models Vivino users: a regression for wine ratings, a classifier for review preferences, and a recommender built on rating and review history. | Vivino ratings and reviews |
| [soMLier (University of Cape Town thesis)](https://open.uct.ac.za/items/432f7476-04c2-41bf-9ca7-fe7c248b23cc) | A hybrid wine recommender: collaborative filtering for recommendations, matrix factorization for predicted ratings, content-based methods to explain suggestions. | Vivino ratings and reviews |
| [soMLier Vivino rating dataset](https://data.mendeley.com/datasets/dtbm7n6npz/1) | Public dataset for building and comparing recommenders. Pre-split into train, validation, and test sets. | 278,765 ratings from 92,514 users on 1,640 wines |

## Food recommender literature

Food recommendation is an established field with several review papers, so "predict liking from food features and history" is not new on its own.

- [A systematic review on food recommender systems](https://research.tue.nl/en/publications/a-systematic-review-on-food-recommender-systems/) (Expert Systems with Applications, 2024) found the field very diverse, with most systems built on content-based filtering and ML and giving non-personalised recommendations.
- [A survey of food recommenders](https://deepai.org/publication/a-survey-of-food-recommenders) covers recommendation goals, the datasets and signals used to train models, and technical approaches.
- [Systematic review of nutritional recommendation systems](https://deustoteka.deusto.es/items/737ffff1-a445-4455-820b-ef2972013512) (2021) found most work focuses on the recommender itself, usually collaborative filtering, and describes the data and sample poorly.
- [Topic-modelling approach to personalized food recommendation (UCD thesis)](https://researchrepository.ucd.ie/entities/publication/d25900b4-055b-4659-8f11-e6d806b1a719) addresses cold start and tested it in a 48-participant user study against a content-based baseline.

## Takeaways for our project

A generic "flavor profile plus taste history" model is already built commercially and published academically, so our claim has to be narrower.

- **Biggest overlap:** WineSensed pairs Vivino reviews with human flavor annotations. Read it first and state how our wine module differs.
- **Data is partly solved:** the public Vivino rating dataset gives per-person ratings, but no measured sensory profiles.
- **Possible gaps to test:** whether tasting-note text can stand in for measured sensory data, and whether a wine-trained model transfers to food. I found no paper doing the second directly, but the search was not exhaustive.
- **Next step:** check WineSensed and the UCL Vivino paper for exactly what they predict, then write a one-page revision for Linda.

## Sources

Taken from web search results on 2026-10-12; page text was not opened in full, so check each link before citing it.

- [Gastrograph AI Series A (AgFunder News)](https://agfundernews.com/gastrograph-ai-closes-4m-series-a-to-predict-consumer-flavor-preferences.html)
- [AFS raises $4M (VentureBeat)](https://venturebeat.com/ai/afs-raises-4-million-for-ai-to-profile-foods-and-beverages)
- [dishq pre-seed round (Analytics India Magazine)](https://analyticsindiamag.com/food-tech-startup-dishq-raises-400000-in-pre-seed-funding/)
- [Five AI and flavor startups (The Spoon)](https://thespoon.tech/?p=3783)
- [Vivanda FlavorPrint (Technical.ly)](https://technical.ly/startups/vivanda-flavorprint-personalization-tongue/)
- [NotCo raises $70m (FoodNavigator)](https://www.foodnavigator.com/Article/2022/12/12/NotCo-raises-70m-to-offer-AI-platform-to-wider-industry-and-exponentially-accelerate-the-transformation-of-the-plant-based-industry/)
- [Osmo odor AI (Techstrong)](https://techstrong.ai/features/ais-nose-knows-odor/)
- [A principal odor map, Science 2023](https://academicnewsletter.sufe.edu.cn/info/255872)
- [UC Davis coffee liking prediction](https://foodandhealth.ucdavis.edu/ai-driven-prediction-of-consumer-liking-of-coffee-from-sensory-data/)
- [Predicting and improving beer flavor (Nature Communications)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10966102)
- [Emily Mayhew, MSU](https://www.canr.msu.edu/people/emily-mayhew)
- [Learning to Taste: WineSensed (NeurIPS 2023)](https://proceedings.neurips.cc/paper_files/paper/2023/hash/170035f97007fdfa665880107b56f384-Abstract.html)
- [Neural networks for wine reviews (Cambridge)](https://www.cambridge.org/core/product/05625249B1B233E5F631AE2DED6F1084)
- [Of Wines and Reviews: Vivino (UCL)](https://discovery.ucl.ac.uk/cgi/export/eprint/10054622/Simple/discovery-eprint-10054622.txt)
- [soMLier thesis (UCT)](https://open.uct.ac.za/items/432f7476-04c2-41bf-9ca7-fe7c248b23cc)
- [soMLier Vivino rating dataset (Mendeley)](https://data.mendeley.com/datasets/dtbm7n6npz/1)
- [A systematic review on food recommender systems](https://research.tue.nl/en/publications/a-systematic-review-on-food-recommender-systems/)
- [A survey of food recommenders](https://deepai.org/publication/a-survey-of-food-recommenders)
- [Systematic review of nutritional recommendation systems](https://deustoteka.deusto.es/items/737ffff1-a445-4455-820b-ef2972013512)
- [Topic-modelling food recommendation (UCD thesis)](https://researchrepository.ucd.ie/entities/publication/d25900b4-055b-4659-8f11-e6d806b1a719)
