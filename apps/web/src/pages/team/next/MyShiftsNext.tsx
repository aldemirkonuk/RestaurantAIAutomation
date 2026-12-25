/**
 * My Shifts — the staff half of `/team`, on the Mudavym layer.
 *
 * One person, one week: what I am working, what I can pick up, whether I have
 * told my manager I have seen the published week, and one control to ask for
 * time off. `TeamNext` routes here for anyone who is not an owner or a manager,
 * exactly as `TeamCommandPage.tsx:36-37` always did on the legacy half.
 *
 * THE HONEST STATE THIS PAGE EXISTS TO KEEP. A failed `my-week` fetch used to
 * render seven days of "Off" — a whole week reported as free because the
 * gateway was down (ADR 0089). A day with nothing on it says "Off" ONLY when
 * the week actually answered; otherwise it says the week is not known, and the
 * banner says which of the two happened.
 *
 * PAID OR UNPAID (ADR 0215; founder 2026-09-21, "Take all five"). The person
 * asking may say whether the days are paid leave; whoever approves the request
 * decides, and their word replaces this one. Left to the manager, the request
 * is filed as not yet said.
 */

import { PressAct } from '@/pages/receiving/next/PressAct';
import { useKeptNotice } from '@/pages/receiving/next/useKeptNotice';
import { useSettled } from '@/pages/receiving/next/useSettled';
import { SkeletonRows } from '@/components/mudavym/Skeletons';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { PageHead } from '@/components/mudavym/PageHead';
import { Fold } from './Fold';
import { shiftSpan } from './on-now';
import {
  acknowledgeSchedule,
  assignCover,
  createTimeOff,
  getMyWeek,
  getTeamNotes,
  openTeamNote,
  type LeaveType,
  type MyWeekPayload,
} from '../../../services/api/team';
import { useActiveRestaurantId } from './useTeamNextData';
import { useAuth } from '../../../contexts/AuthContext';
import { AwayCard, HouseAwayCard } from './AwayCard';
import { useHouseAreas } from './useHouseAreas';
import {
  DOW,
  EM,
  addDays,
  dayNum,
  fmtDayShort,
  fmtTime,
  fmtWeekRange,
  fmtWeekday,
  mondayOf,
  todayIso,
  weekDays,
} from './tm-format';
import { MutationError } from './tm-bits';
import './team-next.css';

