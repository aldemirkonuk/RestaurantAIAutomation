# 0350 — Punches pre-fill the day-end sheet, and a manager marks every shift

- **Status:** Proposed (2026-10-31)
- **Date:** 2026-10-31
- **Decider:** the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), not his pick; how far it reaches is OD-242 (open), and a lock is his. It answers OD-235.
- **Keywords:** punches, day-end sheet, confirmed hours, recorded_break_min, labor_cost, Art. 68
- **Links:** [research](evidence/0345-floor-checker-research.md); [ADR 0345](0345-floor-checker-is-ported-into-mudavym.md); ADRs 0215 and 0218 (Locked; cited, not edited). Open: OD-193, OD-236, OD-243. [2026-11-01: the build steps: [`floor-checker.md`](../08-softwares/floor-checker.md) § §2 Build plan › PR5. Punches and Food-up data.]

## Context

ADR 0215 plans a day-end sheet on which a manager marks each planned shift, "the attendance sheet (puantaj) without a clock" (`0215:1231-1233`). The founder's *"Punches on /team"* (pick 10, evidence § 3.4 › Q3) brings the clock. What punches do to the sheet is OD-235, which ADR 0345 § The founder's rulings, 2026-10-30 (five calls, § 3.1-3.5) and 2026-10-31 (§ 3.6, § 3.8) leaves open.

The paths: (A) punches shown beside the plan only, every change typed; (B) punches pre-fill the sheet, and the manager still marks every shift; (C) punches are the confirmed hours. The 16:57:03Z question offered *"Pre-fill, manager confirms (Recommended)"* and *"Show beside only"*; its result, *"Tool permission request aborted"*, picked neither; then his goal took effect (evidence § 3.10 › Q1, › His goal, verbatim).

## Decision

**The call: (B), shaped.** Punches pre-fill ADR 0215's day-end sheet, and a manager marks every shift. This is the executor's call under the founder's 2026-10-31T16:57:09Z delegation, not his pick. Every rule below is part of that call. A rule that leans on OD-193 or OD-236 names it and leaves it open. Code paths are under `apps/api-gateway/src/` and migrations under `supabase/migrations/` unless another root is named.

### The sheet pre-fills from punches; the punched span

ADR 0215's day-end sheet (`0215:1231-1233`), when it is built, opens each planned shift with its punched start and end, beside the planned ones. So under (B) the confirmed hours the month-end export hands to payroll (`:1239-1240`) open from the punches, not the plan, unless the manager changes them.

- A punched time is its punch's instant on the house's clock, `houseFrame`'s: the house's zone, else its country's only zone (`common/house-frame.ts:212-228`; ADR 0215 item 26, `0215:809-811`), rounded to the nearest minute, a half minute up. Every span and break below is read from those minutes. A planned time is placed as `shiftWindow` places it (`notifications/producers/shift-window.ts:79-117`): an end at or before the start runs past midnight, a time the fall-back night holds twice is its first occurrence, and one in the spring-forward gap is read on the offset after the change, an hour earlier on the clock (`zonedWallTimeToInstant`, `calendar/reminder-window.ts:69-80`).
- The span the sheet confirms, punched or typed, and every break check on it, follow /team's span rule: today the wall clock, `hoursBetween` (`team/pay-rules.ts:927-931`), later whatever OD-193 settles; this record does not settle it. Elapsed time is shown on the punch display. A row the clocks change inside shows both, flagged, and can still be marked.
- A row's end opens empty, the punch shown, for planned and own rows alike, when:
  - its span, first in to last out, is 24 hours or more, which a wall-clock span cannot hold, or its counted and elapsed spans differ by more than the clock change, as a short row across a fall-back hour does;
  - its punched end is later than the planned end by more than the planned span;
  - its last clock-out falls after the service day it sits on has ended, and its planned end, if any, does not; OD-236 sets the service day, which today, with no venue's hours recorded, ends six hours after the midnight ending its date (`notifications/producers/service-day.ts:51`);
  - PR9a's forgotten clock-out flag names its punch.

  Its start opens empty when it is earlier than the planned start by more than the planned span. So a forgotten clock-out closed at the next arrival (PR5 keeps one open punch per person per house) cannot confirm in one mark once its service day has ended or PR9a has flagged it.
