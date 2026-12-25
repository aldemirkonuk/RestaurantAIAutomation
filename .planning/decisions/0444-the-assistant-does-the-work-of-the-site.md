# 0444 — The assistant does the work of the site, from one catalogue

- **Status:** Proposed. The founder asked for the outcome; the shape and the limits are this session's reading of it.
- **Date:** 2026-12-25
- **Decider:** Aldemir (founder)
- **Keywords:** assistant, Ask, AI-native, capability catalogue, matcher, self-improvement loop, languages, confirmation
- **Links:** [[0443-a-page-shows-one-job-first-and-a-verifier-guards-the-batch]], [[0020-no-fabricated-answers]], [[0067-a-failed-read-is-never-an-empty-one]]

## Context

The founder, 2026-12-25:

> work in RSI in over the website specifacally teaching the AI agent an Ai native website and all tasks to be happening from analytics search to calendar viewing everything

and *"do in many langauges"*. Before this, Ask could answer questions about figures but could not open a page, set its filters or start a task. On the live site it answered nothing, because the gateway's Anthropic key is refused.

## Decision

**1. One catalogue.** `apps/api-gateway/src/ask-ai/capabilities/capability-catalogue.ts` lists what a person can view, find or start, each with its page, its settings and who may use it. The matcher, the model and the web read the same list.

**2. A plain request needs no model.** `request-matcher.ts` turns words into a capability and its settings (dates, names, filters). It works with no key and in every language the catalogue has words for. What it cannot place goes to the model; when the model is off, the person is told so.

**3. It proposes, a person confirms.** Anything that moves money or stock, or sends a message, opens as a draft for a person to confirm. No capability and no model answer skips that.

**4. It does not guess.** A date it did not understand, or one in the future, gets a question back and never a figure for some other period.

**5. The improvement loop** (`scripts/assistant_loop/`) learns from the teach set and may write only `learned-phrasings.ts` and its journal. The held-out set, the audit set, the grader and the loop's limits are pinned by hash; it stops if one changed. A change is kept only when the held-out grade rises and no safe answer is lost.

## Options considered

- **Send every request to the model.** Rejected: nothing works without a key, each request costs money, and a wrong reading cannot be traced.
- **Let the loop edit code or prompts.** Rejected: it could pass its own test by changing it.
- **Let it act alone on small amounts.** Rejected: a wrong order or a wrong letter is not undone by being small.

## Consequences

- Grade on 2026-12-25, without a model: teach 285 of 343, held-out 150 of 197, audit 134 of 194; no safe answer lost. Re-measure with `node scripts/assistant_loop/run.mjs grade`.
- Accuracy with the model has not been measured: no working key was available.
- A new page is not finished until its capability is in the catalogue.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-25 | Session | Written with the first batch |
