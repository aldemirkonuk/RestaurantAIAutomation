---
type: software
slug: floor-checker
name: Floor Checker
division: restaurant
status: planned
tier: core
routes: ["/floor", "/floor/builder", "/floor/me"]
pages: []
api_modules: [floor]
agents: []
owner_unit: service-floor
updated: 2026-10-31
links: ["[[service-floor-charter]]", "[[service-floor-premortem]]", "[[team-command]]", "[[pos-bridge]]", "[[reports-analytics]]", "[[recommendations]]", "[[notifications]]", "[[SOFTWARE-MAP]]"]
---

# Floor Checker

- **Status:** Proposed (2026-10-31); nothing here is built on main; a lock is the founder's.
- **Date:** 2026-10-31
- **Decider:** the founder for the rulings quoted in §0, ADR 0346's F1 to F7 and ADR 0347's F1 to F5 among them; the executor's design for the PR split, tables, order and every other line. Forks settled after his delegation are the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), not his pick: OD-235, OD-236, OD-238 (ADR 0350, 0351, 0352); the charter's staged entry and pick 11's lot rule (ADR 0345 § Executor's calls); copy and mechanics in ADR 0346 § Decision › D9 to › D11; *Put back* and straight lines (ADR 0347 § Decision › D11, › D12); voids (ADR 0353 § Decision › Voids).
- **Supersedes:** for the floor, the charter's entry trigger, Stages 1 and 2 (`.planning/01-org/product/product-vision/teams/service-floor/service-floor-charter.md:133-139`) and Stage 0 as a precondition (`:129-132`), by ADR 0345 § Executor's calls › The service-floor charter's staged entry; ADR 0346 supersedes its non-goal row (`:69`) and paragraph (`:71-74`).
- **Retire-to-write (CLAUDE.md §4):** this note retires no document; its waiver is [ADR 0032](../decisions/0032-vault-cleanup-cut-line.md) § Retire-to-write waiver — the Floor Checker records (2026-10-31), the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
- **Tree:** Mudavym `path:line` cites are at origin/main `037452ebe`; checker cites at `/Users/aldemirkonuk/Projects/checker` HEAD `5958689` plus uncommitted work.
- **Links:** [ADR 0345](../decisions/0345-floor-checker-is-ported-into-mudavym.md) (the port), ADR 0346 (per-waiter figures), ADR 0347 (the builder), ADR 0350 to 0352 (delegation calls), ADR 0353 (Auto-Paid), all Proposed (2026-10-31); ADR 0348 (Locked); [the research record](../decisions/evidence/0345-floor-checker-research.md), its § 1 and § 2 cites not re-verified. OD-235, OD-236, OD-238 stay open, answered by those ADRs' § Decision; OD-237 is open.

## §0 What it is

Floor Checker tells a manager, live, which tables have been checked on and which are
waiting too long. A waiter taps a table on each visit and gets a buzz on their own phone
when its food is up. Today it is a separate app (Next.js, its own Supabase and Vercel
project). This note is the plan to rebuild it inside Mudavym, with Mudavym's look, its
sign-in, /team's staff and the till's tables, then switch the old app off.

**The founder's words**, verbatim from the research record § 3 (cited § 3.N › Qn); ADR 0345 § The founder's rulings, 2026-10-30 (five calls, § 3.1-3.5) and 2026-10-31 (§ 3.6, § 3.8) gives each option text. A gloss after a dash, or in brackets, is this note's.

- The task, its first sentence (ADR 0345 § Context): *"integrate floor checker folder and its deliverables in a safely and in a right manner to the mudavim.com in a way that all of its software features will pass there, and it will also integrate with all of the data analytics, and also it will take care of everything."*
- Where it lives (§ 3.1 › Q1): *"maybe it could be another subdomain I'm not sure create workflow and research what it sright."* and, after a blank line, *"port into mudavym might be best"*; then *"Port in-SPA (Recommended)"* (§ 3.2 › Q1) — `/floor`, `/floor/builder`, `/floor/me` in mudavym.com, a NestJS floor module, a `/floor/`-scoped manifest, no subdomain.
- Per-waiter figures (§ 3.1 › Q2): *"EVERYTHING"* — score, reports, rankings and CSV ship (ADR 0346).
- The checker's data (§ 3.1 › Q3): *"Start fresh (Recommended)"* — nothing migrates from its Supabase.
- Food-up (§ 3.1 › Q4): *"Include it (Recommended)"*. Who sends it (§ 3.3 › Q2): *"Any staff (Recommended)"*.
- The builder, against ADR 0303's "No drawing" (§ 3.2 › Q2): *"I want to have all features but in mudavym's way oformat and design compatibility, and more features that actually provide with now the addition to the mudavym(IMPORTANT)"* (ADR 0347).
- The waiter's phone (§ 3.2 › Q3): *"Nothing for now"*, not the recommended option — taps only; figures stay with owners and managers.
- Sections (§ 3.2 › Q4): *"Separate floor sections (Recommended)"* — `floor_sections`, not `house_areas`.
- Punches and wages (§ 3.3 › Q1): *"maybe this could be interworkable with /team"*. Alone it is not a wage ruling; pick 10's option text, which he took, says "It amends ADR 0215; wages stay on planned hours" (§ 3.4 › Q3). Reading "wages" as /team's `labor_cost` is the executor's reading; the day-end sheet is OD-235, below.
- New features (§ 3.3 › Q3): *"Yes, research then I pick (Recommended)"*. He then picked all fourteen (§ 3.4): Paid tap; Seating timeline; On-break handoff; Reassignment proposal; Alerts always reach someone; No-show + forgotten clock-out; Manager notes at clock-in; Goal notices name who worked; Builder starts from the till; Punches on /team; 'Out tonight' list on phone; Till vs floor mismatch; Floor trends in Recommendations; Fix staff money leak now.
- Who marks Out tonight (§ 3.5 › Q1): *"Managers + kitchen/bar leads"*. Waiters see the list only.
- Seats (§ 3.5 › Q2): *"Optional seats (Recommended)"* — a dash when unset, never a guessed 2.
- Where a table is added (§ 3.5 › Q3): *"Both, one shared form (Recommended)"* — builder and Settings → Point of sale, one form and twin-table guard.
- A closed till check (§ 3.5 › Q4): *"Auto-Paid, never auto-leave (Recommended)"* — "A closed check marks the table Paid (with one-tap undo for split bills); the waiter still taps Leave. Voided checks and backfills are ignored." Recorded in ADR 0353.
- The money-leak scope (§ 3.6 › Q1): *"Your pick now, rest after #617 (Recommended)"*. Its option text, in the residual (`.planning/tech-debt.d/2026-10-31-fix-analytics-money-routes-need-a-manager.md:17-21`): a follow-up after #617 merges closes the rest the way #617 does (staff keep the page, figures are withheld) and lands before any waiter is invited to the floor phone (ADR 0348).
- ADR 0346's forks (§ 3.7, § 3.8; ADR 0346 § Forks answered), each with its § Decision entry: *"Fix both (Recommended)"* [score corrections, D4], *"Describe the visits (Recommended)"* [score word, D9], *"No, sort only (Recommended)"* [no "#1", D5], *"No, owner/manager only (Recommended)"* [leads see no figure, D2], *"Keep, owners/managers only (Recommended)"* [a leaver's figures, D10], *"Mudavym shows a notice (Recommended)"* [first-sign-in notice, D11] and *"Keep them in (Recommended)"* [hidden tables' seatings, D5; ADR 0347's F4].
- ADR 0347's forks (§ 3.8 › Q4, § 3.9; ADR 0347 § Consequences › Forks answered): *"Merge words, hide twin (Recommended)"* [fold, D10], *"Per-house 'not a table' list (Recommended)"* [D11], *"Yes, same twin rule (Recommended)"* [rename guard, D3] and *"After a scale is set (Recommended)"* [plan distances, D12]. Its F6 was not asked: his Auto-Paid option text answers it.

**Decided after his delegation, not by him.** Questions on OD-235, OD-236 and OD-238, asked 16:57:03Z on 2026-10-31, closed unanswered when his `/goal` took effect (§ 3.10 › His goal, verbatim): *"complete the full integration with ful SOTA and robust connections with the current mudavym structure and foundation. Do not ask me anything just complete it fully."* What it covers is OD-242, open.

- **OD-235, what punches do to wages and the day-end sheet:** ADR 0350 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation; pick 3's recorded break ships in PR10, one tap (› What ships now, and the tap). Built in PR1 (c), PR5, PR5a, PR5b, PR8, PR9, PR9a, PR10, PR11; PR5a, PR9, PR9a and PR10 each add a use to PR5b's punch notice, shown by PR11 beside its Clock in. The pre-fill ships with ADR 0215's day-end sheet, which no PR here builds (ADR 0345 § Consequences › ADR 0215 is untouched).
- **OD-236, when an alert climbs to a manager:** ADR 0351 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation: (A) for late tables (› Late tables), in a chain that passes an absent person at once (› Absence climbs at once), with ADR 0218's manager step (› ADR 0218's manager step). Built in PR9, PR9a and PR10; PR13's per-waiter alerts column counts by it (› What managers see, and attribution).
- **OD-237, a `floor.mudavym.com` alias or an Expo waiter tab:** open, neither built.
- **OD-238, locking ADR 0027:** ADR 0352 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation; ADR 0027 stays Proposed (`0027-push-recipients-are-not-resolved-here.md:3`), its lock the founder's (`:5`); the floor follows ADR 0352 § Decision › The push rule. No web page writes a push device today (`subscribeToPushNotifications`, `apps/web/src/services/api/notifications.ts:287`, has no caller); PR10's manager and PR11's staff opt-ins are the first. Built in PR1's CLAIMS list, PR9, PR9a (cover offer, Call out), PR10 and PR11.

**Division and tier are the executor's assignment, not rulings.** `restaurant`, by ADR
0049's tie-break, primary consumer wins (`0049-ecosystem-division-layer.md:42-48`,
restated at `04-specs/ECOSYSTEM-PLAN.md:49`). The Restaurant row is `ECOSYSTEM-PLAN.md:71`,
and ADR 0049 does not name the floor. `core` follows the S05 and S16 scenarios and
TIER-MAP. ADR 0001 lists Floor Checker among the small softwares
(`0001-mudavym-single-entity.md:31`).

## §1 Features

No floor feature below exists in Mudavym: origin/main has no floor module in
`apps/api-gateway/src/`, no `floor_sections`, `floor_visits` or `meal_runs` migration, no
`/floor` route. Pick 14's part he picked now merged as PR #701 (ADR 0348); its
follow-up after #617 is not built. Each line names its build PR.

### §1a Every checker feature, and where it lands

