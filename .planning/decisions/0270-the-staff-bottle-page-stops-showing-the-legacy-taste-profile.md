# 0270 — The staff bottle page stops showing the legacy taste profile

- **Status:** Locked 2026-10-03, by the founder. ADR 0263's ruling 27 decided that
  Q8 binds (*"Q8 binds: hide it"*). The founder then answered this branch's forks:
  - scope: *"Whole legacy profile"*;
  - what takes its place: *"Nothing"*;
  - the recalled note: *"Recalled, not checked"*;
  - the check: *"Fixture page"*;
  - the producer prose: *"Hide it too"*.

  This ADR **supersedes in part** [ADR 0160](0160-the-founders-sketch-review-what-he-valued-and-what-each-page-becomes.md)
  sec110, for the staff bottle leaf only. The parts superseded are Owed #11's
  "Taste profile: Show, labelled honestly" and "The wine sentence", and the taste half
  of Owed #4 ("where a wine's own detail lives"). The leaf still shows Owed #4's area,
  vintage and format. It does **not** lock [ADR 0163](0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements.md),
  which stays Proposed. On this one page it enforces 0163's Q8 answer and the
  attributive boundary the founder confirmed on 2026-09-18 (0163:884-889).
- **Date:** 2026-10-03
- **Decider:** Aldemir (founder)
- **Keywords:** cellar, bottle leaf, BottleLeaf, wine_structure, sweetness, body, acidity,
  tannin, aromas, serving, legacy profile, Q8, knowledge mark, recalled, provenance,
  producer_story, producer prose, attributive
- **Links:**
  - [[0160-the-founders-sketch-review-what-he-valued-and-what-each-page-becomes]] (sec110, partly superseded);
  - [[0163-the-wine-library-is-a-ledger-of-cited-or-labelled-statements]] (Q8, §7, §10);
  - [[0263-the-flavor-lab-lives-in-the-repo-labels-every-dataset-and-never-calls-a-guess-real]] (ruling 27);
  - PR #434 (`92ea9cecc`, which built the section);
  - claims `claims.d/fix-cellar-hide-legacy-sweetness.jsonl`.

## Context

PR #434 (`92ea9cecc`, 2026-09-22) built "The wine's own detail" on the staff bottle
leaf (`/cellar`, then a bottle). It showed:
- body, acidity, tannin and sweetness, as words with 5-tick bars;
- the serving and ageing line;
- a composed wine sentence built from body, acidity and sweetness;
- the typical aromas.

This followed ADR 0160 sec110's *"Show, labelled honestly"*. ADR 0163's Q8 was answered
*"Stop showing, redo them"* (0163:184). It covers the profile fields, which it lists as
*"structure, aromas, serving, ageing, quality"* (0163:1497-1499), on every page
(0163:2238-2240). So two records disagreed about the same cells. On 2026-10-03 the
founder ruled that Q8 binds. That ruling is ruling 27 in ADR 0263, which sits on the
flavor-lab branch `ws/wine-inventory-6051ef` and is **not on `main`** at the time of
writing. This ADR is therefore the record that the product code cites.

A trace at `ba9704b59` found where every field on the leaf comes from, and none of it is
real:
- **Model output.** Body, acidity, tannin and sweetness are one jsonb,
  `master_wine_library.wine_structure`. Aromas come from `sensory_profile`. The serving
  line comes from four plain columns. Every in-repo writer of these cells falls into one
  of four groups:
  - the LLM backfill (`scripts/load_enriched_wines.py:121-129` and `:240-246`, fed by
    `scripts/enrich_wines.py`, whose header says *"Model knowledge is not a source"*,
    `:13`);
  - the unattributed February seed (`services/database/import_master_wine_library.py:118-122`);
  - a submitter's payload (`wines.service.ts:435-436`);
  - a re-ingestion of the same seed files.

  No path fills them from a label, a producer sheet or a tasting.
- **The `known` mark.** The provenance mark `data_enrichment->>'knowledge'` is set to
  `known` only when the model says it recognises the bottling (`enrich_wines.py:21`,
  `:99`). Yet `knowledgeNote('known')` printed *"These notes are recorded facts about
  this bottle."* (`cellar-format.ts:102` at `ba9704b59`). The 'recalled' chip was also
  styled as a seal (`BottleLeaf.tsx:99`), and elsewhere on the page the seal means
  approved.
- **Three paths for sweetness.** Sweetness reached the page three ways:
  - the Sweetness row (`BottleLeaf.tsx:171`);
  - the composed sentence (`cellar-format.ts:202-209`, drawn at `BottleLeaf.tsx:72-75`
    and `:108-111`, captioned *"Composed from this wine's recorded structure"*, `:104`);
  - the empty-state sentence (`:160-161`).

  Hiding the row alone would have left the other two.
