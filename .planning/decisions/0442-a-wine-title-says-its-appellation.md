# 0442 — A wine's title says its appellation, and a reviewed title stays

- **Status:** Locked 2026-12-23 (founder: "Yes, close #3365 and merge #3363 if it passes", answering a question that asked to approve this naming decision as his)
- **Date:** 2026-12-22
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** wine, library, title, display_name, appellation, region, Napa, clean-up, trigger
- **Links:** [[0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements]],
  `.planning/07-reference/BEVERAGE_CATALOGUE_PLAN.md` §1, migration
  `20291222100000_a_wine_title_says_its_appellation.sql`

## Context

On 2026-12-20 the founder picked one format for the wine library, *"Parts once +
full name"*: each fact in one column, and a full name built as **Producer + Wine
name, Appellation + Vintage** ("Aldo Conterno Il Favot, Langhe Nebbiolo 2019").
In it `region` is one fixed level per country, so Napa Valley becomes California.
Asked on 2026-12-22 whether to fix the titles before the reviewed library change
was written, he answered *"Prepare the fix"*. Later that day he approved the
library change itself, and it reached production first (2026-12-23 04:28 UTC).

The database would have undone that format. `master_wine_library_set_search_vector()`
rebuilt `display_name` on every update as vintage, producer, name, region, so it
replaced any title written with the row. Measured on production, reading only:
140 live wines have a region that names Napa and all 140 titles say Napa. After
the region change alone, 27 would. With this change 133 keep a Napa place, and
the other 7 had no usable finer place in their row.

Measured again after the write, reading only: 2,955 wines were written and all of
them carry a title built from the region. 794 of those titles named their
appellation before and no longer do. Of 164 wines with a Napa appellation, 29 say
Napa in the title; after the rebuild 162 would (all 167 after the missing
corrections below).

## Options considered

1. **Build the title from the appellation, in the agreed order, and keep a title
   that was set on purpose.** Carries both the format and the reviewed titles.
2. **Only swap region for appellation, always rebuild.** Smaller, but about 165
   wines have their own name plus a grape ("Turley Juvenile Zinfandel"). The
   format moves the grape out of the name, so a rebuilt title would lose it.
3. **Stop building titles.** The write would then hold, but a new wine from a
   menu would have none.
4. **Vintage first, region swapped for appellation** (PR #3365, closed
   2026-12-23). Its order is not the format picked on 2026-12-20.
5. *(Doing nothing.)* The clean-up puts California on nearly every Napa wine.

## Decision

Option 1. The place is the appellation, else the sub-region, the region, the
country. When the name already says the appellation, the region is used. Text
that is a pattern, a guess or a choice of places ("Arneis di Alba or Roero",
"Unknown/Regional") is skipped for the next place down. So is a place whose own note takes it
back ("Napa Valley AVA (... ~60% Sonoma)", "(Although sourcing includes Sonoma ...)"). The sub-region stands in only for an
appellation nobody filled in; beside a note, scraper text or table wine it is not
used, because nine such California and Bordeaux wines said "Treviso". A title is built on insert and when its facts would build a different
one; a title supplied on insert, written in the same update, or already there
when they would not, is kept. The founder chose the format; these place and keep rules are the
session's.

## Consequences

- `20291222100000` writes no row. `20291222100100` rebuilds titles with
  `rebuild_wine_titles()`: 3,649 of 3,661 live wines in the last 2026-12-23
  preview (92 more than the first, added that night by other work). It
  touches only a title the old rule built, changes `display_name` (and so the
  search text and `updated_at`), and logs
  old and new to `wine_repair_log` under `wine-titles-adr-0442`.
- It covers the wines the review left alone too, so the library reads one way.
- 245 titles get back a grape the label said and the review moved out of the name
  (167 before the missing corrections below filled in more grapes). Where the name
  has the grape in another language the title says both ("Pinot Nero Pinot Noir", 4).
  Ten more labels named two or three grapes; those titles name none. The next
  change to a title's facts builds it without the grape: it is not stored.
- The old five-argument `wine_display_name()` stays in the database with no
  app caller; `rebuild_wine_titles()` uses it to recognise an old title. Removing it is a separate step on the founder's word.
- Search indexes appellation and sub-region too, so "Napa" still finds an
  Oakville wine whose region says California.
- **Not covered:** the review gave 70 wines (42 from Bordeaux) a name equal to
  their producer, so `set_wine_identity_status` marks them `under_identified` and
  name matching skips them; 87 others stopped being marked. Also, the menu
  reader still files Napa Valley as a region (`scan-parser.service.ts`).
- **Not covered:** a wine the review searched for and did not find keeps its stored
  place, and so does one whose place no source stated. The places research was seen
  to contradict or dispute were listed by wine id and read one by one; about 100
  wines have no research record, so theirs were not checked. 71 wines
  keep an uncorrected producer, name, grape or region because the correction would
  make them the same wine as another row.
- Revisit if a title is found that disagrees with its own facts: that is the cost
  of keeping a title set on purpose.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-22 | — | Created |
| 2026-12-23 | — | Title rebuild added after the library write landed first |
| 2026-12-23 | Founder | Locked; #3365 closed in favour of this |
| 2026-12-23 | — | Place filter widened to guesses and choices of places (about 9 live titles); rebuild re-previewed on production, reading only: 3,556 of 3,569 change, none empty |
| 2026-12-23 | pr-audit-gate | BLOCK at c9614d3, both reviewers: false places on 24 live titles. 9 ("Treviso") fixed in the rule; the other 15 store a wrong appellation (13 "Burgundy", 2 "Champagne") and need a data repair before the merge |
| 2026-12-23 | Founder | Approved blanking those 15 appellations; written to production, logged as `wrong-appellation-blanked-2026-12-23` |
| 2026-12-23 | pr-audit-gate | BLOCK at 2fda9d7, both reviewers: 10 blends named after one grape, and doubtful places (Quintessa, Sinegal, two "Vino da Tavola"). Fixed in the rule. A few wines still store a doubtful place and need the founder's word |
| 2026-12-23 | Founder | Approved blanking the wrong place on six more wines (appellation on Coffele Soave and Yquem Y; sub-region on two Cocchi, Decoy Merlot and Unshackled); written to production, logged as `wrong-place-blanked-2026-12-23`. Re-previewed: 3,645 of 3,658 change, none empty |
| 2026-12-23 | pr-audit-gate | BLOCK at f8a5023 (correctness approved, security blocked): the rebuild printed places the library's own research contradicts. Cause: the review's change sheet was compared with a copy that already held the first typo fixes, so those corrections were never listed or written |
| 2026-12-23 | Founder | Approved all 1,779 missing corrections on 1,312 wines ("Write all corrections"); written to production, logged as `wine-library-missing-corrections-2026-12-23`. 58 appellation, 71 sub-region and 2 region cells were blanked because research did not support them. Re-previewed: 3,649 of 3,661 change, none empty |
| 2026-12-23 | Founder | Approved 47 place corrections ("Write all 47"), after the audit of 709acaf found places that research contradicts; written to production, logged as `wine-library-place-corrections-2026-12-23`. 46 wines lose a contradicted, disputed or unusable place and fall back to a broader one; Grange des Pères Blanc becomes IGP Pays d'Hérault, Languedoc-Roussillon. Re-previewed: 3,649 of 3,661 change, none empty; only those 47 new titles differ from the last preview |