Board and views (manager):
- Live board of every table: idle, fresh, "Due soon", "Overdue" (`lib/freshness.ts:10`, labels `:21-26`), plus "running behind" (`components/ManagerBoard.tsx:1201-1210`). **PR10**.
- Five floor views, `list | heat | pins | layout | three` (`lib/floor-view.ts:7`; `components/floor/{HeatGridView,PlanPinsView,LayoutBuilderView,ThreeFloorView}.tsx`). List, heat and pins: **PR10**. Layout and 3D need positions: **PR12b**, split from PR12.
- A table's timeline (`app/actions.ts:17`). **PR10**; the picked seating timeline adds to it in **PR13**.
- The log page, its filter and log-event deletion (`app/actions.ts:30`, `:37`; `app/manager/logs/page.tsx`). **PR10**, as a soft delete with an audit row (the checker's is `supabase/migrations/0017_events_soft_delete.sql`).
- Assign a table to a waiter (`app/actions.ts:469`). **PR7** (API), **PR10** (UI).
- Nudge the assigned waiter (`app/actions.ts:515`). **PR9**.
- Late and warn minutes per house (`app/sla-actions.ts:22`; default warn 6, late 10, `supabase/migrations/0001_init.sql:30-31`). **PR3** (`floor_settings`), **PR7**, **PR10**. The defaults are an open fork.
- Waiter detail page (`app/actions.ts:22`; `app/manager/staff/[waiterId]/page.tsx`; `components/WaiterProfile.tsx`). **PR13**, owner and manager only.
- Reports: shift overview, waiter performance, floor tables, alerts and nudges, charts (`components/reports/*`), mock data (`lib/reports-mock.ts:4`, `REPORTS_MOCK_ONLY = true`). **PR13**, on real rows.
- CSV export (`app/manager/reports/export/route.ts`) and the shift report (`components/ShiftReport.tsx`). **PR13**.

Builder (manager):
- Sections: create, rename, delete (`app/floor-actions.ts:94-155`). **PR3** (data), **PR7** (API), **PR12** (UI).
- Tables: create, seating set-up, sync capacity, update, delete, move (`app/floor-actions.ts:197-776`; `components/{FloorBuilder,FloorCapacitySettings,SeatingSetupSheet,SeatingEmptyOverlay,SetupScreen}.tsx`). **PR6a** (shared create route, twin guard) and **PR12** (UI).
- Merge, split and orientation (`app/merge-actions.ts:186`, `:476`, `:584`; `components/MergeOwnershipSheet.tsx`). **PR4** (data), **PR8** (API), **PR10** and **PR11** (UI).

Waiter phone:
- My tables (`components/WaiterHome.tsx`). **PR11**, with **no figures**: the checker prints minutes since a visit (`:348`), dwell (`:899`) and shift length (`:264`); /floor/me shows state words. Whether a table's minutes are a "figure" is an open fork.
- Check in on a table (`app/actions.ts:141`); seat and leave (`:202`, `:242`); claim (`:400`). **PR8** and **PR11**.
- Take over a table with handoff credit (`lib/response-time.ts:7-11`). **PR2** and **PR8**.
- Clock in and out (`app/shift-actions.ts:45`, `:79`). **PR5** (data), **PR5b** (one endpoint shared with /team), **PR11** (button).
- Push opt-in (`app/push-actions.ts:21`, `:52`). **PR11**, writing a `notification_push_devices` row.
- Table quick menu and gestures (`components/TableQuickMenu.tsx`, `useQuickMenuGestures.ts`). **PR11**.
- Food-up: send a "food is up" alert (`app/meal-actions.ts:130`) with a 45 s cooldown (`:29`), acknowledge it (`:302`), list my alerts (`:372`), name the courses (`lib/meal-alert.ts:16`; `components/{MealRunSheet,MealRunAlerts}.tsx`). **PR5** (`meal_runs`), **PR9** (push), **PR11** (inbox). It allows managers only (`:136`); his "Any staff (Recommended)" replaces that. Its refusal when no waiter holds the table (`:184`) is not ported: it goes to the manager step (ADR 0351 § Decision › Food-up; PR9).

Logic (one implementation, in `packages/floor-core`, **PR2**):
- Freshness (`lib/freshness.ts:10`) and handoff credit (`lib/response-time.ts:7-11`).
- Coverage attribution: a waiter owns a table after holding 50% or more of its seated time (`lib/attribution.ts:41-45`).
- Waiter score with decay and the bands `on_pace | watch | needs_review` (`lib/waiter-score.ts:1-11`, `:25`). Shown only in **PR13**, under ADR 0346, whose § Decision › D4 changes the formula.
- Short-seating confirm: Group left under 12 minutes, with fewer than 2 honor check-ins, asks `stayed | quick_leave` (`lib/visit-leave.ts:1-7`, `:39`).
- Heat, adjacency, merge and its orientation (`lib/{heat,adjacency,floor-merge,merge-orientation}`).

Not ported, as Mudavym already has them:
- Bootstrap, invite and accept (`app/admin-actions.ts:21`, `:100`, `:138`) and staff invite, approve, reject and remove (`app/staff-actions.ts:77-317`): /team and its invites ([[team-command]]). Checker profiles key on `auth.users`, one `restaurant_id` each (`supabase/migrations/0001_init.sql:35-37`); Mudavym uses `public.users` and `user_restaurant_access`.
- Landing, log-in and sign-out (`components/Landing.tsx`, `LoginForm.tsx`, `app/auth-actions.ts:6`): Mudavym's sign-in.
- Theme toggle (`app/theme-actions.ts:6`, `components/ThemeToggle.tsx`): the ADR 0169 grounds.
- Its push table (`supabase/migrations/0007_push_subscriptions.sql`): `notification_push_devices` (`supabase/migrations/20260925160500_a_preference_is_kept_once_per_person_per_house.sql:96-120`). ADR 0027: `push_subscriptions` "does not exist and must not be created" (`0027-push-recipients-are-not-resolved-here.md:119`).
- Its `events` table: `floor_visits` plus `system_audit_log` (**PR3**).
- Live refresh by Supabase realtime (`postgres_changes` on seatings, assignments, merges and members, `components/useFloorLiveRefresh.ts:103-106`; shifts and tables, `:110-124`) and a 12 s poll of open shifts (`:33-34`, `:41-42`, `:89-95`; also `StaffLiveProvider.tsx:41`, `:65`): the gateway socket (**PR8**).
- The nudge cron, daily in `vercel.json:6` (`"0 0 * * *"`), every 15 minutes per README `:185`: a per-minute scanner (**PR9**).

Designed in the checker but never built (`EDGE_CASES.md`):
- "Mark paid" (`:18`). It ships as the picked Paid tap (ADR 0345 § His fourteen picks › pick 1).
- "Needs reset", a bussing state after a party leaves (`:16`; no match in the checker's code). Not picked or scoped; an open item.

### §1b The fourteen picked features

Numbered in the rulings record's order, as ADR 0345 § His fourteen picks numbers them; every
"pick N" in this note uses these numbers. The labels are the record's (§ 3.4), unquoted here.

The service-floor charter's Stage 1 waited for "one non-simulator provider emitting `table_id` + `server_name` for a real restaurant" (`.planning/01-org/product/product-vision/teams/service-floor/service-floor-charter.md:133-135`), and its Stage 2 kept "the notification layer" unbuilt until a till sends a kitchen-ready event (`:136-139`). That staged entry no longer holds back the floor build (ADR 0345 § Executor's calls › The service-floor charter's staged entry), the executor's call under the founder's 2026-10-31T16:57:09Z delegation; he was not asked about the triggers, and only Stage 2's yield follows from his *"Include it (Recommended)"* (§ 3.1 › Q4). Stage 0's per-provider table (`:129-132`) still serves the till-fed features, the till-name links of ADR 0345 § Engineering rules E1-E9 › E4 and pick 9's tray.

1. **Paid tap.** The waiter taps Paid; the table stops nagging; a guest who stays on is not counted against the waiter. Once a real till feed exists (OD-64), a closed check marks Paid too, never Leave (ADR 0353 § Decision). **PR3** (state), **PR8** (endpoint), **PR11** (button), **PR10** ("paid 12 min ago", manager only).
2. **Seating timeline.** Seated, first visit, paid, left; the shift report splits each turn into time to greet, time to pay and time from paying to leaving, by section. floor-core computes it from floor rows, so it works without a till. **PR13**.
3. **On-break handoff.** "On break" passes my tables, and the alerts still open on them, to the cover until "Back": the cover on `floor_table_assignments` (PR3). The tap writes no /team break, hours or wage. The pick's option text adds "The manager can record the break on the shift in one tap" (§ 3.4 › Q1): after Back, a manager records the shift's closed breaks, in one tap in a Turkish house (ADR 0350 § Decision › What ships now, and the tap), through /team's own `PATCH shifts/:shiftId` (`apps/api-gateway/src/team/team.controller.ts:252-253`; `updateShift`, `apps/api-gateway/src/team/schedule.service.ts:711`), which writes `recorded_break_min` and the re-priced `labor_cost` in one UPDATE (`:771`, `:820`, `:835-841`; `supabase/migrations/20261201110100_a_shift_over_four_hours_has_a_break.sql:13-15`). /team then counts it (`breakCounted`, `breakUnderMinimum`, `apps/web/src/pages/team/next/tm-format.ts:253`, `:282`). That this record is the one path from a punch to `labor_cost` is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-235; ADR 0350 § Decision › No punch re-prices a shift). Clock in (PR5b) prices nothing. PR9a's Call out and Offer cover, which /floor also offers, go through /team's own routes. **PR8**, **PR9**, **PR10** and **PR11**.
4. **Reassignment proposal.** When a waiter leaves, calls out or runs late, the board proposes who takes which tables, from a floor-core function and the plan windows (`apps/api-gateway/src/notifications/producers/shift-window.ts:79`). Nothing moves until the manager taps Apply. **PR2** (a pure function) and **PR10**.
5. **Alerts always reach someone.** The research describes it (the research record § 2 › 3. Food-up and late-table alerts always reach someone working, then go up to a manager): a Food-up or late alert goes to the table's waiter, else to whoever is covering, else to a working manager, and the manager sees who it reached. ADR 0351 § Decision replaces this description where they differ. **PR9** builds the chain as ADR 0351 decides it, the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-236), and **PR9a** adds its no-show test. The manager step is ADR 0351 § Decision › ADR 0218's manager step; the chain is modelled on ADR 0218's ladder and the area ladder (`apps/api-gateway/src/areas/area-routing.ts:10-33`), routed through neither, and reads Away through `awayUserIds` (`area-routing.service.ts:168`). Web push goes through `sendWebPush` (`apps/api-gateway/src/notifications/notifications.service.ts:150-207`), as ADR 0352 § Decision › The PR9 code change alters it. **PR10** shows managers every open alert. The pick is designed to be met in full once PR9, PR9a, PR10 and PR11 are built, on ADR 0352 § Decision › The push rule and PR10's manager and PR11's staff push opt-ins; until PR11 the waiter and cover steps reach nobody, so every alert goes to the manager step.
6. **No-show + forgotten clock-out.** A shift that has started with no punch shows Call out and Offer cover, which run /team's own routes (`team.controller.ts:271`, `:281`, `:291`), read through `isPresenceState`, `shiftWindow` and `onShiftAt` (`shift-window.ts:68`, `:79`, `:126`). `offerCover` (`schedule.service.ts:970`) pushes through Expo only today (`:59`, `:996`); web push is added beside it, as the option text asks. At close, "still clocked in" is flagged, and so is a break with no Back; no time is guessed. **PR9a**.
7. **Manager notes at clock-in.** After clocking in, the phone shows that waiter's unread notes, from the notes routes (`team.controller.ts:776`, `:790`, `:800`) and the per-person `opened_at` (`apps/api-gateway/src/team/notes.service.ts:57-62`; `team_note_recipients`, `:132`). It needs a staff-shaped read, because the notes service returns recipients and names (`:187-192`). **PR11**.
8. **Goal notices name who worked.** A goal notice names the people clocked in, and keeps "on the schedule" for anyone who did not punch. The callers are `goal-reached.producer.ts:151` and `ceiling-held.producer.ts:175` (`rosterAt`, in `apps/api-gateway/src/notifications/producers/`), which read the plan: `roster.ts:15-16` says "`shifts` is a PLAN and there is no clock-in table in this schema", source at `:75-76`. The audience does not change. **PR5a**.
9. **Builder starts from the till.** Tables the till taught Mudavym wait in a tray to be named, placed and sectioned, from `restaurant_tables` `zone`, `x_pos`, `y_pos` (the baseline, `supabase/migrations/20260805000000_baseline_from_production.sql:5174`, `:5179-5180`) and the learned-table columns and triggers (`supabase/migrations/20261222230000_tables_learned_from_the_pos.sql:132-147`, `:335`, `:406`, `:418`). A till word can become a table once, and its old checks link to it; the twin-table 409 is `apps/api-gateway/src/analytics/table-analytics.service.ts:147`, `:165`. Placing a kitchen or bar mark writes no distance by itself; once the owner sets the plan's scale, the plan fills the distances nobody typed (his ADR 0347 F5 pick, *"After a scale is set (Recommended)"*, § 3.9 › Q3); drawing them as straight lines is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (all ADR 0347 § Decision › D12). A till-taught twin can be folded into the kept table (his F1 pick, § 3.8 › Q4; ADR 0347 § Decision › D10), and a waiting word can be marked Not a table (his F2 pick, § 3.9 › Q1; › D11). **PR6a**, **PR6b**, **PR12** and **PR12b**.
10. **Punches on /team.** One Clock in works the same from /floor/me and from My Shifts. A punch table links to `public.shifts` (baseline `:5378`) by a nullable shift id, so a punch with no planned shift is kept. The /team week shows punched times beside planned ones through a WeekGrid lens (`apps/web/src/pages/team/next/WeekGrid.tsx:66`), labelled "punched, not confirmed", in hours, not money. What punches later do to ADR 0215's day-end sheet and to `labor_cost` is ADR 0350 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-235). **PR5b**.
11. **'Out tonight' list on phone.** Managers and kitchen/bar leads mark an item out, by hand; waiters see the list only, with no figures. The option text he picked also lists "drinks the cellar shows run dry" (§ 3.4 › Q3), so those enter the list without a mark, through `menu_items.inventory_item_id` (baseline `:3797`). What "run dry" means is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (ADR 0345 § Executor's calls › The lot rule): only the live book counts; a drink reads Out when its item has had live stock, a live lot or a live ledger row (so a lot a sale deleted is read from the ledger) and no live active lot has bottles or an open bottle left, and Back when one does. **PR11a**.
12. **Till vs floor mismatch.** After service: "the till closed a check at T12 while the floor showed it empty", "a party left with no check linked", and how many seatings the till backs up. It reads `pos_checks.table_id` and `closed_at` (baseline `:4197`, `:4201`), the re-link function (`20261222230000_tables_learned_from_the_pos.sql:418`) and `channel` (`supabase/migrations/20261223150000_a_check_carries_its_channel.sql:61-62`, CHECK `:73`), so `booth_event` checks are left out. It needs a real till feed, so it waits on OD-64. **PR13**.
13. **Floor trends in Recommendations.** Items such as "Section B ran late on 6 of the last 9 Friday dinners", from the floor's own taps. The catalog's `DataRequirement` gains `floor` (`apps/api-gateway/src/analytics/insights/insight-catalog.ts:32-39`); `INSIGHT_GENERATOR_VERSION = 12` is bumped (`insight-generator.service.ts:254`); hidden tables stay out (`:1468-1470`); the web's `'floor'` stake exists (`apps/web/src/pages/recommendations/next/rec-format.ts:60`, `:69`); a new key must not reuse `checkin_density` (`insight-catalog.ts:160`). **PR14**, at section or house level until the precondition PR14 names has merged.
14. **Fix staff money leak now.** A defect, not a feature. The class carries `@UseGuards(JwtAuthGuard)` only (`apps/api-gateway/src/analytics/analytics.controller.ts:117`), and the global `TenantGuard` (`apps/api-gateway/src/app.module.ts:187-188`) does not check roles: `common/tenant/tenant.guard.ts` has 0 matches for "role". So any signed-in staff member could read GET table-performance, waiters and hot-tables, and POST tables, a write, named no role either; his 2026-10-31 ruling (§0) put POST tables in scope with the three GETs. PR #701 merged (ADR 0348, Locked): the four routes carry `@UseGuards(RolesGuard)` and `@Roles("owner", "manager")` (`:572-574`, `:700-702`, `:724-726`, `:757-759`), as PATCH tables does (`:653-655`), and claim `A-TABLE-AND-SERVER-TAKINGS-NEED-A-MANAGER` is resolved. Still open to staff, with no `@Roles`: GET insights (`:410`, which can return `peer_rank`), GET recommendations (`:1208`, the `staff_spread` rule), POST goals (`:882`), financial (`:160`) and overview (`:1198`). The residual lists the rest (`.planning/tech-debt.d/2026-10-31-fix-analytics-money-routes-need-a-manager.md:23-40`) and writes with no role (`:41-46`), which ADR 0348 item 5 gives owner and manager in the follow-up. That follow-up, after #617 merges, withholds those figures (item 3); it is not built. **No waiter is invited to `/floor/me` until #701 and that follow-up have both merged** (item 4, `.planning/decisions/0348-staff-are-refused-the-table-and-server-takings-and-the-rest-is-withheld-after-617.md:75`); #701 has.

### §1c Who sees what

ADR 0345 § Role map sets each route's audience. In short:

- **Owner and manager:** everything: the board with minutes, scores, the CSV, waiter detail and the mismatch report. Lists are sorted by score, with no "#1", medal or "bottom" label (his ADR 0346 F3 pick, *"No, sort only (Recommended)"*, § 3.7 › Q2; ADR 0346 § Decision › D5). ADR 0346 governs how the figures are computed and printed. A waiter who leaves keeps their floor history, named, for owners and managers only (his F5 pick, *"Keep, owners/managers only (Recommended)"*, § 3.8 › Q2; ADR 0346 § Decision › D10).
- **Staff, which includes waiters and kitchen/bar leads** (`user_restaurant_access` admits `owner | manager | staff`, `supabase/migrations/20260902200000_team_access_role_is_a_known_role.sql:63`): taps and state words, Food-up (any staff may send), the Out tonight list, my notes, my punch. **No figure of any kind on /floor/me**: no score, no rank, no minutes, no money. That is the executor's strict reading of *"Nothing for now"* (§ 3.2 › Q3), taken on purpose; relaxing it for a waiter's own table minutes is an open fork. A kitchen, bar or area lead sees what any staff member sees, with no scores (his F4 pick, *"No, owner/manager only (Recommended)"*, § 3.7 › Q3; ADR 0346 § Decision › D2). Kitchen and bar leads may also mark an item Out tonight (his ruling, §0). The first time a waiter signs in, /floor/me shows a one-line notice (ADR 0346 § Decision › D11): the notice is his F6 pick, *"Mudavym shows a notice (Recommended)"* (§ 3.8 › Q3), and its wording is the executor's. That it shows once per waiter per house, and again if who sees the scores changes, is the executor's call under the founder's 2026-10-31T16:57:09Z delegation. PR11 builds it.
- **Realtime:** the `restaurant:<id>` room gets state words only. Anything with a name and a figure goes through `emitToHouseRoles` (`apps/api-gateway/src/websocket/websocket.gateway.ts:663-691`), as the gateway's own role comment asks (`:38-49`; owner and manager only, `:41-43`). Personal nudges go to the person's member room (`memberRoom`, `:50-52`).

## §2 Build plan

The verdict's PR0 to PR16, re-checked at `9914f5cbf` and amended for rounds 2 to 4 and for the 2026-10-31 answers. Eight PRs are added: 5a, 5b, 9a, 11a and 12a, then on 2026-10-31 6a, 6b and 12b. The last three were split from PR12 to keep it at 15 files or fewer; 6a and 6b are written after PR6, and 12b after PR12a. The leak fix runs outside this plan, as PR #701 and a follow-up after #617.

Every build branch named below is local and not pushed. Where a call was recorded at an older head, the head named here contains it, and code cites are at the head named.

### Rules for every PR

- Each PR stays at 15 files or fewer.
- **Migrations** are named as sentences. Their version is assigned at merge and sorts after every version on the base (ADR 0235, ADR 0212). At `origin/main` `037452ebe` the newest is `20261231000100_mudavym_design_inventory_next_default_on.sql`.
- Every new table gets `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ON <table> FROM anon, authenticated`, as `supabase/migrations/20260925160500_a_preference_is_kept_once_per_person_per_house.sql:125` and `:131` do. Actor FKs point to `public.users(user_id)`, never `auth.users`.
- **Gateway** PRs pass jest and `tsc --noEmit -p tsconfig.spec.json`, plus `scripts/check_route_exposure.py` (ADR 0096). Every route carries `@Roles`.
- **SQL tests** go in `supabase/tests/`. CI never runs that folder (no workflow under `.github/` names it), and the `pgtest.sh` harness named in memory is **not in the repo**, so each SQL test is run locally and its output is pasted into the PR.
- **Web** PRs pass vitest (`apps/web/package.json:15`) and get Browser-pane screenshots at desktop and 375 px.
- Everything ships dark behind `PageGate` and a new `feature-flag-registry.ts` key (`apps/api-gateway/src/settings/feature-flag-registry.ts`; compare `mudavym_design_team` at `:198`), per ADR 0131 and ADR 0149.
- A PR that files a CLAIMS row shows it failing on a mutated copy before it is trusted (`scripts/check_decision_claims.sh`).

### PR0. Re-baseline and freeze the spec

- Scope: docs only.
  - Re-cite the integration study at `9914f5cbf`; the verdict cited `eb6ddc2a9`. The research record (evidence/0345-floor-checker-research.md) does this for Mudavym: every Mudavym `path:line` in its research sections was re-measured at `origin/main` `037452ebe`. Its citations into the checker repo and its counts of production rows were not re-measured.
  - Freeze the checker as a tarball, or as a local tag that is never pushed: pushing auto-deploys it (the checker's `README.md:174`). The freeze must include its 12 modified and 7 untracked paths, among them the whole Food-up feature (`app/meal-actions.ts`, `lib/meal-alert.ts`, `supabase/migrations/0018_meal_run_alerts.sql`). Record the hash.
- The freeze is done. It is `/Users/aldemirkonuk/Projects/p4-scratch/floor-checker-freeze-2026-10-31/`, outside the repo: checker HEAD `59586896eb5ecc0f7afe14c521a2e947f41d2afc`; tarball sha256 `65b0570526e1e82f4fb98e94f95ba36dcd73b2dea273783eebcd30233b0ceee4`; bundle sha256 `e00df7ed9580bff6c2a48963fbf50d97a4b4ae4852f5659465c7cad55f59a2d4`. Both are listed in its `SHA256SUMS` with `uncommitted.diff` and `files.txt`, and `shasum -a 256 -c` passed for all four on 2026-10-31, and again when this note was written.
- Migrations: none.
- Tests: none.
- Verification: each cited line is reproduced with `git show origin/main:<path> | sed -n`.
- Depends on: nothing.

### PR1. ADRs and register; no code

- Scope: the decision records, landed as a series of docs PRs of at most 15 files each. One PR cannot hold them: `git diff 9914f5cbf 88c30917a` is 537,907 bytes over 26 files, and the review budget is 300,000 characters (`DIFF_BUDGET`, `scripts/pr_audit_gate.py:1473`).
- The series carries:
  - the research record;
  - ADR 0345 (the port), ADR 0346 (figures), ADR 0347 (the builder) and ADR 0353 (a closed till check marks Paid);
  - ADRs 0350, 0351 and 0352, whose § Decision answers OD-235, OD-236 and OD-238 respectively, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), and ADR 0345 § Executor's calls › OD-235, OD-236 and OD-238, which points at them;
  - OD-235 to OD-238 in the register. OD-235, OD-236 and OD-238 stay open there, marked as answered by those Proposed ADRs. OD-237 is open, and nothing here decides it.

  Every one of these records is Proposed (2026-10-31). Each README row lands in the series PR that creates its ADR.
- Owed records, each numbered by `scripts/check_adr_numbers_unique.py` when its PR is cut. Writing (a), (d), (e) and (f) in the build PR that first needs each, not in PR1, is the executor's call under the founder's 2026-10-31T16:57:09Z delegation. Why: the docs diff is already past the review budget above, and the house norm is that an ADR lands beside its code.
  - (a) floor realtime is role-gated: in PR8.
  - (b) ADR 0303 amended: the builder, one shared add-a-table form, optional seats and auto-Paid. ADR 0303 says "No drawing" (`0303-tables-learned-from-the-pos.md:24`), puts Add a table in Settings → Point of sale (`:65`), and says no screen adds a table by hand (`:104`). It is written as ADR 0347 § Decision › D1, with auto-Paid in ADR 0353 § Decision.
  - (c) a shift is punched, which ADR 0215 does not have today: it plans an attendance sheet without a clock (`0215-money-on-team-is-the-owners-and-hours-are-worked-hours.md:1231-1233`).
    - ADR 0350 § Decision records it, the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-235). What punches do to that sheet and to `labor_cost` is there, and is not restated here.
    - Any edit to ADR 0215 needs the founder's word to merge. That is because main's pre-merge check owns the record by its metadata, not because it is Locked (ADR 0345 § Consequences › ADR 0215 is untouched).
    - So the bracket at ADR 0215 `:1233` and its review row are not written in this series. They go in their own PR, for the founder's review, and that PR is owed.
  - (d) a POS name is a person: in PR6.
  - (e) floor nudges are sent once per key, with Food-up from any staff and the fallback chain: in PR9. The chain and when it climbs are ADR 0351 § Decision (OD-236).
  - (f) Out tonight: in PR11a.
- Pointers. The series writes, in place on main's text, the bracketed pointers to this note and to ADRs 0345 to 0347 and 0350 to 0353:
  - the charter (`service-floor-charter.md:69`, `:74`, `:127`, `:132`) and the premortem (`service-floor-premortem.md:40`, `:62`, `:66`, `:141`, `:145`);
  - the directive (`service-floor-directive.md:45`, `:56`, `:88`, `:96`), agent stack (`service-floor-agent-stack.md:69`), schedule (`service-floor-schedule.md:55`) and agenda (`service-floor-agenda-full.md:93`, `:95`, `:107`);
  - S05 (`03-scenarios/S05-service-runs-floor-is-checked.md:65`, `:76`, `:82`, `:124`), S07 (`03-scenarios/S07-guest-complaint-mid-service.md:64`, `:104`), S16 (`03-scenarios/S16-staff-misses-a-table-window.md:63`, `:68`, `:109`) and TIER-MAP (`03-scenarios/TIER-MAP.md:119`);
  - `06-pages/team.md` (`:412-413`, `:685`, `:687`).

  Nothing on this list is owed.
- CLAIMS rows:
  - No `CREATE TABLE` of `push_subscriptions` in `supabase/migrations`. This is already filed as OD-95, `resolved` (`.planning/decisions/CLAIMS.jsonl:84`), so PR1 cites it and files no new row. It pins that name only: a device store under another name would pass it. So the wider rule, no second device store (ADR 0352 § Decision › The push rule), is held by review, not by this row.
  - The three analytics GETs and POST tables carry `@Roles("owner", "manager")`. PR #701 filed this as `A-TABLE-AND-SERVER-TAKINGS-NEED-A-MANAGER`, on main and `resolved` (`.planning/decisions/claims.d/fix-analytics-money-routes-need-a-manager.jsonl`), so the series cites it and does not refile it.
    - The post-#617 follow-up is pinned by a staff-token spec, not a static row. Once #617 puts `salesGateFor(` into these bodies, a grep for `salesGateFor(` would read HOLDS while `staff_spread` and `peer_rank` still reach staff (`.planning/tech-debt.d/2026-10-31-fix-analytics-money-routes-need-a-manager.md:48-54`).
  - No floor emit with a per-name payload targets `restaurant:`. This row moves to PR8, which writes the first floor emit; filed in PR1 it would grep code that does not exist yet and pass vacuously. The move is the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
  - Two rows on shift pricing:
    - No file that prices a shift references `shift_punches`. Those files are `apps/api-gateway/src/team/schedule.service.ts`, `team.service.ts` and `pay-rules.ts`, which also price what `release_leaving_shifts` and `hand_over_leaving_shifts` write.
    - No floor-module file (`apps/api-gateway/src/floor/`) references `recorded_break_min`, because pick 3's tap goes through /team's `PATCH shifts/:shiftId` (OD-235).

    Each is mutated before it is trusted. Both rows move to the PRs that create what they pin, since a grep over a missing directory passes vacuously; that is the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
    - The `shift_punches` row is PR5's own, in PR5's own claims file on PR5's local branch (filed at `f4d1fe315`).
    - The `recorded_break_min` row goes to PR7, the first PR to create `apps/api-gateway/src/floor/` (no such directory is on main).
  - PR1 files no new row.
- Migrations: none.
- Tests: `scripts/check_decision_claims.sh`. PR1 files no new row; the mutated-copy rule above holds for each PR that takes one.
- Verification: the OD and ADR number guards are green.
- Depends on: PR0.

### The staff money leak fix (ADR 0348)

- What it is: pick 14. PR #701 merged on CI on 2026-10-31 at 18:33:56Z as `e7ef31145`.
  - It puts `@UseGuards(RolesGuard)` and `@Roles("owner", "manager")` on GET table-performance, waiters and hot-tables, and on POST tables (`apps/api-gateway/src/analytics/analytics.controller.ts:572-574`, `:700-702`, `:724-726`, `:757-759`).
  - Its claim `A-TABLE-AND-SERVER-TAKINGS-NEED-A-MANAGER` is on main, `resolved`.
  - It is live: deploy run 41232818062 ("Deploy to Production", head `e7ef31145`) concluded `success`. Its provenance for the gateway and the web was verified when it ran, and is not re-measured here.
- Scope, from the founder's 2026-10-31 ruling *"Your pick now, rest after #617 (Recommended)"* (evidence/0345-floor-checker-research.md § 3.6 › Q1):
  - #701 closes the three reports and adding a table.
  - Then, after PR #617 merges, a follow-up withholds the other staff-readable figures the way ADR 0298 decision 9 reads (`salesGateFor`; ADR 0348 § Decision, item 3). Its targets are insights `peer_rank`, recommendations `staff_spread`, goals, financial, overview and the rest in the residual (`.planning/tech-debt.d/2026-10-31-fix-analytics-money-routes-need-a-manager.md:23-40`).
  - #617 is open, as a draft. The follow-up is not built.
  - The residual also lists writes with no role (`:41-46`). The founder did not rule them. ADR 0348 § Decision, item 5 makes the four writes owner and manager and withholds the till read from staff, the executor's call under the founder's 2026-10-31T16:57:09Z delegation, built in the follow-up.
- Tests: the follow-up brings its own staff-token spec, showing that no per-name figure reaches staff (residual `:48-54`).
- Depends on: nothing.
- **#701 and the post-#617 follow-up must both merge before any waiter is invited to the floor phone** (the ruling's option text: *"That PR must land before any waiter is invited to the floor phone."*, evidence/0345-floor-checker-research.md § 3.6 › Q1; ADR 0348 § Decision, item 4).
- The executor's design also orders #701 before PR7 and PR11, and both before PR15, the first step that lets a real house's staff reach /floor/me.

### PR2. packages/floor-core, the pure logic

- Scope:
  - Port freshness, attribution, response-time, waiter-score, meal-alert, floor-merge, merge-orientation, adjacency, heat and visit-leave, with no React and no database.
  - Add a pure reassignment-proposal function (pick 4): same section, lightest load, deterministic.
  - Wire it into the workspace and turbo (`packages/` holds `database` and `ui` on main; `turbo.json` exists).
  - ADR 0346 § Decision › D4's score corrections land here.
- Built as two stacked branches of at most 15 files each:
  - PR2a `feat/floor-core-carries-the-checkers-logic`: first `491ca33b0`, head `9f9c75d00`, 15 files, with no claims file, which would be a 16th.
  - PR2b `feat/floor-core-carries-the-floor-geometry`: first `458c4deb9`, head `f796f522d`, 7 files on PR2a, with the claims.

  The calls below were recorded at `799826a01` (PR2a) and `15100dc2a` (PR2b).
- Each of these is the executor's call under the founder's 2026-10-31T16:57:09Z delegation. In PR2a:
  - an open seating is measured to now;
  - an unsectioned table goes to any waiter;
  - reassignment proposes the largest-load section, over the union of sections, so row order cannot change the result;
  - an unreadable time reads late, never idle;
  - a duplicate waiter row resolves as `799826a01`'s body records;
  - meal notes lose Cf and bidi control characters except ZWJ, ZWNJ, FE0E and FE0F;
  - F2's wording is taken from the "e.g." in the founder's pick *"Describe the visits (Recommended)"* (evidence/0345-floor-checker-research.md § 3.8 › Q1; ADR 0346 § Decision › D9);
  - a merge is centred on its placed members only.

  In PR2b:
  - a merged group shows its worse member: its id and `primaryTableId` follow that member, and change when visits change which member is worse;
  - merged status uses `seatingFreshness`, never `freshnessOf(null)`.
- PR2b follows ADR 0346 § Decision › D4:
  - Seat time is an anchor. `seatingFreshness` measures from the last visit, else the seat time (`packages/floor-core/src/freshness.ts:100-112` at `f796f522d`; the checker's `lastCheckInAt ?? seatedAt`), so a party seated and never visited reads late, not idle. This departs from the checker's idle case (`scripts/test-meal-brief.mjs:174-178`, an untracked file in the checker's working tree at `5958689`, kept in the freeze) because PR3 has no `last_check_in_at`.
  - A sample window ends at the window's end, and nothing after it counts (PR13 passes the window end).
- Owed in PR2a: *Due soon* is never to be empty: the board is to compare unfloored minutes, and the minute count shown stays floored (ADR 0346 § Decision › D4; ADR 0346 § Forks answered, the executor's call under the founder's 2026-10-31T16:57:09Z delegation), so every pair PR3's CHECK accepts is to show it. At `9f9c75d00` `seatingFreshness` still passes floored minutes (`freshness.ts:107-111`), so late = warn + 1 shows none there; that PR2a change, its spec cases and the comments at `:38-42` and `:64-70` are owed.
- The web build does not watch `packages/floor-core` on main. PR2b's claim `WEB-WORKSPACE-DEPENDENCIES-ARE-WATCHED` names `scripts/vercel_should_build.sh` `PATHS` (`:35`) and `scripts/check_web_deployed_sha.py` `DEFAULT_PATHS` (`:157`) and `IMPORT_ROOTS` (`:169`). The web imports `@wineops/floor-core` only once the watch lands.
- ADR 0347's F5, plan distances, waits on PR12b's plan row (ADR 0347 § Decision › D12; the founder's pick *"After a scale is set (Recommended)"*, evidence/0345-floor-checker-research.md § 3.9 › Q3). The checker's canvas is 16:10, so one length cannot fix both axes.
- Migrations: none.
- Tests: jest specs that import the real code; the checker's tests copy the logic instead of importing it (`scripts/test-attribution.mjs:8`). Fixture parity against the checker's `scripts/test-*.mjs` cases.
- Verification: `tsc --noEmit` on the package.
- Depends on: PR0.

### PR3. Floor tables

- Scope:
  - `floor_sections` (the founder's ruling; not `house_areas`), and a floor-owned table-to-section link. `restaurant_tables.zone` (`supabase/migrations/20260805000000_baseline_from_production.sql:5174`) is not reused, which is the executor's choice.
  - `floor_seatings` with states `seated | paid | left`. The checker had `seated | left` (its `supabase/migrations/0001_init.sql:12`); `paid` is pick 1.
  - `floor_visits`: append-only, with a soft delete.
  - `floor_table_assignments`: table, user, valid from and until, and an on-break cover.
  - `floor_settings`: warn and late minutes and `setup_complete`, and no other column. Both of OD-236's climbs read these two, and Food-up climbs at the warn minutes (ADR 0351 § Decision), the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
- Every row is scoped to `restaurant_id`. FKs go to `restaurant_tables` and `public.users(user_id)`.
- Hidden tables (`supabase/migrations/20261222230000_tables_learned_from_the_pos.sql:133`) are allowed:
  - They are out of every per-table floor figure (`0303-tables-learned-from-the-pos.md:60`; ADR 0347 § Decision › D8), and their checks stay in takings.
  - Their past seatings stay in each waiter's floor figures, by the founder's pick *"Keep them in (Recommended)"* (evidence/0345-floor-checker-research.md § 3.7 › Q4). That is ADR 0347's F4, asked once with ADR 0346's F7 (ADR 0347 § Consequences › Forks answered; ADR 0346 § Forks answered).
  - A twin folded under ADR 0347 § Decision › D10 is hidden, so the same holds for it.
- Migration: `a_floor_has_sections_seatings_visits_and_assignments`. Built: `feat/a-floor-has-sections-seatings-visits-and-assignments`, first `9d08a23e3`, head `076e581bf`, provisional version `20270201120000` (assigned at merge).
- As built, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation (recorded at `21895691f`):
  - the overlap guard is a trigger with an advisory lock (no `btree_gist`);
  - visits are `ON DELETE RESTRICT` from `restaurants` and from seatings, as the door record is (ADR 0227), with no DELETE or TRUNCATE for any role, `service_role` included;
  - `floor_settings` defaults to warn 6 and late 10, bounded 1 to 120, with warn < late. These are the checker's values (its `supabase/migrations/0001_init.sql:30-31`);
  - a cover is its own assignment row;
  - a new unique index `restaurant_tables(id, restaurant_id)`;
  - an assignment's id, kind and `covers_assignment_id` are fixed once written;
  - a cover outside its primary's window, a cover whose target is not yet written, and a cover of a cover are refused.
- One open seating per table is built as the brief asked; ADR 0347's cite for it is stale or unverified.
- Open: no indexes on actor columns.
- Tests: SQL tests, under the rules above.
- Depends on: PR1.

### PR4. Merge and split

- Scope: `floor_table_merges` and their members.
  - Port the checker's merge and split triggers, with its `0006_merge_split_active_trigger.sql`, `0015_fix_merge_members_rls_recursion.sql` and `0014_merge_orientation.sql`. They are rewritten for service-role access, so its `is_manager()` and `current_restaurant_id()` are not carried over.
  - A fold of a till-taught twin is not a floor merge (ADR 0347 § Decision › D10). It is PR6b's, and writes no `floor_table_merges` row.
- Migration: `tables_merge_and_split`. Built: `feat/tables-merge-and-split`, head `812ec1cad`, provisional version `20270201130000`. It is stacked on PR3 and holds PR3's head `076e581bf`.
- As built, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation (recorded at `bf9402419`):
  - a split is recorded by `split_at`, with `active` generated from it, and cascades;
  - `floor_seatings` gains `is_open` and two unique keys, so Paid is accepted while merged and Leave is refused until a split;
  - a split is final;
  - co-caretakers (checker `0016`, which this entry had left out) are rows of their own table;
  - both member FKs go to `floor_seatings` `ON DELETE CASCADE`;
  - no realtime publication;
  - no rule of two or more members;
  - a `TO service_role` policy, the house precedent in 52 of the last 60 table-creating migrations (measured 2026-10-31; fix `990039fd6`);
  - with PR5's meal-run FK, a seating with meal runs cannot be deleted.
- Tests: SQL tests, under the rules above. The floor-core merge spec went to PR2b (`packages/floor-core/src/floor-geometry.spec.ts` at `f796f522d`), not this PR.
- Depends on: PR3.

### PR5. Punches and Food-up data

- Scope:
  - `shift_punches`: actual in and out times against a nullable `shift_punches.shift_id` (the planned shift as it was at the tap, set once) and the team member. A punch with no planned shift is kept, and opens as its own row on the day-end sheet (ADR 0350 § Decision › Empty times).
  - It must fit the 2026-12 invariants: wages are the owner's (`20261201110000_a_wage_is_the_owners_and_every_change_is_kept`), shifts outlive a removal (`20261201110200_a_persons_shifts_and_leave_outlive_their_removal`), and a removal mid-shift splits the shift (`20261201130000_a_removal_mid_shift_splits_the_shift`). How long a punch is kept is ADR 0350 § Decision › A manager marks every shift; retention.
  - Neither `shift_punches` nor `clock_in` is in main's migrations or gateway source (`ce1ecaaa5`).
  - Under ADR 0350 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), answering OD-235:
    - each punch carries its source (`/floor/me`, My Shifts, or manager-added) and an open state;
    - *On break* and *Back* are stored as an out-and-in pair, so a closed pair can pre-fill a break (› Breaks);
    - a manager's correction is a new, audited row that never edits the original.
  - `meal_runs` (ready, acknowledged, served): new. Checker `0018` has no table, only the event types `meal_ready` and `meal_ack` and the column `seatings.last_meal_alert_at` (`0018_meal_run_alerts.sql:11-18`, checker working tree).
  - No file that prices a shift reads punches. The one path from a punch to `labor_cost` and the payroll export is ADR 0350 § Decision › No punch re-prices a shift and › What ships now, and the tap.
- Migrations: `a_shift_is_punched`, `food_is_up`. Built on `feat/a-shift-is-punched-and-food-is-up` (head `dafeb8134`; provisional versions `20270201140000`, `20270201150000`), stacked on PR3 and holding its head `076e581bf` (merge `eb6aea348`).
- As built, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation (recorded at `f4d1fe315`; the delete rule narrowed at `eafd06f16`):
  - punches are keyed by `member_id` with no FK, so a punch outlives the roster row and only Clock in checks the roster;
  - punches are append-only, each tap and correction a new row: an edit, a re-open, a TRUNCATE and a direct DELETE are refused, a DELETE passes only inside the house's `ON DELETE CASCADE` once its `restaurants` row is gone, and a removal deletes no punch;
  - On break closes the open punch with reason `break`, and Back is a new row naming that break, one Back per break;
  - a correction is a new closed row naming the punch it corrects, at most one per row, and corrections chain;
  - the shift link is a same-house composite FK `ON DELETE SET NULL (shift_id)`, with a new unique index `shifts(id, restaurant_id)`;
  - recorder and corrector go to `public.users` `ON DELETE SET NULL`, as PR3 does (`0242-one-removal-path-and-leaving-is-that-removal.md:18`);
  - the house FK cascades; overlap is checked on insert only; the server stamps times, with a 1-minute future grace;
  - meal runs: no routing column, at most one ready run per (seating, course), no cancel state, no `updated_at`; a left seating refuses a new run, a second acknowledge is refused, and a direct DELETE is refused as for punches.
- Measured by the lane at `dafeb8134`, not re-run here: PGlite 18.3, 183 legs, 0 unexpected. The mutation, guard and claims counts (137 of 140 caught, the 3 no-ops documented; 11 guards exit 0; claims 1034/1034) are from `f4d1fe315` and were not re-taken.
- Owed before the lane is pushed, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation:
  - `a_shift_is_punched`'s header, refusal messages, function comments and table comment, and its claims row (PR1), cite ADR 0345 by its old decision number and by line; each becomes `ADR 0350 § Decision` plus the sub-heading it rests on. The row's id carries the old number and is renamed only together with the row.
  - The header's tap sentence says the tap records the in-window minutes the manager confirms, as the shift's whole break, not the sum of the closed pairs.
  - The header and the claims row call pick 10's option text that, not the founder's verbatim words.
  - `food_is_up`'s header re-quotes ADR 0351 § Decision › Food-up for who may acknowledge, in place of the checker's waiter-or-manager rule.
  - No database constraint ties a *Back*'s shift link to its *On break*'s: the sheet matches by overlap and uses the link only to break ties (ADR 0350 § Decision › Empty times).
- Tests: SQL tests, under the rules above.
- Depends on: PR3.

### PR5a. Goal notices name who worked (pick 8)

- Scope: `roster.ts` today "NEVER THROWS", and says `shifts` is a plan with no clock-in table (`apps/api-gateway/src/notifications/producers/roster.ts:12-16`; `ROSTER_SOURCE` `:75-76`).
  - Let `rosterAt` prefer open punches, and keep "on the schedule" for people with no punch.
  - The audience of the two notices that call it (`goal-reached.producer.ts:151` and `ceiling-held.producer.ts:175`) does not change; only the names do.
  - Naming who is clocked in is a use, so it goes on PR5b's punch notice before that ships.
  - `roster.ts` and `shift-window.ts` name no wage term and sit outside the files that price a shift, so they may read punches. The same holds for PR9a.
- Migrations: none.
- Tests: jest, under the rules above.
- Depends on: PR5.

### PR5b. Punches on /team (pick 10)

- Scope:
  - One clock-in and clock-out endpoint, owned by the team module. It sits there, the executor's design, because the founder answered "interworkable with /team" ([evidence/0345-floor-checker-research.md § 3.3](../decisions/evidence/0345-floor-checker-research.md) › Q1). /floor/me and PR11's Clock in button call it too.
  - The punch SQL lives in a file of its own, e.g. `apps/api-gateway/src/team/punches.service.ts`, not `team.service.ts` or `schedule.service.ts`, so no file that prices a shift names punches (PR5's claims row). Until that row is reworded, the file also names no wage term.
  - It links a punch to the caller's planned shift whose window holds the tap, or to none, and the link is set once (PR5). The day-end sheet and PR10's tap match punches to shifts by person and time when they read, and the link only breaks ties (ADR 0350 § Decision › Empty times).
  - A Clock in button on My Shifts (staff are routed to `MyShiftsNext`, `apps/web/src/pages/team/next/TeamNext.tsx:287-291`).
  - Beside it, and beside every Clock in, the punch notice: a line, not a dialog, saying punches are kept and shown beside the planned hours on /team. It shows on My Shifts as well as /floor/me, on whichever host OD-237 settles. It names every use of punches merged when it ships, and each later PR that adds a use adds it to the line before it ships. The uses are listed in ADR 0350 § Consequences › What the build changes. The notice is the executor's call under the founder's 2026-10-31T16:57:09Z delegation; ADR 0346 § Decision › D11's line names only scoring.
  - A punched-hours lens beside the planned hours in the week grid (`apps/web/src/pages/team/next/WeekGrid.tsx:66` `Lens`; flags `:163-190`), labelled "punched, not confirmed". The lens shows hours, not money.
  - The pre-fill of ADR 0215's day-end sheet ships with that record's labour page (`0215-money-on-team-is-the-owners-and-hours-are-worked-hours.md:1221-1243`), in the shape of ADR 0350 § Decision › The sheet pre-fills from punches; the punched span. The ADR 0215 bracket that carries it goes in its own PR, for the founder's review (PR1 (c)), and the pre-fill is not built before that PR merges.
- Migrations: none.
- Tests: vitest and jest, under the rules above.
- Exit condition, before the first punch is written: show that neither the departure flow nor ADR 0215's five-year job deletes or anonymises a punch until counsel answers ADR 0218's retention item, and that punches are off that clock (ADR 0350 § Decision › A manager marks every shift; retention). PR5's build note asked for punches on the five-year purge; ADR 0350 keeps them off it, and ADR 0350 governs.
- Depends on: PR5.

### PR6. A POS name is a person

- Scope: `pos_server_links` (restaurant, source, server external id, normalised name, user, confirmed by and at).
  - A resolver at POS import reads `pos_checks.server_external_id` and `server_name` (`supabase/migrations/20260805000000_baseline_from_production.sql:4198-4199`), and a manager confirms or unlinks with `@Roles("owner","manager")`.
  - Past checks' words are not rewritten. ADR 0303's care, that not every till word is a name, applies.
  - Owed record (d), a POS name is a person, is written in this PR (PR1).
- Migration: `a_pos_name_is_a_person`.
- Tests: jest, and an absent-not-zero spec: an unlinked server stays a string marked unlinked, never a guessed person (ADR 0020).
- Depends on: PR1.

### PR6a and PR6b (split from PR12 on 2026-10-31)

PR6a, PR6b and PR12b belong to this plan and follow its rules. PR12 was split because the builder, the routes, the fold, Not a table and the scale together would pass 15 files, by estimate; PR12b sits beside PR12. The three were first placed after the rest of the plan so other records' line cites would not move; the note is now cited by section heading, so PR6a and PR6b sit after PR6.

### PR6a. One create route, the twin guard, and seats nobody guessed

- Scope: ADR 0347 § Decision › D3 and › D4.
  - `POST /analytics/tables/:restaurantId` (`apps/api-gateway/src/analytics/analytics.controller.ts:572`) becomes the only way to add a table by hand. It is owner or manager only, as PR #701 pins it (`:574`); it only inserts; a value the body leaves out is NULL; and it writes no `learned_at`, so `relink_on_add` links the waiting checks.
  - The twin guard refuses, with 409, a name that any table of the house already answers by any rule of `pos_table_for_ref`, on add and on rename (the founder's ADR 0347 F3 pick, *"Yes, same twin rule (Recommended)"*, evidence § 3.9 › Q2). The refusal names the answering table.
  - PATCH gains `seats`, a whole number from 1 to 999 or null (ADR 0347 § Decision › D4). `apps/api-gateway/src/analytics/table-analytics.service.ts:59`'s `|| 2` goes.
  - Built from lane `addtable` (`91c30008b`, `c24cc1565`, both on the local `feat/add-a-table-by-hand` and on `origin/backup/2026-10-08/addtable`), whose guard must gain `till_words` and `former_labels` (ADR 0347 § Decision › D3). Its rebase onto main (`ce1ecaaa5`) is not verified.
  - The scenario runner stops relying on the upsert (`scripts/simulate/scenario_apply.py:161-189`), and its CLI test with it (`scripts/test_simulate_scenarios.py:952`).
  - ADR 0347 § Decision › D9's copy and claims, with the `ADR-0303-NO-PAGE-ASKS-FOR-A-DRAWING` row changed in the same commit as its copy.
- Migration: `a_table_has_no_seats_until_someone_says`, moved here from PR12. It drops the `seats` and `is_outdoor` defaults. There is no backfill, because a stored 2 cannot be told from a real 2.
- Tests: jest and an SQL test, under the rules above.
- Files, estimated: about 9.
- Depends on: PR1 and #701.

### PR6b. Fold a twin, and say a word is not a table

- Scope: ADR 0347 § Decision › D10 and › D11, owner or manager only, each act audited.
  - Fold, the founder's ADR 0347 F1 pick *"Merge words, hide twin (Recommended)"* (evidence § 3.8 › Q4). `restaurant_tables` gains `folded_into`, `folded_by` (an FK to `public.users(user_id)`) and `folded_at`. A fold writes those three and `hidden_at` in one UPDATE, through `PATCH tables/:restaurantId/:tableId` (`analytics.controller.ts:653`) with a `fold_into` field.
  - `pos_table_for_ref` follows the pointer one hop, and so do the gateway's `loadTables` and `resolveTable` (`apps/api-gateway/src/pos-hub/pos-hub.service.ts:1910`, `:1930`), since `resolveTable` is the gateway's only writer of `pos_checks.table_id` (`:1068`). Past checks never move. A trigger refuses chains and the other cases D10 lists. *Show* undoes the fold.
  - Not a table, his F2 pick *"Per-house 'not a table' list (Recommended)"* (evidence § 3.9 › Q1). A table `pos_not_table_words`, keyed (restaurant, word), with `marked_by` an FK to `public.users(user_id)`, under the rules above for RLS and REVOKE. It takes words off the waiting list only, and never refuses or unlinks a check.
  - *Put back* removes the mark, the executor's call under the founder's 2026-10-31T16:57:09Z delegation (ADR 0347 § Decision › D11). Both routes are new owner/manager routes, each added to `apps/api-gateway/src/auth/guards/route-access.expected.json`.
- Migrations: `a_folded_twin_sends_new_checks_to_the_kept_table` and `a_house_says_a_word_is_not_a_table`.
- Web: a kept table's row under Settings › Point of sale (`apps/web/src/pages/settings/next/PosSection.tsx:266`, `:273`) says its folded twins' words come to it, shown or hidden (ADR 0347 § Decision › D10), with a vitest.
- Tests: SQL tests and jest, as ADR 0347 § Decision › D10 and › D11 list them.
- Claims, `open` until built: `pos_table_for_ref` reads `folded_into`; `loadTables` selects `folded_into` (ADR 0347 § Decision › D10).
- Files, estimated: about 14.
- Depends on: PR6a.

### PR7. Floor module: manager read model and settings

- Scope: GET board, with learned tables included, hidden ones excluded and a count of what was left out. SLA settings, assignments and sections.
  - `JwtAuthGuard`, the global `TenantGuard` and `@Roles("owner","manager")`. Every write goes to `system_audit_log`.
  - Builder position endpoints do not wait on an ADR 0303 fork, because the founder answered it. Seats print as a dash when null.
  - Owed here: the gateway build must carry `packages/floor-core`, or it ships broken. `apps/api-gateway/Dockerfile` copies only the gateway's manifest and source (`:15-16`, `:25`), and Railway's `watchPatterns` and `deploy.yml`'s `--paths` (`.github/workflows/deploy.yml:285-288`, `:321`) name only the gateway, the lockfile and the workspace files.
  - This PR files the `recorded_break_min` CLAIMS row (PR1), as the first PR to create `apps/api-gateway/src/floor/`.
  - From PR3's migration header: a leaver's open `floor_table_assignments` rows are ended on the removal path, and its `user_id` gets its membership check.
- Migrations: none.
- Tests: jest, under the rules above.
- Depends on: PR3, PR4 and #701 (the leak fix's first PR).

### PR8. Floor module: waiter acts and realtime

- Scope:
  - Check in, seat, Paid, leave, take over, claim and release, On break and Back, and merge acts. These take `@Roles("owner","manager","staff")` plus a server-side check that the caller holds or covers the table.
  - On break and Back move the floor cover and record PR5's break pair through the PR5b endpoint. They write nothing to /team: a break reaches a shift only by PR10's manager tap (ADR 0350 § Decision › What ships now, and the tap).
  - From PR4: Leave on a merged table is a split then a leave in one transaction. The gateway never deletes a merged seating, since the cascade drops its memberships.
  - The staff-safe `floor:table` event carries state words only, with no minutes, to `restaurant:<id>`. Per-name and figure payloads go via `emitToHouseRoles`. Personal nudges go to the person's member room, not the verdict's `user:<id>` room, which a removed member's sockets stay in (`websocket.gateway.ts:478-487`). This PR files the emit CLAIMS row and writes owed record (a), floor realtime is role-gated (PR1).
  - From PR3 and PR4: `floor_seatings.waiter_id` and caretaker membership checks; a split returns `joined_empty` tables to empty and keeps the others seated; the removal path ends a leaver's caretaker rows.
  - Clients refetch the board on reconnect.
- Migrations: none.
- Tests: jest, under the rules above.
- Depends on: PR7 and PR5b (the clock endpoint).

### PR9. The scanner, nudges, Food-up push and the alert chain

- Scope:
  - A per-minute `@nestjs/schedule` scanner behind an advisory lock, so only one runner acts. Each late push is keyed on (seating, kind, the visit its lateness counts from, the 15-minute window since the table turned late), each Food-up climb on (meal run, threshold), and each On break handoff on (the alert, `handoff`, the cover's user id). So a re-run or a second scanner sends nothing twice, and a table that stays late is pushed again (ADR 0345 § Engineering rules E1-E9 › E3; ADR 0351 § Decision › Late tables).
  - The alert chain (pick 5) is ADR 0351 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation, answering OD-236. PR9 builds it as written there: the chain, the acknowledge rule, the nudge, the house's clock and the failed-read split.
  - Its reads: the date before a date is `shiftLocalDate(date, -1)` (`apps/api-gateway/src/notifications/producers/service-day.ts:79-88`), not `candidateShiftDates` (`shift-window.ts:153`), and Away is read through `awayWindowsSince` from the earliest of the three dates, with `isAwayOn`, never `awayUserIds` (ADR 0351 § Decision › Known absent). A house whose time zone is not set pushes nothing, and `/floor` says so.
  - Pushes follow ADR 0352 § Decision › The push rule, the executor's call under the founder's 2026-10-31T16:57:09Z delegation, answering OD-238: no floor device store, the house's live members with their devices in `notification_push_devices`, "sent to a device" and never "reached" in the chain, the manager copy and the `/floor` row, every push naming its house and carrying `restaurant_id`, the staff copy the house, the table and state words only, and, when the manager step is sent to nobody, a notification-center row keyed on (the alert, `last_step_row`, the user).
  - `sendWebPush` (`apps/api-gateway/src/notifications/notifications.service.ts:150`) reports what it sent, with the nothing-sent reasons of ADR 0352 § Decision › The PR9 code change. Its icon and badge move to `/icon-192.png` and `/badge.png`, since the `/icons/wineops-*.png` paths it names (`:172-173`) are not in `apps/web/public`. Floor pushes do not call `sendToUser`, and are web push only until OD-237's Expo sub-question is ruled.
  - No floor push passes quiet hours, a tap-raised one included: the person is passed over at once, and the drop is logged, not held (ADR 0351 § Decision › Quiet hours, resting on ADR 0218).
  - POST meal-run, from any staff, with the checker's 45 s cooldown, pushes the staff copy (the house, the table's label and "Food up" only) to whoever the chain picks at the tap, and records the acknowledgement. At the tap, a failed member, role, plan, punch, push-switch or quiet-hours read sends no push, still records the meal run and says why; a failed Away read sends with nobody Away and says so (ADR 0352 § Decision › The push rule). Who may acknowledge is ADR 0351 § Decision › Food-up.
  - On a table with no waiter a Food-up is accepted and goes straight to the manager step; the checker's refusal (`~/Projects/checker/app/meal-actions.ts:181-186`, working tree) is not ported (ADR 0351 § Decision › Late tables).
  - A manager's nudge, the checker's `nudgeAssignedWaiter` (`~/Projects/checker/app/actions.ts:515-584`, working tree), ported for owners and managers only: it goes to the table's holder (the live cover, else the waiter) and nobody else, and a table with neither is refused. A holder known absent or not reached gets nothing, nothing climbs, and the sender is told why; a sent nudge tells the sender it was sent to a device. It is recorded either way, and only a sent nudge counts, against the holder at fire time (ADR 0351 § Decision › What managers see, and attribution). It leaves the late push's 15-minute windows as they are.
  - Local to PR9: a Food-up that rides a late push is marked sent. The chain's punch reads, and the alert counts resting on them, are uses PR9 adds to PR5b's punch notice before it ships.
  - `sw.js` gets a `/floor` deep link: `resolveNotificationUrl` (`apps/web/public/sw.js:132`) has no `/floor` branch today. The tap opens the push's house, and asks before switching when the session is in another house (ADR 0352 § Decision › The PR9 code change). Web push stays dark until PR10's or PR11's opt-in.
- Migration: `floor_nudges_are_sent_once`, with the keys above, and a `floor_scanner_ticks` row per house holding its last good tick, under the RLS and REVOKE rules above. An earlier key, (seating or meal run, kind, threshold), allowed one late row per seating. Owed record (e) is written in this PR (PR1).
- Tests: jest with fake timers, under the rules above.
- Files, estimated: about 14.
- The web-push receipt check moves to PR11, since no web page writes a device before PR10's or PR11's opt-in.
- Depends on: PR5 and PR8.

### PR9a. No-show + forgotten clock-out, and cover offers by web push (pick 6)

- Scope: the scanner reads plan windows (`apps/api-gateway/src/notifications/producers/shift-window.ts:68`, `:79`, `:126`) against punches, after a grace of the house's `late_after_min`, and adds the no-show test to PR9's chain.
  - A flag counts as absence only while that waiter or cover has made no floor act (check-in, seat, Paid, claim or take over) since their shift began. The off-shift, called-out and no-show reads are ADR 0351 § Decision › Known absent. A Call out's time is the first tick that read the row in state `callout`, with no new `shifts` column.
  - A no-show shows Call out and Offer cover, which run /team's own `reportCallout` (`apps/api-gateway/src/team/schedule.service.ts:885`) and `offerCover` (`:970`). It stores its own "no-show" reason, not "Call-out".
    - Where they render, and the four lines below, are the executor's call under the founder's 2026-10-31T16:57:09Z delegation: a manager-only row on the /floor board only (ADR 0351 § Decision › What managers see, and attribution), added by whichever of PR9a and PR10 lands second.
    - The row shows for a begun plan row in a presence state (`shift-window.ts:68-71`) that began more than `late_after_min` ago, with no punch and no floor act of its holder since it began; whether a table was assigned to them before it began (ADR 0351 § Decision › Known absent) decides only whether alerts climb past them. Once called out, the row lives while that section's Called out read holds. Uncalled, it ends when the shift's service day ends, the bound that read already has; this end bound is the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
    - Offer cover offers the shift Call out opens (`schedule.service.ts:930-952`), never the no-show's, which staff cannot claim (`:1043-1047`), to the people /team's chooser picks for the no-show's own row, which leaves the no-show out, named before anything is sent. Before a call-out, one tap calls out, then offers. Once called out by any path, the row reads Called out, has no Call out, and finds that shift by what `reportCallout` writes (`:934-942`), or says none or several match.
    - The row re-reads the shift's week rows (GET `team/week`, `team.controller.ts:182`) when it opens. Before every write (Call out, the one-tap Offer cover, and Offer cover after a call-out) the row re-reads the week's rows. It writes only if the shift still has the holder, times and presence state the row drew, and, after a call-out, only if the same single cover shift still has no member. Otherwise it writes nothing and redraws from the re-read. After a call-out, the state it drew is `callout`. Its Call out can then open a second cover shift only by racing another press, as `reportCallout` has no state guard (`schedule.service.ts:899-928`).
    - If the week's rows or the roster cannot be read, the row says so with a retry and offers nothing. A failed read is never read as none matching or as nobody to choose (ADR 0020).
  - Call out: `reportCallout`'s write (`:954`) runs the notification funnel's Expo fan-out (`notifications.service.ts:811-818`), which reads no Push switch. PR9a routes the live members with `AreaRoutingService.route`, writes the rows with `onlyUserIds` and `skipMobilePush`, and sends its own Expo leg minus anyone with push off. Its file joins the `PR-448-TEAM-BROADCAST-ONE-PUSH-PATH` setter list in the same change.
  - The cover offer: `offerCover` sends Expo only (`schedule.service.ts:996`, `ExpoPushService` at `:12`) and reads no preference; PR9a adds `sendWebPush` beside it. Both legs go only to live members among the chosen people, leave out each one who is Away today or on the shift's date, naming them "away until <date>", and hold for push off. The web-push TTL runs to the shift's end, never under 15 minutes.
  - Where `offerCover` returns `notified` counted from the roster (`:1007`), PR9a returns, per person, what each leg sent. The screen that offered it, /floor or /team (`WeekGrid.tsx:620`, today "Offered just now"), says "Nobody could be reached by push" when neither leg sent anything (ADR 0020). A cover-offer tap opens `/team?shift=<id>` through a `shift_offer` branch in `sw.js`.
  - Quiet hours for the cover offer and Call out are OD-238's record, not the floor's: a person's own sends, not held; one preferences read gives the push switch and the quiet-hours columns; each send writes one `system_audit_log` row with counts only. These Call out, cover offer and quiet-hours rules are ADR 0352 § Decision › The PR9 code change, the executor's call under the founder's 2026-10-31T16:57:09Z delegation, and both sends keep /team's Expo push.
  - A forgotten clock-out is flagged to the manager with no time guessed. The flag names the punch it flags, in a form the sheet reads, so the sheet opens that row's end empty (ADR 0350 § Decision › The sheet pre-fills from punches; the punched span).
  - A break with no *Back*, which leaves no open punch, is flagged too. So is a floor act after a Clock out, with the Clock out and the first and last act after it, and three remedies (ADR 0351 § Decision › Known absent).
  - The no-show, forgotten clock-out and after-Clock-out flags are uses PR9a adds to PR5b's punch notice before it ships.
- Migrations: none.
- Tests: jest, and vitest for the no-show row if PR9a lands after PR10, under the rules above.
- Depends on: PR9.

### PR10. Web /floor, the manager board

- Scope:
  - List, heat and pins views; table timelines; logs; assignment; SLA settings; "Paid N min ago"; the reassignment proposal with Apply.
  - On-break status, per person, read as ADR 0351 § Decision › Known absent reads it.
  - The board's one path from a punch to a /team shift's `labor_cost` is pick 3's recorded break through `PATCH shifts/:shiftId`, as ADR 0350 § Decision › Breaks and › What ships now, and the tap set it out (its minutes, their rounding and the country rule are there), the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), on OD-235. PR10 adds this use to PR5b's punch notice before it ships (ADR 0350 § Consequences › What the build changes).
  - Every open floor alert as a manager-only row, with its age and who it was sent to (OD-236; ADR 0351 § Decision › What managers see, and attribution). When the scanner's last good tick for the house (PR9) is more than two minutes old, the board shows the line "Floor alerts not sent since 21:00".
  - A manager push opt-in on /floor, writing a `notification_push_devices` row through `POST /notifications/push/subscribe` with the uncalled `useSubscribeToPushNotifications` hook. /floor/me is staff's (ADR 0345 § Role map), so without this opt-in no manager could be sent a floor push.
  - A browser's endpoint is removed when its user signs out there, and registering an endpoint deletes any other user's row for it, both added by whichever of PR10 and PR11 lands first. Device rows are keyed (user, endpoint) (`apps/api-gateway/src/notifications/notifications.service.ts:229-239`), `sendWebPush` selects by user alone (`:160-163`), the unsubscribe route takes no endpoint (`:1340-1354`), and `apps/web/public/sw.js:63-100` shows every push it receives, so a manager copy, with names and reasons, would otherwise keep reaching whoever next holds a shared phone.
  - A session that ends with no sign-out (a lapsed refresh token, `apps/api-gateway/src/auth/auth.service.ts:1309-1312`, or an ADR 0225 revoke) leaves the device row. The next sign-in on that browser re-registers its endpoint to whoever signs in, or removes it. Until then that browser can still show the last person's pushes: a residual accepted as the executor's call under the founder's 2026-10-31T16:57:09Z delegation, to revisit before a shared phone holds a manager's opt-in (no date set).
  - The opt-in shows the house's Push switch (`notification_preferences.push_enabled`, ADR 0352 § Decision › The push rule). When it is off, the opt-in says so and offers to turn it on through `PATCH /notifications/preferences`. Whichever of PR10 and PR11 lands first adds both, and makes the Settings Dead row a live toggle with true copy, the executor's call under the founder's 2026-10-31T16:57:09Z delegation, on OD-238.
  - Whichever of PR10 and PR11 lands first hands the web client the VAPID public key, which the gateway reads today only for `setVapidDetails` (`notifications.service.ts:89-98`): PR11's staff opt-in needs it too (`packages/ui/src/lib/notifications.ts:222-225`), and PR11 does not depend on PR10.
  - Hidden tables are absent, with a count. Seats show as a dash when unset.
  - If it lands after PR9a, PR9a's no-show row with Call out and Offer cover, and its tests.
- Tests: vitest and jest. PR10 tests two closed pairs on one shift in a Turkish house (ADR 0350 § Decision › Breaks).

### PR11. Web /floor/me, the waiter phone

- Scope:
  - Full-screen, outside `DashboardLayout`. My tables with state words and **no numbers**; one-tap check in, seat, Paid, leave, On break and Back.
  - The Food-up send sheet (any staff may send) and inbox. Clock in (the PR5b endpoint), with PR5b's punch notice beside it.
  - Push opt-in, with that browser's endpoint removed on sign-out from /floor/me, so a shared phone does not keep the last waiter's pushes. Whichever of PR10 and PR11 lands first adds that removal, the VAPID public key this opt-in needs (`packages/ui/src/lib/notifications.ts:222-225`), the next sign-in's re-register and the Push switch's read, as PR10's lines say.
  - Unread manager notes after clock-in (pick 7, a staff-shaped read).
  - The first time a waiter signs in at a house, and again when who sees the scores changes, the phone shows one line. It is the founder's ADR 0346 F6 pick *"Mudavym shows a notice (Recommended)"* (§ 3.8 › Q3), in the executor's wording (ADR 0346 § Decision › D11): "Your floor taps are timed and scored. Owners and managers see the scores; you do not."
  - A second manifest scoped to `/floor/`, with `start_url` `/floor/me`. iOS install and push behaviour for a second same-origin manifest is **not verified** by anyone yet.
- Migration: `a_waiter_is_told_once_that_taps_are_scored`, a `floor_notice_seen` row per (restaurant, user → `public.users(user_id)`, notice version) with its seen time, under the RLS and REVOKE rules of §2 Build plan › Rules for every PR. A change in who sees the scores bumps the notice version, which shows the line again.
  - This store is the executor's call under the founder's 2026-10-31T16:57:09Z delegation: "once per waiter per house" (ADR 0346 § Decision › D11, its prose, not the founder's words) needs a mark per person per house.
  - Rejected: browser storage, which is per device, so a shared phone shows the line to one waiter and a new phone shows it twice. Rejected: a column on `notification_preferences` (also one row per person per house, `supabase/migrations/20260925160500_a_preference_is_kept_once_per_person_per_house.sql:12`), which would put a notice receipt among push settings.
- The page ships dark; no waiter is invited to it until PR15.

### PR11a. Out tonight (pick 11)

- Scope:
  - Manual marks by managers and kitchen/bar leads. The executor reads "kitchen/bar lead" as `house_area_members.is_lead` on an area of kind `kitchen` or `bar` (`supabase/migrations/20260930100000_a_house_names_its_areas_and_who_is_away.sql:72-73`, `:93-104`). That reading is an open fork; the founder has not confirmed it.
  - Automatic Out for drinks the cellar shows run dry, which pick 11's option text names: "plus drinks the cellar shows run dry" (§ 3.4 › Q3). The rule is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (ADR 0345 § Executor's calls › The lot rule). Cites marked baseline are `supabase/migrations/20260805000000_baseline_from_production.sql`.
    - Only the live book counts (`inventory_lots.stock_state`, baseline `:3177`, CHECK `:3192`); the shadow book never makes a drink Out or Back.
    - A drink (linked by `menu_items.inventory_item_id`, baseline `:3797`) reads Out when its item has had live stock, meaning a live lot of any status or a live ledger row (`inventory_transactions.stock_type`, baseline `:3223`, `:3233`), and no live lot whose `status` is `active` (`:3183`, `:3191`) has `qty` or `open_bottle_ml` above 0 (`:3178-3179`). It reads Back when such a lot appears.
    - A `reserved` lot is held back and keeps no drink Back (the executor's reading); a `depleted` lot counts as empty.
    - An imported item with no live lot and no live ledger row stays off the list. A stock figure alone never says Out: a menu import inserts inventory rows with no stock (`apps/api-gateway/src/menus/menus.service.ts:1940-1948`).
    - Why not lots alone: a rule over every lot ignored `stock_state` and `status`, and a whole-bottle sale that takes a lot's last sealed bottle deletes the lot (`supabase/migrations/20261222100000_a_pos_sale_is_dated_by_its_check.sql:228`; open as tech debt, `.planning/tech-debt.d/2026-10-04-fix-a-short-pour-opens-the-next-bottle.md:14-16`), so "has had a lot" cannot be read from lots.
  - "Back" clears a mark. The phone gets its own event with words only, no quantities.
- Migration: `an_item_is_out_tonight`. It writes owed record (f), Out tonight, from the list in §2 Build plan › PR1. ADRs and register; no code.

### PR12. Web /floor/builder, starting from the till (pick 9)

- Scope: the builder's screens. Its routes and migrations are in §2 Build plan › PR6a and PR6b (split from PR12 on 2026-10-31), and its layout and 3D views in PR12b, to keep each PR at 15 files or fewer.
  - The refusal to hide or fold a table while a merge is active (ADR 0347 § Decision › D6) is owned by this PR and the gateway's hide route, whose handler has no merge check today (`apps/api-gateway/src/analytics/analytics.controller.ts:653-655`): the executor's call under the founder's 2026-10-31T16:57:09Z delegation. The open claim `FLOOR-D6-HIDE-REFUSES-AN-ACTIVE-MERGE` is carried by PR2's floor-geometry branch (`feat/floor-core-carries-the-floor-geometry`, unpushed, not in main's `CLAIMS.jsonl`). It greps two gateway files, so the refusal lands in one of them or the claim moves with it. Until then floor-core shows the dash of ADR 0347 § Decision › D4, not a partial seat sum.
  - Every checker builder feature, in Mudavym's design: sections, positions, typed kitchen and bar distances, capacity and merges. Placing a kitchen or bar mark writes no distance by itself (ADR 0347 § Decision › D6). Plan-derived distances, the founder's ADR 0347 F5 pick *"After a scale is set (Recommended)"* (§ 3.9 › Q3), are PR12b's.
  - A tray of learned tables; "Make this word a table" runs the existing relink. The tray calls PR6b's routes: *Not a table* and *Put back* on a waiting word (the founder's ADR 0347 F2 pick, *"Per-house 'not a table' list (Recommended)"*, § 3.9 › Q1; ADR 0347 § Decision › D11), and *Fold into* on a till-taught twin, undone by *Show* (his F1 pick, *"Merge words, hide twin (Recommended)"*, § 3.8 › Q4; ADR 0347 § Decision › D10).
  - **One shared add-a-table form**, mounted in the builder and in Settings → Point of sale, calling PR6a's create route. The twin guard covers add and rename (the founder's ADR 0347 F3 pick, *"Yes, same twin rule (Recommended)"*, § 3.9 › Q2; ADR 0347 § Decision › D3).
  - **Optional seats.** All three seat-2 sources (the column's `DEFAULT 2`, ADR 0303's POST writing seats 2, `.planning/decisions/0303-tables-learned-from-the-pos.md:96`, and the `|| 2` fallback) go, in PR6a; this PR's form sends no seat count nobody typed. Rows already holding 2 cannot be told apart from a real 2, so there is no backfill.

### PR12a. Auto-Paid from a closed check, never auto-leave

- Scope: builds ADR 0353 § Decision as written there. The hook runs in the gateway after a check's upsert succeeds in `PosHubService.ingest` (`apps/api-gateway/src/pos-hub/pos-hub.service.ts:1090-1096`). It reads the stored row, because ADR 0303's trigger can change `table_id` after the gateway's in-memory resolve (`:1068`). Its errors are logged and never fail, slow or refuse the ingest.
  - It marks only when all of these hold (ADR 0353 § Decision):
    1. The stored `closed_at` is set (written at `pos-hub.service.ts:1076`).
    2. `voided` is false (`supabase/migrations/20260824190000_pos_voided_and_consumption_idempotency.sql:23`; written at `pos-hub.service.ts:1086`).
    3. `channel` is not `booth_event` (`supabase/migrations/20261223150000_a_check_carries_its_channel.sql:73`).
    4. The source is not `csv_import` (`apps/api-gateway/src/pos-hub/pos-hub.controller.ts:140-142`).
    5. `table_id` names a table with an open seating, or a table in an active merge. Hidden tables, unlinked words and tray tables have no seating, so they never mark.
    6. `closed_at` is at or after that seating's `seated_at`.
    7. This (seating, check) pair has not marked before.
  - Never leave. A one-tap Undo covers split bills. The new emit goes through the PR8 room rules.
  - Reach: no production till feed was verified (not queried, ADR 0346 § Not verified; SimPOS is not loaded in production, `apps/api-gateway/src/app.module.ts:114-117`; the first real POS is OD-64). Whether any production house's till posts closed checks with a table word during service is not verified (ADR 0353 § Decision).
- Migration: condition 7's (seating, check) memory needs one, and this PR owns it, the executor's call under the founder's 2026-10-31T16:57:09Z delegation.

### PR12b. The plan's scale, its marks, and the layout and 3D views

- Scope: ADR 0347 § Decision › D12, and the layout and 3D views moved from PR12, which need positions.
  - The scale tool. The owner marks one known length on the plan. A per-house plan row stores the aspect ratio, metres per plan unit, the two points, the typed length, `set_by` (an FK to `public.users(user_id)`) and `set_at`. Kitchen, bar and pool marks store a kind and `x`, `y`. Both tables follow the RLS and REVOKE rules of §2 Build plan › Rules for every PR.
  - Derived distances, the founder's ADR 0347 F5 pick *"After a scale is set (Recommended)"* (§ 3.9 › Q3). Once a scale is set, the plan fills each distance nobody typed. A typed distance always wins, and `distances_from_plan` records which values were derived. Each derived distance is a straight line, labelled "straight line on the plan", which is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (ADR 0347 § Decision › D12, with its evidence and rejected paths; D12 lists no tests, and this PR owes them).
- Files: about 10, estimated, not re-measured.

### PR13. Reports, score, rankings, CSV, seating timeline and mismatch

- Scope: real rows through floor-core, replacing the checker's mock.
  - ADR 0346 sets the formula, the gates and the printing. Its per-waiter alerts column counts each alert as ADR 0351 § Decision › What managers see, and attribution does (OD-236), not by the checker's `meta.waiter_id`.
  - Lists are sorted by score with no "#1", medal or "bottom" label, by the founder's ADR 0346 F3 pick *"No, sort only (Recommended)"* (§ 3.7 › Q2; ADR 0346 § Decision › D5).
  - The word beside a score is his F2 pick *"Describe the visits (Recommended)"* (§ 3.8 › Q1), in the executor's copy (ADR 0346 § Decision › D9): *Visits on time* (90 and up), *Some late* (80 to 89), *Many late* (below 80), and no word beside a score of "—".
  - A waiter who leaves keeps their floor history, named, for owners and managers only, and nothing is deleted or anonymised until counsel answers (his F5 pick, *"Keep, owners/managers only (Recommended)"*, § 3.8 › Q2; ADR 0346 § Decision › D10).
  - Owner and manager only; staff get nothing. A kitchen, bar or area lead is staff here (his F4 pick, *"No, owner/manager only (Recommended)"*, § 3.7 › Q3; ADR 0346 § Decision › D2).
  - Seating timeline (pick 2). Till vs floor mismatch (pick 12) uses `pos_checks.table_id` and `closed_at` (baseline `:4197`, `:4201`) and leaves `booth_event` out.

### PR14. Analytics consumes the floor (pick 13)

- Scope:
  - Add `floor` to the `DataRequirement` union (`apps/api-gateway/src/analytics/insights/insight-catalog.ts:32-39`), available only when rows exist.
  - Floor insight keys are section- or house-level only. No per-waiter floor insight is written until the post-#617 follow-up has merged (ADR 0346 § Not verified). Once it has, waiters are keyed by linked member, else by the string marked unlinked.
  - Hidden tables are excluded, as ADR 0303 F2 keeps them out of the insights (ADR 0347 § Decision › D8); per-waiter keys keep their past seatings, by the founder's ADR 0347 F4 pick *"Keep them in (Recommended)"* (§ 3.7 › Q4).
  - `INSIGHT_GENERATOR_VERSION` is 12 on main (`apps/api-gateway/src/analytics/insights/insight-generator.service.ts:254`); PR14 bumps it by one.
- Depends on, for per-waiter keys only: the post-#617 follow-up merged, with a staff-token spec showing that `/recommendations` (`staff_spread`, `apps/api-gateway/src/analytics/recommendations.service.ts:758`) and insight reads (`peer_rank`) return no per-name figure to staff.
  - On main neither route carries `@Roles`: the controller has only the class-level `JwtAuthGuard` (`apps/api-gateway/src/analytics/analytics.controller.ts:117`), and GET insights (`:410`) and GET recommendations (`:1208`) add no role. The #701 residual records a 2026-10-31 security review where a staff token answered 200 on `recommendations`, not re-run (`.planning/tech-debt.d/2026-10-31-fix-analytics-money-routes-need-a-manager.md:23-31`, `:48-50`).
  - ADR 0346 § Not verified records the same answer from code: the routes are not owner/manager-only, and staff keep them, under the founder's 2026-10-31 pick *"Your pick now, rest after #617 (Recommended)"* (§ 3.6 › Q1). No per-name floor insight or recommendation is written until the follow-up withholds per-name figures on those routes.

### PR15. Dark launch, then one house

- Scope: flip the flag for ALDEMIR and the sim houses first; run a sim service through the scenario harness; then one real house, on the founder's keystroke (ADR 0131, as amended by 0149).
  - Once a house has visits, a hard delete of it or of a sim house is refused (visits are `ON DELETE RESTRICT`, with no DELETE for any role).
- Depends on: every PR above, plus #701 (on main) and the post-#617 follow-up, both merged. No waiter is invited to /floor/me until both have merged (the option text of the founder's pick, § 3.6 › Q1; §2 Build plan › The staff money leak fix (ADR 0348)). A staff-token spec on each must show no per-name figure reaches staff.

### PR16. Retire the checker

- Scope: the checker app's retirement, step by step; every pause, removal or deletion is the founder's own keystroke.
- Depends on: PR15, and the founder's word at each step.

## §3 What is NOT covered

From the verdict (the research record § 1. Architecture › Not covered by the plan):
- No data migration from the checker's Supabase (*"Start fresh (Recommended)"*, § 3.1 › Q3). Its history is lost when it is retired.
- `apps/mobile` (Expo) is not touched; OD-237 holds it (open), and PR9's nudges and chain pushes call neither Expo nor `sendToUser`. PR9a's cover offer keeps /team's existing Expo push (`apps/api-gateway/src/team/schedule.service.ts:996`) and adds web push beside it. Whether floor alerts also reach Expo devices is a sub-question on OD-237.
- No socket.io Redis adapter and no multi-replica gateway. The plan states the one-replica limit and guards only the scanner. The Railway replica count is not verified.
- No kitchen-ready POS event. Food-up stays a manual tap.
- No disciplinary use of floor data. Its one HR use is hours, as ADR 0350 § Decision sets it out (the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), on OD-235), with PR5b's punch notice beside every Clock in (ADR 0350 § Consequences › What the build changes). The line in ADR 0346 § Decision › D11 names only scoring, and D11's reading of KVKK Art. 10 and the CPRA places notice when data are obtained, at or before collection; counsel has read neither (ADR 0346 § Not verified; ADR 0350 § Not verified).
- ADR 0260 W10f's outside-mail note tied to floor coverage: flagged, not scoped.
- Insight-generator residuals outside floor measures, such as the ridge driver's zero-fill: not re-verified.
- CI's review key works again: #701 merged on 2026-10-31 at 18:33:56Z as `e7ef31145`, and Deploy to Production run 41232818062 succeeded on that commit at 19:10:54Z (both re-measured; its provenance was not re-checked).
- Not verified: mudavym.com DNS ownership for any alias, and iOS behaviour of a second same-origin manifest.

Open forks found by the executor, not ruled. Where the build has an interim choice, the line names it:
- Do a waiter's own tables' minutes count as a "figure" in ADR 0348's sense? /floor/me is built without them.
- Do the Food-up brief's table facts (courses, seat count) count as a figure? The push is built without them: its staff copy is the table's label and "Food up" only, with no course, count, minutes or free-text note (ADR 0352 § Decision › The push rule, the executor's call under the founder's 2026-10-31T16:57:09Z delegation).
- SLA defaults: the checker uses warn 6 and late 10 minutes, and Mudavym needs a ruling or a house set-up step. The OD-236 decision (ADR 0351 § Decision, the executor's call under the founder's 2026-10-31T16:57:09Z delegation) adds no setting, and both climbs read the house's own warn and late values. Interim: warn 6 / late 10, the checker's live values, are PR3's defaults, and a house changes them in its settings (PR7), the executor's call under the founder's 2026-10-31T16:57:09Z delegation, for parity with his live checker. Rejected: dropping the DEFAULT, which would only move the same numbers into PR7's code. Still unruled by him.
- Is a "kitchen/bar lead" (§ 3.5 › Q1) an `is_lead` on a kitchen or bar area? The executor's reading, a `house_area_members.is_lead` row on an area of kind kitchen or bar, is in §2 Build plan › PR11a. Out tonight (pick 11) and ADR 0345 § The founder's rulings, 2026-10-30 (five calls, § 3.1-3.5) and 2026-10-31 (§ 3.6, § 3.8) › Round 4. The founder has not confirmed it.
- May a house set a goal on a floor measure, such as on-time share? Not asked.
- ADR 0346 F1 to F7 and ADR 0347 F1 to F5 are the founder's picks (ADR 0346 § Forks answered; ADR 0347 § Consequences › Forks answered), and §0 What it is gives each label. ADR 0347 F6 is read from his 2026-10-30 option text; how voids read is the executor's call under the founder's 2026-10-31T16:57:09Z delegation (ADR 0353 § Decision › Voids).
- "Needs reset" (bussing state): not picked.
- Out tonight's automatic mark: resolved. The option he picked names it, "plus drinks the cellar shows run dry" (§ 3.4 › Q3), so it is built in PR11a. It never comes from a zero stock figure, since a menu import inserts `restaurant_inventory` rows with no stock (`apps/api-gateway/src/menus/menus.service.ts:1940-1948`); the drink is on an active menu, linked by `menu_items.inventory_item_id` (baseline `:3797`, baseline being `supabase/migrations/20260805000000_baseline_from_production.sql`). The rule is in §2 Build plan › PR11a. Out tonight (pick 11) and ADR 0345 § Executor's calls › The lot rule, the executor's call under the founder's 2026-10-31T16:57:09Z delegation.
- A floor break on /team's shift: resolved by ADR 0350 § Decision › What ships now, and the tap, the executor's call under the founder's 2026-10-31T16:57:09Z delegation on OD-235, built in PR10.

Killed by the feature research (`floor-features-ranked.json`), one line each:
- **Live till check and hot-table flag:** no feed sends open checks. SimPOS is dev-only (`apps/api-gateway/src/app.module.ts:114-117`) and posts at close. The leak it found is pick 14.
- **Till name becomes a floor person, with sales and tips on /team:** per-server figures already ship, the /team bridge would show figures to staff, and a tip split is payroll. Keying by confirmed member stays in PR6 and PR13.
- **Punches crossed with the till:** clocking out at the last activity would under-record worked hours. The safe flag moved to pick 6.
- **Does checking on a table pay?** No real feed, and a long sit drives both visits and spend.
- **Takings per table-hour by section:** mostly till-only, and "per cover" would print a guessed party of 2.
- **Fast-spending unvisited table nudged first:** no live open checks.
- **Punches as a labour feed for prime cost:** today's prime cost is not built on labour, so the ratio would mean nothing.
- **Server figures from floor attribution:** no real checks to attribute, and it double-counts manual rows.
- **Covers forecast to waiters needed:** no 90-day history, circular capacity, and a separate lane.
- **The floor marks open days for analytics:** the engine already treats a no-check day as unobserved (`apps/api-gateway/src/analytics/insights/insight-generator.service.ts:1010-1050`).
- **Who is missing right now, rule vs schedule vs punch:** coverage data is empty. Its web-push fix for offerCover is in PR9a.
- **Coverage rules learned from services:** anecdotal evidence, and exact role-word matching.
- **Sales register and Performance card filled by the floor:** no live till, and it would expose figures to staff.
- **Clock-in opens the line-up from weekly notes:** a weekly note goes stale. The reduced form is pick 7.
- **The till runs the table's clock:** no live open checks. The manual Paid tap is pick 1.
- **Late tables climb the house floor ladder:** with no areas, the ladder sends to everyone (`apps/api-gateway/src/areas/area-routing.ts:16-17`), and it would reopen the sections ruling. The floor-only chain is pick 5.
- **Hot and late from the till's live pace:** no live open checks.

## §4 Retiring the checker app (with PR16)

A tombstone, not a migration: "Start fresh" (§ 3.1 › Q3) means no row moves. **Every pause, removal or deletion below is the founder's own keystroke.** None is done by a session. The order is the executor's. The checker facts below were re-read on 2026-10-31 from its local checkout.

1. **Freeze first (PR0).** The repo is `github.com/aldemirkonuk/floor-coverage`, and it auto-deploys on push (README `:174`). Its HEAD is `5958689` with 12 modified and 7 untracked paths, and there are no tags. Take a tarball or a local, unpushed commit and record its hash. A push would deploy the uncommitted Food-up work.
2. **Decide when.** Only after PR15 has run a real house on `/floor`. Whether anyone uses `https://floor-coverage.vercel.app` (README `:179`) today is **not verified**.
3. **Stop the cron.** The Vercel project `floor-coverage` (`.vercel/project.json`) schedules the nudge in `vercel.json:6` (`"0 0 * * *"`). README `:185` claims every 15 minutes, and the file disagrees.
4. **Pause the Vercel project**, and detach any domain. `floor-coverage.aldemirkonuk.com` is documented as a target only (README `:191`); whether it was attached is not verified.
5. **Pause the Supabase project `aatljtckuqzvsttdoxjk`** (checker `.planning/PROJECT.md:57`). Before any deletion, take a dump if he wants one, since no data is migrated.
6. **Rotate or delete its secrets.** By name in `.env.example`: Supabase URL and keys, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`. Which are set in Vercel is not verified.
7. **Archive the GitHub repo.** Delete only on his word.

Each step's resource, date and recovery path (the tarball hash, the archived repo, a Supabase restore window) goes in the PR16 tombstone.

## §5 Contract fields for a planned software

SOFTWARE-CONTRACT asks for §0 to §9 (`.planning/08-softwares/SOFTWARE-CONTRACT.md:42-55`). This note follows its task's §0 to §4 shape instead, because nothing is built. The remaining contract fields are:

- **Screens:** none yet, and no `06-pages` note exists. Planned: `/floor` (manager board), `/floor/builder` (builder), `/floor/me` (waiter phone, outside `DashboardLayout`).
- **Backend:** planned `apps/api-gateway/src/floor/`. Modules it touches: `analytics` (the leak fix), `team` (punch endpoint, cover push), `notifications` (roster, web push), `websocket` (rooms), `pos-hub` (auto-Paid), `analytics/insights` (PR14).
- **Automation:** planned per-minute scanner (PR9). No agents.
- **Data:** none exists. Planned: `floor_sections`, `floor_seatings`, `floor_visits`, `floor_table_assignments`, `floor_settings`, `floor_table_merges`, `shift_punches`, `meal_runs`, `pos_server_links`, floor nudge keys, the Out tonight marks, `floor_notice_seen` (PR11), `pos_not_table_words` and the `restaurant_tables` fold columns (PR6b), and the plan's scale row and marks (PR12b). All of them are reached only through the API gateway.
- **Owner:** [[service-floor-charter]] (product / product-vision). The charter's own `division: product` is the org layer, not ADR 0049's.
- **Maturity:** `planned`. The checker it replaces is a working app whose reports run on mock data.
- **Where it's going:** ADRs 0345, 0346, 0347 and 0350 to 0353, all Proposed (2026-10-31). OD-235, OD-236 and OD-238 stay open in the register, answered by Proposed ADR 0350, 0351 and 0352 § Decision, each the executor's call under the founder's 2026-10-31T16:57:09Z delegation; OD-237 is open. Then PR0 to PR16 in §2 Build plan, with PR6a, PR6b and PR12b.
- **Capacity and coverage, measured 2026-10-31 at `037452ebe`:** each line is a command anyone can re-run. None is owed as a new `CLAIMS.jsonl` row: the `push_subscriptions` line is already OD-95, `resolved` (`.planning/decisions/CLAIMS.jsonl:84`), and no row is filed.
  - `ls apps/api-gateway/src | grep -c '^floor$'` → 0
  - `grep -rlE 'CREATE TABLE (IF NOT EXISTS )?(public\.)?floor_' supabase/migrations | wc -l` → 0
  - `grep -c '"/floor' apps/web/src/App.tsx` → 0
  - `grep -rliE 'CREATE TABLE (IF NOT EXISTS )?(public\.)?shift_punches' supabase/migrations | wc -l` → 0, and the same for `push_subscriptions` → 0 (the name appears in 2 migration files, `grep -rl push_subscriptions supabase/migrations | wc -l` → 2, but in no CREATE TABLE)

  No test coverage exists to report, and nothing runs in production.
