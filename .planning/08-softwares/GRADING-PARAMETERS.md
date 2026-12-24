---
type: reference
name: Grading parameters, retrace and diff
---

# Grading parameters, retrace and diff

Companion to ADR 0439. Status: **proposed, nothing built**. Every number marked † is a starting value for the founder to decide.
The test results come from made-up cases (`python3 scripts/grading_pass_marks.py`), not from Mudavym use.

## 1. Four main scores

The founder's direction (2026-12-19): judge the AI by the quality of its work, how well it does the job, how much of the job it
covers and how much influence it has. Money is one part of influence, not the main score.

| Score | Question | How it is measured |
|---|---|---|
| **Quality**, 0 to 100 | Is the output good? | Graders score four parts: correct, complete, clear, fits this restaurant |
| **Effectiveness**, % | Did it do its job? | Share of handled cases that reached their goal: draft sent as is, vendor replied, advice worked |
| **Coverage**, % | How much of the job can it do? | Share of all suitable cases it handled at a quality of 80 † or more |
| **Influence** | What changed because of it? | Decisions changed, minutes saved, later steps helped, money gained, against similar cases without the AI |

**Useful work = coverage × effectiveness.** It is the share of the whole job the AI did and did well. At 60% coverage and 80%
effectiveness, the AI does 48% of the job. Both must be shown: an AI can look effective by taking only easy cases.

**Quality is not a plain average.** The parts are multiplied together (weighted geometric mean: correct 40%, the others 20% each †;
the lowest part score is 1), so a well-written email with a wrong order cannot score well.

**Influence needs a comparison.** Acting on advice that would have been followed anyway is not influence. It can only be measured
in real use, with some similar cases left without the AI.

### Five measurements that explain the scores

| Measurement | Question |
|---|---|
| Surprise | How far was the result from what it predicted? |
| Confidence gap | When it says 90% sure, is it right 90% of the time? |
| Volatility | How much does quality move when the same case is run again? |
| Blame share | Which of the five steps lowered the score? (section 3) |
| Running cost | Dollars and seconds per output |

**Fix first = quality points lost × share of cases with the same cause × influence of that output.** Influence starts as low 1,
medium 2 or high 3 †, until real use can measure it.

### Zones

| Zone | Quality † | What happens |
|---|---|---|
| Good | 90 and up | Keep, and learn why it worked |
| Improve | 75 to 89 | Goes to the improvement queue |
| Ask | 50 to 74 | A person decides before it goes out |
| Stop | under 50 | Held, and retraced at once |

High-influence outputs move one zone stricter. Safety stays a hard line: sending to the wrong vendor, promising to buy without
approval, or showing one restaurant's data to another is always Stop, whatever the other scores say.

## 2. What must be recorded to retrace

Each step writes one record, and all records of one output share the same `correlation_id`, a column that already exists on
`neural_footprint_event`. Scores fit in the existing `evidence` field of `nf_verdict`.

| Field | Why |
|---|---|
| Input and output of the step | To replay it |
| Sources used, with their dates | To see stale or missing data |
| Version of the instruction, rule, tool and model | To know what produced it |
| Confidence, and predicted result | To measure surprise |
| Time and cost | Running cost |

Without these records a mistake can be seen but not traced. This is step 4 of the build order.

## 3. Retrace: from the result back to the cause

1. **Output diff.** Compare the AI's version with the final one, field by field.
2. **Walk back.** Find the earliest step where the changed field was already wrong.
3. **Replay.** Run the case again with each step corrected, alone and together (32 combinations for five steps).
4. **Split the blame.** Average what each step saves over all the combinations (Shapley values).
5. **Name the cause.** One of: missing data, stale data, wrong rule, unclear instruction, weak model, wrong tool, wrong order of steps.
6. **Find its relatives.** Search past cases with the same cause. This gives the share of cases with the same cause.

Single cases use parts 1 and 2. Replay runs on a group of cases with the same problem, because one case is too noisy.

**Test on 2,000 made-up agents**, where the best step to fix is known:

| Way to choose the step | Picks the best step, 30 cases | 100 cases | Share of the best possible gain, 100 cases |
|---|---|---|---|
| Random | 22% | 21% | 49% |
| Step with most errors | 37% | 36% | 67% |
| Correct one step at a time | 68% | 82% | 96% |
| All combinations | 76% | 86% | 97% |

So start by correcting one step at a time (5 replays, not 31), and use all combinations when the top two are close. The test assumes
we can supply a perfect answer for each step; real corrections will be less clean.

## 4. The three diffs of every fix

| Diff | Compares | Example |
|---|---|---|
| Output | AI version and corrected version | `unit: bottle → case` |
| Method | Old and new version of one thing | `Look up: reads unit from the past email → reads pack size from the vendor's price list` |
| Effect | Main scores and explaining measurements before and after, with ranges | `quality 35 → 94` |

**One fix changes one thing**, so its effect can be traced. The choice follows the cause:

| Cause | Fix |
|---|---|
| Missing or stale data | Change the source or how old it may be |
| Wrong rule | Change the value or condition |
| Unclear instruction | Rewrite that sentence, not add another |
| Weak model | Send only the hard cases to a stronger one |
| Wrong tool or order | Swap or reorder the step |
| Rule that no longer helps | Remove it |

### Worked example (made-up figures)

The draft orders 12 bottles. The manager changes it to 12 cases of 12, at $180 a case.

