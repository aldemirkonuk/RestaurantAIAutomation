# 0434 — A wine's display name shows its appellation

- **Status:** Locked (founder, 2026-12-23: "Show appellation"). The founder
  decided to show the appellation; the class-word, note-skip and "name already
  says it" rules below are this session's implementation choices.

## Context
On 2026-12-22 the founder-approved library review changed 2,955 wines
(`wine_repair_log.repaired_by = 'wine-library-review-2026-12-22'`). It made
`region` one level everywhere, which is the state for US wines, and moved the finer place into
`appellation`. `display_name` is built by `wine_display_name()` in the
`master_wine_library_set_search_vector` trigger from vintage, producer, name,
region and country. It therefore read "2020 J. Rochioli Vineyards Estate
California" where the label says Russian River Valley.

## Decision
Migration `20291223120000_a_wine_is_named_by_its_appellation.sql`:
- The place shown is the appellation, falling back to the region. Every
  parenthetical and a quality-class word at either end are dropped
  ("Napa Valley AVA" becomes "Napa Valley"). If nothing with a letter is left,
  the region is shown.
- The place is left out when the wine's name already says it. This test also ignores class
  words, so "Travaglini Gattinara" with "Gattinara DOCG" prints Gattinara once.
- An appellation that reads like a note or scraper leftover is skipped, and the
  region is shown instead. That is text with a pattern character
  (`[ ] { } + | \ * ^ $ ? ;`), " or ", a hedge or filler word (depending,
  likely, possibly, probably, perhaps, maybe, unknown, appellation, regional,
  equivalent), or more than 60 characters. Added after the PR #3365 audit
  BLOCK: 21 live rows held raw regex such as `USA Appellation[: ]+([A-Z][a-zA-Z ]+)`.
  `supabase/tests/20291223120000_a_wine_is_named_by_its_appellation_test.sql`
  pins these strings; it fails on the first, blocked version of the rule.
- The migration backfills only rows whose name changes, soft-deleted rows
  included. Measured against production on 2026-12-23 with the same function
  body in a session-only `pg_temp` copy: 2,540 of 3,808 names change, 0 come
  out empty, and no new name carries pattern characters or hedge words from
  the appellation (3 names do from their own name or producer, e.g. "ETA?",
  unchanged by this migration).

## Known debt
On 2026-12-23, 73 live rows held note text in `appellation`: 62 written by the
review and 11 that were already there. Examples are "Napa Valley AVA (or California AVA,
depending on the blend)" and "Cremant de Limoux or Languedoc AOC". 21 more held
raw scraper regex. The display name falls back to region for all of these, but
the stored values still need correcting.
Find them with:
`select wine_id, appellation from master_wine_library where deleted_at is null
and (appellation ~ '[][()?;{}+|\\*^$]' or appellation ~* '\m(or|depending|likely|unknown|appellation)\M');`

## Considered and not adopted
- **Keep region.** This shows only the state for US wines and only the broad region
  (Burgundy, Bordeaux) for wines with an exact appellation.
- **Show both region and appellation.** These names run long, and region
  mostly repeats what the appellation implies.
- **Keep the class word ("Napa Valley AVA").** It is accurate but cluttered, and it
  stops the "name already says it" test from working.
- **Change `wineDisplayLabel` (TypeScript, vendor-intel) too.** It labels vendor
  price rows, which carry no appellation. It is left as it is.
