/**
 * Notifications — which alerts leave the building, and through which door.
 *
 * The redesign's substance here is a distinction the legacy section does not
 * draw: some of these preferences are read by a sender and some are only
 * stored. Re-grepped 2026-09-03 across ALL FOUR runtimes —
 * `apps/api-gateway/src`, `apps/web/src`, `apps/mobile/src` AND
 * `services/agent-orchestrator`. The first pass grepped three and lost a
 * working control on the strength of it (audit BLOCKER 1):
 *
 *   email       → apps/api-gateway/src/team/broadcast-preferences.ts:69,104     READ
 *   sms         → apps/api-gateway/src/team/broadcast-preferences.ts:70,104     READ
 *   low stock   → apps/api-gateway/src/notifications/low-stock-alerts.service.ts:505,515
 *                                                                              READ
 *   orders /
 *   reports     → apps/api-gateway/src/communications/scheduled-tasks.service.ts:1528
 *                                                                              READ
 *   quiet hours → services/agent-orchestrator/agents/notification_agent.py:1487-1494,
 *                 called from `_select_channels` at :1448, on the row loaded by
 *                 `_get_notification_preferences` (:1580-1591) with `select("*")`
 *                 on the SAME `notification_preferences` row this page writes.
 *                 `_select_channels` has exactly THREE call sites — :545
 *                 (low stock), :727 (negotiation complete), :788 (delivery
 *                 confirmation).                                             READ
 *
 *                 NOT gated by it: `send_order_approval_request` (:611) reads
 *                 the same preferences row (:637) and then takes
 *                 `order_approval_channels` straight off it (:638) without
 *                 going through `_select_channels`. An order-approval push or
 *                 SMS goes out inside the quiet window. The rendered copy never
 *                 claimed otherwise; this comment did, by counting :637 as a
 *                 fourth handler (second-pass audit DEFECT 1).
 *   push        → apps/api-gateway/src/push/push-gate.ts, applied by
 *                 `ExpoPushService.pushGate` (called from
 *                 `NotificationsService.persistForRestaurant`) to the alert
 *                 funnel's phone leg; team/broadcast-preferences.ts for a crew
 *                 broadcast and the Away release (away-release.service.ts).  READ
 *                 (Was PREF DEAD here until 2026-11-07; the gateway gained an
 *                 Expo push path in ADR 0121 and the 2026-09-03 grep predates
 *                 it. QA round 4 B1 found the funnel leg ignored the switch.)
 *                 NOT gated, and the copy NAMES them: three direct
 *                 `push.sendToUsers` calls read no preference — a manager's
 *                 note (team/notes.service.ts:513, open claim
 *                 TD-2026-09-26-NOTES-SERVICE-DOUBLE-PUSH-OPT-OUT-BYPASS), a
 *                 shift offer (team/schedule.service.ts:996) and the
 *                 member-left notice (team/team.service.ts:1417). Lines as of
 *                 origin/main 2026-11-07.
 *   quiet hours, phone leg → push/push-gate.ts, same rule as the agent's
 *                 (below critical is dropped) but on the HOUSE's clock; the
 *                 agent reads `datetime.now()`, the server's clock
 *                 (notification_agent.py:1539; ADR 0109 records the split).
 *                 The three direct pushes above ignore the window too, and so
 *                 does the crew broadcast's own push (team.controller.ts
 *                 `wants()` reads the push switch only).                     READ
 *   categories  → written at notifications.service.ts:1144-1145; no reader in
 *                 any of the four trees                                       DEAD
 *
 * A SECOND QUIET-HOURS STORE EXISTS, and this page does not write it:
 * `manager_preferences.quiet_hours_start/end` (baseline_from_production.sql:3696-3697),
 * read by `core/database.py:1410-1428` — which has no callers. Two stores for
 * one idea, one of them live and one of them dead, is worth knowing before
 * anyone "fixes" quiet hours by wiring the wrong one (page note §13.17).
 *
 * The DEAD ones render WITHOUT controls, showing the value that is stored and
 * the file that was checked. A switch whose only effect is to record itself is
 * the exact shape ADR 0020 forbids, and the founder's brief for this page says
 * it plainly: no fake toggles. The converse is equally binding, and is what the
 * audit caught: a control must NOT be taken away on a claim that has not been
 * grepped everywhere the product runs.
 *
 * The second piece of substance is the OR semantics. These preferences are
 * yours, but the senders take them across every member of the restaurant: the
 * alert goes out if ANY member wants it, and the earliest digest time wins.
 * Turning yours off does not silence the restaurant, and the page says so.
 */

import { About, Choice, Dead, Micro, Register, Row, SaveFailure, Toggle, fieldStyle } from './SectionKit';
import { PROVENANCE_UNKNOWN, SANS, fmtWhen } from './st-format';
import type { SettingsNextData } from './useSettingsNextData';