- With no house zone (`houseFrame` resolving none) or a failed read of the house, no punch is placed on the clock, and nothing is matched or pre-filled:
  - A planned row whose person has no punch from a day before its date begins in UTC to a day after the next date ends there, wider than every zone's clock, opens as not punched; any other opens its times empty, the punches shown. No own row opens; the sheet counts the punches waiting for a zone.
  - The tap is not offered: /team's clock with no zone reads at an edge of the band (`pay-rules.ts:231-249`), and no person's device zone stands in for the house's.
  - Today that is the one real house: ADR 0149 records its `restaurants.timezone` NULL (`20260903170000_a_default_is_not_an_answer.sql:189`), and its country, US, keeps many zones (`0149:388-393`). Until an owner or manager sets Settings › Time zone (`settings/settings.controller.ts:378-389`), no punch there reaches its sheet; for that house the keystroke is the founder's.
- A failed read of the punches or of the roster pre-fills nothing and offers no mark until it succeeds: only the punch read tells an unpunched row from a punched one, in a house that records no punches too, and only the roster read tells a removed person's rows (a failed roster read raises in `assertOnTheRoster`, `team/team.service.ts:504-505`).

### Breaks

- The break opens from the row's closed *On break* / *Back* pairs (› Empty times) when it has any, as their sum in whole minutes, the unit /team accepts (`team/schedule.service.ts:643-647`); an open pair adds nothing, and pairs totalling 0 count as none, so a stray double tap is not read as "no break taken". Punches are read as they stand: a corrected punch is its chain's newest row, with that row's times and shift link (PR5's `corrects_punch_id`), and a *Back* pairs with the newest row of the *On break* it resumes.
- With no closed pair, the break opens from `recorded_break_min` when that is set, 0 included, labelled on a punched row *on record, not punched*, and not blocked. The pairs come first because the record can be older than the day's punches: /team records a break when a shift is planned (`createShift`, `schedule.service.ts:663-672`, `:703`), and Copy week carries it (`:421-437`; ADR 0215 item 11, `0215:370-372`).
- A row with both that differ shows the break on record beside the pairs' sum, flagged, and can be marked only once the manager picks one or types another. A break on record equal to the pairs' in-window sum (the tap's own write, below) is not a difference.
- With neither, the break is left NULL, never pre-filled as 0: NULL, 0 and n mean nothing recorded, no break taken, and n minutes (`20261201110100_a_shift_over_four_hours_has_a_break.sql:17-21`), and /team counts NULL as Art. 68's assumed minimum (`pay-rules.ts:1013-1022`; 0215 item 10, `0215:345-355`).
- This pre-fill and pick 3's tap read every closed pair as unpaid break, Art. 68's reading, which /team applies to every house (`pay-rules.ts:1013-1034`). Under US federal rules a rest of about 20 minutes or less is hours worked (29 CFR 785.18), and nothing yet gives a house its own country's labour rules.
- So the pairs pre-fill a break only in a Turkish house, one whose `restaurants.country` resolves to `TR` (`resolveHouseCountry`, `organizations/house-state-country.ts:326`; ADR 0117 Q33): 'Turkey' or 'Türkiye', the spelling two houses held when last measured, 2026-09-05 (`price-index/jurisdiction.ts:82-84`). Unresolved text, or a failed read, is not Turkish.
- Elsewhere, an unset country included, a row with closed pairs opens its break empty, each pair, their total and any break on record shown, and so does a punched row with no closed pair and no break on record, since NULL would confirm Art. 68's assumed minimum against the punched span. The manager types the break, which makes the row *changed*; the field says the minutes typed are taken off the hours as unpaid break.
- In every house, an own row with no closed pair opens its break empty, since no shift holds a break for it. A row a split pair borders (› Empty times) opens its break from its own closed pairs, flagged, and empty when it has none: its break was taken in the gap, and NULL would count Art. 68's minimum on top of it.
- The cost: outside a Turkish house, and in one with no country set, a punched row's break is typed.
- Owed with per-house labour rules, not changed here: which pairs are a break outside Turkey, and /team's own figures (its assumed minimum in `labor_cost` and its "break under the legal minimum" label, 0215 item 10). An unpunched row keeps 0215's sheet (› Empty times).

### Empty times

- Besides the cases above, only a missing time opens empty, and no time is guessed: a punch with no clock-out opens its row's end empty, and so does a row whose last punch closed on *On break* with no *Back*, since a break's start is not the shift's end.
- Which row a punch opens under is read when the sheet opens, by person and time. Only a plan row in a presence state, not open and not called out (`isPresenceState`, `shift-window.ts:68-71`), is matched, as PR5 links a punch. Its shift link, set once at the tap, only breaks ties, since a shift can change hands after it (a cover, `schedule.service.ts:930-947`; a new person, `:728`).
  - A punch, one interval in PR5, opens under the person's planned shift whose window it overlaps the most; ties go to the shift its link names, then to the earlier planned start.
  - An open punch is matched on its clock-in: under the shift whose window holds it, else under the person's next planned start within that shift's planned span after it.
  - A punch that overlaps no window takes the row of the punch before it in its presence that overlaps one, else of the one after; a presence is a punch and the *Back*s that resume it in turn. It joins only when the time between it and that row's planned window is no longer than the planned span.
  - Otherwise the punch opens in an own row (below).
- A closed pair is a break of the row both its punches open under. A pair whose punches open under different rows is no break: its *On break* is the earlier row's clock-out and its *Back* the later row's clock-in, both rows show its times and are flagged together (› Breaks), and it gives no tap.
- A row of two or more intervals with no closed pair between them (an *On break* then a plain Clock in, or a Clock out then a Clock in) opens on its first in and last out, each interval and gap shown, any closed pairs' sum beside them, and its break opens empty, since a gap is neither worked time nor known to be a break. The time between two rows of one person on one day is shown between them and belongs to neither, so no mark confirms it.
- A row opens only its person's punches in that house (a punch's member is a `team_members` row). Rows of one person whose times overlap are flagged together, and a mark that would overlap that person's confirmed hours is refused.
- A planned row sits on its `shift_date`, an own row on the service day of its first clock-in (OD-236). Neither is split at midnight, so a night past a month's end reaches the export with the day it started.
- A planned shift with no punch opens on its planned times, marked not punched, as 0215's sheet is planned, so in a house that records no punches every row does; a failed punch read still holds them. A called-out row shows as called out, takes no mark and confirms no hours; a punch over it opens in an own row, flagged beside it.
- A punch matched to no planned shift opens in an own row, marked punched, not planned. PR5's nullable shift link allows it, and every punch is one in a house that plans no shifts (`shifts` was last measured empty in the one real house, `0218:40-41`).
  - An own row is one presence inside the service day of its first clock-in, and its closed pairs are its break. A *Back* after that day has ended starts a new own row, dated as a Clock in at that time would be, and its pair is split.
  - It is marked like any row, its hours confirmed on the sheet against the punch and the person. It is never dropped and never confirms itself, and the punch is kept either way.
  - It creates no /team shift, so no unpunched row appears for it and nothing prices `labor_cost` from it: /team's labour cost leaves out worked time no plan held, which is pick 10's option text "wages stay on planned hours" (evidence § 3.4 › Q3), while those hours still reach payroll through the sheet.
