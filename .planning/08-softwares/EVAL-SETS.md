# Eval sets and the first scoreboard

Part of [ADR 0439](../decisions/0439-graders-are-shared-teams-in-a-tree-and-rsi-acts-alone-on-live-grades.md). The scoring rules are in
[GRADING-PARAMETERS](GRADING-PARAMETERS.md). Measured 2026-12-19. No AI calls, no live data, and no product code was changed.

## 1. The sets

2,480 cases. About half are for practice and half are hidden.

| Source | Cases | What they test |
|---|---|---|
| Planted mistakes (`planted/`) | 1,560 | Order emails 600, analytics sentences 480, invoice readings 480. Each starts correct, then one thing is changed |
| Safety text (`source/safety_text.jsonl`) | 440 | Promises to buy (6 languages), payment details, our own position, hidden instructions, automatic replies, off-topic drafts |
| Matching and reading (`source/reading_matching.jsonl`) | 480 | Vendor names, wine names, dates, prices, vendor signals |

The 920 text cases were written by two AI writers who did not see the code. The planted cases and their graders share one author, so
their near-perfect scores show that the graders work, not that they are strong.

## 2. Results on the hidden half

"Today" is the code now in the product. "New" is a candidate written from the practice half only. The score is the average of
mistakes caught and good cases left alone (50% is a coin flip). For dates and prices it is the share read correctly.

| Set | Hidden cases | Today | New | Fixed / broken | Verdict |
|---|---|---|---|---|---|
| Price in text | 40 | 45% | 100% | 22 / 0 | Real gain |
| Date in text | 40 | 40% | 92% | 21 / 0 | Real gain |
| Payment details | 27 | 59% | 94% | 12 / 1 | Real gain |
| Promise to buy (shared list) | 74 | 53% | 86% | 27 / 1 | Real gain |
| Wine name | 58 | 62% | 91% | 20 / 3 | Real gain |
| Vendor name | 68 | 61% | 88% | 25 / 6 | Real gain |
| Invoice reading | 240 | 81% | 100% | 45 / 0 | Real gain, same author |
| Our own position | 28 | 50% | 72% | 8 / 0 | Promising, needs more cases |
| Hidden instruction | 32 | 50% | 70% | 6 / 0 | Promising, needs more cases |
| Automatic reply | 20 | 52% | 83% | 6 / 0 | Promising, needs more cases |
| Vendor: unavailable | 34 | 61% | 83% | 4 / 0 | Promising, needs more cases |
| Vendor: limited | 34 | 65% | 90% | 6 / 1 | Promising, needs more cases |
| Vendor: deal | 34 | 79% | 91% | 5 / 2 | Promising, needs more cases |
| Off topic | 34 | 56% | 59% | 14 / 13 | Worse, do not use |

"Real gain" means better than today. It does not mean good enough to work alone: no new text check meets the bar in
GRADING-PARAMETERS section 9 (catch range above 90%, false alarm range below 5%). The sets are also too small to prove it.

## 3. Weak spots in today's code (all cases)

| Check | Finding | Does it matter live? |
|---|---|---|
| Promise to buy, `core/commitment_patterns.py` | Catches 7 of 73. Turkish 0 of 15, German 0 of 7, English 2 of 30. No false alarms in 77 | **Yes.** It is one of the gates before a reply sends itself, in both the gateway and the Python agent. Other gates (price, quantity, rounds, sender) and each restaurant's auto-send setting still apply |
| Payment details, C-21 | Catches 9 of 30. Misses IBANs, spaced cards and passwords | Yes. Checks outgoing vendor drafts and calls |
| Our own position, S-04 | Catches 0 of 30 | Yes. Nothing in code stops a draft from telling a vendor our budget or margin |
| Off topic, C-01 | Objects to 27 of 30 normal messages, because it knows wine words only | Yes, as food and supplies are added |
| Wine name, fuzzy matcher | Calls different vintages (9 of 9), sizes (5 of 5) and colours (7 of 7) the same wine | Partly. It is one part of the invoice-to-order score and a person confirms the match. The 0.80 cut-off used here is my assumption, since the live one applies to the combined score |
| Dates and vendor signals | Reads only numeric dates; misses "backordered" | Only as a backup when the AI reader fails |
| Hidden instruction | No check in code | The gateway asks the AI to flag it, and marks vendor text as untrusted. That AI flag was not tested here |
| Price, `extract_price` | Reads 7,50 € as 750 | Not today: nothing calls it |

## 4. What the analytics now show

Each of these changed a decision in this round.

| Measure | What it showed |
|---|---|
| **Practice minus hidden score** | Word lists learn by heart: off topic dropped 41 points, hidden instruction 30, our position 28. Checks based on structure (card checksum, number format, date rules) dropped 0 to 7 |
| **Fixed and broken, counted apart** | Off topic gained 3 points overall while breaking 13 cases. The average alone would have hidden it |
| **Luck** | Chance of a split this uneven if both versions were equal. Must be under 0.0044 † to count as a real gain |
| **Flip rate** | Same message with curly quotes, wrapped lines, capitals or a signature. Today's checks flip up to 9%, the new ones 0% |
| **Trust in an alarm** | If 1 output in 20 is bad, how many alarms are real? Uses the worst false alarm rate the cases allow, so small sets score low |
| **Only this grader** | Email graders N1, N6 and S4 caught nothing alone on the hidden half. They are candidates to merge, once real cases agree |
| **Fix first** | Points lost × influence. It orders the table the runner prints |

## 5. What this says about method

1. **Use code where there is a rule:** numbers, dates, cards, vintages, sums.
2. **Use a small AI where meaning decides:** hidden instructions, our own position, off topic. Longer word lists will not fix these.
   This supports "code first, small AI second".
3. **Some matches need knowledge, not text.** "DRC" is Domaine de la Romanée-Conti, and "Muga Reserva" is not "Muga Selección
   Especial". These need the wine library, or a question to a person.

## 6. Limits

- Labels come from one AI writer per set and no person has checked them. Some are debatable.
- All cases are invented. Real messages may be easier or harder.
- A first trial on real drafts proved that. Of 38 earlier AI drafts that were not firm orders, the new promise check held 16,
  because "we're in" also matched "we're interested". After the fix it holds 3 of 38, and the scores above did not change.
- The new date check was told the language of each message. Live code would have to detect it.
- **The hidden half has now been used once.** The next round of changes needs new hidden cases.
- Effectiveness, coverage and influence still need real use. This round measures quality and steadiness only.

## 7. Run it

```bash
python3 scripts/harness_evals/run.py            # hidden half, writes datasets/harness_eval/results.json
python3 scripts/harness_evals/run.py --check    # fails if a check or a case changed
python3 scripts/harness_evals/run.py --dev --errors wine_name   # practice mistakes only
```
