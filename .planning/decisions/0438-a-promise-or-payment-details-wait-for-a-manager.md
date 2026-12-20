# 0438 — A message that promises to buy, or carries payment details, waits for a manager

- **Status:** Locked (founder, 2026-12-19: "Add both checks")
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder)
- **Keywords:** auto-send, commitment, payment details, guardrail, vendor email

## Context

A house can let the AI send vendor emails by itself. A phrase list stops a
message that promises to buy. On 150 test messages it stopped 7 of 73 promises
and none of the 22 Turkish and German ones. Nothing in the gateway looked for
card numbers, bank accounts or passwords; the Python side looked for a few.

## Options considered

1. Add two checks that turn "send itself" into "wait for approval". **Chosen.**
2. Put them in every place the phrase list is used. Rejected: phone orders,
   quote requests and the constraint engine refuse outright there, so a false
   alarm would block an approved order.
3. Ask a model. Rejected for now: cost and delay on every message, and the
   pattern version had not been tried.

## Decision

- `auto-send-guard.ts` holds the patterns. The Python copy is generated from it
  (`scripts/sync_auto_send_guard.py`, checked in CI), and both test suites run
  the same 214 cases.
- It runs in the gateway's reply responder and in the Python order-email agent.
- It adds to the phrase list and never replaces it, so it can only hold more.

| On test messages not used to write it | Before | After |
|---|---|---|
| Promises stopped | 5% | 74% |
| Harmless messages held | 0% | 3% |
| Payment details stopped | 19% | 88% |
| Harmless messages held | 0% | 0% |

The test messages were written by AI and no person has checked their labels.

## Consequences

- About 1 promise in 4 still gets through. This is a second net, not a proof.
- Houses on automatic sending will see more drafts waiting. Of 38 earlier AI
  drafts that were not firm orders, 3 would now wait.
- Left alone on purpose: approved phone orders, quote requests, a manager's own
  letters, and the fixed "please hold those for us" reply.
- The Python phrase list still reads accented letters slightly differently from
  the TypeScript one (2 of 20,000 random texts). That is older than this change.
- Revisit if managers approve held drafts unchanged most of the time.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-19 | Founder | "Add both checks" |
| 2026-12-19 | Session | Built. First version held 16 of the 38 drafts because "we're in" matched "we're interested"; fixed, 3 of 38 |
