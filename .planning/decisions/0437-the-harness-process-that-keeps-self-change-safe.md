# 0437 — The harness process that keeps self-change safe

- **Status:** Proposed
- **Defers to:** the graders-and-RSI record, ADR 0439 on branch `docs/harness-rsi-tree` (another session, 2026-12-19, design approved by the founder). Where the two differ, that one wins.
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder)
- **Keywords:** harness, evals, rollback, canary, gates, incidents
- **Links:** [[0435-the-system-improves-itself-and-ships-it-behind-tests-and-rollback]], [[0090-pr-audit-gate-autonomous-merge]]

## Context

ADR 0435 lets the system ship its own changes. The CI audit workflow was retired (ADR 0441), so the required checks and the local merge hook are what stand between a change and production. No harness can be shown to work perfectly; this one is meant to fail visibly and recover.

## Options considered

1. Rely on the test suite alone. Misses behaviour that no test describes.
2. Layered checks before and after deploy. **Proposed.**

## Decision

1. **Evals are frozen per run.** The change that is judged cannot edit its own judge.
2. **Every gate must be able to fail.** Each has a test that feeds it a bad input.
3. **Cannot check means stop**, never pass.
4. **Small changes.** One target per change, so a revert removes one thing.
5. **Staged release** to the demo house first, then one house, then all.
6. **Rollback is rehearsed** before the loop is switched on, and monthly after.
7. **Budgets:** each loop has a daily spend and change-count limit.
8. **Every revert or escape becomes a new eval case.**

## Consequences

- Before any auto-apply: items 2, 3, 6 and a working post-deploy signal must exist. They do not all exist today.
- Slower than direct auto-apply.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-19 | Session | Drafted for the founder |
