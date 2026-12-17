# 0365 — The lab predicts a liking score as a sum of named, measured reasons

- **Status:** Proposed 2026-11-11. Decided by the session under the founder's delegation of 2026-11-11 (his answer to the question of how to pursue the scientific "because": *"I leave it to you build the most professional research setup that will take as many time as will need but it will be a great base to converge into different routes/paths if we want, don't forget that our end goal is: Predicting if person will rather to eat the food with its will with delight meaning it will give a scoring of likeliness of how much they'll like"*).
- **Date:** 2026-11-11
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** flavor lab, liking score, mechanism, named reasons, response curve, personal slope, composition, perception, biology, taste genetics, scale use, follows the crowd, new item, designed tasting, question bank, explanation
- **Links:** ADR 0363 (reopens the lab; the liking study). ADR 0364 (the lab's order of work; this record adds to its tasting). ADR 0181 (the guest domain is unbuilt). ADR 0263 (lab rulings; truth labels on every sensory value). OD-263 (the four founder answers the tasting waits on).

## Context

The founder set the lab's direction on 2026-11-11: a prediction should not be explained generically ("guests like you liked it") but scientifically ("this guest likes this because it has this amount of this, and this guest responds to it"), and the end product is a score of how much a guest will like an item before tasting it.

The liking study to that point pointed the other way. Item properties, used as anonymous statistical components, added +0.022 to +0.033 on top of ratings, and the published evidence the study collected (`research/flavor-lab/liking-study/evidence/F1-person-biology.md`, `F4-product-intrinsic.md`) says genes predict what a person perceives far better than what they like: bitter-taster status has no pooled effect on liking bitter vegetables (SMD 0.04), and only 26% of gene-to-liking links replicated.

A first test of the scientific form was run the same day on the four public datasets that carry measured properties for every item (`likinglab/mechanism.py`, FINDINGS §13), followed by an adversarial review (`evidence/A3-adversary-mechanism.md`).

## Options considered

1. **Biology as the base: predict from a guest's genes or taste sensitivity.** Rejected as the base. A restaurant cannot observe genotype; the published effect of sensitivity on liking is small or nil; no public dataset holds a guest's biology, their tasted scores and the items' composition together. Kept as an optional research arm (route D).
2. **An explanation layer on the existing predictor.** Rejected. The reason shown would not be what drives the pick, so it could be wrong while sounding scientific.
3. **Anonymous components, as the study used.** Rejected as the base. They predict no better than named properties on any of the four datasets, and they cannot be read as reasons.
4. **Literature first, model later.** Not needed: the evidence map already exists in the study's `evidence/` folder and was reused.
5. **A named, additive response model: crowd + the guest's level + how far the guest follows the crowd + the guest's slope on each named, measured property** — chosen.

## Decision

1. **The lab's base model is additive and named.** A predicted score is the item's crowd score, plus the guest's general level, plus how strongly the guest follows the crowd's ordering, plus, for each named measured property, the guest's slope times the item's amount. The terms sum to the prediction exactly. The design is `research/flavor-lab/next/MECHANISM-RESEARCH-DESIGN.md`.
2. **The measured thing on the guest's side is the response curve, not the biology.** A guest's slopes come from their own scores first, then from answers to questions shown to predict a slope, then from coarse proxies. Biology is a research arm, opened only by a founder decision.
3. **A guest's slope is only called a trait when it repeats.** The test is the one in `likinglab/mechanism.py`: the slope must repeat between two disjoint halves of the items, after removing how strongly the guest follows the crowd, and must beat both shuffled scores and 400 meaningless random properties, with the bar divided by the number of properties tested. Scores are centred within serving session where sessions exist. Scale use alone passes a naive version of this test (a toy set with one shared taste gave r = 0.64); the naive version is not to be used.
4. **A property is only named as a reason where the items let it be told apart.** Where two properties move together across the items (cocoa and milk flavour across six chocolates, r = −0.99), the reason is stated for the pair, not for one of them.
5. **Every prediction carries a range**, set by how much the same guest's score for the same item moves between tastings.
6. **The tasting in ADR 0364 gains three additions**, with no second tasting: the four drinks are chosen so two properties vary independently; their measured properties are recorded beforehand; one question is asked per property. `TASTING-PROTOCOL.md` §12 holds them.
7. **Routes from this base** are listed in the design, each with what it needs and what blocks it: item sheets for a real list, a question bank, designed tastings, the biology arm, new-item scoring, food.
8. **Nothing here builds product.** No guest table, no migration, no shipped feature. ADR 0181 still holds.

## Consequences

- The lab can state a reason with each prediction at no cost in accuracy on the data tested. It cannot yet show that the reasons improve the ranking: over the crowd favourite the named model added nothing on cocktails, +0.016 on coffee, and about +0.03 on apples and chocolates. Those three beat shuffled scores on the same items, but their ranges include zero once the choice of items is counted as a draw.
- On the guest's side one named trait passed the test: the response to acidity in apples. Coffee strength, cocktail sweetness and the rest did not, and six chocolates cannot be tested.
- The strongest result for a product is on the item's side: an unrated cocktail is ranked from its recipe at 0.706, against 0.712 once the crowd has tasted it. That is one dataset.
- The public data with measured properties is exhausted (apples, chocolates, juice cocktails, brews of one coffee; 60 to 222 guests). Further evidence needs the lab's own tasting, which waits on OD-263.
- The item record needs measured composition for a real list. That is the kit pilot and the data requests of ADR 0364, unchanged.
- Retire-to-write: `MECHANISM-RESEARCH-DESIGN.md` is new and retires nothing. It is the design document this decision adopts, in the lab's `next/` folder beside the three ADR 0364 created.

## Review trail

- 2026-11-11: first run of `mechanism.py` reported repeatable slopes on eleven of seventeen named properties. The session found the test also fired on guests who differ only in how wide a scale they use, rewrote it, and added tests that plant each case (`tests/test_mechanism.py`). Five properties survived that rewrite.
- 2026-11-11: adversarial review, `research/flavor-lab/liking-study/evidence/A3-adversary-mechanism.md`. It broke four of the five: coffee strength was largely each guest's good or bad serving week; apple sweet and acid, and cocktail sweet and thick, were one trait each; the random-property floor of 40 draws was too noisy to gate on; six chocolates were untestable, not negative; "named beats components" was only a difference in the number of dimensions; the worked explanations' parts changed sign when one item was left out. Fixes made: co-moving properties merged, week centring, 400 random properties with a divided bar, untestable sets reported as such, equal dimensions in the comparison, explanations labelled as illustrations. One trait survives. Not fixed: the shuffled floor for known items uses fewer repeats than the result it is compared with (this counts against the claim, not for it); intervals cover guests but not which items were in each study.
- 2026-11-13: the two unfixed items were closed. The shuffled floor for known items now uses the same 20 repeats as the result (40 shuffles): its highest value fell to +0.010 (apples), +0.007 (chocolates), +0.004 (coffee), so those lifts are above it; the earlier "not above shuffled" was an artefact of one repeat per shuffle. A leave-one-item-out spread was added to the guests' spread: apples −0.029 to +0.088, chocolates −0.040 to +0.087, coffee −0.015 to +0.047. The trait result is unchanged (one of eleven). The sentence in the entry above that begins "Not fixed" describes the state on 2026-11-11.
- Not done: no founder lock; no repeat on a drinks list; no independent rerun from raw data.
