# 0364 — The lab runs its no-house work first; a guest tasting waits on four founder answers

- **Status:** Proposed 2026-11-11. Decided by the session under the founder's delegation of 2026-11-11 (his answer to the OD-261 question: *"I'll leave it to you. Create a projection pathway in priority order think what is needed fully in order to have other features, work in parallel if needed."*). It is not his pick; a lock is his.
- **Date:** 2026-11-11
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** flavor lab, OD-261, pathway, priority order, guest tasting, blind tasting, stated preference, attested-real list, preflight, measurement kit, LCBO, Vinmonopolet, rating capture, guest domain, crowd favourite, dependency chain
- **Links:** ADR 0363 (reopens the lab; this record answers its fork OD-261). ADR 0342 (the park; uncommitted file in the worktree `~/Projects/worktrees/docs-park-taste-prediction`). ADR 0263 (lab rulings 1–30; on branch `ws/wine-inventory-6051ef`, not on this branch). ADR 0181 (the guest domain is reserved, not built). `research/flavor-lab/liking-study/FINDINGS.md` §7–§8 and `REVIEW.md`.

## Context

ADR 0363 reopened the whole lab and left open which item runs first (OD-261). The liking study recommended one: a blind tasting on a real drinks list where guests split, with a preference question asked first, because no public dataset can test that for wine, beer, spirits or cocktails. The founder delegated the choice and asked for the full path in priority order, including what later product features need.

Three research passes and one adversarial pass were run on 2026-11-11 (workflow `od261-lab-pathway`). The session's first ordering did not survive the adversarial pass. This record holds the ordering that did.

## Options considered