- **The producer block.** The leaf's "The producer" notes block shows `description`,
  which `mapWine` fills from `producer_story` (`wines.service.ts:193`). That is seed
  prose with no named source. The founder confirmed on 2026-09-18 that a producer story
  is *attributive*: *"stated, sourced or absent, never inferred"* (0163:884-889). Q8
  does not name it, so it was put to the founder separately.

## Options considered

1. **Sweetness only** (the minimum ruling 27 asks for). The composed sentence goes too,
   because it needs sweetness and its own rule forbids composing from two of three
   (`cellar-format.ts:193-196`).
   - *Rejected:* body, acidity and tannin would stay. They come from the same model
     run, and with the sentence gone they would carry no line at all saying where they
     came from. That falls short even of ADR 0160's *"labelled honestly"*.
2. **The four structure words only.** The aromas and the serving line stay.
   - *Rejected:* the aromas and the serving line come from the same run, and Q8 names
     them both.
3. **The whole legacy profile.** Drop body, acidity, tannin, sweetness, the aromas, the
   serving and ageing line, and the composed sentence. **Chosen.** This is Q8 as
   written.
4. **Show it labelled "legacy".**
   - *Rejected* by Q8 itself, which chose *"Stop showing"* over this (0163:2846-2847).
5. **Hide it at the gateway** (`mapWine` stops sending `structure`).
   - *Rejected for this change.* BottleLeaf is the only screen that renders it, so staff
     see the same result either way. The gateway route needs two deploys. It also
     changes `wines.service.spec.ts:132-162` and the shape ADR 0160 wired, and P8 will
     move pages to `wine_profile_v1` anyway. The cost of not doing it is listed under
     Consequences.
6. **Delete the cells.**
   - *Rejected:* Q8 says nothing is deleted, and P8 re-derives the cells.
7. **Put something in the gap**, either an em dash in each row or one plain line.
   - *Rejected* by the founder (*"Nothing"*). On this page an em dash means
     "not recorded", which is false here: the value is recorded and only withheld.
8. *Do nothing.* Every bottle keeps showing model recall as the wine's own detail, and
   recalled notes keep calling themselves recorded facts.

## Decision

The staff bottle leaf draws none of the enrichment model's legacy taste profile, and none
of the unsourced producer prose. In their place there is nothing. A recalled note says
it was recalled and not checked.

The reasoning that carried it is the trace above. Every field in the section came from
one model run, or from seed rows with no named source. A "labelled honestly" version
would have needed one honest label for the whole section: *"a model's recollection or
a typical profile, not checked"*. Q8 had already decided against showing that.

**How it is held**, so that it cannot come back by accident:
- `BottleVM` has no `structure` field, and `toBottle` drops the wire's block
  (`useCellarNextData.ts`). No component on the page can reach the block.
- `BottleVM` has no `description` field either, and the "The producer" block is
  deleted.
- `WineStructureSection`, `StructureFact`, the aromas lines and the composed sentence
  (`composedTastingSentence`) are deleted.
- The 'recalled' chip is unsealed.
- `knowledgeNote('known')` now reads *"These notes were recalled for this producer and
  this wine — not checked against a label or a source, and not a tasting of this
  bottle."*. It has the same shape as the `inferred` sentence.
- Three `claims.d` rows check the leaf, the view-model (profile and producer prose),
  the note and the seal. Each row fails on `ba9704b59`.

**What is kept.** The tick scales (`bodyTicks`, `acidityTicks` and `tanninTicks`) and
the whole-or-nothing `handlingSentence` stay in `cellar-format.ts`, under a note that
nothing draws them. They are sketch 121's drawing, kept for P8 to draw real values.
`WireWine` still types the wire block.

## Consequences

- **Staff see no taste or serving detail on any bottle until P8** redoes the profile
  from real sources. ADR 0163 estimates $47–160 (Cost); this is quoted, not
  re-measured.
  - "What the library knows" shows its *"holds no notes"* sentence on every bottle
    today. `tasting_notes` is in no migration (open claim
    `WINE-ML-MAPWINE-READS-ABSENT-TASTING-NOTES`), `mapWine` sends no `pairingNotes`,
    and `description` is now dropped.
- **ADR 0160 Owed #11's wine sentence** (the composed sentence, a founder request) is
  **withdrawn until P8**, not lost. It cannot be built honestly from the legacy cells.
