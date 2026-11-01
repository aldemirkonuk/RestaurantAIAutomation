# 0352 — Floor pushes use only the existing device stores; ADR 0027 stays Proposed

- **Status:** Proposed (2026-10-31)
- **Date:** 2026-10-31
- **Decider:** the executor's call under the founder's 2026-10-31T16:57:09Z delegation (OD-242), not his pick, under OD-242 (open, the delegation's scope); a lock is his. Answers OD-238.
- **Keywords:** web push, Expo, sendWebPush, cover offer, Call out
- **Links:** [ADR 0027](0027-push-recipients-are-not-resolved-here.md); [ADR 0351](0351-a-floor-alert-climbs-past-an-absent-person-at-once.md) § Decision; OD-237. [2026-11-01: the build steps: [`floor-checker.md`](../08-softwares/floor-checker.md) § §2 Build plan › PR9. The scanner, nudges, Food-up push and the alert chain.]

## Context

ADR 0351 sets who a floor alert climbs to; this record sets how it is pushed and what counts as sent. OD-238 asked whether to lock ADR 0027, still Proposed; the 16:57:03Z question put two options to the founder, "Leave it Proposed (Recommended)" and "Lock it as written" ([evidence/0345-floor-checker-research.md](evidence/0345-floor-checker-research.md) § 3.10 › Q3), and closed with *"Tool permission request aborted"* (§ 3.10 › Result, verbatim) as his goal took effect (§ 3.10 › His goal, verbatim). No option is his pick.

## Options considered

OD-238 offered (A) lock ADR 0027, (B) leave it Proposed, relying only on its no-new-push-table consequence, or (C) amend it. **(B) is chosen.** (A): a lock is the founder's (`0027:5`), and would bind *Also standing*, whose 42P10 half no longer holds (`0027:151-154`). (C): the floor needs nothing from ADR 0027 beyond the push rule below, and an amendment would change a rule for every future push feature. Also rejected: no bracket on ADR 0027, whose *Also standing* would keep calling the 42P10 open; `sendToUser`, with no result per channel; and `sendWebPush` as it is, which an adversary pass refuted, as a silent return reads as delivered (ADR 0020).

## Decision

ADR 0027 stays Proposed (option B); this record states the floor's own push rule. Every rule below is the executor's call under the founder's 2026-10-31T16:57:09Z delegation. Gateway paths are under `apps/api-gateway/src/`, web paths under `apps/web/`.

### The push rule

**The rule.** The floor adds no push subscription or device store; it uses only the existing ones. Web-push devices live only in `notification_push_devices` (`UNIQUE (user_id, endpoint)`, `supabase/migrations/20260925160500_a_preference_is_kept_once_per_person_per_house.sql:96-120`); PR9's `floor_nudges_are_sent_once` records sends, not devices. Floor alerts go to the house's live members' web-push devices in that table; a recipient with nothing sent (no device the push service accepted) is not reached, and ADR 0351's chain climbs past them. The only floor-triggered Expo sends are PR9a's cover offer and Call out, as below.

**Sent is not seen.** The chain, the manager copy and the `/floor` row say "sent to a device", never "reached"; "nobody was reached" means nothing was sent (ADR 0351 § Decision › Not reached). Floor pushes carry a TTL of `late_after_min` × 60 seconds, high urgency and a 10-second send timeout; a timeout counts as not sent.

**Not reached also covers** a person with push off for this house (`notification_preferences.push_enabled`, `notifications/notifications.service.ts:1288`; honoured by the team broadcast, `team/broadcast-preferences.ts:95-98`) and one whose floor push quiet hours defer (ADR 0351 § Decision › Quiet hours), dropped, not queued. A failed push-switch read is never read as on or off.

**Members only, roles at send time.** Every recipient is a live member of the alert's house, read with `houseMembersInRoles` (`common/tenant/live-membership.ts:93-122`: `isLiveMembership`, no `users.restaurant_id` fallback, a throw on failure), not `getRestaurantMemberIdsOrThrow` (`is_active` only, with the fallback ADR 0164 retired, `database/database.service.ts:109-127`). The manager step, its push and the last-step row read `OWNER_AND_MANAGER` (`live-membership.ts:62`) at send time; a plan row's free-text role (`team/schedule.service.ts:694`) never decides the manager copy. A waiter or cover whose access ended is passed over as an absent one is, with no alert counted against them (ADR 0351 § Decision › What managers see, and attribution).

**The house is named.** Every floor push, staff and manager copy alike, and every leg of the cover offer and Call out names its house in the title or body and carries `restaurant_id` in its data: a web-push device has no house (`notifications.service.ts:140-149`) and a person may hold several (ADR 0164). A house name is neither a person's name nor a figure, so it fits the founder's pick *"Nothing for now"* (evidence § 3.2). Any tag includes the house id, as a same-tag notification replaces the shown one (`public/sw.js:82`, `:95-96`). The last-step row stays in the alert's house inbox (`notifications/notifications-are-tenant-scoped.spec.ts:15-18`).

**The staff copy** carries the house, the table and state words only, with no minutes, names or reasons (ADR 0351 § Decision › Late tables; ADR 0345 § Engineering rules E1-E9); who it went to and why is on the manager copy and the `/floor` row. The Food-up staff copy is the house, the table label and "Food up"; the checker's brief lines and the pass's note (`lib/meal-alert.ts:125-165`; `app/meal-actions.ts:272-274`) stay on signed-in screens, never on a lock screen.

**The last step is a row.** Without it, a house with no web-push device (no page writes one today) leaves a late table as a `/floor` row sent to nobody. When the manager step is sent to nobody (ADR 0351 § Decision › ADR 0218's manager step), whether or not the waiter or cover was, every not-Away owner and manager gets a notification-center row with no push (`0218:111-112`); when all are Away, every owner (managers, in a house with no owner row) gets it inbox only, as ADR 0218 step 3 does (`0218:107-109`). PR9 writes it with one `persistForRestaurant` call per person, with `onlyUserIds` and `skipMobilePush` (`notifications.service.ts:619-669`), plus `broadcast: false` when all are Away (`:632`, `:772-791`), since the funnel returns row ids only (`:750-762`) and its member read can drop a live member unwarned (`:682-693`, `:763-770`). Its sends ledger keys each row on (the alert, `last_step_row`, the user), stamped when the call returns one id. PR9 passes no `dedupeWithinMinutes`, whose hit reads as a failed write (`:709-724`). The funnel never throws (`:609`), so a person with no id back is named under "notification-center row not written" on the `/floor` row (ADR 0020) and only they are written next tick; a stamp lost after a good write may repeat that row once, a duplicate, not a loss (`0218:507-511`). PR9 joins the `skipMobilePush` setter list of `PR-448-TEAM-BROADCAST-ONE-PUSH-PATH` (`CLAIMS.jsonl:697`).

**A failed read.** The reads ADR 0351 § Decision › ADR 0218's manager step names each fail their own way for pushes and rows:

- A failed member or role read (`houseMembersInRoles` throws) fails the house's tick: no push, no row, no good-tick stamp.
- A failed Away read is read as nobody Away on that tick, as ADR 0218 rules for a register that only narrows an audience (`0218:121-125`, `:321-331`; `notifications/producers/producer-ledger.service.ts:219-242`): logged at error level, the tick sends, is stamped, and says on the manager copy, the `/floor` row and the alert that Away could not be read.
- A failed push-switch read sends no push, as the team broadcast skips its push leg (`team/team.controller.ts:588-596`), nor does a failed quiet-hours read (`audienceFor` throws, `producer-ledger.service.ts:187-190`), since neither failure is a consent, nor a failed plan or punch read (ADR 0351 § Decision). Each leaves the tick unstamped and still writes the last-step row, saying the alert could not be pushed and why.

At a Food-up tap, a failed member, role, plan, punch, push-switch or quiet-hours read sends no push, still records the meal run, and says why on the POST response and the `/floor` row; all but the member and role reads also write the last-step row, since those two leave its audience unread. A failed Away read at a tap is read as nobody Away; the push goes and says so. The next good tick climbs an unsent, unacknowledged Food-up (ADR 0351 § Decision › Food-up) to the manager step at once, under its one climb key (meal run, threshold).

### The PR9 code change

**`sendWebPush` reports.** Today it returns nothing and fails silently (`notifications.service.ts:150-206`), with web-push 3.6.7's defaults of four weeks, normal urgency and no timeout (`web-push/src/web-push-lib.js:12-13`, `:109`, `:112`, `:222-223`). PR9 makes it report, per user, the devices found, sent and pruned, and a reason when it sent nothing: not configured, read failed, no web-push device, no usable subscription, every send failed, every device pruned, a send timed out, or an error after the read. Floor sends pass the TTL, urgency and timeout above; the icons move from `/icons/wineops-*` (`:172-173`, absent from `apps/web/public`) to `/icon-192.png` and `/badge.png`.

**The tap.** PR9 adds a `/floor` branch to `resolveNotificationUrl`, which reads no house and no `actionUrl` (`sw.js:132-171`); PR9a adds `shift_offer`, opening `/team?shift=<id>`. Each opens the push's house. When the session is in another (the token's house, `0164:50`), the page shows "This alert is for <house>" with a one-tap switch (`src/contexts/AuthContext.tsx:655-704`), never an automatic one (`0164:57`); a non-member is refused (`NOT_A_MEMBER`, `0164:43`) and told they are no longer in that house. A switch moves every tab (requests stamp the stored session, `src/services/api/client.ts:75-90`; no tab is told, `src/lib/sessionRenewed.ts:57`), and the prompt says so; each tab remembers the house it drew and sends nothing while the stored one differs, showing "This tab is now in <house>" with Reload and Switch back or, with none stored (sign-out, or access ended, `src/lib/houseMemory.ts:255-264`), "This tab is no longer in <house>" with Reload only. The guard sits where the session is stored, so the chooser's switch gets it too.

**Expo.** Floor pushes do not go through `sendToUser`, which sends one payload to the socket, web push and Expo (`notifications.service.ts:116-138`). Whether floor alerts also reach Expo devices (`mobile_devices`, `push/expo-push.service.ts:66`) is a sub-question on OD-237's row, not settled here; until it is ruled, PR9 pushes by web push only, and the cover offer and Call out keep /team's Expo push, as the founder's pick *"No-show + forgotten clock-out"* reuses /team's flow and adds web push for cover offers (evidence § 3.4).

**The cover offer.** `offerCover` sends Expo only and reads neither Away nor any preference (`schedule.service.ts:970-1008`); PR9a adds web push. Both legs go only to live members among the chosen, hold for push off as the team broadcast does (`team.controller.ts:592-596`), and leave out, not hold, each one Away today (house-local, `:557-562`) or on the shift's `shift_date` (`awayWindowsSince` from the earlier date, `isAwayOn`: `areas/area-routing.service.ts:206`; `areas/area-routing.ts:121`), as no alert reaches a person on Away days (`0218:74-75`), naming each "away until <date>" (`0218:276-277`). A failed Away read leaves nobody out and says so (`0218:321-331`). PR9a returns what each leg sent per person (`notified` counts the roster today, `schedule.service.ts:1007`); the screen says "Nobody could be reached by push" when neither sent anything. The web-push TTL runs to the shift's end by `shiftWindow` in the house's time zone, across midnight (`notifications/producers/shift-window.ts:79-117`), never under 15 minutes. Who is offered stays /team's list, the top three active members free that day by role, skill and account (`src/pages/team/next/WeekGrid.tsx:241-270`, `:501-511`), from this house's shifts only, so a person working another house that night may be offered and declines by the named house.

**Call out.** `reportCallout` writes a routed broadcast whose Expo fan-out reads no preference (`schedule.service.ts:954-962`; `notifications.service.ts:811-829`). PR9a routes the live members (`AreaRoutingService.route`, `area-routing.service.ts:137`), writes rows with `onlyUserIds` (everyone routing alerted or wrote inbox only), `skipMobilePush`, and `broadcast: false` when only the owners' inbox was reached (`notifications.service.ts:782-786`), and sends its own Expo leg to the alerted minus anyone with push off; the funnel still returns counts only (`:22-34`). The change is in `reportCallout`, so it holds for every caller, /team's button included, and joins the same setter list.

**Quiet hours for these two sends.** Floor alerts take quiet hours from ADR 0351 § Decision › Quiet hours, which follows ADR 0218 and main's audience split (`producer-ledger.service.ts:192-215`). The cover offer and Call out are a person's own sends by /team's flow, which reads none (in /team only the Away release does, `team/away-release.service.ts:311`), so neither is held. One preferences read gives the push switch and the quiet-hours columns (`broadcast-preferences.ts:128` selects only the channel columns today); if it fails, no push leg goes, the rows are still written, and the screen and the audit row say so. If only the house's time zone cannot be read, the send goes and the audit row says quiet hours were not judged; a malformed window is not quiet (`calendar/reminder-window.ts:176-189`). Each send writes one `system_audit_log` row: the sender in `actor_id`, and in `changes` how many recipients were inside quiet hours, never who; its retention is the audit log's, left to counsel (`0218:573-575`).

**Web push is dark until PR10 or PR11.** No web page writes a device row: `useSubscribeToPushNotifications` (`src/hooks/queries/useNotificationQueries.ts:393`) has no caller, nothing under `apps/web` calls `pushManager`, and nothing hands the web the VAPID public key (`notifications.service.ts:89-98`). The 42P10 in ADR 0027's *Also standing* is closed: registration upserts on `user_id,endpoint` (`:229-238`). PR10's manager opt-in and PR11's staff opt-in are the first writers; whichever lands first adds the public-key delivery, endpoint-scoped removal on sign-out, removal on register of any other user's row for that endpoint, and the house's Push switch, with Settings' Push row (`src/pages/settings/next/NotifySection.tsx:122-125`) made a live toggle with true copy.

## Evidence

Main cites are at `origin/main` `ce1ecaaa5`. No migration creates `push_subscriptions` (OD-95, resolved, `CLAIMS.jsonl:84`; why, migration `:53-59`); ADR 0149 row 39 moved push subscriptions out of preferences (`0149:127`). The checker's sender returns a sent count (`lib/push.ts:47-50`, `:98` at `5958689`). /team offers cover from any shift tile of its week (`WeekGrid.tsx:118`, `:389`).

## Consequences

**Retire-to-write (CLAUDE.md §4).** This file is the one decision record §5 requires. It retires no document. Whether retire-to-write binds a new ADR is OD-243 (open).

The line above matches ADRs 0249 and 0265 (`0249:74`, `0265:46`). OD-238 stays open, marked answered here; ADR 0027 stays Proposed, pointing here at `0027:154`.

### What the build changes

Owed outside this PR: a pointer here at each line naming Expo push as the floor's transport, `service-floor-charter.md:66`, `:107`, `service-floor-premortem.md:23`, `:117`, `service-floor-agent-stack.md:128`, `service-floor-schedule.md:49`, `service-floor-loops.md:99` (in `.planning/01-org/product/product-vision/teams/service-floor/`) and `S05-service-runs-floor-is-checked.md:51`, `:107`, `S07-guest-complaint-mid-service.md:40`, `S16-staff-misses-a-table-window.md:40` (in `.planning/03-scenarios/`); `grep -rni 'expo.push'` there re-checks the list.

## Not verified

- No code was run, no test exists; the per-person funnel cost was reasoned.
- Not re-queried: the 2026-09-18 several-house count (`0164:25`), the `mobile_devices` count (0 rows on 2026-09-19, `0175:17`).
- Checker cites are from its working tree at `5958689` (uncommitted changes); web-push lines, the installed 3.6.7.
- Read, not exercised: the house switch, the per-tab check, sign-out, and the Away-day read (`area-routing.service.ts:206-222`; `team/away-hold.service.ts:52-61`). The phone app's tap was not traced past `apps/mobile/src/lib/notificationRoute.ts`.
- Counsel has not checked the KVKK Art. 4(2)(c), (d) reading behind the quiet-hours count; the 10-second timeout and 15-minute TTL floor are the executor's numbers.
- The research, adversary and judge passes (workflows wf_469ff9fa-840, wf_8682b40b-65c) were not re-run and are outside the repo (ADR 0345 § Executor's calls).

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-10-31 | the founder | Asked OD-238 (evidence § 3.10 › Q3); no pick. |
| 2026-10-31 | executor | Option B, `sendWebPush` unchanged; refuted (ADR 0020). |
| 2026-10-31 | executor, judge rounds | Reporting sender, push off, members only, last-step row, Call out's Expo leg. |
| 2026-10-31 | executor, OD-238 judge | House named; roles at send time; failed reads per ADR 0218; quiet hours for /team sends. |
| 2026-10-31 | executor, restructure | Moved out of ADR 0345. Each row is the executor's call under the founder's 2026-10-31T16:57:09Z delegation. |

Full record: commit `88c30917a` on branch `docs/floor-checker-full-record-2026-10-31` (outside main's history), `.planning/decisions/0345-floor-checker-is-ported-into-mudavym.md`.
