# 0363 — The flavor lab is reopened whole; the liking study downloads public data under one manifest

- **Status:** Proposed 2026-11-11. Both rulings are the founder's picks of 2026-11-11 (AskUserQuestion): *"Whole lab"* and *"Blanket yes, with manifest (Recommended)"*. The wording of this record is the session's and waits for his word. Nothing is committed or merged.
- **Date:** 2026-11-11
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** flavor lab, reopened, park lifted, taste prediction, liking prediction, hedonic response, consumer liking, stated preference, crowd favourite, dataset manifest, blanket download, evaluation-only, licence card
- **Links:** ADR 0342 (*Taste prediction is parked; restaurant operations come first*, Locked 2026-10-12), which this record reopens. It is not on this branch or on `main`: it is an uncommitted file in the worktree `~/Projects/worktrees/docs-park-taste-prediction`. ADR 0263 (the lab's record, rulings 11, 21 and 24), on the local branch `ws/wine-inventory-6051ef`, also not on `main`. [[0020-no-fabricated-answers]]; [[0240-register-entries-are-fragments]]. The study: `research/flavor-lab/liking-study/FINDINGS.md`, `INDEX-REGISTER.md`, `data/MANIFEST.json`.

## Context

On 2026-11-11 the founder asked a session to work on the flavor lab, cover food, drink, wine and cocktails as widely as possible, and find out whether a person's liking of something can be predicted before they taste it. ADR 0342 had parked exactly that on 2026-10-12: *"No new lab work, downloads, preregistrations, data requests (LCBO, Vinmonopolet), the measurement-kit pilot or the staff tasting slider happens unless this ADR is reopened."* The request could not start without reopening it, and the session could not assume how far.

The work also needed public research datasets. ADR 0263 ruling 24 requires a per-file yes for every download, which would have meant a question per file for a study that ended up using 13.

Two questions were put to the founder before any work. This record holds his two answers and what the study built on them.

## Options considered

**How far the park is lifted**

1. **This study only** — reopen ADR 0342 for one bounded question and leave the rest parked. The session recommended this: ADR 0342's reason for parking (the project has no edge today, and the reason is data, not method) was untested by the request, and a narrow reopening keeps operations first.
2. **Whole lab** — lift the park completely. Everything ADR 0342 put on hold is live again. It costs founder attention and agent capacity that ADR 0342 had freed for the operations wedge.
3. **Stay parked** — the request cannot be done.

**How downloads are approved for this study**

1. **Per-file yes** (ruling 24 as it stands) — safest, and one question per file.
2. **Blanket yes, with manifest** — no per-file question for public research datasets, under fixed conditions and one auditable list.
3. **Blanket yes with no conditions** — rejected by the session before asking: it would let a result cite data whose licence nobody read.

## Decision

**The park of ADR 0342 is lifted completely, and the liking study may download public research datasets without a per-file question, under the conditions below.**

1. **Whole lab** *(founder, 2026-11-11: "Whole lab", against the session's recommendation of this study only)*. ADR 0342's clauses 1 and 2 no longer hold: lab work, downloads, preregistrations, the LCBO and Vinmonopolet data requests, the measurement-kit pilot, the staff tasting slider, the v1 production-export person-column fix and the three record corrections are live again. ADR 0342's clauses 3 to 5 are untouched: the operations math, the basket and pairing statistics on real sales, "withhold rather than invent", and keeping line-level sales history all stand, and whether ADR 0263 or ADR 0270 ever lands on `main` is still not decided.
2. **Blanket download yes, for the liking study** *(founder, 2026-11-11: "Blanket yes, with manifest (Recommended)")*. The conditions:
   - each dataset gets a card with its licence before any result cites it;
   - non-commercial or terms-limited data is evaluation-only (ADR 0263 ruling 11): it may score a finished method and never train anything that ships;
   - nothing is scraped, and nothing is taken from a site whose terms or robots file forbid it;
   - 3 GB in total;
   - one manifest lists every file with its size and hash, and every source refused with the reason.
3. **Where the study lives.** `research/flavor-lab/liking-study/` on branch `claude/flavor-lab-prediction-coverage-4197c8`. Raw downloads and the tables extracted from them are git-ignored; the manifest, the code, the result files and the documents are not. The frozen lab branch `ws/wine-inventory-6051ef` was not touched.
4. **What the study binds itself to.** Every dataset carries a truth label (all 13 are real consumer data; none is derived or synthetic). No production data was read. No account was created. `python3.11 -m likinglab.manifest --check` fails if a file is missing, changed, uncarded or over the cap. `python3.11 -m likinglab.check_findings` fails if a number quoted in `FINDINGS.md` is not what the result files say.

What carried ruling 1 is the founder's word alone; the session argued for the narrower option and records that here. What the study then found bears on it and is stated so he can weigh it: the evidence supports ADR 0342's diagnosis. Across 18 public datasets, on a typical list personal information adds little or nothing to recommending the crowd favourite (median score 0.624, median lift from two of a guest's own tastings +0.000, none above +0.03; the wine and spirits sets are too small to exclude lifts of 0.04 and 0.07), and personal prediction paid only where a list spans something guests split over and the guest can say which side they are on (four coffees tasted blind by 3,744 people: 0.559 to 0.680 from stated preference). No public dataset can test that on a wine, beer, spirits or cocktail list. The gap is still data that only houses running on Mudavym can produce.

## Consequences

- **Easier:** lab work no longer needs a reopening question each time. The liking study has a reproducible base: 13 carded datasets (11.5 MB of the 3 GB cap), 22 indexes weighed against 94 cited studies, and a document whose numbers are checked against the results by a command.
- **Harder or given up:** the on-hold lab items compete with the operations wedge again. Which of them runs first is not decided (OD-261). Whether the blanket download yes reaches lab work outside this study is not decided either; the session reads it as no, since the founder was asked about this study only, so ruling 24's per-file yes still applies there (OD-260).
- **Evaluation-only data.** Five of the 13 datasets are evaluation-only by the session's own cautious reading: four are CC BY 4.0 records on a host whose footer reserves text-and-data-mining and AI-training rights, and the four-coffee set was redistributed under CC0 without the original collector's licence being confirmed. The headline result rests on the last one. Whether any of them may be used for more is OD-262.
- **Reviewed, with code fixes owed.** An independent adversarial review ran on 2026-11-11 (`research/flavor-lab/liking-study/REVIEW.md`). It re-derived the four-coffee result, the scoring arithmetic, the variance budget and the credit split and found no leak between the people a method learned from and the people it was scored on. It corrected the write-up in eight places, all applied to `FINDINGS.md`: "nothing personal helps" overstated a median of zero; the shuffled-data check covered own tastings only; more than 100 tests were run and several small results do not survive correction; a better single coffee question exists (+0.111 of +0.124); the coffee habits block is mostly spending and equipment questions asked after the tasting; the split check is a description, not a gate. All eight of its code fixes are made: a shuffled check for the question-based coffee lifts, which stays under +0.02 against a real lift of +0.124 (run afterwards for eleven other datasets: only the cross-category habit result and one 16-product result clear it); corrected p-values (290 distinct tests, 116 nominally non-zero, 90 survive Benjamini-Hochberg, 50 survive Holm, all 50 in the four coffees, the 16 products and the cuisines); the coffee habit questions split by survey position (+0.051 before the tasting section, +0.039 after); the crowd-size curve by training guests (+0.08 at 40-80, +0.11 to +0.13 from 640); unclipped variance estimates with ranges; the cuisine credit split scored on the same people (own ratings 13% to 12%); a guard against missing predictions; the assumed typical-list shares labelled as assumed. It did not check when in the survey the coffee questions were answered, the questionnaire timing of four other sets, the five food sets from raw, or the literature weights in the index register.
- **What would reopen this:** the founder narrowing ruling 1 after reading the finding above; a publisher or host objecting to a dataset on the manifest; or the independent review finding a leak between the people a method learned from and the people it was scored on.

**Retire-to-write (CLAUDE.md §4).** This file is the one decision record §5 requires. It supersedes two clauses of ADR 0342 and retires no document, as ADRs 0351, 0352 and 0353 did. Whether retire-to-write binds a new ADR is OD-243. The study's own documents under `research/` are new and name nothing to retire; that is stated here rather than left unsaid.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-11-11 | Founder (AskUserQuestion, two questions) | Reopen scope: *"Whole lab"*. Downloads: *"Blanket yes, with manifest (Recommended)"* |
| 2026-11-11 | — | Created. No PR, no audit |
| 2026-11-11 | — | Independent review of the study written to `REVIEW.md`; its eight wording corrections applied to `FINDINGS.md`, all eight code fixes made |
