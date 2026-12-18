# 0433 — Small changes reach production fast

- **Status:** Locked (founder, 2026-12-18: "build it and make it prod asap")
- **Amends:** ADR 0090 (which changes get the three-role audit)

## Context
Small changes took hours to merge. Measured on four green CI runs: 26–32 minutes,
of which `Test TypeScript` was 21–25 (gateway jest, `--runInBand`, 17 of them).
Main requires an up-to-date branch and took 105 commits in a week, so a PR often
started again. The audit ran after CI.

Merging already deploys: on `c8684a768` Vercel reported success 90 seconds after
the merge, while CI on main ran 28 more minutes. `deploy.yml` only audits after.

## Decision
The founder asked for about 5 minutes best and 30 worst, and said a process may
be removed.
1. `Test TypeScript` runs as 8 parallel legs.
2. Main no longer requires the branch to be up to date (required checks stay).
3. The audit runs while CI runs, not after it.
4. Audit depth: none for screen-and-text-only changes; one reviewer for other
   changes; the full ADR 0090 audit for database migrations, money, stock,
   sign-in, and the pipeline itself. When unsure, the full audit.

## Cost accepted
Two changes that each pass alone can break together. Since merge deploys, that
break is live until the run on main goes red and someone reverts it. Reverting
code does not undo data already written.

## Rejected
- Gating deploy on CI on main, with automatic rollback: more machinery, and the
  platforms deploy on push already.
- Running only affected tests: a wrong rule lets a break through; revisit if the
  split is not enough.
- A merge queue: needs the repository under an organization.
