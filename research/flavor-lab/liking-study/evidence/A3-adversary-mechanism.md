# A3 — adversarial review of `likinglab/mechanism.py` (2026-11-11)
Scope: try to break the four claims built on `mechanism.py`, `results/mechanism.v1.json` and
`tests/test_mechanism.py`. No source file was edited. Every number below came from the probe script
`/private/tmp/claude-501/-Users-aldemirkonuk-Projects-restaurant-ai-automation--claude-worktrees-flavor-lab-prediction-coverage-4197c8/62228003-c03b-4881-a575-d881770697db/scratchpad/probes.py`
(scratch, not committed; `python3.11 -I probes.py <probe>` from this directory) or from short one-off runs noted inline.
No dataset has a missing score (apple, chocolate, cocktail, coffee27 all `missing 0`), so `C.impute` plays no part in any result.

## Claim 1 — "trait": repeatable personal slopes on named properties

**Verdict: broken as worded. Two of the five positives survive, and each is a smaller claim than the one written.**

1. **Coffee "strength" is mostly a serving-week effect.** Each brew was served in exactly one week, the same week for
   every judge (`weeks per brew {1: 27}`; one week pattern shared by all 118 judges). Strength correlates with week
   membership (+0.23 with week 1, −0.21 with week 3). Each judge has a day-level offset per week (SD 0.50 points,
   against a single-score SD of 1.74). Both halves of a split draw items from every week, so this offset shows up as a
   repeatable "slope". Treating "served in week 1 vs week 3" as a property gives half-to-half r = **0.286**. Removing each
   judge's week offset, and taking the week out of the property, drops strength from **0.313 to 0.130**. Temperature
   moves from 0.079 to 0.109 and extraction stays at 0.002. Against week-corrected random directions (200 of them)
   the remaining 0.13 sits right at q99 = 0.129. A small strength trait may exist, but at less than half the published size.
   Serving position is not the cause: judge position slopes have SD 0.14, and removing them leaves strength at 0.317.
2. **Apple "acid" and "sweet" are one trait, not two.** Across guests, the residual sweet and acid slopes correlate at
   −0.935. Fit them jointly, each with the other held fixed, and neither repeats (sweet −0.12, acid +0.15). The same holds
   for **cocktail "sweet" and "thick"**: the slopes correlate at +0.935, and the joint split-half r values are −0.03 and
   +0.01. For apple crisp and juicy the slopes correlate at +0.82, and the joint r values are 0.02 and 0.03. With 12 or 16
   items, these named properties span one or two axes, not four or five. The most you can say: "one sugar-acid axis
   (apple) and one sweet/thick axis (cocktail)".
3. **"Nothing in chocolate" is not a finding, because the test cannot run on it.** With 6 items, each half holds 3 items.
   After removing the mean and the crowd ordering, one direction is left. Every projected property, and every random
   direction, is the same vector (|cosine| = 1.000 in each of 3 sampled halves). The test cannot tell properties apart and
   cannot pass. Record it as "not testable with 6 items", not as a negative.
4. **The random-direction benchmark is too noisy to be a gate.** The q95 of 40 random draws on apple ranged from **0.052
   to 0.338** across 500 resamples of 40 from 400 directions. The published runs give 0.133 (named) and 0.258 (every
   property) on the same data. With 400 directions and 300 splits, the shares of random directions at or above each
   named property are: apple acid 0.000, sweet 0.007, **crisp 0.107, juicy 0.083**; cocktail sweet 0.013, thick 0.007,
   **bitter 0.065**; recipe mango 0.025, lemon 0.045; coffee strength 0.000. Crisp, juicy and bitter are published as
   `more_than_a_random_direction: true`, and all three fail the stable benchmark. The fewer splits used for random
   directions (60 rather than 300) matter much less than drawing only 40 directions.
5. **Multiplicity.** 17 named tests at a 5% bar would produce about 0.85 false positives by chance. At a Bonferroni
   bar of 0.05/17 ≈ 0.003, only apple acid (0.000) and coffee strength (0.000, but see point 1) pass. Apple sweet,
   cocktail sweet and cocktail thick each sit at 0.007–0.013. The 80 "every property" tests are mostly redundant, because
   apple's 43 sensory columns span at most 11 dimensions across 12 items. "13 of 43 beat random" counts the same few
   axes many times over.
6. **The shuffled floor is fair, but it answers a weak question.** I pooled 100 permutations at 100 splits each and
   compared against a null that **keeps each guest's follow and scale use** while shuffling only the residual. The two
   agree: apple q95 0.126 vs 0.139; coffee 0.112 vs 0.103; cocktail 0.124 vs 0.128. Scale use does not leak, and the
   existing test is right on that point. But "beats the shuffle" only means guests differ along *some* direction this
   property overlaps. That holds for 27 of 43 apple properties. The random-direction comparison is the question that matters.
7. **A planted artifact that does pass: guests who bend the scale.** I built a toy with 60 guests × 12 items, no
   personal slopes, and each guest scoring `taste + c_p·taste²` (c_p SD 0.25). A property equal to the crowd taste squared
   came out `repeatable` and `> random` in 4 of 5 seeds (r 0.17–0.26). A hard ceiling (clipping at 0/99) did not
   produce the artifact (r −0.16 to 0.03). On the real data, also removing each guest's response to the squared crowd
   ordering changes little: apple acid 0.45 → 0.40, sweet 0.29 → 0.27; cocktail sweet 0.17 → 0.13, thick 0.19 → 0.16;
   coffee 0.31 → 0.30. So the mechanism is real, but it does not drive these results.
