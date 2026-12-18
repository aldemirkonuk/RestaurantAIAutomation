# 0433 — The TypeScript tests run as eight legs

- **Status:** Locked (founder, 2026-12-18: "build it and make it prod asap")

## Context
Small changes took hours to merge. In recent green runs `Test TypeScript` took
about 17-25 minutes of the run, most of it gateway jest under `--runInBand`.
Merging already deploys (on `c8684a768` Vercel succeeded 90 seconds after the
merge); `deploy.yml` only audits afterwards. The wait is before the merge.

## Decision
`Test TypeScript` runs as 8 parallel legs: gateway 4 shards, web 3, the rest 1.
On the first run the whole CI took about 13 minutes, with the same test counts
as the single job.

The founder asked for about 5 minutes best and 30 worst. 5 is not met for a PR
whose checks still have to run.

## Considered and not adopted
- **Dropping main's require-up-to-date setting.** ADR 0212 relies on it: without
  it two migrations that each pass alone can merge out of order, and Supabase
  applies them on merge. Needs its own guard first.
- **No audit, or one reviewer, for small changes.** The merge hook requires a
  PASS marker for every merge, so a lighter tier would post a PASS for an audit
  that never ran. Needs a marker of its own and a path-based rule first.
- Running only affected tests; a merge queue (needs an organization).
