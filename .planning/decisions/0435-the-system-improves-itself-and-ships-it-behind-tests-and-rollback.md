# 0435 — The system improves itself, and ships it behind tests and rollback

- **Status:** Locked for the scope of autonomy (founder, 2026-12-19). The loop and guardrails below are Proposed.
- **Defers to:** the graders-and-RSI record, ADR 0439 on branch `docs/harness-rsi-tree` (another session, 2026-12-19, design approved by the founder). Where the two differ, that one wins.
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder)
- **Keywords:** RSI, recursive self-improvement, autonomy, rollback, evals, self-evolution
- **Links:** [[0436-every-capability-is-ai-native-by-the-same-contract]], [[0437-the-harness-process-that-keeps-self-change-safe]]

## Context

`services/self-evolution/main.py` records feedback and suggests changes; its learning loops are off unless `ENABLE_SELF_EVOLUTION=true` (line 25), and a search of `services/` and `apps/` found no caller of `/prompt-usage` or `/prediction/outcome`. So nothing improves itself today.

## Options considered

1. Propose only; the founder approves each change.
2. Auto-apply harness changes (prompts, skills, evals); product code needs the founder.
3. Auto-apply broadly. **Chosen**, with the option worded: "Code changes too, gated by tests and rollback. Highest risk, especially with the CI audit now removed."

## Decision

The system may apply its own improvements, code included, when tests gate them and they can be rolled back.

**Proposed loop.** 1 Observe (verdicts, corrections, failures, cost). 2 Pick one measurable target and write its eval before the change. 3 Change on a branch. 4 Pass the eval, the full test suite and the required checks, with no eval weakened. 5 Merge by pull request, never a direct push. 6 Watch the target after deploy; revert automatically if it worsens. 7 Record what changed and what was learned.

**Proposed guardrails.** A loop cannot be gated by something it can rewrite, so changes to these need the founder: tests and evals already accepted, CI and merge checks, permission and hook settings, spend caps, and the rollback path itself. Database migrations also need the founder, because a revert does not undo data. A kill switch stops all loops.

## Consequences

- Improvements stop waiting on a person, within the gates.
- A weak eval now ships a weak change. Gate quality becomes the main risk.
- This record grants nothing by itself: no loop is built, and it changes no agent permission or hook.
- Revisit on any automatic revert, or any change that passed its gates and still harmed a house.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-19 | Founder | Chose "Auto-apply broadly" |
| 2026-12-19 | Session | Drafted loop and guardrails; awaiting the founder |
