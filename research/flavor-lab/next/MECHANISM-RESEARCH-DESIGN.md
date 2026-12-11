# Research design: a liking score with named reasons

Written 2026-11-11 under ADR 0365. Status: a design, with a first test on public data
(`../liking-study/FINDINGS.md` §13). Nothing here has been run on a house's own list.

## 1. The aim

**Predict, before a guest tastes an item, the score they will give it, and state the prediction as a sum of
measured reasons.** Each reason pairs a measured property of the item with a measured response of that
guest: "this wine has 6 g/L of acid, which is high for the list; your liking rises with acidity by this
much; that adds this much to your score."

Two things follow from putting it that way:

- A reason must be a real quantity on both sides. The item's property is measured (a lab value, a recipe
  amount, a trained panel's rating). The guest's response is measured (from their own scores, or an answer
  shown to predict those scores). Neither is a description written after the fact.
- The score comes with a range. The same guest scoring the same item twice does not give the same number
  (the study found 42 to 69% of what is left after person and item changes between tastings), so no method
  can be exact. The prediction says how sure it is.

## 2. The chain being modelled

| Link | What it is | How well science can predict it | Where the study's evidence is |
|---|---|---|---|
| 1. Composition to perception | Sugar, acid, bitter compounds, tannin, alcohol, fat, aroma compounds become perceived sweetness, sourness, bitterness, body, aroma | Well. This is lawful and largely shared between people. Genes explain perception well (29% of bitterness of one test compound; over 96% for one odorant) | `evidence/F1-person-biology.md`, `F4-product-intrinsic.md` |
| 2. Perception to average liking | What the crowd makes of that profile | Moderately. Composition models reach 40 to 70% of the differences between products' average scores | `F4`; this study: a cocktail's recipe ranks it at 0.706 against 0.712 once the crowd has tasted it |
| 3. Perception to this guest's liking | How this guest's liking moves with each perceived property | Weakly from biology (the pooled effect of bitter-taster status on liking bitter vegetables is nil; only 26% of gene-to-liking links replicated). Better from the guest's own behaviour | `F1`; this study §13 |
| 4. Context | Hunger, order of serving, label, price, company | Small but real (serving order explained a few percent of leftover differences) | `F5-extrinsic-and-context.md` |

The consequence for the design: **the guest's biology is not the measured thing. The guest's response
curve is.** A response curve is the downstream result of biology, exposure and habit together, and it is
what predicts. Biology enters as an optional research arm (§7, route D), not as the base.

## 3. The model

For guest *g* and item *i*:

    score(g, i) = crowd(i)  +  level(g)  +  follow(g) x crowd pattern(i)  +  sum over properties k of  slope(g, k) x amount(i, k)  +  context  ±  range

- **crowd(i)**: the item's average score. For an item nobody has rated, predicted from its properties (link 2).
- **level(g)**: this guest scores everything a bit higher or lower.
- **follow(g)**: how strongly this guest's ordering follows the crowd's. 1 is typical; near 0 means the
  crowd says nothing about them; below 0 means they rank the other way. This is where the coffee edge
  lives (FINDINGS §12).
- **slope(g, k)**: this guest's response to named property *k*, beyond the crowd's.
- Every term is a number with a name, and the terms add up to the prediction exactly.

Slopes are estimated with shrinkage: a guest with little history gets the crowd's slopes, and moves away
from them only as their own evidence accumulates. Sources of a guest's slopes, strongest first:

1. their own scores for items with known properties;
2. an answer to a question tied to one property ("lighter or bolder?"), once that question has been shown
   to predict the slope;
3. coarse proxies (age, habits). The study found these add almost nothing.

A guest's parts are not yet stable enough to show as reasons: in the first test a guest's slope could
change sign when one item was left out. The form is fixed; the evidence needed to fill it is §6.

Curved responses (liking that peaks inside the range, then falls) are allowed per property where the data
supports them. On the one dataset with enough items to test it (27 coffees) curvature added nothing.

## 4. What the first test on public data showed

Four public datasets carry measured properties for every item. Full numbers in FINDINGS §13.

- **Named reasons cost no accuracy.** A model built on a handful of named properties scores the same as
  one built on the same number of anonymous statistical components, on every dataset.
