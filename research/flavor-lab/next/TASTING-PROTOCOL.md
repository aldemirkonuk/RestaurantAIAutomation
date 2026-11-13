# Blind tasting protocol — does one question predict which drink a guest will like?

Written 2026-11-11 under ADR 0364. Status: a plan. Nothing here has been run. It cannot run until the
founder answers the four questions in OD-263 (which houses are real, which house and list, who tastes,
consent and alcohol limit).

## 1. The question

The liking study found one case where knowing something about a person beats recommending the crowd
favourite: four coffees tasted blind by 3,744 people, where a single question asked beforehand ("what kind
of coffee do you like?") lifted the score from 0.559 to about 0.68. No public dataset can test the same
thing on a wine, beer, spirits or cocktail list.

This tasting tests it on one drinks list in one house. It answers three things, in this order:

1. **Do tasters split over this list?** Do some reliably prefer one end and others the other end, or does
   nearly everyone rank the drinks the same way?
2. **Does a question asked before tasting predict which side a taster is on?**
3. **How much is that worth** over recommending the list's crowd favourite to everyone?

"Score" means: of all the pairs of drinks a taster scored differently, the share where the prediction put
the right one on top. 0.5 is a coin flip.

## 2. What is fixed before the first pour

These are decided now so the result cannot be shaped after seeing the data.

- **Primary result:** the lift in score from the stated-preference question over the crowd favourite,
  ranking all four drinks for tasters the method has not seen (5-fold, as in the study), with its 95%
  range from resampling tasters.
- **It counts as an effect** if that range lies above zero **and** the same analysis on shuffled scores
  (each taster's four scores scrambled, 100 times) stays below the lift found.
- **It counts as no effect** if the range lies below the smallest lift the tasting could detect (§6). The
  claim is then "any lift on this list is smaller than X", not "there is none".
- **One primary question** (§4, question 1). The other questions are secondary and reported as such.
- **No peeking rule:** the analysis is run once, when the planned number of tasters is reached. If it is
  run earlier for any reason, that is written down with the date and the number of tasters.
- **Everything is reported**, including a null.

## 3. The drinks

- **Four drinks from one list, all the same category** (for example four red wines by the glass).
- They are **chosen to span the difference guests are expected to split over**: two from one end and two
  from the other (for red wine: two light and fresh, two full and tannic). The coffee tasting was built
  the same way, and a list of four near-identical drinks would test nothing.
- All four must be drinks the house actually sells, so the result is about a real list.
- Who chooses them, and on what grounds, is written down before the tasting.
- **Pour size: about 30 ml each**, 120 ml in total, roughly one small glass of wine. This limit is a
  proposal. No rule in the repository sets one, and the law where the house is has not been checked
  (OD-263).

## 4. The questions, asked before the first pour

Answers are written and time-stamped before any drink is served. This matters: in the coffee data the
order of questions and tasting could only be inferred from the file.

1. **Primary.** "Before today, which of these best describes the [red wine] you like?" with four to six
   plain style words as options, plus "no preference" and "I don't usually drink it". For red wine:
   light and fruity; smooth and soft; rich and full; bold and tannic. The coffee version of this question
   carried about 95% of what six questions gave.
2. "Lighter or bolder?" as a two-way choice. The coffee version (light or dark roast) carried about 70%.
3. "How often do you drink [red wine]?" Five options from never to several times a week.
4. "Name a [red wine] you liked recently, if one comes to mind." Free text, optional. Exploratory only.

Not asked: age, gender, income, personality. The study found they add nothing once preference is known.

## 5. The tasting

- **Blind.** Identical glasses, three-digit codes, no bottle, label, price or description in view. The
  person pouring is not the person recording. In the study's wine set, what tasters expected from the
  label matched what they scored blind on only 57% of pairs.
- **Order randomised per taster**, balanced so each drink is served first, second, third and fourth
  equally often. From one tasting to the next, 42 to 69% of the differences in a person's scores change;
  part of that is serving order.
- **Score:** "How much do you like this?" on a 9-point scale from "dislike extremely" to "like
  extremely", the standard scale in the food studies used. One score per drink. Water and a plain
  cracker between drinks.
- **A hidden repeat for a quarter of tasters:** one of the four, chosen at random, is poured a second
  time as a fifth glass with a new code. It measures how much a taster's score for the same drink moves
  within a sitting, which sets the ceiling on any prediction. It adds 30 ml for those tasters.
- **Alongside, at no extra pour:** tasters are asked after the first sip of each drink and again after
  finishing the pour. This is the taster-sip check: on canned cocktails a first sip ranked the full can
  at 0.749.
- Session length: about 15 minutes per taster.

## 6. How many tasters

**Target: 250 tasters. 350 if the house can reach it. Below 180 the tasting is not worth running.**

The numbers come from a simulation, not a formula: random groups of that size were drawn from the
four-coffee tasting 80 times each and analysed exactly as §8 describes
(`liking-study/results/tasting_power.v1.json`).

| Tasters | Chance of showing an effect as large as coffee's | Smallest true lift it would show 4 times in 5 |
|---|---|---|
| 60 | 51% | 0.21 |
| 120 | 73% | 0.15 |
| 180 | 89% | 0.12 |
| 250 | 96% | 0.10 |
| 350 | 100% | 0.07 |
| 500 | 100% | 0.06 |

Two things make small tastings weak. The result of one small tasting moves a lot by chance. And the method
has fewer past tasters to learn from, so the lift it finds is itself smaller (+0.09 with 60 tasters,
+0.11 with 500).

This assumes the new list behaves like the coffee list: four items and a similar spread between tasters.
If tasters on the chosen list disagree less than coffee drinkers did, more are needed. An earlier estimate
in ADR 0364 (122 tasters for a lift of 0.10) came from a formula and was too low; this table replaces it.

## 7. What is written down

One row per taster per drink, in a file under `research/flavor-lab/`. No guest table is created
(ADR 0181 keeps the guest domain unbuilt).

| Field | Notes |
|---|---|
| Taster number | A number given on the day. No name, phone, email or loyalty id is recorded |
| Session and date | |
| Answers to questions 1 to 4 | With the time they were given |
| Drink code and serving position | The key from code to drink is kept sealed until all scores are in |
| First-sip score and full-pour score | 1 to 9 |
| Repeat flag | For the hidden second pour |
| Truth label | "tasted blind, this house, this date", as the lab's rules require of every value |

A consent sheet is kept separately and is not linked to the taster number.

## 8. Analysis

The study's code runs on this file with one added line (the scale of the new set):

- `structure.taste_structure`: do tasters split (question 1 of §1).
- `protocols.learning_curve` with the question block: the primary result and its range.
- `protocols.null_gain` / `null_questions`: the shuffled-score check.
- `protocols.variance_shares`: how much of the scores is the drink, the person, and the rest.
- The repeat pours: how much a score moves between two tastings of the same drink.

All secondary results are corrected for the number of tests, as in the study.

## 9. What each outcome means

| Outcome | What follows |
|---|---|
| Tasters split, and the question predicts the side | The question is asked on that list, verbally or on a card. The lab has a second case, on a drink. The next tasting tries a second category |
| Tasters split, but the question does not predict the side | A better question, or the guest's own earlier scores, is the only route. Worth one more attempt with different wording |
| Tasters do not split | The crowd favourite is the whole answer on this list. Personal prediction is not built for it |
| Too few tasters to tell | Reported as such, with the size of lift it could and could not rule out |

## 10. What this cannot show

- **One list, one house, one set of tasters.** It does not show that the question works on other lists.
- **Invited tasters are not ordinary guests.** The coffee result came from an enthusiast audience. If the
  tasters here are staff or regulars, the same caution applies.
- **A tasting is not a dinner.** Four small blind pours side by side are not one glass with food.
- **It measures liking, not ordering.** Whether a guest orders what they would like most is a separate
  question, and sales data cannot answer it either.

## 11. What the founder decides first (OD-263)

1. Which house ids are real (the preflight).
2. Which house, and which four drinks.
3. Who tastes, and over how many sessions.
4. Consent wording, the pour limit, and whether offering free pours needs any permission where the house is.

## 12. Additions for the named-reasons design (ADR 0365)

Added 2026-11-11. These change how the four drinks are chosen and which questions are asked. They add no
pour and no taster. The design they serve is `MECHANISM-RESEARCH-DESIGN.md`.

1. **The four drinks vary two properties independently.** One light and one full drink at lower acidity,
   one light and one full at higher acidity (for red wine). §3 asked for two from each end of one
   difference; with one difference, a taster's response to body cannot be told apart from their response
   to whatever else differs between the two ends.
2. **The drinks' measured properties are written down before the tasting**: alcohol, residual sugar, total
   acidity, and tannin or bitterness where a value exists, each with where the value came from.
3. **One question per property.** Question 2 of §4 ("lighter or bolder?") covers body. Add one for the
   second property ("sharper and fresher, or rounder and softer?"). Each is tested as a measure of one
   response, as a secondary result.
4. The primary result and the target of 250 tasters are unchanged.

