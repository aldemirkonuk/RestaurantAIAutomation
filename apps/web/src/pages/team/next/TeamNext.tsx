/**
 * TeamNext, the Mudavym `/team`: who is on now, and is anything uncovered.
 *
 * Reading order: uncovered places with one press to fill each, who is on this
 * minute, one line per standing fact (labour, credentials, notes, leave), the
 * week itself, and the settings last. Every act on the week opens the house
 * overlay whose shape says what kind of act it is (ADR 0112).
 *
 * An unknown is a dash, a failed read says which register did not answer, and
 * a control whose backend is not real is disabled with the reason.
 */

import { PressAct } from '@/pages/receiving/next/PressAct';
import { useKeptNotice } from '@/pages/receiving/next/useKeptNotice';
import { useSettled } from '@/pages/receiving/next/useSettled';
import { Arriving, SkeletonCards, SkeletonRows } from '@/components/mudavym/Skeletons';
import { Figure } from '@/components/mudavym/Figure';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Copy, Download, LayoutGrid, Megaphone, MoreHorizontal, Send, Upload, UserRoundPlus, UsersRound } from 'lucide-react';
import { Popover } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { useAuth } from '../../../contexts/AuthContext';
import { MyShiftsNext } from './MyShiftsNext';
import { broadcast, createShift, getWeek, type TeamMember } from '../../../services/api/team';
import {
  EM,
  addDays,
  fmtDayShort,
  fmtHours,
  fmtMoneyWhole,
  fmtWeekRange,
  fmtWeekday,
  mondayOf,
  todayIso,
  WEEKLY_REVIEW_HOURS,
} from './tm-format';
import { MutationError } from './tm-bits';
import { LENSES, WeekGrid, type Lens } from './WeekGrid';
import { SlidingPill } from '../../../components/mudavym/SlidingPill';
import { RosterSheet, MemberSheet } from './RosterSheet';
import { CertificationsSheet } from './CertificationsSheet';
import { CoverageRuleForm, CoverageRulesSheet } from './CoverageRulesSheet';
import { periodLabel } from './coverage-words';
import { SalesSheet } from './SalesSheet';
import { ShiftSheet, type ShiftSheetTarget } from './ShiftSheet';
import {
  CopyWeekPanel,
  CrewNoteSheet,
  CrewNoteStrip,
  ExportPopover,
  PublishPanel,
  TimeOffSheet,
} from './TeamOverlays';
import { TeamRecordSection, TrailSheet } from './TeamRecord';
import { FormerStaffSheet } from './FormerStaff';
import { SendGrantsFold } from './SendGrantsSection';
import { AreasSheet } from './AreasSheet';
import { useHouseAreas } from './useHouseAreas';
import { useIsPhone } from '../../../hooks/useIsPhone';
import { Fold } from './Fold';
import { OnNowCard } from './OnNowCard';
import { onNow } from './on-now';
import {
  useActiveRestaurantId,
  useTeamNextData,
  type CertExposureVM,
  type GapVM,
} from './useTeamNextData';
import './team-next.css';

function GapRow({
  gap,
  weekStart,
  scheduleId,
  onAssigned,
}: {
  gap: GapVM;
  weekStart: string;
  scheduleId: string | null;
  onAssigned: (words: string) => void;
}) {
  const qc = useQueryClient();
  const rid = useActiveRestaurantId();
  const assign = useMutation({
    // camelCase per the gateway's CreateShiftDto (`forbidNonWhitelisted`
    // rejects snake_case bodies outright). `shiftType` is omitted on purpose:
    // the server derives am/pm from the start time.
    mutationFn: () =>
      createShift({
        scheduleId: scheduleId ?? undefined,
        shiftDate: gap.date,
        startTime: gap.times!.start,
        endTime: gap.times!.end,
        role: gap.role,
        memberId: gap.suggested!.memberId,
      }),
    // No terminal "assigned" latch: the week refetch recomputes the gap, and a
    // 2-unfilled row must come back assignable for the second slot.
    onSuccess: () => {
      onAssigned(`${gap.suggested!.name} is on for ${fmtWeekday(gap.date)}.`);
      return qc.invalidateQueries({ queryKey: ['team-next-week', rid, weekStart] });
    },
  });

  const canAssign = gap.suggested !== null && gap.times !== null;
  const reason =
    gap.suggested === null
      ? 'no free, role-matching member this day'
      : gap.times === null
        ? 'no shift of this role to copy times from — set times in the shift desk'
        : null;

  return (
    <li className="tm-gap" data-past={gap.date < todayIso() ? 'true' : undefined} data-key={`${gap.date}-${gap.role}-${gap.period}`}>
      <div className="tm-gap__what">
        <b>
          {gap.unfilled} {gap.role}
        </b>
        <span>
          {gap.date === todayIso() ? 'Today' : fmtWeekday(gap.date)} {periodLabel(gap.period)}
          {gap.times ? `, ${gap.times.start.slice(0, 5)}–${gap.times.end.slice(0, 5)}` : ''}
        </span>
        <span>
          {gap.suggested ? (
            <span title={gap.times ? `Has ${gap.suggested.hoursThisWeek}h this week; ${gap.times.source}` : undefined}>
              {gap.suggested.name}, {gap.suggested.hoursThisWeek}h this week
            </span>
          ) : null}
          {reason ? <span className="tm-gap__why">{reason}</span> : null}
        </span>
      </div>
      <PressAct
        className="tm-ctl"
        disabled={!canAssign}
        doneLabel="Assigned"
        onAct={() => assign.mutateAsync()}
      >
        Assign
      </PressAct>
      <MutationError when={assign.isError}>
        The assignment did not go through, so the place is still open. Try again, or set the shift by hand in the
        week below.
      </MutationError>
    </li>
  );
}