- **One named response passed as a personal trait: acidity in apples.** It repeats between two separate
  halves of the items after scale use is removed, and beats 400 meaningless random properties at a bar
  divided by the number of tests. Coffee strength, cocktail sweetness and the rest did not pass. An
  adversarial review removed four results the first version reported.
- **They add little to the ranking so far.** Over the crowd favourite: nothing on cocktails, +0.016 on
  coffee, +0.03 on apples and chocolates. Those three are above what shuffled scores produce for the same
  items (0 of 40 shuffles reach them), but once the choice of items is treated as a draw too, every range
  includes zero. Few items per guest make a guest's slopes noisy.
- **An unrated item can be scored from its recipe.** Cocktails: 0.706 from the recipe against 0.712 from
  the crowd's tasting.
- **Properties in a product set usually move together.** Across six chocolates, cocoa and milk flavour
  correlate at −0.99. The data cannot say which one a guest responds to. Only designed sets, where
  properties are varied independently, can.

## 5. What the lab must hold: three records

**Item record** (per item on a list). Each value carries its truth label, as the lab's rules already require.

| Layer | Examples | Source, best first |
|---|---|---|
| Composition | alcohol %, residual sugar g/L, total acidity g/L, pH, bitterness units, tannin, fat, salt, protein | producer sheet or lab measurement; state-shop sheet; kit measurement |
| Perceived profile | sweetness, sourness, bitterness, body, aroma families, each 0 to 10 | trained panel; staff panel with repeats; predicted from composition (labelled as predicted) |
| Category | grape, style, method, origin | the list |

**Guest record.** Scores (item, score, date, blind or not); answers to property-tied questions; nothing
else. No names are needed for research files. A product version waits on the guest domain (ADR 0181).

**Tasting record.** Which items, in what order, blind or not, repeats. The protocol in
`TASTING-PROTOCOL.md` already records these.

## 6. What the next tasting must add

`TASTING-PROTOCOL.md` tests one question on one list. To serve this design it should also:

1. **Choose the four drinks so two properties vary independently** (for red wine: light/full crossed with
   low/high acidity), so a response to one is not confused with the other.
2. **Record the measured properties** of the four drinks before the tasting.
3. **Ask one question per property**, so each question can be tested as a measure of one slope.
4. **Keep the hidden repeat**: it gives the range a prediction can honestly claim.

These are additions to the protocol's item choice and question list, not a second tasting.

## 7. Routes that branch from this base

| Route | What it adds | Needs | Blocked on |
|---|---|---|---|
| A. Item sheets for a real list | Link 1 and 2 for the house's own drinks | measured or sourced composition | kit pilot (`KIT-PILOT-PLAN.md`), data requests (`DATA-REQUESTS.md`), attested-real list (OD-263) |
| B. Question bank | One short question per property, each tested against tasted scores | a tasting per category | OD-263 |
| C. Designed tastings | Separates properties that move together on a normal list | 4 to 8 drinks chosen as a grid | OD-263 |
| D. Biology arm | Whether a direct sensitivity test (bitter test strips, a sweet-preference test) predicts a guest's slope better than a question | consent, a small panel | founder decision; the published evidence says the gain is likely small |
| E. New-item scoring | A score for an item before anyone has rated it | routes A and enough rated items | A |
| F. Food | The same chain for dishes: macros, fat, salt, texture, cooking method | recipes with amounts, which the product already holds for costing | a house's recipes; no public dish dataset with tasted scores was found |

## 8. What would end a route

- A property's personal slope does not repeat between halves of the items (test in
  `likinglab/mechanism.py`: scale use and serving session removed, 400 random properties as the floor), on
  a designed set with at least 12 items per guest: stop treating it as a guest trait.
- A question does not predict its slope better than shuffled data: drop the question.
- Named properties score worse than anonymous components by more than the range of chance: the named set
  is missing something; find it before using the names as reasons.
- A direct sensitivity test does not beat the matching question: close route D.

## 9. Not established

- Nothing above has been tested on wine, beer, spirits or a dish. The public data with measured
  properties is apples, chocolates, juice cocktails and brews of one coffee.
- The datasets are small (60 to 222 guests, 6 to 27 items). Several results sit near the edge of chance.
- "The guest's slope" is a statistical response. It is not shown to be caused by the property rather than
  by something that moves with it, except where the items were designed (the 27 coffees, the cocktail
  recipes).
- No public dataset holds a guest's biology, their tasted scores and the items' composition together.
