# 0442 — A wine's title says its appellation, and a reviewed title stays

- **Status:** Proposed 2026-12-22. The founder locks it.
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
A reviewed change to 3,072 wines waits for his yes. Asked on 2026-12-22 whether
to fix the titles before that write, he answered *"Prepare the fix"*.

The database would have undone that format. `master_wine_library_set_search_vector()`
rebuilt `display_name` on every update as vintage, producer, name, region, so it
replaced any title written with the row. Measured on production, reading only:
140 live wines have a region that names Napa and all 140 titles say Napa. After
the region change alone, 27 would. With this change 133 keep a Napa place, and
the other 7 have no usable finer place in their row today.

## Options considered

1. **Build the title from the appellation, in the agreed order, and keep a title
   that was set on purpose.** Carries both the format and the reviewed titles.
2. **Only swap region for appellation, always rebuild.** Smaller, but about 165
   wines have their own name plus a grape ("Turley Juvenile Zinfandel"). The
   format moves the grape out of the name, so a rebuilt title would lose it.
3. **Stop building titles.** The write would then hold, but a new wine from a
   menu would have none.
4. *(Doing nothing.)* The clean-up puts California on nearly every Napa wine.

## Decision

Option 1. The place is the appellation, else the sub-region, the region, the
country. When the name already says the appellation, the region is used. A title
is built on insert and when a fact in it changes; a title written in the same
update, or already there when nothing it says has changed, is kept.

## Consequences

- The migration writes no row, so no title changes when it merges. Each wine
  takes the new format when the clean-up, or an edit, next touches its facts.
- Wines the clean-up leaves alone keep the old order. To bring them over, run
  `update master_wine_library set display_name = null` for them, as part of that
  write and on its yes, not here.
- The old five-argument `wine_display_name()` stays in the database with no
  caller. Removing it is a separate step on the founder's word.
- Search indexes appellation and sub-region too, so "Napa" still finds an
  Oakville wine whose region says California.
- **Not covered:** a Bordeaux estate whose name equals its producer is still
  marked `under_identified` and left out of name matching
  (`set_wine_identity_status`), and the menu reader still files Napa Valley as a
  region (`scan-parser.service.ts`).
- Revisit if a title is found that disagrees with its own facts: that is the cost
  of keeping a title set on purpose.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-22 | — | Created |