- A removed person's unmarked rows leave the manager's sheet, a punch under their kept shift and their own rows alike. The owner marks them in the former-staff history; in a house with no owner row its managers do, as main's routing falls back (`areas/area-routing.ts:192-197`; `0218:107-108`).
  - ADR 0215 item 22 keeps a removed person's shifts there, hidden from the team views (`0215:599-617`; `listFormerStaff` asserts the owner, `team.service.ts:1892`), and /team answers a by-id write to one with a 404 for a manager and an owner alike (`assertOnTheRoster`, `:494-516`; `0215:713-718`). The mark is the sheet's own record, not a write to the kept shift.
  - The manager's sheet counts the rows that wait. They are never dropped and never confirm themselves.

### A manager marks every shift; retention

- The manager marks every shift *worked*, *changed* (start, end, break) or *no-show* (`0215:1231-1232`), save a removed person's rows and a called-out row (› Empty times). Each row shows its planned and punched times side by side, with the gap between them. *Worked* confirms the times the row opened with; any edit makes it *changed*.
- In a Turkish house each row names a break under the legal minimum for the span it confirms, by /team's rule (`breakUnderMinimum`, `apps/web/src/pages/team/next/tm-format.ts:282-287`; `art68MinimumBreak`, `pay-rules.ts:970-975`), not the planned span /team's own flag reads (`apps/web/src/pages/team/next/WeekGrid.tsx:172-182`). Elsewhere a row names no legal minimum.
- A row with a time or its break empty cannot be marked *worked*: the manager types what is missing, which makes it *changed*, or marks *no-show*; nothing fills it from the plan.
- There is no bulk confirm, and nothing confirms itself. A punch that differs from the confirmed hours is kept as it was (append-only, PR5), beside them.
- Every punch is kept on the terms of his pick for a leaver's floor figures, *"Keep, owners/managers only (Recommended)"* (evidence § 3.8 › Q2):
  - Owners and managers see a removed person's punches wherever punches are shown. The sheet's rows for them are pay records, item 22's owner-only history (› Empty times): the option text's "like their shifts on /team" names a history item 22 shows the owner alone, so each rule holds where it governs.
  - Nothing is deleted or anonymised until counsel answers ADR 0218's retention item (`0218:571-575`, which names only that ADR's house-log rows).
  - A punch is not on ADR 0215 item 20's five-year clock, which names a removed person's shifts and leave requests (`0215:457-462`); a shift that job deletes leaves its punches with their times and person (PR5's `ON DELETE SET NULL`), so a leaver's punched times outlive the shift the clock ends, until counsel answers.
  - Holding every punch to that pick is the executor's call under the founder's 2026-10-31T16:57:09Z delegation: the option text puts deleting or anonymising behind counsel's answer, which item 20's clock would pre-empt for a floor figure.

### No punch re-prices a shift

No punch re-prices `labor_cost` by itself; Clock in, *On break* and *Back* price nothing. The one path from a punch to it is pick 3's manager tap (below).

- The tap records the in-window minutes the manager confirms, and `updateShift` re-prices `labor_cost` in the same UPDATE (`schedule.service.ts:771`, `:812-841`), on the planned span less the minutes recorded (`laborCost`, `:603-625`). That keeps wages on planned hours, on the executor's reading of pick 10's "wages" as /team's `labor_cost`: Mudavym computes no pay and hands hours over (`0215:1223-1225`).
- Otherwise only /team's own writes price a shift: creating, editing, covering and copying (`schedule.service.ts:699`, `:812-833`, `:1015-1061`, `:443-445`; a call-out's cover goes in unpriced, `:946-947`), and the removal split and hand-over (`pay-rules.ts:510-518`; `20261201130000:105-110`; `20261202120000:121-124`, `:149-155`).