export function MyShiftsNext({ ground }: { ground?: 'charcoal' }) {
  const rid = useActiveRestaurantId();
  const qc = useQueryClient();
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const days = weekDays(weekStart);
  const { user } = useAuth();
  const house = useHouseAreas();
  const myAreas = house.areas
    ? house.areas.mine.areas.map((k) => {
        const name = house.areas!.areas.find((a) => a.kind === k)?.name ?? k;
        return house.areas!.mine.leadOf.includes(k) ? `${name} (you lead it)` : name;
      })
    : null;

  const q = useQuery({
    queryKey: ['team-next-my-week', rid, weekStart],
    queryFn: () => getMyWeek(weekStart) as Promise<MyWeekPayload>,
    enabled: rid !== null,
    staleTime: 30_000,
  });
  const payload = q.data;
  const weekKnown = payload !== undefined;
  const why = q.error instanceof Error ? q.error.message : 'unknown error';
  const unread = useKeptNotice(
    !q.isError
      ? null
      : payload
        ? `Your week could not be refreshed (${why}) — what is below is the last answer, not the present.`
        : `Your week could not be loaded (${why}). Nothing below is claimed — this is not a week off.`,
    () => q.refetch({ throwOnError: true }),
  );
  const invalidate = () =>
    void qc.invalidateQueries({ queryKey: ['team-next-my-week', rid, weekStart] });

  const ack = useMutation({
    mutationFn: (scheduleId: string) => acknowledgeSchedule(scheduleId),
    onSuccess: invalidate,
  });
  const claim = useMutation({
    mutationFn: (v: { shiftId: string; memberId: string }) =>
      assignCover(v.shiftId, v.memberId),
    onSuccess: invalidate,
  });
  /**
   * The week's notes addressed to ME. The gateway filters by the caller's own
   * roster row, so a staff member never reads a note they were not named on.
   */
  const notesQ = useQuery({
    queryKey: ['team-next-notes', rid, weekStart],
    queryFn: () => getTeamNotes(weekStart),
    enabled: rid !== null,
    staleTime: 30_000,
  });
  const markRead = useMutation({
    mutationFn: (noteId: string) => openTeamNote(noteId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['team-next-notes', rid, weekStart] }),
  });

  /** What the person says about pay; `unknown` = left to whoever approves. */
  const [leaveType, setLeaveType] = useState<LeaveType>('unknown');
  const askOff = useMutation({
    mutationFn: (v: { memberId: string; from: string; to: string }) =>
      createTimeOff({
        memberId: v.memberId,
        startDate: v.from,
        endDate: v.to,
        reason: 'Requested from My Shifts',
        ...(leaveType !== 'unknown' ? { leaveType } : {}),
      }),
  });

  /** What became of an ask is said on the week it was for, and on no other. */
  const askedHere = askOff.variables?.from === days[0];

  // The manager's note and the banners sit above the days, so all of them land together, once.
  // The cap counts from the week's own answer: a slow note may not keep a known shift back for long.
  const weekRead = payload !== undefined || q.isError;
  const landed = useSettled(weekRead && (notesQ.data !== undefined || notesQ.isError), weekRead ? 800 : 5000);
  const memberId = payload?.member?.id ?? null;
  const today = todayIso();
  const next =
    weekStart === mondayOf(new Date())
      ? (payload?.mine ?? [])
          .filter((s) => s.state !== 'callout' && shiftSpan(s)[1] > Date.now())
          .sort((x, y) => shiftSpan(x)[0] - shiftSpan(y)[0])[0]
      : undefined;
  /** The week answered and this account has no roster row: no shifts here means nobody could give you one. */
  const unlinked = weekKnown && !memberId;
  const status = q.isError && !payload
    ? 'Your week could not be read.'
    : !payload
      ? 'Reading your week…'
      : unlinked
        ? 'Your account is not on the roster here, so your shifts are unknown.'
        : next
        ? `${shiftSpan(next)[0] <= Date.now() ? 'On now until' : `Next: ${next.shift_date === today ? 'today' : fmtWeekday(next.shift_date)} at`} ${fmtTime(shiftSpan(next)[0] <= Date.now() ? next.end_time : next.start_time)}`
        : weekStart === mondayOf(new Date())
          ? 'No more shifts for you this week.'
          : `${payload.mine.length} ${payload.mine.length === 1 ? 'shift' : 'shifts'} for you this week`;

  return (
    <div className="tm-page mudavym" data-ground={ground === 'charcoal' ? 'charcoal' : undefined}>
      <div className="tm-wrap" style={{ maxWidth: 860 }}>
        <PageHead title="My shifts" status={status}>
          <div className="tm-week__move">
            <button
              type="button"
              className="tm-ctl tm-ctl--quiet"
              aria-label="Previous week"
              onClick={() => setWeekStart(addDays(weekStart, -7))}
            >
              <ChevronLeft className="tm-icon" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="tm-ctl tm-ctl--quiet"
              disabled={weekStart === mondayOf(new Date())}
              onClick={() => setWeekStart(mondayOf(new Date()))}
            >
              This week
            </button>
            <button
              type="button"
              className="tm-ctl tm-ctl--quiet"
              aria-label="Next week"
              onClick={() => setWeekStart(addDays(weekStart, 7))}
            >
              <ChevronRight className="tm-icon" aria-hidden="true" />
            </button>
          </div>
          <span className="tm-quiet">{fmtWeekRange(weekStart)}</span>
        </PageHead>

        {unread.notice && (
          <div className="tm-banner" role="alert">
            <span>{unread.notice}</span>
            <PressAct className="tm-ctl" doneLabel="Read" onAct={unread.again}>
              Try again
            </PressAct>
          </div>
        )}

        {landed && unlinked && (
          <div className="tm-banner" role="status">
            <span>
              Ask your manager to add you. Until then, check your shifts and ask for time off with them.
            </span>
          </div>
        )}

        {landed && memberId && payload?.schedule?.status === 'published' && !payload.acknowledged && (
          <div className="tm-banner">
            <span>
              The week of {fmtDayShort(payload.schedule.week_start)} is published. Let your manager know you
              have seen it.
            </span>
            <PressAct
              key={payload.schedule.id}
              className="tm-ctl tm-ctl--seal"
              doneLabel=""
              onAct={() => (payload.schedule ? ack.mutateAsync(payload.schedule.id) : false)}
            >
              <Check className="tm-icon" aria-hidden="true" />I have seen it
            </PressAct>
          </div>
        )}
        <MutationError when={ack.isError && ack.variables === payload?.schedule?.id}>
          Your manager was not told you have seen this week. Try again.
        </MutationError>
        {landed && payload?.schedule?.status === 'published' && payload.acknowledged && (
          <p className="tm-quiet" style={{ marginBottom: 16 }}>
            You have told your manager you have seen this week.
          </p>
        )}
        {landed && weekKnown && payload?.schedule === null && (
          <p className="tm-quiet" style={{ marginBottom: 16 }}>
            No schedule has been published for this week yet, so anything below is a draft
            your manager is still working on.
          </p>
        )}

        {!landed ? null : notesQ.isError || (notesQ.data && !notesQ.data.readable) ? (
          <p className="tm-alert" role="alert">
            The notes about this week could not be read, so whether your manager has said
            anything is unknown — not no.
          </p>
        ) : (notesQ.data?.notes.length ?? 0) > 0 ? (
          <section className="tm-panel" style={{ marginBottom: 24 }}>
            <h2 className="tm-panel__title">From your manager</h2>
            <MutationError when={markRead.isError}>
              Your manager was not told you have read this. Try again.
            </MutationError>
            {notesQ.data!.notes.map((n) => {
              const mine = n.recipients.find((r) => r.openedAt !== null);
              return (
                <div key={n.id} style={{ paddingTop: 8 }}>
                  <p className="tm-note">{n.body}</p>
                  {mine ? (
                    <p className="tm-quiet" style={{ fontSize: 12 }}>
                      You have read this.
                    </p>
                  ) : (
                    <div className="tm-actions">
                      <PressAct
                        className="tm-ctl tm-ctl--sm"
                        disabled={markRead.isPending}
                        onAct={() => markRead.mutateAsync(n.id)}
                      >
                        Mark as read
                      </PressAct>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        ) : null}

        {q.isLoading || !landed ? (
          <div key="waiting" aria-hidden="true">
            <SkeletonRows rows={7} rowHeight={56} />
          </div>
        ) : (
          <div key="days" className="tm-days">{days.map((d, i) => {
            const mine = (payload?.mine ?? []).filter((s) => s.shift_date === d);
            return (
              <div className="tm-day" key={d} data-today={d === today}>
                <div className="tm-day__d">
                  <span className="tm-day__dow">{DOW[i]}</span>
                  <span className="tm-day__n">{dayNum(d)}</span>
                </div>
                <div className="tm-day__body">
                  {mine.length === 0 && (
                    <span className="tm-quiet">
                      {weekKnown && !unlinked ? 'Off' : `${EM} not known`}
                    </span>
                  )}
                  {mine.map((s) => (
                    <span key={s.id} className="tm-chip" data-state={s.state}>
                      <span className="tm-chip__t">
                        {fmtTime(s.start_time)}–{fmtTime(s.end_time)}
                      </span>
                      <span className="tm-chip__m">{s.role ?? s.shift_type}</span>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}</div>
        )}

        {landed && (payload?.open ?? []).length > 0 && memberId && (
          <section className="tm-panel" style={{ marginTop: 32 }}>
            <h2 className="tm-panel__title">Open shifts you can pick up</h2>
            <MutationError when={claim.isError}>
              The shift was not claimed — it is still open for someone else.
            </MutationError>
            {payload!.open.map((s) => (
              <div
                key={s.id}
                className="tm-day"
                style={{ background: 'transparent', border: 0, padding: '8px 0' }}
              >
                <div className="tm-day__body">
                  <span style={{ fontSize: 13 }}>
                    {DOW[days.indexOf(s.shift_date)] ?? ''} {dayNum(s.shift_date)} ·{' '}
                    {fmtTime(s.start_time)}–{fmtTime(s.end_time)}
                    {s.role ? ` · ${s.role}` : ''}
                  </span>
                  <PressAct
                    className="tm-ctl tm-ctl--sm"
                    style={{ marginLeft: 'auto' }}
                    disabled={claim.isPending}
                    onAct={() => claim.mutateAsync({ shiftId: s.id, memberId })}
                  >
                    Take it
                  </PressAct>
                </div>
              </div>
            ))}
          </section>
        )}

        {landed && (
        <div className="tm-lines tm-lines--one">
        <Fold
          label="Away"
          value={house.awayFailed ? EM : `${(house.away?.windows ?? []).filter((w) => w.activeNow).length} away now`}
          note={house.areasFailed ? 'your areas could not be read' : undefined}
          warn
        >
        <div className="tm-cards">
          <AwayCard
            userId={user?.userId ?? null}
            personLabel={user?.name || 'You'}
            window={user?.userId ? (house.awayByUser.get(user.userId) ?? null) : null}
            today={house.away?.today ?? null}
            failed={house.awayFailed}
            self
          />
          <HouseAwayCard
            away={house.away}
            failed={house.awayFailed}
            selfId={user?.userId ?? null}
          />
          {house.areasFailed && (
            // A failed read must not look like "you are in no area".
            <section className="tm-card">
              <h4 className="tm-card__h">Your areas</h4>
              <p className="tm-alert" role="alert" style={{ margin: 0 }}>
                Your areas could not be read, so which ones are yours is unknown — not
                &quot;none&quot;.
              </p>
            </section>
          )}
          {myAreas !== null && myAreas.length > 0 && (
            <section className="tm-card">
              <h4 className="tm-card__h">Your areas</h4>
              <p className="tm-note" style={{ margin: 0 }}>
                {myAreas.join(', ')}
              </p>
              <p className="tm-hint">
                Alerts for these areas come to you first. Everything else in the house is
                still yours to see.
              </p>
            </section>
          )}
        </div>
        </Fold>
        {memberId && (
        <Fold label="Ask for time off">
          <div className="tm-actions">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="tm-label" style={{ margin: 0 }}>
                Paid or unpaid?
              </span>
              <select
                className="tm-select"
                value={leaveType}
                disabled={askOff.isPending}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
              >
                <option value="unknown">Leave it to my manager</option>
                <option value="paid">Paid leave</option>
                <option value="unpaid">Unpaid leave</option>
              </select>
            </label>
            <PressAct
              key={weekStart}
              className="tm-ctl tm-ctl--quiet"
              disabled={askOff.isPending}
              onAct={() => askOff.mutateAsync({ memberId, from: days[0], to: days[6] })}
            >
              Ask for this week off
            </PressAct>
          </div>
          {askOff.isSuccess && askedHere && (
            <p className="tm-quiet" role="status" style={{ marginTop: 12 }}>
              Your request went to your manager just now. Whoever approves it decides whether the days are paid. The
              answer does not show on this page, so ask them for it.
            </p>
          )}
          {askOff.isError && askedHere && (
            <div style={{ marginTop: 12 }}>
              <MutationError when>
                The request did not reach your manager. Nothing is on their desk.
              </MutationError>
            </div>
          )}
        </Fold>
        )}
        </div>
        )}
      </div>
    </div>
  );
}

export default MyShiftsNext;
