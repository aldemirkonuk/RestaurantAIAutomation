# 0443 — A page shows one job first, and a verifier guards the batch

- **Status:** Proposed. The founder asked for the outcome; the limits and rules below are this session's reading of it.
- **Date:** 2026-12-25
- **Decider:** Aldemir (founder)
- **Keywords:** makeover, crowding, page kit, motion, verify-batch, lanes, merge without CI
- **Links:** [[0090-pr-audit-gate-autonomous-merge]], [[0112-one-modal-policy-three-shapes-one-primitive]], [[0290-the-sales-calendar-reads-the-register]], [[0433-small-changes-reach-production-fast]]

## Context

The founder, 2026-12-25:

> go over the UI for each and for each page and architecture we might need a makeover due to many parts looking very overwhelming full of texts, crowded areas no UX skills, create a verify skill that checks the work, deploy or merge only in huge batches and skip the huge checks in CI just pull merge them if the verifier approves

Then: *"merge earlier work skip bypass all those checkls"*, *"also in parallel add motion design changes among the codebase"*, *"do it in harmony and structure to ensure no cnflits duplicate work"*, and *"I give you a pass to bypass all ADR's only focus on your quality work"*.

Seen on the calendar, before: the page is named in the header, by a second wordmark, by a small-caps label and by an italic sentence before its first control. A side column with nothing in it takes 22% of the screen.

## Decision

**1. Every page.**
- One heading, one short line of live fact, one main action (`PageHead`).
- The first screen answers the page's main question. Other jobs sit behind a tab, a sheet or a row that opens.
- An explanation closes behind `Why`. A warning that changes what a person should do stays in view.
- Nothing true is deleted and no control is lost: it moves.
- Inside the shell the wordmark is not repeated.

**2. The counter starts tucked on every page** until the person opens it, then their choice holds. This widens ADR 0290's rule from three pages to all.

**3. Motion** says what changed and nothing else: parts arrive once (`useArrive`), rows travel to their new place (`useReflow`), panels open in place (`Collapse`). House curves only, transform and opacity only, none under reduced motion.

**4. Limits are numbers** (`apps/web/e2e/ux/limits.mjs`), measured in a browser with full data, on desktop and phone.

**5. Merging.** Work lands in large batches on the `verify-batch` verdict, without waiting for GitHub CI. The merge is pinned to the verified commit.

**6. Lanes.** `scripts/lanes/lanes.json` gives each file one owner, `check.py` proves a lane stayed inside its own, and only the integrator merges lanes or edits unlisted files.

## Options considered

- **Restyle without moving anything.** Rejected: the crowding is amount, not style.
- **Judge crowding by eye only.** Rejected: each agent would approve its own page. Numbers first, then eyes.
- **Cut the text.** Rejected: much of it states what a figure leaves out, and removing it would make figures look surer than they are.
- **Wait for CI as well.** The founder declined it.

## Consequences

- Faster batches. GitHub CI still runs on `main` after the merge, so a miss shows there, after customers could see it.
- A fixture is made-up data: it proves the layout holds, not that production returns that shape.
- Revisit the limits if real use shows a page people cannot find things on.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-25 | Session | Written with the first batch |