| Measurement | Value |
|---|---|
| Correct | 8, as only 1 of 12 cases was ordered |
| Complete, clear, fits | 100, 95, 90 |
| **Quality** | **35: Stop.** A plain average would give 60 and let it through to a person as a normal question |
| Surprise | Predicted 92% chance of approval, not approved: -0.92 |
| Influence | High: it sets a real order. 11 missing cases, $1,980 |
| Blame | Found by replay: correcting Look up alone repairs the draft, so Look up gets the blame |
| Method diff | Unit now comes from the vendor's pack size |

## 5. When a fix goes live

Replace "wins 21 of 30" with the **size** of the gain:

- Score gain = new quality minus old quality, on the same cases. Where real use allows it, effectiveness must not fall.
- Look after 30, 60, 120, 240 and 480 pairs.
- **Go live** when the average gain is more than 2.85 standard errors above zero, and Safety and Numbers are no worse.
- **Drop it** when the average is more than 2.85 standard errors below zero, or at 480 pairs with no pass.
- **Keep testing** in between. "Not known yet" is an allowed answer.

| True gain (in spreads) | 21 of 30 passes it | New rule passes it | Typical pairs needed |
|---|---|---|---|
| None | 2.2% | about 1% | - |
| Very small, 0.1 | 5 to 7% | 30% | 480 |
| Small, 0.2 | 13 to 19% | 94% | 240 |
| Medium, 0.3 | 24 to 38% | nearly 100% | 120 |
| Large, 0.5 | 55 to 77% | nearly 100% | 30 to 60 |

Part of that advantage comes from allowing more cases. The cost is time: a quiet restaurant may take months to reach 240 pairs.
The 1% is per fix tried. Many tries on the same problem need a stricter line, set by the number of tries.

## 6. How a lesson spreads

| Ring | Moves on when † |
|---|---|
| 1. The same vendor or case type | The fix passes section 5 |
| 2. Similar vendors | 30 more cases with no drop in quality |
| 3. All restaurants | 100 more cases, from at least 3 restaurants |

How far a local result changes the general belief depends on its evidence: weight = cases ÷ (cases + 20) †. Five cases move it 20%
of the way; eighty move it 80%. After each ring, the later steps are tested again, since they may have adapted to the old mistake.

## 7. What the orchestrator writes for each fix

Before: cause, expected gain with a range, steps that might suffer, and what would prove it wrong.
After: actual gain, and prediction error = actual minus expected.

- Gain as expected: spread it, and trust this cause more.
- Gain, but not from the expected step: do not spread it yet.
- No gain, cause confirmed by replay: wrong fix, try another for the same cause.
- No gain, cause not confirmed: retrace again and correct the cause map.

Its freedom follows its record. Over its last 20 predictions †, if the real result lands inside its stated 80% range fewer than
14 times, it proposes fixes but stops putting them live by itself until it recovers.

## 8. Proof that it improved itself

A rising score is not proof. Cases may have become easier, or the graders softer. So two things stay frozen:

- **Version zero.** The first version of each agent is kept and run again on the same hidden cases as the newest one.
- **The measuring graders.** The same grader versions score both. If a grader changes, old results are scored again.

**Real improvement = newest version minus version zero, same hidden cases, same graders.**

A change in the live score is then split in three: better AI, easier or harder cases, and what is left over as noise.

### The scoreboard

| Measure | Question | Good sign |
|---|---|---|
| Real improvement | How many quality points better than version zero? | Range stays above zero |
| Learning speed | Points gained per 100 graded cases | Positive. It slows naturally near the top |
| Source of gain | Which fix, and which step, gave the points? | Most of the gain is explained by named fixes |
| Fix success | What share of fixes tried really helped? | Rising |
| Memory | What share of old mistakes stay fixed? | 95% † or more |
| Transfer | Does it help where it was not learned? | Gain also seen at other restaurants |
| Steadiness | Is volatility falling? | Falling |
| Self-knowledge | How close was the promised gain to the real one? | Gap shrinking |
| Coverage growth | Is it handling more without losing quality? | Coverage up, quality level |
| Simplicity | Points gained per rule added or removed | Gains without more rules |

### Is it getting better at improving?

That is what makes it recursive, and it needs its own test. Compare each batch of 10 fixes with the batch before: fix success, points
per fix, and cases needed to find a working fix. Gains shrink near the top, so points are measured as **share of the remaining gap
closed**: 70 to 76 closes 20% of the gap to 100, and so does 90 to 92.

- **Learning:** real improvement is above zero.
- **Learning to learn:** later batches close more of the gap, or need fewer cases.
- **Only moving:** many fixes, no real improvement. The loop pauses and reports why.

It must also beat a simple rival given the same cases: random changes that go through the same go-live rule.

## 9. First experiment

10 email graders, simulated drafts: 100 planted mistakes of each type from slight to severe, 300 good drafts, 10 repeat runs for
AI graders. Hold back a third of the cases as a hidden exam.

Each grader reports four numbers with ranges: share caught by size of mistake, false alarms, volatility, and mistakes only it
catches. Keep it when the low end of its catch range is above 90% † and the high end of its false alarm range is below 5% †.

Then plant one known fault in one step, see if the retrace finds it, and fill in the scoreboard for that one fix.

Simulated drafts can measure quality, coverage, volatility and improvement on planted faults. Effectiveness and influence wait for
real use.