function CertRow({ block }: { block: CertExposureVM }) {
  const renew = useMutation({
    mutationFn: () =>
      broadcast({
        title: 'Certification renewal needed',
        message: `Your ${block.cert.cert_type} is ${block.cert.status}. Please renew and upload the new document.`,
        memberIds: [block.memberId],
      }),
  });
  const shifts = block.shiftsThisWeek;
  // The one person asked is Away: the request waits for them (ADR 0218).
  const held = renew.data?.away?.held[0] ?? null;
  return (
    <div className="tm-certrow">
      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-1)' }}>
        {block.memberName}
      </span>
      <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>
        {block.cert.cert_type} · {block.cert.status}
        {block.cert.expires_at ? ` · ${fmtDayShort(block.cert.expires_at.slice(0, 10))}` : ''}
      </span>
      <span
        className="ml-auto"
        style={{
          fontSize: 12,
          color: (shifts ?? 0) > 0 ? 'var(--ink-1)' : 'var(--ink-4)',
        }}
      >
        {shifts === null
          ? `${EM} shifts this week`
          : shifts > 0
            ? `scheduled for ${shifts} shift${shifts === 1 ? '' : 's'} this week`
            : 'not scheduled this week'}
      </span>
      {!block.memberLinked ? (
        <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>
          no linked account — a request would reach nobody
        </span>
      ) : (
        <PressAct
          className="tm-ctl tm-ctl--sm"
          doneLabel="Sent"
          onAct={() => renew.mutateAsync()}
        >
          Request renewal
        </PressAct>
      )}
      {renew.isSuccess && held && (
        // ADR 0218, round-2 answer 3: the sender sees "away until <date>".
        <span style={{ fontSize: 12, color: 'var(--ink-4)', width: '100%' }}>{held.detail}</span>
      )}
      {renew.isSuccess && !held && (
        // NOT a latch. Nothing on the server records that a renewal was asked
        // for, so this page cannot know on the next load whether it was.
        // TODO(gateway, not this branch): record renewal requests against the
        // certification so this can become a state instead of a moment.
        <span style={{ fontSize: 12, color: 'var(--ink-4)', width: '100%' }}>
          Sent just now. Nothing records the request, so this will not show after a reload.
        </span>
      )}
      <MutationError when={renew.isError}>The request did not send. Try again.</MutationError>
    </div>
  );
}

/**
 * `/team` splits by role on BOTH halves. The legacy entry
 * (`TeamCommandPage.tsx:36-37`) always did; the redesign was routed straight to
 * the manager surface from `App.tsx`, so a non-manager with the flag on got the
 * shift desk — and `GET certifications` carries no role requirement server-side
 * (`team.service.ts:397`), so the whole credential file rendered to any member.
 *
 * TODO(gateway, not this branch): until `listCertifications` requires
 * owner/manager, the split below is defence in depth and not access control —
 * any member who calls the route directly still gets the credential file.
 */
export default function TeamNext({ ground }: { ground?: 'charcoal' }) {
  const { activeRole, user, activeRestaurantId } = useAuth();
  const role = activeRole ?? user?.role ?? null;

  if (!user || role == null) {
    return (
      <div className="tm-page mudavym">
        <p className="tm-quiet" style={{ padding: 48, textAlign: 'center' }}>
          Loading team…
        </p>
      </div>
    );
  }
  if (!activeRestaurantId && !user.restaurantId) {
    return (
      <div className="tm-page mudavym">
        <p className="tm-note" style={{ padding: 48, textAlign: 'center' }}>
          No restaurant selected. Switch branch from the header, then open Team again.
        </p>
      </div>
    );
  }
  return role === 'owner' || role === 'manager' ? (
    <TeamNextManager ground={ground} viewerIsOwner={role === 'owner'} viewerUserId={user.userId ?? null} />
  ) : (
    <MyShiftsNext ground={ground} />
  );
}