### What ships now, and the tap

- After *Back*, a manager records the row's break on the planned shift the punches open under (› Empty times), through the existing `PATCH shifts/:shiftId` (`team/team.controller.ts:252-260`): `updateShift` (`schedule.service.ts:711`), which needs manager access (`:717-724`; `team.service.ts:227-238`).
- The field is the shift's whole break, not the newest one alone: `recorded_break_min` is one total per shift (`20261201110100:29-30`), and `updateShift` writes the minutes sent as its whole value (`schedule.service.ts:764-771`). It opens on the part of all the row's closed pairs inside the planned window, placed as the sheet places it, so a second break adds to the first.
  - An open pair, a split pair, an in-window total of 0 and an own row give no tap.
  - The full sum goes only to the sheet, against the punched span.
- Before the write, the tap shows each pair's times, the total, the minutes outside the window, the break on record and the total it will write, and in a Turkish house the planned shift's Art. 68 minimum, labelled as for the planned span; elsewhere it says the minutes are taken off /team's labour cost as unpaid break. The manager confirms in one tap or edits the minutes first, so it is never confirmed unread. It opens filled in every house because it prices /team's labour cost, not the hours payroll gets (› Breaks).
- The tap is offered again when the shift's planned times change after it, so a widened shift is not left pricing a clipped break.
- When /team refuses the write (a break as long as the planned shift, 400, `schedule.service.ts:642-647`; a removed person's kept shift, 404), nothing is written and the tap says why. A failed write says it was not saved and is never retried by itself.
- A total under the minimum is recorded as taken, and /team names it "break under the legal minimum" (`0215:353-355`); recording the minimum instead would be an answer nobody gave (ADR 0020).
- This is pick 3's option text, "The manager can record the break on the shift in one tap" (evidence § 3.4 › Q1), in every house. The waiter's own taps write nothing to /team.

## Options considered

Each rejection here is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242).

