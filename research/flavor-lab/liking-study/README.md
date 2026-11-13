# Liking study — can we tell how much a guest will like something before they taste it?

Part of the flavor lab, reopened by ADR 0363 on 2026-11-11.

**Read first:** [FINDINGS.md](FINDINGS.md) (the answer, the explanation, the pathway, the projection and
what is not established). Then [REVIEW.md](REVIEW.md), the independent review whose corrections the
findings carry. Then [INDEX-REGISTER.md](INDEX-REGISTER.md) for every index with its studies and
weights, and [results/SUMMARY-TABLES.md](results/SUMMARY-TABLES.md) for every measured table.

## What is here

| Path | What it is | Written by |
|---|---|---|
| `FINDINGS.md` | The study's conclusions | hand; every quoted number is checked by `likinglab.check_findings` |
| `INDEX-REGISTER.md` | 22 indexes, from general to specific, with prior weight, studies and measured result | `likinglab.register` |
| `results/SUMMARY-TABLES.md`, `results/*.v1.json` | Every measured table and the numbers behind it | the modules below |
| `data/MANIFEST.json` | Every dataset downloaded, with licence, allowed use, size and hash; every source refused | `likinglab.manifest` |
| `data/raw/`, `data/processed/` | The downloaded files and the tables extracted from them. Not committed (git-ignored) | downloads, the two R scripts |
| `REVIEW.md` | Independent adversarial review of the code and analysis, 2026-11-11 | a separate review agent |
| `evidence/` | Literature findings (F1–F7) and the adversarial re-check of them (A1, A2) | research agents, 2026-11-11 |
| `likinglab/` | The code | hand |
| `tests/` | Unit tests for the scoring arithmetic and the credit split | hand |

## Running it

Python 3.11 with numpy, pandas, scikit-learn, scipy and openpyxl; R for the two extraction scripts.
Run from this folder. The raw files must be in `data/raw/` at the paths the manifest lists.

```bash
python3.11 -m likinglab.manifest --check
```

```bash
Rscript --vanilla likinglab/extract_cran.R data/raw/cran data/processed && Rscript --vanilla likinglab/extract_d4cs.R data/raw/d4cs_beer data/processed/beer
```

```bash
python3.11 -m likinglab.run_dev && python3.11 -m likinglab.broad && python3.11 -m likinglab.coverage && python3.11 -m likinglab.structure && python3.11 -m likinglab.combos
```

```bash
python3.11 -I likinglab/recount.py && python3.11 -m likinglab.null_questions && python3.11 -m likinglab.null_questions --others && python3.11 -m likinglab.coffee_timing && python3.11 -m likinglab.tasting_power && python3.11 -m likinglab.report && python3.11 -m likinglab.register && python3.11 -m likinglab.check_findings
```

```bash
python3.11 -m pytest -q
```

The five measurement modules are the slow part; each accepts `--fast` for a quick, noisier pass.
`recount`, `report`, `register`, `manifest` and `check_findings` take seconds.
`structure --crowd-only` and `coverage --budget-only` re-measure one part and keep the rest of the file.

| Module | What it measures | Output |
|---|---|---|
| `run_dev` | Fruit-juice blends, chocolate, carrots, apples and bread, each tasted; ham tasted twice | `results/dev_results.v1.json` |
| `broad` | Four coffees tasted blind by 3,744 people; 40 cuisines; 85 candies | `results/broad_results.v1.json` |
| `coverage` | Red wine, beer, spirits, canned cocktail, 27 coffee brews, four categories tasted twice | `results/coverage_results.v1.json` |
| `structure` | Whether each list splits guests; how many past guests the coffee result needs | `results/structure_results.v1.json` |
| `combos` | Every combination of indexes and the credit split between them | `results/combo_results.v1.json` |
| `null_questions` | The shuffled-data check for the question-based coffee lifts (asked for by the review) | `results/null_questions.v1.json` |
| `coffee_timing` | The coffee habit questions split by whether they sit before or after the tasting section | `results/coffee_timing.v1.json` |
| `tasting_power` | How many tasters a four-item blind tasting needs, by simulation on the coffee data (for `../next/TASTING-PROTOCOL.md`) | `results/tasting_power.v1.json` |
| `edge` | Who the crowd favourite fails (coffee, by the guest's stated roast) and whether a short list chosen to cover tastes beats the most popular items | `results/edge.v1.json` |
| `mechanism` | Named, measured item properties as reasons: is a guest's response to a property a repeatable trait, do named properties predict as well as anonymous ones, can an unrated item be scored from what is in it (ADR 0365) | `results/mechanism.v1.json` |
| `recount` | The four-coffee headline again, from group averages only, sharing no code with the modules above | `results/recount.v1.json` |

## Rules this study keeps

- Downloads follow ADR 0363 ruling 2: a licence card before a result cites a dataset, terms-limited data is
  evaluation-only, nothing scraped, 3 GB in total, one manifest.
- No production data is read. No account is created.
- A number in `FINDINGS.md` is changed by re-running the code, never by editing the sentence.