- **The wire still carries the profile.** `GET /wines` (up to 500 rows,
  `wines.service.ts:240-266`) sends it to every signed-in member's browser. The claims
  rows guard only the leaf and its view-model, so a future page could render the block
  from `WireWine`.
  - *Revisit when* P8 moves pages onto `wine_profile_v1`, or sooner if a second screen
    starts reading `structure`.
- **Producer prose is hidden too** (*"Hide it too"*). It is reported null on every live
  row, so nothing visible changes today; this is quoted, not re-measured. A producer
  story that later arrives *sourced* needs its own change to show it with its source.
  The wire still carries `description`, like the profile.
- **Known defects, unchanged here:**
  - The 3 `sourced` rows still render as `unattributed`, because `knowledgeOf` accepts
    only `known`, `inferred` and `unknown`.
  - The `unknown` note (*"Enrichment ran and recorded nothing"*) still reads oddly next
    to a producer block.
- **Out of scope**, on its own branch (one operation per branch):
  - `AddWineModal`'s Photo tab returns a hard-coded Château Latour 2010 result for any
    photo.
  - `AddWineToInventoryModal` defaults sweetness to `dry`.
- **Ruling 27's pointer.** ADR 0263 (flavor lab) should point ruling 27 at this ADR. That
  file belongs to the flavor-lab session, and this branch does not edit it.

## Verification (2026-10-03, branch `fix/cellar-hide-legacy-sweetness` at base `ba9704b59`)

- **Tests.**
  - vitest `src/pages/cellar`: 284/284, against a baseline of 287/287. The leaf file
    lost 13 tests that pinned the old section and the composed sentence, and gained 11
    (7 for the profile, 4 for the producer prose). The format file lost 2
    composed-sentence tests and gained 1 note test.
  - `wines.service.spec.ts`: 7/7, unchanged, which shows the change is web-only.
  - `tsc --noEmit` (apps/web) and eslint on the changed files: both clean.
- **Test mutants.** Seven mutants each turned at least one test red, and the files were
  restored byte-identical from a `cp -p` snapshot. The mutants:
  - the view-model carries `structure`;
  - the old note;
  - the sealed chip;
  - a sweetness leak beside a written note;
  - the old leaf with the old helpers;
  - the view-model carries `description` (1 test red);
  - the leaf draws "The producer" again (3 tests red).
- **What a mutant caught in the tests.** The leak mutant first survived, and the tests
  were fixed in two steps:
  1. The leak test mounted only a bottle with no written note. It now covers both note
     paths.
  2. `textContent` joins neighbouring nodes ("dry" + "recalled" reads "dryrecalled").
     The leak test now checks each text node separately.
- **Claim mutants.** Each claims row passes on this tree and fails on `ba9704b59`. Each
  also fails on a targeted mutant: `structure` on `BottleVM`, `structure` in
  `toBottle`, a Sweetness label, `description` in `toBottle`, a "The producer" block,
  the old note, the sealed chip.
- **Browser.** Checked in the browser pane on a throwaway fixture page, run twice: once
  for the profile, and again after the producer-prose change. The second run is
  recorded here. It drew the leaf at `ba9704b59` beside this branch's leaf, for three
  made-up bottles: A recalled with a written note, B reasoned with no note, C unmarked
  with producer prose. A and B carried a full legacy profile. What was seen:
  - *Before*, A showed the four structure words, aromas, the serving line, a sealed
    'recalled' chip and *"recorded facts"*. B showed the same profile plus the composed
    sentence (*"A full-bodied wine with medium-high acidity and a dry character."*). C
    showed "The producer" with its prose and, with no profile, still drew "The wine's
    own detail" with its *"Not recorded for this bottle"* sentence.
  - *After*, none of those appeared on any of the three. A showed an unsealed chip and
    the new note. B and C showed *"holds no notes"*. Style, vintage, origin and format
    stayed on all three.
  - The page's request log (`window.__blocked`) stayed empty, and the pane's console
    reader showed no errors.

  How it was run, so the gaps are plain:
  - The pane runs only pages inside the main checkout, so the page sat for minutes in
    `apps/web/dist/.cellar-band-fixture/`, which git ignores, and was then deleted. The
    founder approved that spot.
  - To fit the pane's size cap, the page dropped its web fonts, and the build swapped in
    stubs for auth, realtime, the API client, axios and socket.io. Those feed vendors,
    price locks and ordering, not the notes.
  - It proves the rendering, not the live data path. Production was never touched, and
    nothing from the page is committed.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-10-03 | Founder (ruling 27, then five answers on this branch) | Locked: whole legacy profile hidden on the staff bottle leaf; nothing in its place; "recalled, not checked" note; fixture-page check, run in main's ignored `dist`; unsourced producer prose hidden too |