type Overlay =
  | { kind: 'roster' }
  | { kind: 'member'; member: TeamMember | null }
  | { kind: 'certificates'; member: TeamMember }
  | { kind: 'shift'; target: ShiftSheetTarget }
  | { kind: 'publish'; republish: boolean }
  | { kind: 'copy' }
  | { kind: 'note'; only: string | null }
  | { kind: 'timeoff' }
  | { kind: 'trail' }
  | { kind: 'former' }
  | { kind: 'areas' }
  | { kind: 'export' }
  | { kind: 'rules' }
  | { kind: 'sales' }
  | { kind: 'more' }
  | { kind: 'week' };

function TeamNextManager({
  ground,
  viewerIsOwner,
  viewerUserId,
}: {
  ground?: 'charcoal';
  /**
   * The owner alone switches a manager's pay access and opens the former-staff
   * history (ADR 0215, founder 2026-09-25 round 4 item 19). The gateway
   * refuses both to anyone else; this only keeps the page from offering them.
   */
  viewerIsOwner: boolean;
  /** `public.users.user_id` of the viewer: a manager's own wage row tells them the owner is told. */
  viewerUserId: string | null;
}) {
  const qc = useQueryClient();
  const rid = useActiveRestaurantId();
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [lens, setLens] = useState<Lens>('coverage');
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const exportAnchor = useRef<HTMLButtonElement | null>(null);
  const moreAnchor = useRef<HTMLButtonElement | null>(null);
  const [allGaps, setAllGaps] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  /** Who is on now changes by the minute, so the page keeps its own clock. */
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const phone = useIsPhone();
  const data = useTeamNextData(weekStart);
  const unread = useKeptNotice(
    !data.isError
      ? null
      : data.week
        ? `The week could not be refreshed (${data.errorMessage}) — what is below is the last answer, not the present.`
        : `The gateway could not be reached (${data.errorMessage}). The week is unknown — nothing below is claimed.`,
    data.refetch,
  );
  const house = useHouseAreas();
  const labor = data.labor;
  /**
   * People over the Turkish week (45 worked hours). A review, never a price:
   * whether it is overtime pay depends on agreements Mudavym does not hold
   * (ADR 0215). Shown to owner and manager alike — it is hours, not money.
   */
  const reviewLine =
    data.overtimeNamed.length > 0 ? (
      <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '8px 0 0' }}>
        {`Over ${WEEKLY_REVIEW_HOURS}h worked — review before publishing: `}
        {data.overtimeNamed.map((o) => `${o.name} (${o.hours}h)`).join(', ')}
      </p>
    ) : (
      <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '8px 0 0' }}>
        {`No one is scheduled over ${WEEKLY_REVIEW_HOURS} worked hours.`}
      </p>
    );
  /**
   * The breaks the hours rest on (ADR 0215; founder 2026-09-21, "Take all
   * five", and 2026-09-22 round 6y for shifts of 4 hours or less): a shift
   * with no break recorded, any length, is counted with the 4857 Art. 68
   * minimum, and the figure says so rather than passing an assumption off as
   * a record. Hours, so owner and manager alike.
   */
  const assumedLine =
    labor?.assumedBreak && labor.assumedBreak.shifts > 0 ? (
      <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '8px 0 0' }}>
        {`${labor.assumedBreak.shifts} shift${labor.assumedBreak.shifts === 1 ? ' has' : 's have'} no break recorded, so ${labor.assumedBreak.shifts === 1 ? 'it is' : 'each is'} counted with the legal minimum break (assumed, ${fmtHours(labor.assumedBreak.hours)} in all). Record the real break on the shift to replace it.`}
      </p>
    ) : null;
  const rules = data.coverageRules;
  // Three states, three sentences: the rule file has not answered, it is empty
  // (the engine has never been asked for anything), or it holds rules and the
  // week genuinely meets all of them.
  const engineIdle = rules !== null && rules.length === 0;

  const refreshWeek = () => {
    void qc.invalidateQueries({ queryKey: ['team-next-week', rid, weekStart] });
    void qc.invalidateQueries({ queryKey: ['team-next-members', rid] });
    void qc.invalidateQueries({ queryKey: ['team-next-time-off', rid] });
    void qc.invalidateQueries({ queryKey: ['team-next-notes', rid, weekStart] });
  };

  const ownerCount = useMemo(
    () => (data.members === null ? null : data.members.filter((m) => m.role === 'owner').length),
    [data.members],
  );
  const pendingLeave = (data.timeOff ?? []).filter((r) => r.status === 'pending').length;

  const today = todayIso(clock);
  const thisWeek = mondayOf(clock);
  /** This week, whichever week is on screen; the same cache entry when it is the same week. */
  const nowQ = useQuery({
    queryKey: ['team-next-week', rid, thisWeek],
    queryFn: () => getWeek(thisWeek),
    enabled: rid !== null,
    staleTime: 30_000,
  });
  /** Before Monday's first morning, the people still in are on last week's schedule. */
  const mondayNight = today === thisWeek && clock.getHours() < 8;
  const lastQ = useQuery({
    queryKey: ['team-next-week', rid, addDays(thisWeek, -7)],
    queryFn: () => getWeek(addDays(thisWeek, -7)),
    enabled: rid !== null && mondayNight,
    staleTime: 30_000,
  });
  const nowFailed = (nowQ.isError && !nowQ.data) || (mondayNight && lastQ.isError && !lastQ.data);
  const now = useMemo(
    () =>
      nowQ.data && (!mondayNight || lastQ.data)
        ? onNow([...(mondayNight ? (lastQ.data?.shifts ?? []) : []), ...nowQ.data.shifts], clock)
        : null,
    [nowQ.data, lastQ.data, mondayNight, clock],
  );
  const shortToday = nowQ.data
    ? (nowQ.data.coverage.days.find((d) => d.date === today)?.gaps ?? []).reduce(
        (n, g) => n + Math.max(g.required - g.staffed, 0),
        0,
      )
    : null;

  const gaps = useMemo(
    () => [...data.gaps].sort((x, y) => Number(x.date < today) - Number(y.date < today) || x.date.localeCompare(y.date)),
    [data.gaps, today],
  );
  const places = gaps.reduce((n, g) => n + g.unfilled, 0);
  const SHOWN = phone ? 3 : 4;
  const gapKeys = gaps.map((g) => `${g.date}-${g.role}-${g.period}`).join('|');
  const firstGaps = useReflow<HTMLUListElement>(gapKeys);

  /** Nobody but the owner, and nothing scheduled: the page has one thing to say. */
  const starting =
    data.members !== null &&
    data.members.filter((m) => m.role !== 'owner').length === 0 &&
    data.shifts !== null &&
    data.shifts.length === 0;

  /** Until both have answered, a new house and a running one look the same: nothing only one of them has is drawn. */
  const unsure =
    (data.members === null && !data.membersFailed) ||
    (data.members !== null &&
      data.members.every((m) => m.role === 'owner') &&
      data.shifts === null &&
      !data.isError);
  /** The cards land together; a slow read says so in its own card after this long. */
  const landed = useSettled(
    !unsure &&
      (data.shifts !== null || data.isError) &&
      (rules !== null || data.rulesFailed) &&
      (now !== null || nowFailed),
    2500,
  );

  const status = starting
    ? 'Add the people who work here, then build the week.'
    : now === null
      ? nowFailed
        ? 'Who is on now could not be read.'
        : 'Reading the schedule…'
      : [
          `${now.on.length} on now`,
          now.out.length > 0 ? `${now.out.length} called out` : null,
          engineIdle || rules === null || shortToday === null
            ? null
            : shortToday === 0
              ? 'nothing uncovered today'
              : `${shortToday} uncovered today`,
        ]
          .filter(Boolean)
          .join(', ');

  const pick = (next: Overlay) => () => setOverlay(next);
  const lapsed = data.certExposures.length;
  const latestNote = data.notes?.readable ? data.notes.notes[0] : undefined;
  const unopened = latestNote ? latestNote.addressedCount - latestNote.openedCount : 0;

  const publish = (
    <button
      type="button"
      className={`tm-ctl ${starting ? 'tm-ctl--quiet' : 'tm-ctl--seal'}`}
      onClick={pick({ kind: 'publish', republish: data.published })}
    >
      <Send className="tm-icon" aria-hidden="true" />
      {data.published ? 'Re-publish' : 'Publish week'}
    </button>
  );

  return (
    <div className="tm-page mudavym" data-starting={starting || undefined} data-ground={ground === 'charcoal' ? 'charcoal' : undefined}>
      <div className="tm-wrap">
        <PageHead
          title="Team"
          status={status}
          more={
            <>
              <button type="button" className="tm-ctl tm-ctl--quiet" onClick={pick({ kind: 'roster' })}>
                <UsersRound className="tm-icon" aria-hidden="true" />
                People · {data.membersCount === null ? EM : data.membersCount}
              </button>
              <button
                type="button"
                className="tm-ctl tm-ctl--quiet"
                aria-label="More"
                aria-haspopup="dialog"
                ref={moreAnchor}
                onClick={pick({ kind: 'more' })}
              >
                <MoreHorizontal className="tm-icon" aria-hidden="true" />
              </button>
              {starting && publish}
            </>
          }
          action={
            unsure ? undefined : starting ? (
              <button type="button" className="tm-ctl tm-ctl--seal" onClick={pick({ kind: 'member', member: null })}>
                <UserRoundPlus className="tm-icon" aria-hidden="true" />
                Add a person
              </button>
            ) : (
              publish
            )
          }
        />

        {unread.notice && (
          <div className="tm-banner" role="alert">
            <span>{unread.notice}</span>
            <PressAct className="tm-ctl" doneLabel="Read" onAct={unread.again}>
              Try again
            </PressAct>
          </div>
        )}

        <Arriving
          ready={landed}
          label="Reading the schedule…"
          shape={
            <>
              <SkeletonCards cards={2} height={phone ? 260 : 340} />
              <SkeletonRows rows={phone ? 4 : 2} rowHeight={48} />
              <SkeletonRows rows={6} rowHeight={56} />
            </>
          }
        >
        <div className="tm-top">
          <section aria-label="Coverage gaps" className="tm-card2">
            <div className="tm-card2__head">
              <h2>{weekStart === thisWeek ? 'Uncovered this week' : `Uncovered, ${fmtWeekRange(weekStart)}`}</h2>
              <output className="tm-num" data-warn={places > 0 ? 'true' : undefined}>
                <Figure value={data.gapsKnown && rules !== null && !engineIdle ? places : null} />
              </output>
            </div>
            {data.rulesFailed ? (
              <p className="tm-note" role="alert">
                The coverage rules could not be read, so whether anything is required this week is unknown.
              </p>
            ) : !data.gapsKnown && !data.isError ? (
              <SkeletonRows rows={SHOWN} rowHeight={64} />
            ) : engineIdle ? (
              <>
                <p className="tm-note">
                  No coverage rule yet. Say how many people each shift needs, and missing places show here.
                </p>
                <button
                  type="button"
                  className="tm-ctl"
                  style={{ marginTop: 12 }}
                  aria-expanded={ruleOpen}
                  onClick={() => setRuleOpen((v) => !v)}
                >
                  Set the first rule
                </button>
                <Collapse open={ruleOpen}>
                  <CoverageRuleForm weekStart={weekStart} />
                </Collapse>
              </>
            ) : data.gaps.length === 0 && data.gapsKnown && rules !== null ? (
              <p className="tm-note">
                Every required slot this week is staffed, against {rules.length} coverage rule
                {rules.length === 1 ? '' : 's'}.
              </p>
            ) : data.gaps.length === 0 ? (
              data.isError ? (
                <p className="tm-quiet">The week could not be read.</p>
              ) : (
                <SkeletonRows rows={SHOWN} rowHeight={64} />
              )
            ) : (
              <>
                <ul className="tm-gaps" ref={firstGaps}>
                  {gaps.slice(0, SHOWN).map((g) => (
                    <GapRow
                      key={`${g.date}-${g.role}-${g.period}`}
                      gap={g}
                      weekStart={weekStart}
                      scheduleId={data.scheduleId}
                      onAssigned={setSaid}
                    />
                  ))}
                </ul>
                {gaps.length > SHOWN && (
                  <Collapse open={allGaps}>
                    <ul className="tm-gaps">
                      {gaps.slice(SHOWN).map((g) => (
                        <GapRow
                          key={`${g.date}-${g.role}-${g.period}`}
                          gap={g}
                          weekStart={weekStart}
                          scheduleId={data.scheduleId}
                          onAssigned={setSaid}
                        />
                      ))}
                    </ul>
                  </Collapse>
                )}
              </>
            )}
            {said && (
              <p className="tm-said" role="status">
                {said}
              </p>
            )}
            {data.membersFailed && (
              <p className="tm-note" role="alert">
                The roster could not be read, so suggested people are withheld, not empty.
              </p>
            )}
            <div className="tm-actions">
              {gaps.length > SHOWN && (
                <button
                  type="button"
                  className="tm-ctl tm-ctl--quiet"
                  aria-expanded={allGaps}
                  onClick={() => setAllGaps((v) => !v)}
                >
                  {allGaps ? 'Show fewer' : `${gaps.length - SHOWN} more`}
                </button>
              )}
              {!engineIdle && (
                <button type="button" className="tm-ctl tm-ctl--quiet" onClick={pick({ kind: 'rules' })}>
                  Coverage rules · {data.rulesFailed ? EM : rules === null ? EM : rules.length}
                </button>
              )}
            </div>
            <Why label="How people are suggested">
              <p>The person named is active, free that day, holds the role and has the fewest hours this week.</p>
              <p>The times are copied from shifts of the same role that day, or that week if there are none.</p>
              {engineIdle && (
                <p>
                  Until a rule exists the staffing engine has nothing to check, so an empty list here is not a staffed
                  week.
                </p>
              )}
            </Why>
          </section>

          {!starting && !unsure && (
          <OnNowCard
            now={now}
            failed={nowFailed}
            members={data.members}
            membersFailed={data.membersFailed}
            areas={house.areas}
          />
          )}
        </div>

        <div className="tm-lines">
          <Fold
            label="Labour"
            ariaLabel="Labour cost"
            note={
              [
                data.overtimeNamed.length > 0 && `${data.overtimeNamed.length} over ${WEEKLY_REVIEW_HOURS}h`,
                labor?.moneyVisible &&
                  labor.enabled &&
                  labor.totalCost === null &&
                  (labor.unpricedShifts ? `${labor.unpricedShifts} without a wage` : 'wages missing'),
              ]
                .filter(Boolean)
                .join(', ') || undefined
            }
            warn
            value={
              !data.week || !labor
                ? EM
                : !labor.moneyVisible
                  ? fmtHours(labor.totalHours)
                  : !labor.enabled
                    ? 'off'
                    : labor.totalCost === null
                      ? fmtHours(labor.totalHours)
                      : labor.totalCost === 0 && data.shifts?.length === 0
                        ? 'no shifts yet'
                        : <Figure value={labor.totalCost} format={(n) => fmtMoneyWhole(n, data.money)} />
            }
          >
            {!data.week || !labor ? (
              <p className="tm-quiet">
                {data.isError ? `${EM} — the week is unknown.` : 'Reaching the gateway…'}
              </p>
            ) : !labor.moneyVisible ? (
              // Hours, for anyone who is not the owner (ADR 0215). The cost is
              // withheld by the gateway, not unknown, and the page says which.
              <div>
                <p className="tm-note">Worked, breaks taken out.</p>
                <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '8px 0 0' }}>
                  Wages and labour cost are shown to the owner only.
                </p>
                {assumedLine}
                {reviewLine}
              </div>
            ) : !labor.enabled ? (
              <div>
                <p className="tm-note">
                  Labour tracking is off for this restaurant, so no cost is shown — a
                  withheld number, not a zero. Turn it on in team settings to see cost build
                  with the week.
                </p>
                {assumedLine}
                {reviewLine}
              </div>
            ) : (
              <div>
                <p className="tm-note">
                  {fmtHours(labor.totalHours)} worked
                  {data.target.pct === null ? ' · no target set' : ` · target ${data.target.pct}% of sales`}
                </p>
                <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '8px 0 0' }}>
                  Wages only, for the shifts on the schedule — not SGK, meals or bonuses.
                </p>
                {(labor.ownerShiftsLeftOut ?? 0) > 0 && (
                  // Founder 2026-09-27 (item 71): "if owner taking money, manager
                  // can't see it". The gateway leaves an owner's shifts out of a
                  // manager's total; the page says so, so it is not read as the week.
                  <p
                    data-testid="owner-pay-left-out"
                    style={{ fontSize: 12, color: 'var(--ink-2)', margin: '8px 0 0' }}
                  >
                    {`Leaves out the owner's ${labor.ownerShiftsLeftOut} shift${labor.ownerShiftsLeftOut === 1 ? '' : 's'}: an owner's pay is seen by an owner only.`}
                  </p>
                )}
                {assumedLine}
                {data.target.pct === null && (
                  <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '8px 0 0' }}>
                    {data.target.why}
                  </p>
                )}
                {labor.totalCost === null && (
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '8px 0 0' }}>
                    {labor.unpricedShifts === null
                      ? 'The total cannot be computed, because at least one shift has no wage on file. A partial sum would read as the week.'
                      : `${labor.unpricedShifts} of ${(labor.pricedShifts ?? 0) + labor.unpricedShifts} assigned shifts have no wage on file, so there is no week total to show — not a zero week.`}
                  </p>
                )}
                {labor.leave && !labor.leave.readable ? (
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '8px 0 0' }}>
                    Approved leave could not be read, so whether anyone is on paid leave this
                    week is unknown.
                  </p>
                ) : (
                  <>
                    {(labor.leave?.paidDays ?? 0) > 0 && (
                      <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '8px 0 0' }}>
                        {`Also ${labor.leave!.paidDays} day${labor.leave!.paidDays === 1 ? '' : 's'} of paid leave this week, not in this figure: a day of leave has no hours on file.`}
                      </p>
                    )}
                    {(labor.leave?.unknownTypeDays ?? 0) > 0 && (
                      <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: '8px 0 0' }}>
                        {`${labor.leave!.unknownTypeDays} day${labor.leave!.unknownTypeDays === 1 ? '' : 's'} of approved leave are not marked paid or unpaid.`}
                      </p>
                    )}
                  </>
                )}
                {reviewLine}
              </div>
            )}
          </Fold>

          <Fold
            label="Credentials"
            note={data.exposedMembers > 0 ? `${data.exposedMembers} expired, on this week` : undefined}
            warn
            value={
              data.certsFailed || !data.certsKnown
                ? EM
                : data.certsOnFile === 0
                  ? 'none'
                  : lapsed === 0
                    ? 'all valid'
                    : `${lapsed} to check`
            }
          >
            {data.certsFailed ? (
              <p className="tm-note" role="alert">
                The credentials file could not be read — exposure is unknown, not absent.
              </p>
            ) : !data.certsKnown && !data.isError ? (
              <p className="tm-quiet">Reaching the gateway…</p>
            ) : data.certsOnFile === 0 ? (
              <p className="tm-note">
                No credential is on file for anyone, so nothing can be checked against this
                week — an empty file, not a clean one.
              </p>
            ) : data.certExposures.length === 0 && data.certsKnown ? (
              <p className="tm-note">
                Every credential on file is valid through this week ({data.certsOnFile} on
                file).
              </p>
            ) : (
              <>
                {data.exposedMembers > 0 && (
                  <div className="tm-lead">
                    <p>
                      {data.exposedMembers} {data.exposedMembers === 1 ? 'person is' : 'people are'} scheduled this
                      week with an expired credential.
                    </p>
                    <p className="tm-quiet">
                      A certification carries no role and no shift, so which shifts require it is not recorded. Check
                      before publishing.
                    </p>
                  </div>
                )}
                <div style={{ borderTop: '1px solid var(--paper-2)' }}>
                  {data.certExposures.map((b) => (
                    <CertRow key={b.cert.id} block={b} />
                  ))}
                </div>
              </>
            )}
          </Fold>

          <Fold
            label="Week note"
            value={
              data.notesFailed || !data.notes || !data.notes.readable
                ? EM
                : latestNote
                  ? unopened === 0
                    ? 'all opened'
                    : `${unopened} not opened`
                  : 'none'
            }
          >
        <CrewNoteStrip
          members={data.members}
          notes={data.notes}
          notesFailed={data.notesFailed}
          receipts={data.week?.receipts ?? null}
          published={data.week ? data.published : null}
          weekFailed={data.isError && !data.week}
          weekStart={weekStart}
          onCompose={() => setOverlay({ kind: 'note', only: null })}
        />
          </Fold>

          <button type="button" className="tm-fold tm-line" onClick={pick({ kind: 'timeoff' })}>
            <span className="tm-fold__label">Time off</span>
            <span className="tm-fold__value">
              {data.timeOff === null ? EM : pendingLeave > 0 ? `${pendingLeave} waiting` : 'none waiting'}
            </span>
            <ChevronRight className="tm-icon tm-fold__turn" aria-hidden="true" />
          </button>
        </div>

        <section aria-label="The week" className="tm-week">
          <div className="tm-week__head">
            <h2>{fmtWeekRange(weekStart)}</h2>
            <span className="tm-quiet">{data.week?.schedule ? data.week.schedule.status : data.week ? 'not published' : ''}</span>
            <div className="tm-week__move">
              <button
                type="button"
                className="tm-ctl tm-ctl--quiet"
                aria-label="Previous week"
                onClick={() => setWeekStart(addDays(weekStart, -7))}
              >
                <ChevronLeft className="tm-icon" aria-hidden="true" />
              </button>
              {weekStart !== thisWeek && (
                <button type="button" className="tm-ctl tm-ctl--quiet" onClick={() => setWeekStart(thisWeek)}>
                  This week
                </button>
              )}
              <button
                type="button"
                className="tm-ctl tm-ctl--quiet"
                aria-label="Next week"
                onClick={() => setWeekStart(addDays(weekStart, 7))}
              >
                <ChevronRight className="tm-icon" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="tm-ctl tm-ctl--quiet"
                aria-haspopup="dialog"
                ref={exportAnchor}
                onClick={pick({ kind: 'week' })}
              >
                Week actions
              </button>
            </div>
          </div>
          {!starting && !unsure && (
          <SlidingPill<Lens>
            ariaLabel="Lens"
            className="tm-lens"
            value={lens}
            onChange={setLens}
            options={LENSES.map(([value, label]) => ({ value, label }))}
          />
          )}
        <WeekGrid
          weekStart={weekStart}
          shifts={data.shifts}
          members={data.members}
          membersFailed={data.membersFailed}
          certs={data.certs}
          coverage={data.week?.coverage.days ?? null}
          weekFailed={data.isError && !data.week}
          engineIdle={engineIdle}
          lens={lens}
          labourEnabled={labor?.enabled ?? false}
          moneyVisible={data.moneyVisible}
          money={data.money}
          scheduleId={data.scheduleId}
          onEditShift={(target) => setOverlay({ kind: 'shift', target })}
          onChanged={refreshWeek}
        />
        </section>

        <div className="tm-lines tm-lines--one">
          <SendGrantsFold restaurantId={rid} members={data.members} />
        <TeamRecordSection
          labourEnabled={labor === null ? null : labor.enabled}
          moneyVisible={data.moneyVisible}
          target={data.target}
          settingsUpdatedAt={data.settingsUpdatedAt}
          settingsConfigured={data.settingsConfigured}
          coverageRuleCount={rules === null ? null : rules.length}
          certsOnFile={data.certsOnFile}
          onOpenTrail={() => setOverlay({ kind: 'trail' })}
          viewerIsOwner={viewerIsOwner}
          onOpenFormerStaff={() => setOverlay({ kind: 'former' })}
        />
        </div>
        </Arriving>
      </div>

      {overlay?.kind === 'more' && (
        <Popover open onClose={() => setOverlay(null)} anchorRef={moreAnchor} label="More" width={220} showClose={false}>
          {(
            [
              ['Areas', LayoutGrid, { kind: 'areas' }],
              ['Write a note', Megaphone, { kind: 'note', only: null }],
              ['Log sales', ClipboardList, { kind: 'sales' }],
              ['Time off', CalendarDays, { kind: 'timeoff' }],
            ] as const
          ).map(([label, Icon, next]) => (
            <button key={label} type="button" className="mdv-item" onClick={pick(next)}>
              <Icon size={14} aria-hidden className="mdv-item__icon" />
              <span className="mdv-item__text">{label}</span>
            </button>
          ))}
        </Popover>
      )}
      {overlay?.kind === 'week' && (
        <Popover
          open
          onClose={() => setOverlay(null)}
          anchorRef={exportAnchor}
          label="Week actions"
          width={260}
          showClose={false}
        >
          <button type="button" className="mdv-item" onClick={pick({ kind: 'copy' })}>
            <Copy size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Copy last week</span>
          </button>
          <button type="button" className="mdv-item" onClick={pick({ kind: 'export' })}>
            <Download size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Export</span>
          </button>
          <button type="button" className="mdv-item" disabled title="No import route exists yet">
            <Upload size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Import a sheet</span>
          </button>
          <p className="mdv-note">Import is off because no import route exists yet.</p>
        </Popover>
      )}
      {overlay?.kind === 'roster' && (
        <RosterSheet
          members={data.members}
          membersFailed={data.membersFailed}
          shifts={data.shifts}
          certs={data.certs}
          timeOff={data.timeOff}
          moneyVisible={data.moneyVisible}
          money={data.money}
          house={house}
          onClose={() => setOverlay(null)}
          onEdit={(m) => setOverlay({ kind: 'member', member: m })}
          onCertificates={(m) => setOverlay({ kind: 'certificates', member: m })}
          onAdd={() => setOverlay({ kind: 'member', member: null })}
        />
      )}
      {overlay?.kind === 'certificates' && (
        <CertificationsSheet
          open
          member={overlay.member}
          certs={data.certs}
          restaurantId={rid ?? null}
          onClose={() => setOverlay({ kind: 'roster' })}
          onChanged={() => void data.refetch?.()?.catch(() => undefined)}
        />
      )}
      {overlay?.kind === 'areas' && (
        <AreasSheet
          readout={house.areas}
          failed={house.areasFailed}
          roster={data.members}
          awayByUser={house.awayByUser}
          today={house.away?.today ?? null}
          awayFailed={house.awayFailed}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === 'member' && (
        <MemberSheet
          member={overlay.member}
          moneyVisible={data.moneyVisible}
          viewerIsOwner={viewerIsOwner}
          viewerUserId={viewerUserId}
          ownerCount={ownerCount}
          roster={data.members ?? []}
          onClose={() => setOverlay(null)}
          onChanged={refreshWeek}
        />
      )}
      {overlay?.kind === 'shift' && (
        <ShiftSheet
          target={overlay.target}
          members={data.members}
          scheduleId={data.scheduleId}
          onClose={() => setOverlay(null)}
          onChanged={refreshWeek}
        />
      )}
      {overlay?.kind === 'publish' && (
        <PublishPanel
          weekStart={weekStart}
          scheduleId={data.scheduleId}
          republish={overlay.republish}
          receiptsSeen={data.receiptsSeen}
          onClose={() => setOverlay(null)}
          onDone={refreshWeek}
        />
      )}
      {overlay?.kind === 'copy' && (
        <CopyWeekPanel
          weekStart={weekStart}
          shiftsOnTarget={data.shifts === null ? null : data.shifts.length}
          onClose={() => setOverlay(null)}
          onDone={refreshWeek}
        />
      )}
      {overlay?.kind === 'note' && (
        <CrewNoteSheet
          members={data.members}
          membersFailed={data.membersFailed}
          only={overlay.only}
          weekStart={weekStart}
          scheduleId={data.scheduleId}
          awayByUser={house.awayByUser}
          awayToday={house.away?.today ?? null}
          onClose={() => setOverlay(null)}
          onSent={refreshWeek}
        />
      )}
      {overlay?.kind === 'trail' && (
        <TrailSheet
          trail={data.trail}
          failed={data.trailFailed}
          members={data.members}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === 'former' && viewerIsOwner && (
        <FormerStaffSheet onClose={() => setOverlay(null)} />
      )}
      {overlay?.kind === 'timeoff' && (
        <TimeOffSheet
          requests={data.timeOff}
          failed={data.timeOffFailed}
          members={data.members}
          weekStart={weekStart}
          onClose={() => setOverlay(null)}
          onChanged={refreshWeek}
        />
      )}
      {overlay?.kind === 'rules' && (
        <CoverageRulesSheet
          rules={rules}
          failed={data.rulesFailed}
          weekStart={weekStart}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === 'sales' && (
        <SalesSheet
          members={data.members}
          rosterFailed={data.membersFailed}
          restaurantId={rid ?? null}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === 'export' && (
        <ExportPopover
          anchorRef={exportAnchor}
          weekStart={weekStart}
          shifts={data.shifts}
          members={data.members}
          moneyVisible={data.moneyVisible}
          money={data.money}
          onClose={() => setOverlay(null)}
        />
      )}
    </div>
  );
}