8. **Checked and found harmless.** The leave-one-out crowd mean vs the all-guest `cb` at mechanism.py:83 vs :94 is a 1/nP
   effect. Ties on integer scales affect only noise. Heteroscedastic guests do not change the expected correlation.
   Imputation does nothing, since no score is missing.

**Smallest fix.** Remove judge × session offsets before `_split_r` wherever the data records sessions (coffee27:
`Week`). Make the random-direction benchmark the gate, with ≥400 directions at the same split count, and report
the share at or above as a p-value. Fit correlated named properties jointly, or merge any pair with |r| > 0.7 into
one axis. Return "untestable" when nI//2 − 2 < 2. Add tests for a 6-item set and for a session-blocked toy.

## Claim 2 — "known": named slopes give a small lift on items the crowd has rated

**Verdict: holds with caveat. I found no leak. Apple's lift is not established.**
- Leakage: `learning_curve` (protocols.py:90–122) builds `b`, `Sigma` and `content_params` from training guests only.
  The test guest contributes only the q revealed cells (`Dte[:, S]`), and `X` holds properties only. Clean. One side
  effect: `blend_alpha` draws from the same `rng`, so the set of target items depends on which designs are passed. That
  makes it hard to compare a real run and a null run seed for seed, but it is not a leak.
- The null is not comparable, and it is unfair *against* the claim. The observed gain averages 20 reps over all q, while
  each null draw is 1 rep at q = 8. Single-rep draws of the apple observed lift have mean 0.032 and SD 0.024. 25% of
  them exceed the null max of 0.044. Apple's published gain is 0.0273: below its own shuffled max (0.0444), at its q975
  (0.0282), with a person-bootstrap CI of [−0.0025, 0.058] that includes 0. Chocolate (0.030 vs max 0.029) and coffee
  (0.016 vs max 0.014) clear their floors. Cocktail is ≤ 0.
- **Fix:** run the null with the same reps and q as the observed value. Report apple as "not distinguishable from zero".

## Claim 3 — "new item": a cocktail can be ranked from its recipe nearly as well as from the crowd's tasting

**Verdict: holds for cocktails with an item-level caveat. "Named beats components" is broken.**
- `feat_mean` never sees the held-out item's liking. `b_A` comes from the known columns only (protocols.py:146), and
  RidgeCV is fit on the known items only. Standardising the properties over every item, held-out ones included
  (mechanism.py:52, core.py:96), uses properties only, and that is legitimate. `others_mean` is labelled as a reference,
  which is correct.
- Named (0.706) beats components (0.545) only because of the number of dimensions. The recipe is a 4-juice mixture
  with a constant total (row sums 3.9), so 3 named juices span the whole recipe, while k = 2 components drop a
  dimension. With 3 components the score is **0.704**, the same as named.
- The person-bootstrap CI ignores which 16 cocktails happened to be in the study. Leave-one-cocktail-out Spearman of
  predicted vs actual crowd mean is 0.92, with a bootstrap-over-cocktails 95% interval of [0.66, 1.00]. Coffee (0.51 vs
  0.53) and chocolate (0.53; crowd 0.49) do not support the general form of this claim.
- **Fix:** compare against k = number of named properties. Add an item-bootstrap interval. Scope the sentence to cocktails.

## Claim 4 — "explain": contributions sum to the prediction

**Verdict: the sum holds trivially. The decomposition is not honest as "reasons".**
- `predicted = sum(parts)` by definition (mechanism.py:194), so `test_explanation_adds_up` checks arithmetic only. The
  algebra does equal the content-model conditional, so it is the model that `known` scores.
- `explain` does not remove follow-the-crowd. In a toy where guests differ **only** in scale use, the explained slope on
  the crowd-liked property correlates **0.855** with the guest's scale factor. In real apple, the explained crisp slope
  correlates **0.717** with the guest's follow. So "your slope on crisp" is mostly "you use a wide scale".
- Correlated properties make the parts unstable. In the published example, crisp contributes +1.15 and juicy −3.15
  (properties r = 0.89). For that guest (43), re-learning with one of the 12 items left out swings the slopes: sweet
  −1.23..+1.39, crisp −2.19..+4.08. Both change sign.
- **Fix:** take follow out first (as `trait` does), use only properties that passed the trait test, and show the
  leave-one-item-out range beside each part.

## Claims I would refuse to state at all (60–222 guests, 6–27 items)
- "Chocolate guests have no personal slope on cocoa or crunch". The test cannot run on 6 items.
- "Apple guests have separate acid and sweet traits" and "cocktail guests have separate sweet and thick traits". Each is one axis.
- "Coffee drinkers have a strength trait of r 0.31 / reliability 0.48". Most of it is the serving week.
- Any count of "every property" positives, and any per-property `more_than_a_random_direction` flag from 40 draws.
- Any per-property contribution in `explain` presented as the guest's reason.
- "Named properties beat anonymous components on new cocktails".

## What I did not check
- Whether the AXES were chosen before the earlier modules' results were seen. They are untracked files with no history (`git status`).
- Session or day structure in apple, chocolate and cocktail. Their processed files carry no session column, so the week confound may exist there unseen.
- `trait_every_property` re-run with a stable benchmark; only the named set was re-benchmarked.
- The `share_of_guests_below_zero` normal-model numbers, `edge.py`, and the edits to `protocols.py`/`check_findings.py` beyond `cold_items` and `learning_curve`.
- Full test suite run. I ran no pytest.
