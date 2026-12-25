# 0439 — Graders are shared teams in a tree, and RSI acts alone on live grades

- **Status:** Proposed (design approved by the founder 2026-12-19, including the two limits in §4; not locked until an adversarial pass has run)
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** harness, RSI, self-improvement, grader, verdict, nf_verdict, orchestrator, division, autonomy, live data
- **Absorbs:** 0435 (the system improves itself) and 0437 (keeping self-change safe), both from the branch that retires old decisions. §4 is the one loop. When this is locked, those two become pointers to it. Their files ship in PR 3360, not here.
- **Links:** [[0090-pr-audit-gate-autonomous-merge]], [[08-softwares/GRADER-CATALOG|Grader catalog]], [[08-softwares/SOFTWARE-MAP|Software map]], OD-03, OD-52, OD-59. ADRs 0034 and 0179 are named without a link, because PR 3360 (ADR 0441) retires both

## Context

Measured in production on 2026-12-19:

- 786 AI call events are logged, 13 task verdicts. The two vendor email agents made 742 of the calls and have none.
- The newest AI call event is from 2026-11-02. The cause is no use, not a logging fault found (see Step 1 below).
- `agent_evolution_log`, `prompt_versions`, `ab_experiments`, `prediction_outcomes` and `ai_feedback_loop` hold 0 rows.
  `services/self-evolution` has never learned anything, and ADR 0179 already says to delete its web app.

An improvement loop cannot learn from work nobody has graded. So grading comes first.

## What the founder answered (2026-12-19)

| Question | Answer |
|---|---|
| What is a small grader? | "division styles of trees, team for each mudavym software"; code first with small AI second "is also possible"; the wish is our own AI models |
| How much may RSI change by itself? | Fully on its own |
| Which area first? | All |
| What do graders practice on? | Wait for live use |

## Options considered

1. **One AI model per check.** Simple to picture. With 1,020 checks it costs money on every one, and each can be wrong. Rejected.
2. **One separate grader set per software.** Clear ownership, but "do the parts add up?" would be written again for orders,
   invoices and reports, and the copies would drift apart. Rejected.
3. **Shared graders, software teams that use them.** 60 graders cover 1,020 checks; about three quarters are plain code. Chosen.
4. **Do nothing.** Costs nothing now, and RSI stays impossible.

## Decision (proposed)

### 1. The tree

| Level | Like | Job |
|---|---|---|
| Orchestrator | Project manager | Ranks problems over the whole product and gives each to one lead. Settles clashes between two loops. |
| 6 division leads | Team leads | Restaurant, Vendor, POS, Sommelier, Intelligence/Analytics, Platform/Admin. Find which software and which stage is failing. |
| 26 software teams | Engineers | Own the outputs of one software, and the harness of each agent in it. |
| 9 specialist teams | Shared experts | Numbers, Truth, Reading, Matching, Language, Safety, Timing, Outcome, Process. Own the 60 graders and serve every software team. |

The divisions and softwares are the ones in the Software map; nothing new is invented. Leads and the orchestrator start as
code that ranks grades. A model joins only where ranking needs judgment.

### 2. Each agent has its own harness

Five stages: read, look up, decide, write, act. Every stage leaves a record, and grades attach to the stage. The table for all
24 agents is in the Grader catalog.

### 3. Where grades live

In the existing `nf_verdict` table. It already holds one row per grader per event (`basis`), keeps disagreements side by side,
and lets a grader say "could not tell". Outputs with no AI call, such as a plain sales figure, have no event to attach to
today; that needs a small change, designed when the first one is built.

### 4. How RSI changes things by itself

One loop, merged from this record and from 0435 and 0437. The founder chose "Fully on its own" here and "Auto-apply broadly" there
(code included, gated by tests and rollback), so both plans already agreed on how free it is.

| # | Step | What must be true to go on |
|---|---|---|
| 1 | **Find.** A lead sees a stage failing more than its own past. | The fall shows in grades, not in one complaint. |
| 2 | **Aim.** One measurable target, with its test written before the change. | One target per change, so undoing it removes one thing. |
| 3 | **Change.** One prompt, threshold, tool, model or piece of code, on a branch. | It touches nothing on the founder's list below. |
| 4 | **Prove.** The new test, the full test suite and the required checks pass. | The tests are frozen for the run. If a check cannot run, the answer is stop, never pass. |
| 5 | **Shadow.** Old and new both run on the same live inputs. Only the old one reaches people. | It wins 21 of 30 decided pairs, and is worse on no Safety or Numbers grader. Each further try on the same problem needs 33 of 50. |
| 6 | **Release in stages.** The demo house, then one house, then all. Code goes in by pull request, never a direct push. | Grades hold at each stage. |
| 7 | **Watch.** It goes back to the old one by itself if grades fall. | A working signal after release. |
| 8 | **Record.** What changed, its grades, and what was learned. | Every undo, and every mistake that got through, becomes a new test case. |

By luck alone, 21 of 30 happens about 2 times in 100. A loop that tries many changes will meet that luck more often, which is why
later tries need more. The pass marks are still open (see below).

**Only the founder changes these.** A loop cannot be held by something it can rewrite:

- tests and graders already accepted, and the pass marks;
- the required checks, the merge checks, and permission or hook settings;
- spending limits, and the way back (rollback) itself;
- database changes, because undoing the code does not undo the data.

**Two limits, approved by the founder 2026-12-19:**

- **A loop never changes the graders that score it.** Otherwise the easiest way to improve is to grade more softly. Another team's
  loop may *propose* a change to a grader; the founder accepts it.
- **A restaurant's own approvals stay the restaurant's.** Manager approval of a draft that promises to buy is the customer's
  control, so RSI does not remove it.