const MODE_OPTIONS = [
  { value: 'both' as const, label: 'Email and in-app' },
  { value: 'in_app' as const, label: 'In-app only' },
  { value: 'off' as const, label: 'Off' },
];

export default function NotifySection({ data }: { data: SettingsNextData }) {
  const { notif, saveNotif, writer } = data;

  return (
    <Register remote={notif} name="your notification preferences" rows={8}>
      {(p) => {
        const kept = { kept: 'account' as const, when: p.updatedAt ?? null, whenUnknown: PROVENANCE_UNKNOWN.neverWritten };
        const low = p.lowStock ?? {
          enabled: true, instantFirstAlert: true, criticalImmediate: true, digestFrequency: 'daily' as const, digestTime: '12:00',
        };
        const cats = p.categories ?? { inventory: true, orders: true, calendar: true, system: true, ai: true };
        // The gateway's own fallbacks when the row has never been written
        // (notifications.service.ts:1055-1058) — shown so the control reflects
        // what the alerting agent would actually use, not a second invention.
        const quiet = p.quietHours ?? { enabled: false, startTime: '22:00', endTime: '08:00' };

        return (
          <>
            <About label="Yours, and the restaurant&rsquo;s">
              <p>
                These are yours, but the senders read every member’s together: an alert goes out if <em>anyone</em> here
                wants it, and the earliest digest time wins. Turning yours off quiets your inbox, not the restaurant.
                {p.updatedAt && <> Last written {fmtWhen(p.updatedAt)}.</>}
              </p>
            </About>

            <SaveFailure failed={writer.failed} what="The values below are still the server’s." />

            <Micro tone="seal">How we reach you</Micro>

            <Row
              label="Email"
              cert="manual"
              // team/broadcast-preferences.ts:69,104
              provenance={{ ...kept, readBy: 'team broadcasts and the scheduled digests' }}
              consequence="Team broadcasts and scheduled digests reach you by email."
              control={
                <Toggle label="Email notifications" checked={p.email} busy={writer.busy === 'email'}
                  onChange={(v) => void saveNotif('email', { email: v })} />
              }
            />
            <Row
              label="Text message"
              cert="manual"
              // team/broadcast-preferences.ts:70,104
              provenance={{ ...kept, readBy: 'team broadcasts' }}
              consequence="Team broadcasts may also go to your phone number, where one is on file."
              control={
                <Toggle label="SMS notifications" checked={p.sms} busy={writer.busy === 'sms'}
                  onChange={(v) => void saveNotif('sms', { sms: v })} />
              }
            />
            <Row
              label="Phone"
              say={p.push ? undefined : 'Off. A manager’s note, a shift offer and a leaving notice still reach your phone.'}
              // push/push-gate.ts
              provenance={{ ...kept, readBy: 'the pushes to your phone' }}
              consequence="This house’s alerts and your manager’s crew broadcasts reach the Mudavym app on your phone. Off, neither is pushed to you, critical alerts included; your in-app inbox still has them. This switch does not yet cover three pushes: a note from your manager, a shift offer asking you to cover, and the notice that someone left the team still reach your phone with it off."
              control={
                <Toggle label="Push notifications" checked={p.push} busy={writer.busy === 'push'}
                  onChange={(v) => void saveNotif('push', { push: v })} />
              }
            />

            <Micro tone="seal">Low stock</Micro>
            <Row
              label="Low-stock alerts"
              cert="manual"
              // notifications/low-stock-alerts.service.ts:505,515
              provenance={{ ...kept, readBy: 'the low-stock alerts' }}
              consequence="The alerting engine runs for this restaurant when any member has this on."
              control={
                <Toggle label="Low-stock alerts" checked={low.enabled} busy={writer.busy === 'low.enabled'}
                  onChange={(v) => void saveNotif('low.enabled', { lowStock: { ...low, enabled: v } })} />
              }
            />
            <Row
              label="Tell me the first time an item drops"
              provenance={kept}
              consequence="The first crossing of the threshold arrives immediately; later ones wait for the digest."
              control={
                <Toggle label="Instant first alert" checked={low.instantFirstAlert} busy={writer.busy === 'low.first'}
                  onChange={(v) => void saveNotif('low.first', { lowStock: { ...low, instantFirstAlert: v } })} />
              }
            />
            <Row
              label="Critical items never wait"
              provenance={kept}
              consequence="An item at or below zero is sent the moment it is seen, digest or not."
              control={
                <Toggle label="Critical immediate" checked={low.criticalImmediate} busy={writer.busy === 'low.critical'}
                  onChange={(v) => void saveNotif('low.critical', { lowStock: { ...low, criticalImmediate: v } })} />
              }
            />
            <Row
              label="Digest"
              provenance={kept}
              consequence="Everything that is not urgent is gathered and sent once. Off means only the instant alerts above ever arrive."
              control={
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                  <Choice
                    label="Digest frequency"
                    value={low.digestFrequency}
                    options={[{ value: 'daily' as const, label: 'Daily' }, { value: 'off' as const, label: 'Off' }]}
                    onChange={(v) => void saveNotif('low.freq', { lowStock: { ...low, digestFrequency: v } })}
                  />
                  <input
                    type="time"
                    aria-label="Digest time"
                    value={low.digestTime}
                    disabled={low.digestFrequency !== 'daily'}
                    onChange={(e) => void saveNotif('low.time', { lowStock: { ...low, digestTime: e.target.value } })}
                    className="st-focus"
                    style={fieldStyle}
                  />
                </span>
              }
            />

            <Micro tone="seal">Scheduled mail</Micro>
            <Row
              label="Order reminders"
              // communications/scheduled-tasks.service.ts:1528
              provenance={{ ...kept, readBy: 'the order reminder mail' }}
              consequence="Recurring orders coming due within two days. “In-app only” keeps the notification and drops the email."
              control={
                <Choice label="Order reminders" value={p.ordersMode ?? 'both'} options={MODE_OPTIONS}
                  onChange={(v) => void saveNotif('ordersMode', { ordersMode: v })} />
              }
            />
            <Row
              label="Weekly report"
              // communications/scheduled-tasks.service.ts:1528
              provenance={{ ...kept, readBy: 'the Monday report mail' }}
              consequence="The Monday summary of the week's spend and movement."
              control={
                <Choice label="Weekly report" value={p.reportsMode ?? 'both'} options={MODE_OPTIONS}
                  onChange={(v) => void saveNotif('reportsMode', { reportsMode: v })} />
              }
            />

            <Micro tone="seal">Quiet hours</Micro>
            <Row
              label="Quiet hours"
              say={quiet.enabled ? 'Critical alerts still go out.' : undefined}
              cert="manual"
              provenance={{
                ...kept,
                // push/push-gate.ts · notification_agent.py:1448,1487-1494
                readBy: 'the alerts and pushes, before each one is sent',
              }}
              consequence={
                <>
                  Inside this window anything below <strong>critical</strong> is dropped rather
                  than delayed. This house’s alerts are not pushed to your phone, judged on this
                  house’s clock. The alerting agent sends them on no channel either, but it judges
                  the window on its server’s clock, not yet on this house’s, so its quiet hours can
                  start and end at other times here. What lands in your in-app inbox stays there.
                  Critical still goes out. A crew broadcast from your manager, a note from your
                  manager, a shift offer and the notice that someone left the team are still pushed
                  inside the window. The gateway’s own
                  scheduled mail — the weekly report and order reminders — does{' '}
                  <strong>not</strong> consult this window and sends on its own clock.
                </>
              }
              control={
                <Toggle
                  label="Quiet hours"
                  checked={quiet.enabled}
                  busy={writer.busy === 'quiet.enabled'}
                  onChange={(v) => void saveNotif('quiet.enabled', { quietHours: { ...quiet, enabled: v } })}
                />
              }
            />
            {quiet.enabled && (
              <Row
                label="The window"
                provenance={kept}
                consequence="From the first time to the second, read on the alerting agent's clock. A window that ends before it starts is read as running overnight."
                control={
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="time"
                      aria-label="Quiet hours start"
                      value={quiet.startTime}
                      onChange={(e) => void saveNotif('quiet.start', { quietHours: { ...quiet, startTime: e.target.value } })}
                      className="st-focus"
                      style={fieldStyle}
                    />
                    <span style={{ fontFamily: SANS, fontSize: 13, color: 'var(--ink-4)' }}>to</span>
                    <input
                      type="time"
                      aria-label="Quiet hours end"
                      value={quiet.endTime}
                      onChange={(e) => void saveNotif('quiet.end', { quietHours: { ...quiet, endTime: e.target.value } })}
                      className="st-focus"
                      style={fieldStyle}
                    />
                  </span>
                }
              />
            )}

            <About label="Saved, but nothing uses them yet · 5">
            <p>
              These are stored on your account and nothing reads them, so there is no switch: one here would promise
              something the product does not do.
            </p>
            {(['inventory', 'orders', 'calendar', 'system', 'ai'] as const).map((c) => (
              <Dead
                key={c}
                label={`${c.charAt(0).toUpperCase()}${c.slice(1)} category`}
                stored={cats[c] ? 'stored: on' : 'stored: off'}
                consequence="Category filtering is written to your preferences, but no sender branches on it — every category still reaches you exactly as the doors above decide."
                // Checked 2026-09-03: written at notifications.service.ts:1144-1145
                // and read back only for this row. The scheduled mail reads
                // orders_mode / reports_mode (scheduled-tasks.service.ts:1528),
                // the low-stock engine its own five columns
                // (low-stock-alerts.service.ts:505), the alerting agent urgency
                // and quiet hours.
                evidence="It is saved and shown here, and nothing that sends looks at it: the order and report mails, the low-stock alerts and the other alerts each go by their own settings above."
              />
            ))}
            </About>

          </>
        );
      }}
    </Register>
  );
}