- **(A) Show beside only:** pick 10's text as written ("your 'interworkable with /team'", evidence § 3.4 › Q3); the manager retypes times the floor holds. (B) goes past it.
- **(C) Punches are the confirmed hours:** a tap becomes what ADR 0215 hands payroll (`0215:1239-1240`).
- **A bulk confirm, or auto-approve on agreement:** a gamed tap reaches the export unseen.
- **A floor break that never writes `recorded_break_min`:** refuted by an adversary pass; it drops pick 3's tap.
- **The research's one-tap adopt** (not kept in the repo), the punch a chip on a plan pre-fill: (A) with a button; an unread row confirms the plan and drops the worked time. Under (B) it confirms the punch, so each row shows its gap.
- **Pre-filling 0:** it says "recorded as no break taken" (`20261201110100:20`), an answer nobody gave (ADR 0020).
- **The record ahead of the pairs:** a planned or copied break would hide the floor's.
- **Elapsed time on the sheet alone:** OD-193's open path (b); a clock-change night would get two hour counts.
- **Blocking the mark on a clock-change night:** fudged times would get past it, settling OD-193 by hand.
- **A fixed line** (16 hours, or 0215's 11-hour day): it blocks real doubles in long-shift houses, misses forgotten clock-outs in short-shift ones, and the 11-hour day is Turkish law.
- **The next refused Clock in as the signal:** a refused tap leaves no row.
- **The adversary's start-first, end-later window:** it sits an hour off the floor's.
- **The manager's device zone:** a person's zone, not the house's clock.
- **Joining a presence with no bound:** a *Back* the next day makes an 18-hour break.
- **The calendar date for an own row:** a 00:45 clock-in after a late close lands on the next day's sheet.
- **A manager marking a leaver's row where an owner exists:** it breaks ADR 0215 item 22's owner-only history.
- **The five-year clock for punches:** it ends a record before counsel answers, which his pick waits for (evidence § 3.8 › Q2).
- **Re-offering the tap whenever the record differs:** a deliberate edit is nagged forever.
- **Not carrying a tapped break in Copy week:** it changes Locked ADR 0215 item 11 (`0215:370-372`).
- **A Turkey-only tap, a US-law line, round 1's tap-then-type:** the first drops pick 3 outside Turkey; the second ships a legal reading counsel has not read; the third narrows pick 3 on a scope OD-242 leaves open.

## Evidence

- Pick 10's option text says "the /team week shows punched times beside planned ones" and "It amends ADR 0215; wages stay on planned hours" (evidence § 3.4 › Q3). Reading "wages" as `labor_cost` is the executor's reading (`0215:1223-1225`). On it a pre-fill keeps wages on planned hours: `labor_cost` stays the planned span less the counted break (`laborCost`, `team/schedule.service.ts:603-625`). Read as the hours payroll pays on, it does not; that part goes past pick 10 as the executor's call under the founder's 2026-10-31T16:57:09Z delegation, which he can overrule in the ADR 0215 bracket's own PR.
- The sheet is not built. At `origin/main` `ce1ecaaa5`, `git grep -E 'confirmed_hours|attendance|puantaj|shift_punch|clock_in|clocked_in'` over `supabase/migrations` and `apps/api-gateway/src` finds no file; a case-insensitive `clock-in` finds only lines saying there is none (`notifications/producers/roster.ts:16`, `:76`, asserted at `goal-reached.producer.spec.ts:155`; `shift-window.ts:44`). So no figure changes today.
- The gamed tap: once check-ins are management evidence, staff tap from the pass or for each other, and the system produces "confident, false compliance data" (`.planning/01-org/product/product-vision/teams/service-floor/service-floor-premortem.md:49-52`). A manager marking every row keeps a tap a draft.

## Consequences

**Retire-to-write (CLAUDE.md §4).** This file is the one decision record §5 requires. It retires no document. Whether retire-to-write binds a new ADR is OD-243 (open).

- **Easier:** a punched row with its break known confirms in one mark.
- **Harder:** outside a Turkish house a punched row's break is typed; with no house zone (today the one real house) no punch reaches the sheet until Settings › Time zone is set.
- OD-235 stays open in the register, answered here; OD-237 stays open.

### What the build changes

- **ADR 0215 is not edited here.** Its bracket goes in its own PR for the founder's review, naming the owner's mark and the managers' fallback, the called-out row, and the visibility split. The pre-fill is not built before it merges.
- **The PR5 lane** (local at `dafeb8134`), before it pushes: its cites of ADR 0345 by decision and line in `20270201140000_a_shift_is_punched.sql` (header, refusal and function comments, and the table comment at `:461-462`) and its claims row re-point to ADR 0350 § Decision and its sub-headings; its tap sentence and pick 10 attribution are fixed.
- **PR5b:** a line beside every Clock in, on My Shifts and /floor/me (on the host OD-237 settles), names each merged use: PR5a's goal notices, PR9's alerts, PR9a's flags, PR10's recorded break, the pre-fill. It asks for no tap.
- **PR9a:** the forgotten clock-out flag names its punch.
- **PR10** ships pick 3's tap and tests these rules.

## Not verified

- **Law.** Turkish labour law (4857 Art. 68), KVKK, US 29 CFR 785.18, California's break rules and the CPRA. Counsel has read none; every country rule is the executor's reading of /team's code.
- **The research and adversary passes:** not re-run; kept outside the repo.
- **Not re-measured:** two houses holding 'Türkiye' (2026-09-05); `shifts` empty in the one real house (`0218:40-41`); its `restaurants.timezone` NULL (ADR 0149; Settings may have set it since); `operating_hours` NULL everywhere (read from a `service-day.ts` comment, not a query).
- **Not measured:** other houses with no zone, or no owner row.
- **Open forks:** OD-236 (the service day, an own row's date), OD-193 (the span).
- **Unbuilt:** PR9a's flag, undesigned (a forgotten clock-out closed inside its service day and planned span is caught only if it fires); the former-staff mark, waiting on the ADR 0215 bracket.
- **Clock-change placement:** probed with a node copy of main's `zonedWallTimeToInstant`, America/Los_Angeles only (01:30 on 2026-11-01 gave 08:30Z; 02:30 on 2026-03-08 gave 09:30Z); not main's own test.
- **The PR5 lane** is unpushed; not on main: one interval per row, a nullable link set once, the open/called-out refusal, `ON DELETE SET NULL`, `resumes_punch_id`, `corrects_punch_id`, one open punch per person per house.
- **The restored rule** that a row with a time or break empty cannot be marked *worked* came from a pre-consolidation snapshot, not found at `88c30917a`; restored on its merits.
- **No test** yet for the clock-change, 24-hour, outside-window, service-day and no-zone rules, the planned-span bound, the open-punch match or the own-row presence rule.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-10-31 | fork-answer fold | OD-235 answered (B), shaped |
| 2026-10-31 | adversary pass | A floor break with no `recorded_break_min` write refuted |
| 2026-10-31 | judge, OD-235 | ADR 0215 bracket in its own PR; the tap the one path to `labor_cost` |
| 2026-10-31 | judge rounds 3-4, OD-235 | Pairs ahead of the record; an unplanned punch its own row; notice from PR5b |
| 2026-10-31 | judge rounds 5-6, OD-235 | Pairs pre-fill only in a Turkish house; punches kept until counsel answers |
| 2026-10-31 | restructure | Moved out of ADR 0345 |
| 2026-10-31 | decision judge, OD-235 | Span follows /team's (OD-193 open); the tap opens filled in every house; the *worked* rule restored |

Full record: commit `88c30917a` on branch `docs/floor-checker-full-record-2026-10-31` (outside main's history), `.planning/decisions/0345-floor-checker-is-ported-into-mudavym.md`.