**Brakes.** Each loop has a daily limit on spending and on number of changes. One switch stops every loop.

**Before it is switched on, all four must exist** (they do not all exist today):

1. every gate has a test that feeds it something bad and sees it fail;
2. "could not check" stops the loop;
3. going back has been rehearsed, and is rehearsed again each month;
4. the signal in step 7 works.

**What the merge settled**

| Where the two plans differed | Now |
|---|---|
| Who may change a grader: another team's loop, or the founder | Another loop proposes, the founder accepts. The stricter one. |
| What proves a change: tests before, or a live comparison | Both, in that order. |
| How it reaches people: at once after winning, or in stages | In stages. |
| What guards code changes | This record named the ADR 0090 audit in CI. The other branch retires that workflow, so it is now the required checks and the local merge hook. |

### 5. What "live only" means

With no live use there are no grades, and RSI changes nothing. Code graders can be unit-tested before that, but no made-up case
ever counts as a grade. Pairs count only when live inputs arrive, so speed depends on use.

### 6. Our own models

Later, and one grader at a time, starting with the AI graders that people's actions can label (for example tone, from edits
before sending). Suggested bar: 1,000 real labels, and the new model must beat the bought one on cases it never saw. Before any
training we need restaurants' permission to train on their data, and a check of each AI provider's terms.

### 7. Build order

"All" is met by building shared graders, since each reaches many softwares at once.

| Step | What | Reaches |
|---|---|---|
| 1 | Find why AI logging stopped on 2026-11-02 | Everything below |
| 2 | Draft outcome graders O1, O2 | Email drafts and communications |
| 3 | Code graders: Numbers, Truth T1 T2 T5, Safety S1 to S4 | Email, orders, invoices, analytics figures, reports |
| 4 | Stage records for each agent | All 24 agents |
| 5 | AI graders: Truth, Language, Outcome O7 | Reports, emails, advice |
| 6 | Leads and orchestrator | Whole tree |
| 7 | The four "before it is switched on" items in §4 | The loop |
| 8 | RSI loop, first on prompts, then on the rest | Wherever 30 pairs exist |
| 9 | Our own models | Wherever labels are enough |

## Consequences

- Easier: one new grader improves many softwares at once, and a failure names its stage.
- Harder: a wrong shared grader is wrong everywhere, so the graders need tests of their own.
- Given up: speed. With live data only, a quiet software may never reach 30 pairs.
- Revisit if 60 days after step 3 no agent has 30 graded pairs; then simulated cases are worth reopening.

## Step 1 result (2026-12-19, read-only production queries)

AI logging stopped because use stopped.

- Orders, letters, documents, menu items, Ask AI questions and AI events all have their newest row on 2026-11-02. None has a row since.
- 777 of the 786 AI events belong to two simulated houses: Tuzlu Rüzgar (735) and Sim Meyhouse (42). Nine belong to other rows.
- The database accepts writes (731 notifications since 2026-11-03), `service_role` still holds INSERT on both ledgers, and the
  live gateway answers healthy and ready.
- `email_watch_state` has 0 rows, so no mailbox watch is recorded there. Other mail doors were not checked.
- Not proven: that a new AI call would be logged today. No call has been made since, and the agent service's health was not checked.

This changes §5: the "live" history was almost all simulation, so waiting for live use means waiting for a first active restaurant.

## Open before this is locked

0. Whether simulated restaurants working through the live product may count as grades, kept labelled and apart from real ones.

1. The pass marks in §4 (21 of 30, then 33 of 50). Proposed replacement: score quality, effectiveness, coverage and influence,
   and judge a fix by the size of its gain, not by wins. See [[08-softwares/GRADING-PARAMETERS|Grading parameters]] §5; on made-up cases, 21 of 30 passes a small real gain
   only 13 to 19% of the time.
2. A home for three agents no software note claims: `negotiation_playbook_agent`, `inequality_detector`, `compliance_agent`.
3. Whether this closes OD-03 and OD-52. It keeps `BaseAgent` for messaging and adds grading beside it, so no outside framework is needed.
4. Retire-to-write (CLAUDE.md §4): no document has been picked to retire for the Grader catalog or Grading parameters.
5. The starting values marked † in Grading parameters: quality weights and zones, influence levels, spreading rings, learning weight,
   orchestrator trust, memory bar, grader bar.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-19 | — | Created as Proposed. No separate adversarial pass has been run on it yet (CLAUDE.md §3). |
| 2026-12-19 | Aldemir (founder) | Approved the design, including the two limits. Step 1 started. |
| 2026-12-19 | Aldemir (founder) | Asked for measured parameters in place of right or wrong, with retrace and diff. Grading parameters written; its values are not decided. |
| 2026-12-19 | Aldemir (founder) | Moved the focus from money to output quality, effectiveness, coverage and influence, with analytics that show self-improvement. |
| 2026-12-19 | Aldemir (founder) | Asked for more eval sets and better harness analytics. 2,480 cases built and scored: [EVAL-SETS](../08-softwares/EVAL-SETS.md). No product code changed. |
| 2026-12-19 | Aldemir (founder) | Asked for every software to be covered and supervised, with simple scenarios. 95 written, at least one per output: [SCENARIOS](../08-softwares/SCENARIOS.md). |
| 2026-12-19 | Session | Renumbered from 0434: another open branch holds 0434 to 0437. Its 0435 (the system ships its own changes) and 0437 (how to keep that safe) cover the same loop and must be merged with this record before either is locked. |
| 2026-12-19 | Aldemir (founder) | Said to merge the two plans. §4 rewritten as one loop holding both. Still Proposed: the founder has not read the merged text, and no adversarial pass has run. |
