# Wine library proofread — 2026-12-19

Every one of the 3,569 live wine rows exported from production was read, corrected in a
CSV copy, and each change was given a cause. **Production was not changed.**

The CSV files are kept on the founder's machine and are not committed.

| File (in `datasets/`) | What it holds |
|---|---|
| `master_wine_library_wines_2026-12-19.csv` | The export, untouched |
| `master_wine_library_wines_2026-12-19_corrected.csv` | The corrected copy |
| `master_wine_library_changes_2026-12-19.csv` | All 3,917 changes: before, after, cause, loader |
| `master_wine_library_review_2026-12-19.csv` | 291 doubtful items on 270 rows, **not applied** |

## Where the errors came from

| Loader | Rows | Rows corrected | Main faults |
|---|---|---|---|
| Menu load, 16 Aug | 1,443 | 1,203 (83%) | Template values, not model answers |
| Menu load, 14 Aug (Haiku 4.5 enrichment) | 1,786 | 694 (39%) | Accents, misspellings, some wrong facts |
| `wineops_basic_v1`, Feb | 200 | 199 | Model commentary and code saved in the fields |
| Simulation | 81 | 80 | All capitals |
| Menu import in the app | 54 | 54 | Type, grape and country never filled |
| Other | 5 | 2 | |

### 1. The 16 August load is template data labelled as a model's answer

This is the largest fault: 866 of the 943 placeholder words, 254 of the 282 invented
appellations and 88 of the 99 contradictory defaults.

- 1,443 wines share only 81 distinct combinations of body, acidity, tannin, texture and
  alcohol. One combination covers 516 wines. The 1,786 wines of 14 August have 448.
- 611 rows have texture `smooth`, a value the enrichment prompt does not allow.
- Of these rows, 938 match a corpus entry whose saved enrichment is empty.
- A Graham's 20-year Tawny Port is stored as a crisp dry white, 12% alcohol, "Burgundy AOC".
- Every row still says `model: claude-haiku-4-5`, because `scripts/load_enriched_wines.py`
  writes that text as a constant. **So these errors cannot be blamed on Haiku.**

The script that generated the values is in no git ref. ADR 0163 (Context, facts 2 and 3)
had already found the copied profiles and the constant model name. New here: the same
load also damaged grape, type and appellation.

### 2. The February set stored the model's explanation as the answer

158 values hold a sentence or a piece of a regular expression, for example
`West Sonoma Coast ([A-Z][a-zA-Z ]+) +AVA`. `services/database/import_master_wine_library.py`
checks only the length of a value and cuts it. 195 names still start with their vintage.

### 3. The 14 August load has ordinary model and menu errors

Missing accents, misspellings copied from menus (`Cortesi di Gavi`), and places or
vineyards stored as the producer. The prompt fixes a word list for type, but asks for
country, region, grape and appellation as free text. The place-as-producer fault came
from an extraction rule that has since been corrected in `scan-parser.service.ts`.

### 4. A rule checker exists but never saw these rows

`ontology_validation_service.py` compares region with country and grape with appellation
and colour. It reads only `master_wine_library_submissions`. Both bulk scripts write
straight to `master_wine_library`, and that table has no rule on type, country,
grape or appellation.

## Changes by cause

| Cause | Changes |
|---|---|
| Placeholder word ("unknown") instead of blank | 943 |
| Accents, capitals or punctuation | 806 |
| Several spellings of one value | 670 |
| Misspelling | 333 |
| Invented appellation ("Piedmont DOCG", "Wine") | 282 |
| Wrong fact (Brunello in Piedmont) | 260 |
| Vintage or menu text inside the name | 210 |
| Model commentary or code saved as the value | 158 |
| Default value that contradicts the wine (white Amarone) | 99 |
| Text in the wrong column | 92 |
| Blank though the row makes it certain | 64 |

A script assigned the causes from the before and after values, so counts near a
boundary (misspelling or wrong fact) are approximate.

## How to stop it happening again

**Built:** `scripts/check_wine_library_quality.py`. It rejects 15 of these patterns with no
network, database or model. On the export it fails 1,351 of 3,569 rows; on the corrected
copy 16: 15 where a place is stored as the producer, and one false alarm ("Rose Massale").
(An earlier count of 1,417 also failed `rose`, which is the spelling the database uses.)

**Connected:** `load_enriched_wines.py` and `import_master_wine_library.py` call it before
they touch the database. A bad row is skipped and listed with its reason. A load where more
than 10% of wines share one taste profile stops with nothing written; the 16 August load was
at 36% and the 14 August load at 3%. Tried on the files in the repo with a stand-in database:

- `enriched.json`: 85 of 2,544 rows refused. Many only use another spelling, such as "USA".
- `wineops_basic_v1.jsonl`: refused whole, because 70 of 200 wines share one profile. The
  February set is therefore partly template data too.

The enrichment loader also no longer writes "Unknown" when the country is missing.

**Proposed, in order:**

1. ~~Call the checker in both bulk loaders.~~ Done, see above.
2. Record the real model, prompt version and run for each row, taken from the response.
   Refuse a row whose enrichment is empty.
3. ~~Refuse a batch when one profile repeats too often.~~ Done, see above.
4. Add database rules for type, country and placeholder words, after production is
   repaired, so no script can go around the check.
5. Choose region and appellation from a reference list. A value not on the list goes to review.
6. Run the existing rule checker on library rows too, not only on submissions.

**What these do not catch:** a believable wrong fact, such as the wrong producer or
village. That needs a cited source, which is what ADR 0163 proposes. It is still *Proposed*.

## Limits of this pass

- Corrections rest on the row and on wine knowledge. Nothing was looked up online.
- Six AI readers shared the rows. The substantive replacements were reviewed a second
  time; spelling fixes were sampled.
- Only the exported columns were checked. Body, aroma and alcohol values from the
  16 August load are still wrong in production and are not in the CSV.
- Duplicate wines were not merged. Producer names with and without "Winery" or
  "Vineyards" were unified only in part.
- 81 simulation rows remain in the file.