1. **Run the guest tasting first** (the study's recommendation, and the session's first proposal). Rejected as the *first step*: it needs 120 to 250 guests, and no file names a house, the tasters, consent wording or an alcohol rule. Those are the founder's to answer. It stays the lab's target experiment.
2. **Crowd-favourite baseline from the house's sales history first.** Rejected. The study's crowd favourite is a score a guest gives after tasting, not a sale. Sales follow the label, and expectation from the label matched tasted liking on 56.9% of pairs. A sales best-seller already exists in the product and belongs to operations. No rating table exists in the schema.
3. **Measurement-kit pilot first.** Rejected as first, kept in the path. It measures chemistry, not liking, and waits on the founder's attested-real list (ADR 0263 ruling 28).
4. **Measurement kit last or never** (in the session's first proposal). Rejected. The founder ruled *"Yes, plan a pilot"* (ADR 0263 lines 239–241). The kit is the only measured key for stocked Turkish wines, and item features are the only head start for an item nobody has rated yet.
5. **Send the LCBO and Vinmonopolet requests first.** Rejected as first. They return trait answer keys, not liking. LCBO terms forbid commercial use, so the result is evaluation-only. Vinmonopolet is a terms document to read; registering is a separate founder yes.
6. **A cheaper experiment that answers the same question.** None found. A preference question without a tasting measures no liking; a sales natural experiment fails on the 56.9% point.
7. **Stages in dependency order: no-house work now, founder answers next, tasting after** — chosen.

## Decision

**1. The first lab work is everything that needs no house and no founder answer. It runs now, in parallel.**

| Item | Where | Produces |
|---|---|---|
| Tasting protocol | `research/flavor-lab/next/TASTING-PROTOCOL.md` (written 2026-11-11) | Items, questions, recording sheet, sizing, analysis plan fixed before any pour |
| Measurement-kit plan | `research/flavor-lab/next/KIT-PILOT-PLAN.md` (written 2026-11-11; prices are web estimates to re-quote) | Cost, procedure and consent, as ADR 0263 line 241 requires before a pilot |
| Shuffled-data check for question-based lifts outside coffee | liking study | Done 2026-11-11: only the cross-category habit result and one 16-product result clear it; beer traits and guacamole demographics do not |
| LCBO request draft; Vinmonopolet terms read | `research/flavor-lab/next/DATA-REQUESTS.md` | Done 2026-11-11: a draft for the founder to send to LCBO's records office (terms allow personal, non-commercial use only). Vinmonopolet needs registration and its terms are a PDF that was not opened, because saving it counts as a download under ruling 24; the recommendation is not to ask for registration now |
| Export v1 person-column fix; three record corrections | lab branch `ws/wine-inventory-6051ef` | Blocked: that branch is frozen by a standing instruction. Needs the founder to unfreeze it or name a new branch |

**2. Four founder answers gate everything that touches a house.** Filed as OD-263.

- Run the preflight and attest which house ids are real (ADR 0263 ruling 28). It gates the kit pilot, the staff tasting slider, the production export and any house tasting.
- Which house and which list.
- Who tastes: guests, staff, or invited tasters. How many sessions.
- Consent wording and the alcohol limit per taster. The protocol proposes four pours of about 30 ml; no rule in the repo sets a limit, and whether free pours are lawful where the house is was not checked.

**3. The tasting runs once those are answered.** Sizing by simulation on the four-coffee data (`research/flavor-lab/liking-study/results/tasting_power.v1.json`, 80 random groups per size, analysed as the tasting will be):

| Tasters | Chance of showing an effect as large as coffee's | Smallest true lift shown 4 times in 5 |
|---|---|---|
| 120 | 73% | 0.15 |
| 250 | 96% | 0.10 |
| 350 | 100% | 0.07 |
| 500 | 100% | 0.06 |

This replaces the figures first written here (122 tasters for a lift of 0.10, 489 for 0.05), which a research agent derived from a formula and which were too low for the larger lift.

The target is about 250 guests on four items, tasted blind, order randomised per guest, questions answered and time-stamped before the first pour. The lab's existing code analyses it with one added scale entry. A taster-sip trial runs in the same sessions: it is a service change and needs no data. The kit pilot can run in the same house in the same weeks.

**4. What comes after depends on the result.**

- Lift holds on that list: ask the question verbally or on paper on that list. It does not go into an ordering screen. ADR 0181 holds the guest domain unbuilt until U10 exists and the founder says build.
- Lift does not hold: the list is crowd-favourite only. The claim for drinks is then narrowed to lifts below the detectable size, and the lab's case for personal prediction rests on one coffee dataset.

**5. The product features wait on one thing the lab cannot supply: a score a guest gives after the item.**

The chain, in order, each needing the one before it:

1. Rating capture. Missing. No rating table exists. It is "Rate dish" in the guest MVP (`FUTURES.md` lines 192–193), inside the guest domain ADR 0181 holds.
2. Crowd favourite by score, per list.
3. Per-list check that a question or a guest's own scores beat the crowd favourite on held-out guests. Needs a few hundred scores on the list.
4. One preference question on lists that pass, with 160 to 320 past guests who answered and scored.
5. A guest's own earlier scores, through the existing guest-to-check link.
6. Remember what a guest had. Waits on OD-163 (what the platform keeps about a person).

The tasting in ruling 3 is the only step that tests stage 4 without waiting for stage 1. Not worth building at any stage, on the study's evidence: demographics, personality quizzes, prediction from chemistry alone.

## Consequences

- OD-261 is closed by this record. OD-263 is opened for the four founder answers.
- Nothing here builds product code, reads production data or creates a guest table.
- The lab's first deliverables are documents. No measurement of real guests happens until OD-263 is answered.
- The prior for the tasting is weak and stated: the one wine set in the study (251 people) established nothing, and the positive result rests on one dataset from an enthusiast audience.
- **Not verified:** the sizing assumes the new list has the coffee list's spread between tasters; current production sales coverage (no production read is allowed); the kit's price; LCBO response time; whether rating capture exists in the mobile app outside the migrations.
- **What would reopen this:** the founder picking a different first item; a house and tasters becoming available sooner than the documents; ADR 0181's guest domain being unblocked, which would make rating capture the first step for every later stage.

Retire-to-write: this record retires the OD-261 row of `OPEN-DECISIONS.md`.

## Review trail

| Date | PR | Event |
|---|---|---|
| 2026-11-11 | — | Created under delegation. Research: three passes and one adversarial pass; the first proposed order was overturned |
| 2026-11-11 | — | First batch started: tasting protocol written, sizing replaced by a simulation, shuffled check outside coffee run |
