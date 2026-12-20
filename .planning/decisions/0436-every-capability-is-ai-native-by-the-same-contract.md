# 0436 — Every capability is AI-native by the same contract

- **Status:** Proposed
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder)
- **Keywords:** AI-native, agents, tools, evals, verdicts, observability
- **Links:** [[0435-the-system-improves-itself-and-ships-it-behind-tests-and-rollback]], [[0017-doneability-verdicts-are-sidecar-claims]]

## Context

The founder asked on 2026-12-19 for more on AI-native capabilities and their processes. Parts exist (`core/base_agent.py`, the gateway's `common/model-client`, verdicts under ADR 0017) but no single bar says when a capability is AI-native.

## Options considered

1. AI added per feature, as today. Cheap; nothing is comparable or improvable.
2. One contract every new capability meets. **Proposed.**

## Decision

A new capability ships with all of: (1) its act callable as a tool with typed input and output, so a person and an agent use the same path; (2) model calls through the model client, so spend is recorded; (3) an outcome verdict that says whether the job was done, not whether the request returned; (4) an eval set with real failure cases; (5) "unknown" and refusal as valid answers; (6) a trace from input to action; (7) a named fallback for when the model is down. Money, stock and outbound messages keep their human confirmation.

## Consequences

- Each capability can be measured, and so improved under ADR 0435.
- New features cost more up front. Existing ones are not forced to migrate until touched.
- This is a bar for review; nothing enforces it mechanically yet.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-19 | Session | Drafted for the founder |
