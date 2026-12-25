/**
 * The week, as a grid you can edit — the desk's operating half, on the Mudavym
 * layer. The facts are the legacy grid's (`ManagerShiftDesk.tsx:600-760`): day
 * columns carrying the day's coverage, member rows carrying that member's
 * hours, shift chips, an open-shift `+` in every empty cell, a right-click menu
 * on a chip, and open shifts that belong to nobody gathered under the grid.
 *
 * TWO THINGS ARE DELIBERATELY DIFFERENT.
 *
 * 1. **The lens changes the words, not the colours.** The legacy grid painted
 *    seven shift types in seven hues and then outlined risk in amber and rose.
 *    This house has one chromatic colour and it is the seal (ADR 0042), so the
 *    lens rewrites the chip's second line — cost, or the fairness reason, or the
 *    compliance reason — and anything that needs attention takes a rule on its
 *    leading edge. That reads in both grounds and does not depend on hue, which
 *    is also the only version of this that works for a colour-blind manager.
 * 2. **The inspector is a row expander, not a rail.** Selecting a chip opens the
 *    /inventory anatomy under that member's row: fact strip, cards, action bar.
 *    The founder confirmed the in-place expander as the house shape for a ledger
 *    table, and a schedule is one.
 */

import { PressAct } from '@/pages/receiving/next/PressAct';
import { SkeletonRows } from '@/components/mudavym/Skeletons';
import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  CalendarX2,
  ChevronDown,
  Copy,
  Pencil,
  Trash2,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react';
import { Popover } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { useIsPhone } from '../../../hooks/useIsPhone';
import {
  createShift,
  deleteShift,
  offerCover,
  reportCallout,
  type Certification,
  type CoverageDay,
  type HouseMoney,
  type Shift,
  type TeamMember,
} from '../../../services/api/team';
import { getErrorMessage } from '../../../services/api/client';
import {
  DOW,
  EM,
  dayNum,
  breakCounted,
  breakUnderMinimum,
  fmtBreak,
  fmtDayShort,
  fmtHours,
  fmtMoneyWhole,
  fmtTime,
  recordedBreakMinutes,
  resolveName,
  todayIso,
  WEEKLY_REVIEW_HOURS,
  weekDays,
  workedHours,
} from './tm-format';
import { Card, Fact, KV, Mark } from './tm-bits';
import { PerformanceCard } from './PerformanceCard';
import type { ShiftSheetTarget } from './ShiftSheet';

export type Lens = 'coverage' | 'labour' | 'fairness' | 'compliance';

export const LENSES: ReadonlyArray<[Lens, string]> = [
  ['coverage', 'Coverage'],
  ['labour', 'Labour'],
  ['fairness', 'Fairness'],
  ['compliance', 'Compliance'],
];

interface GridProps {
  weekStart: string;
  /** `null` until the week answers. Seven days of "off" is not an answer. */
  shifts: Shift[] | null;
  members: TeamMember[] | null;
  membersFailed: boolean;
  certs: Certification[] | null;
  coverage: CoverageDay[] | null;
  /** True when the week read FAILED, as opposed to not having answered yet. */
  weekFailed: boolean;
  /** True when no coverage rule exists at all — a day is then not "covered". */
  engineIdle: boolean;
  lens: Lens;
  labourEnabled: boolean;
  /**
   * The owner only (ADR 0215). Anyone else gets hours: the gateway does not
   * send them a shift's cost, because the cost divided by the hours is the wage.
   */
  moneyVisible: boolean;
  /** The house's currency and country, sent with the money. */
  money: HouseMoney | null;
  scheduleId: string | null;
  onEditShift: (t: ShiftSheetTarget) => void;
  onChanged: () => void;
}

export function WeekGrid({
  weekStart,
  shifts,
  members,
  membersFailed,
  certs,
  coverage,
  weekFailed,
  engineIdle,
  lens,
  labourEnabled,
  moneyVisible,
  money,
  scheduleId,
  onEditShift,
  onChanged,
}: GridProps) {
  const days = useMemo(() => weekDays(weekStart), [weekStart]);
  const today = todayIso();
  const phone = useIsPhone();
  const [picked, setPicked] = useState<string | null>(null);
  const [allRows, setAllRows] = useState(false);
  const day = picked && days.includes(picked) ? picked : days.includes(today) ? today : days[0];
  const [selected, setSelected] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<Shift | null>(null);
  const menuAnchor = useRef<HTMLElement | null>(null);
  // `shifts ?? []` inline would be a new array on every render, so every memo
  // below it would recompute on every render — the grid is the biggest thing on
  // the page and it redraws whenever an overlay opens.
  const rows = useMemo(() => shifts ?? [], [shifts]);

  /** WORKED hours per person: breaks out, a called-out shift out (ADR 0215). */
  const hoursById = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of rows) {
      if (!s.member_id || s.state === 'callout') continue;
      m.set(
        s.member_id,
        (m.get(s.member_id) ?? 0) + workedHours(s),
      );
    }
    return m;
  }, [rows]);

  /** Sat/Sun closes per member — the legacy fairness signal, unchanged. */
  const closesById = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of rows) {
      if (!s.member_id || s.state === 'callout') continue;
      const dow = new Date(`${s.shift_date}T00:00:00`).getDay();
      if (dow !== 0 && dow !== 6) continue;
      const endH = Number(s.end_time.split(':')[0] ?? 0);
      if (endH < 22 && endH !== 0) continue;
      m.set(s.member_id, (m.get(s.member_id) ?? 0) + 1);
    }
    return m;
  }, [rows]);

  const lapsedIds = useMemo(() => {
    const s = new Set<string>();
    for (const c of certs ?? []) {
      if (c.status === 'expired' || c.status === 'expiring') s.add(c.member_id);
    }
    return s;
  }, [certs]);

  function flagsFor(s: Shift): { fair: boolean; compliance: boolean; why: string } {
    const id = s.member_id;
    const hours = id ? (hoursById.get(id) ?? 0) : 0;
    const closes = id ? (closesById.get(id) ?? 0) : 0;
    const fair = hours > WEEKLY_REVIEW_HOURS || closes >= 2;
    // A shift with no break recorded is counted with the Art. 68 minimum
    // (ADR 0215; any length, founder round 6y): the lens says the break is
    // assumed, and a recorded break shorter than the law asks for says that
    // instead.
    const assumedBreak = breakCounted(s).assumed;
    const shortBreak = breakUnderMinimum(s);
    const lapsed = id ? lapsedIds.has(id) : false;
    const compliance = assumedBreak || shortBreak || lapsed || s.state === 'callout';
    const why =
      s.state === 'callout'
        ? 'called out'
        : lapsed
          ? 'credential lapsed'
          : shortBreak
            ? 'break under the legal minimum'
            : assumedBreak
              ? 'break assumed · not recorded'
              : hours > WEEKLY_REVIEW_HOURS
                ? `over ${WEEKLY_REVIEW_HOURS}h · review`
                : closes >= 2
                  ? `${closes} weekend closes`
                  : '';
    return { fair, compliance, why };
  }

  /** What the chip's second line says under the current lens. */
  function chipMeta(s: Shift): string {
    const f = flagsFor(s);
    if (lens === 'labour') {
      // Hours for anyone who is not the owner: the cost is withheld, not unknown.
      if (!moneyVisible) return fmtHours(workedHours(s));
      if (!labourEnabled) return 'labour off';
      // An owner's shift, to a manager who sees pay: withheld because it is
      // the owner's (founder 2026-09-27, item 71), so hours, not "not priced".
      if (s.pay_withheld === 'owner') return fmtHours(workedHours(s));
      // An unpriced shift is unknown, not free. `?? 0` here is exactly the
      // defect ADR 0089 found in the Tonight pulse.
      return s.labor_cost == null ? `${EM} not priced` : fmtMoneyWhole(s.labor_cost, money);
    }
    if (lens === 'fairness') return f.fair ? f.why || 'fairness' : (s.role ?? s.shift_type);
    if (lens === 'compliance') {
      return f.compliance ? f.why || 'check' : (s.role ?? s.shift_type);
    }
    return s.role ?? s.shift_type;
  }

  const duplicate = useMutation({
    mutationFn: (s: Shift) =>
      createShift({
        scheduleId: s.schedule_id ?? scheduleId ?? undefined,
        memberId: s.member_id ?? undefined,
        shiftDate: s.shift_date,
        startTime: s.start_time,
        endTime: s.end_time,
        role: s.role ?? undefined,
        shiftType: s.shift_type,
        // The copy keeps the break on record, as a copied week does (ADR
        // 0215); nothing on record stays nothing on record, so it is assumed.
        ...(recordedBreakMinutes(s) != null ? { breakMinutes: recordedBreakMinutes(s) } : {}),
      }),
    onSuccess: onChanged,
  });
  const callout = useMutation({
    mutationFn: (shiftId: string) => reportCallout(shiftId),
    // Read again on a refusal too: a 409 means the shift may already be a
    // call-out with its cover on the schedule.
    onSettled: onChanged,
  });
  const drop = useMutation({
    mutationFn: (shiftId: string) => deleteShift(shiftId),
    onSuccess: () => {
      setSelected(null);
      onChanged();
    },
  });
  /**
   * Cover is offered to at most three people, chosen the way the legacy desk
   * chose them: active, free that day, position or skill matching the station,
   * an account to reach. The list is shown before it is sent — an offer is a
   * message to real people.
   */
  const cover = useMutation({
    mutationFn: async (s: Shift) => {
      const r = await offerCover(s.id, candidatesFor(s).map((m) => m.id));
      if (r?.notified === 0) throw new Error('nobody was reached');
      return r;
    },
  });

  function candidatesFor(s: Shift): TeamMember[] {
    const busy = new Set(
      rows
        .filter((x) => x.shift_date === s.shift_date && x.member_id && x.state !== 'callout')
        .map((x) => x.member_id as string),
    );
    const role = (s.role ?? '').trim().toLowerCase();
    return (members ?? [])
      .filter((m) => m.status === 'active' && m.id !== s.member_id && !busy.has(m.id))
      .map((m) => {
        let score = 0;
        if (role && (m.position ?? '').trim().toLowerCase() === role) score += 3;
        if (role && m.skills.some((sk) => sk.trim().toLowerCase() === role)) score += 2;
        if (m.accountLinked) score += 1;
        return { m, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.m);
  }

  const selectedShift = rows.find((s) => s.id === selected) ?? null;
  /** What the row under it goes on showing while it folds away. */
  const lastShift = useRef<Shift | null>(null);
  if (selectedShift) lastShift.current = selectedShift;
  /** Pressed in the menu, which has closed: the shift itself says it is out. */
  const waiting = [duplicate, drop].flatMap((m) => {
    const v = m.isPending ? m.variables : undefined;
    return v ? [typeof v === 'string' ? v : v.id] : [];
  });
  const unassigned = rows.filter((s) => !s.member_id);

  /**
   * Three different silences, three different sentences. A week that has not
   * answered YET is not a week that failed, and neither is a week whose
   * coverage array simply has no row for this day.
   */
  function dayStatusLine(date: string): { text: string; short: boolean } {
    if (coverage === null) {
      return { text: weekFailed ? `${EM} not read` : 'reading…', short: false };
    }
    const cov = coverage.find((c) => c.date === date);
    if (!cov) return { text: `${EM} not read`, short: false };
    if (cov.openShifts > 0) return { text: `${cov.openShifts} open`, short: true };
    if (cov.status === 'gap') {
      const n = cov.gaps.length;
      return { text: `${n} rule${n === 1 ? '' : 's'} unmet`, short: true };
    }
    if (engineIdle) return { text: 'no rule to meet', short: false };
    return { text: 'covered', short: false };
  }

  const detail = (s: Shift, m: TeamMember) => (
    <ShiftDetail
      key={s.id}
      shift={s}
      member={m}
      candidates={candidatesFor(s)}
      onEdit={() => onEditShift({ shift: s })}
      onCallout={() => callout.mutateAsync(s.id)}
      onCover={() => cover.mutateAsync(s)}
      onMore={(el) => {
        menuAnchor.current = el;
        setMenuFor(s);
      }}
      calloutPending={callout.isPending}
      calloutFailed={callout.isError && callout.variables === s.id ? getErrorMessage(callout.error) : null}
      coverPending={cover.isPending}
      coverFailed={cover.isError && cover.variables?.id === s.id}
      coverSent={cover.isSuccess && cover.variables?.id === s.id}
      moneyVisible={moneyVisible}
      money={money}
    />
  );

  /** A refusal is said in its own shift's panel; when that panel is not the one open, it is said here by name. */
  const ofShift = (id: string | undefined) => {
    const s = id === undefined || id === selected ? undefined : rows.find((x) => x.id === id);
    if (!s) return null;
    const m = (members ?? []).find((x) => x.id === s.member_id);
    return `${m ? `${resolveName(m).text}, ` : ''}${fmtDayShort(s.shift_date)} at ${fmtTime(s.start_time)}`;
  };
  const calloutOf = callout.isError ? ofShift(callout.variables) : null;
  const coverOf = cover.isError ? ofShift(cover.variables?.id) : null;
  const elsewhere = [
    calloutOf && `${calloutOf}: the call-out was not reported. ${getErrorMessage(callout.error)}`,
    coverOf && `${coverOf}: the cover offer did not send. Nobody was asked.`,
  ].filter((x): x is string => Boolean(x));

  const menus = (
    <>
      {menuFor && (
        <Popover
          open
          onClose={() => setMenuFor(null)}
          anchorRef={menuAnchor}
          label="Shift actions"
          width={220}
          showClose={false}
        >
          <button
            type="button"
            className="mdv-item"
            onClick={() => {
              onEditShift({ shift: menuFor });
              setMenuFor(null);
            }}
          >
            <Pencil size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Edit shift</span>
          </button>
          <button
            type="button"
            className="mdv-item"
            onClick={() => {
              duplicate.mutate(menuFor);
              setMenuFor(null);
            }}
          >
            <Copy size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Duplicate onto the same day</span>
          </button>
          <button
            type="button"
            className="mdv-item"
            onClick={() => {
              callout.mutate(menuFor.id);
              setMenuFor(null);
            }}
          >
            <CalendarX2 size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Report a call-out</span>
          </button>
          <button
            type="button"
            className="mdv-item"
            onClick={() => {
              cover.mutate(menuFor);
              setMenuFor(null);
            }}
          >
            <UsersRound size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Offer cover</span>
          </button>
          <button
            type="button"
            className="mdv-item"
            onClick={() => {
              drop.mutate(menuFor.id);
              setMenuFor(null);
            }}
          >
            <Trash2 size={14} aria-hidden className="mdv-item__icon" />
            <span className="mdv-item__text">Delete shift</span>
          </button>
          <p className="mdv-note">
            Deleting removes the shift from the week at once. Nobody who has already seen
            the published schedule is told it changed.
          </p>
        </Popover>
      )}

      {elsewhere.map((said) => (
        <p key={said} className="tm-alert" role="alert" style={{ margin: 12 }}>
          {said}
        </p>
      ))}

      {(duplicate.isError || drop.isError) && (
        <p className="tm-alert" role="alert" style={{ margin: 12 }}>
          {duplicate.isError
            ? 'The shift was not duplicated — the week is unchanged.'
            : 'The shift was not deleted — it is still on the schedule.'}
        </p>
      )}
    </>
  );

  if (phone) {
    const line = dayStatusLine(day);
    const todays = rows
      .filter((s) => s.shift_date === day)
      .sort((a, b) => Number(!!a.member_id) - Number(!!b.member_id) || a.start_time.localeCompare(b.start_time));
    const byId = new Map((members ?? []).map((m) => [m.id, m]));
    const SHOWN = 6;
    const list = allRows ? todays : todays.slice(0, SHOWN);
    return (
      <div className="tm-dayview">
        <div className="tm-daystrip" role="group" aria-label="Day">
          {days.map((d, i) => (
            <button
              key={d}
              type="button"
              aria-pressed={d === day}
              aria-label={`${DOW[i]} ${fmtDayShort(d)}, ${dayStatusLine(d).text}`}
              data-today={d === today}
              data-short={dayStatusLine(d).short}
              onClick={() => {
                setPicked(d);
                setAllRows(false);
              }}
            >
              <span>{DOW[i]}</span>
              <b data-num>{dayNum(d)}</b>
            </button>
          ))}
        </div>
        <p className="tm-dayline">
          {(coverage ?? []).find((c) => c.date === day)?.staffed ?? EM} staffed
          <span data-short={line.short ? 'true' : undefined}>{line.text}</span>
        </p>
        {membersFailed && (
          <p className="tm-alert" role="alert">
            The roster could not be read, so the names below are missing, not empty.
          </p>
        )}
        {shifts === null ? (
          weekFailed ? (
            <p className="tm-quiet">The week could not be read.</p>
          ) : (
            <WeekWait rows={6} height={56} />
          )
        ) : todays.length === 0 ? (
          <p className="tm-quiet">Nobody is on the schedule this day.</p>
        ) : (
          <ul className="tm-daylist">
            {list.map((s) => {
              const m = byId.get(s.member_id ?? '');
              const f = flagsFor(s);
              const flagged = (lens === 'fairness' && f.fair) || (lens === 'compliance' && f.compliance);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    data-state={s.state}
                    data-flag={flagged ? 'true' : undefined}
                    aria-busy={waiting.includes(s.id) || undefined}
                    aria-expanded={m ? selected === s.id : undefined}
                    onClick={() => (m ? setSelected(selected === s.id ? null : s.id) : onEditShift({ shift: s }))}
                  >
                    <span className="tm-daylist__who">
                      <b>{s.member_id ? (m ? resolveName(m).text : `${EM} name unknown`) : 'Nobody yet'}</b>
                      <span>
                        {s.state === 'callout' ? 'Called out' : chipMeta(s)}
                        {m && (
                          <span data-over={(hoursById.get(m.id) ?? 0) > WEEKLY_REVIEW_HOURS ? 'true' : undefined}>
                            {`, ${fmtHours(hoursById.get(m.id) ?? 0)} this week`}
                          </span>
                        )}
                      </span>
                    </span>
                    <time>
                      {fmtTime(s.start_time)}–{fmtTime(s.end_time)}
                    </time>
                    {m && <ChevronDown className="tm-icon tm-fold__turn" aria-hidden="true" data-open={selected === s.id} />}
                  </button>
                  {m && (
                    <Collapse open={selected === s.id} unmountWhenClosed>
                      {detail(s, m)}
                    </Collapse>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="tm-actions">
          {todays.length > SHOWN && (
            <button type="button" className="tm-ctl tm-ctl--quiet" onClick={() => setAllRows((v) => !v)}>
              {allRows ? 'Show fewer' : `Show all ${todays.length}`}
            </button>
          )}
          <button type="button" className="tm-ctl" onClick={() => onEditShift({ date: day })}>
            <UserRoundPlus className="tm-icon" aria-hidden="true" />
            Add a shift
          </button>
        </div>
        {menus}
      </div>
    );
  }

  return (
    <div className="tm-gridwrap">
      <div className="tm-grid">
        <div className="tm-row">
          <div className="tm-dayhead" style={{ textAlign: 'left' }}>
            <span className="tm-dayhead__d">Roster</span>
            <span className="tm-dayhead__s">
              {members === null ? `${EM} not read` : `${members.length} on file`}
            </span>
          </div>
          {days.map((d, i) => {
            const cov = (coverage ?? []).find((c) => c.date === d);
            const line = dayStatusLine(d);
            return (
              <div className="tm-dayhead" key={d} data-today={d === today ? 'true' : undefined}>
                <span className="tm-dayhead__d">{DOW[i]}</span>
                <span className="tm-dayhead__n">{fmtDayShort(d)}</span>
                <span className="tm-dayhead__s">
                  {cov ? `${cov.staffed} staffed` : `${EM} staffed`}
                </span>
                <span className="tm-dayhead__s" data-short={line.short ? 'true' : undefined}>
                  {line.text}
                </span>
              </div>
            );
          })}
        </div>

        {membersFailed ? (
          <p className="tm-alert" role="alert" style={{ margin: 16 }}>
            The roster could not be read, so the grid has no rows to draw — who works here
            is unknown, not nobody.
          </p>
        ) : members === null ? (
          <WeekWait rows={6} height={54} />
        ) : members.length === 0 ? (
          <p className="tm-note" style={{ padding: 24, textAlign: 'center' }}>
            Nobody is on the roster, so there is no week to build. Add the first person
            from People.
          </p>
        ) : (
          members.map((m) => {
            const name = resolveName(m);
            const hours = hoursById.get(m.id) ?? null;
            const showExpander = selectedShift?.member_id === m.id;
            return (
              <div key={m.id}>
                <div className="tm-row">
                  <button
                    type="button"
                    className="tm-membercell"
                    onClick={() => onEditShift({ date: days[0], memberId: m.id })}
                    title="Add a shift for this person"
                  >
                    <Mark name={name} avatarUrl={m.avatar_url} owner={m.role === 'owner'} />
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="tm-membercell__name" data-known={String(name.known)}>
                        {name.text}
                      </span>
                      <span className="tm-membercell__sub">
                        {m.position ?? m.employment_type}
                      </span>
                    </span>
                    <span
                      className="tm-membercell__h"
                      data-over={hours !== null && hours > WEEKLY_REVIEW_HOURS ? 'true' : undefined}
                    >
                      {shifts === null ? EM : fmtHours(hours ?? 0)}
                    </span>
                  </button>
                  {days.map((d) => {
                    const cell = rows.filter((s) => s.member_id === m.id && s.shift_date === d);
                    return (
                      <div className="tm-cell" key={d}>
                        {cell.map((s) => {
                          const f = flagsFor(s);
                          const flagged =
                            (lens === 'fairness' && f.fair) ||
                            (lens === 'compliance' && f.compliance);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              className="tm-chip"
                              data-selected={selected === s.id ? 'true' : undefined}
                              data-flag={flagged ? 'true' : undefined}
                              data-state={s.state}
                              aria-busy={waiting.includes(s.id) || undefined}
                              onClick={() => setSelected(selected === s.id ? null : s.id)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                menuAnchor.current = e.currentTarget;
                                setSelected(s.id);
                                setMenuFor(s);
                              }}
                            >
                              <span className="tm-chip__t">
                                {fmtTime(s.start_time)}–{fmtTime(s.end_time)}
                              </span>
                              <span className="tm-chip__m">{chipMeta(s)}</span>
                            </button>
                          );
                        })}
                        {cell.length === 0 && (
                          <button
                            type="button"
                            className="tm-add"
                            aria-label={`Add a shift for ${name.text} on ${fmtDayShort(d)}`}
                            onClick={() => onEditShift({ date: d, memberId: m.id })}
                          >
                            <UserRoundPlus className="tm-icon" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <Collapse open={showExpander} unmountWhenClosed>
                  {lastShift.current?.member_id === m.id && detail(lastShift.current, m)}
                </Collapse>
              </div>
            );
          })
        )}
      </div>

      {unassigned.length > 0 && (
        <div style={{ padding: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="tm-panel__title" style={{ margin: 0, alignSelf: 'center' }}>
            Open shifts
          </span>
          {unassigned.map((s) => (
            <button
              key={s.id}
              type="button"
              className="tm-chip"
              data-state="open"
              style={{ width: 'auto' }}
              onClick={() => onEditShift({ shift: s })}
            >
              <span className="tm-chip__t">
                {fmtDayShort(s.shift_date)} · {fmtTime(s.start_time)}–{fmtTime(s.end_time)}
              </span>
              <span className="tm-chip__m">{s.role ?? 'nobody assigned'}</span>
            </button>
          ))}
        </div>
      )}

      {menus}
    </div>
  );
}

function WeekWait({ rows, height }: { rows: number; height: number }) {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        Reading the schedule…
      </span>
      <div aria-hidden="true">
        <SkeletonRows rows={rows} rowHeight={height} />
      </div>
    </div>
  );
}

/* ── the row expander under a selected shift ─────────────────────────────── */

function ShiftDetail({
  shift,
  member,
  candidates,
  onEdit,
  onCallout,
  onCover,
  onMore,
  calloutPending,
  calloutFailed,
  coverPending,
  coverFailed,
  coverSent,
  moneyVisible,
  money,
}: {
  shift: Shift;
  member: TeamMember;
  candidates: TeamMember[];
  onEdit: () => void;
  onCallout: () => Promise<unknown>;
  onCover: () => Promise<unknown>;
  onMore: (anchor: HTMLElement) => void;
  calloutPending: boolean;
  /** Why the call-out was refused, in the gateway's words. */
  calloutFailed: string | null;
  coverPending: boolean;
  coverFailed: boolean;
  coverSent: boolean;
  moneyVisible: boolean;
  money: HouseMoney | null;
}) {
  const name = resolveName(member);
  return (
    <div className="tm-expand">
      <div className="tm-facts">
        <Fact k="Who" v={name.text} />
        <Fact k="When" v={`${fmtDayShort(shift.shift_date)} · ${fmtTime(shift.start_time)}–${fmtTime(shift.end_time)}`} />
        <Fact k="Station" v={shift.role ?? EM} />
        <Fact k="Kind" v={shift.shift_type} />
        <Fact k="State" v={shift.state} />
        <Fact
          k="Hours"
          v={fmtHours(workedHours(shift))}
        />
        <Fact k="Break" v={fmtBreak(shift)} />
        {moneyVisible && (
          <Fact
            k="Cost"
            v={
              shift.pay_withheld === 'owner'
                ? "the owner's — an owner's pay is seen by an owner only"
                : shift.labor_cost == null
                  ? `${EM} not priced`
                  : fmtMoneyWhole(shift.labor_cost, money)
            }
          />
        )}
      </div>
      <div className="tm-cards">
        <Card title="Cover, if this falls through">
          {candidates.length === 0 ? (
            <p className="tm-quiet">
              Nobody on the roster is active, free that day and matched to this station, so
              an offer would reach nobody.
            </p>
          ) : (
            candidates.map((c) => {
              const n = resolveName(c);
              return (
                <KV
                  key={c.id}
                  k={n.text}
                  v={c.accountLinked ? (c.position ?? 'free') : 'no account'}
                />
              );
            })
          )}
          {coverSent && (
            <p className="tm-hint">
              Offered just now. Nothing records the offer against the shift, so this will
              not show after a reload.
            </p>
          )}
        </Card>
        {shift.note && (
          <Card title="Note">
            <p className="tm-note">{shift.note}</p>
          </Card>
        )}
        <PerformanceCard memberId={member.id} memberName={name.text} />
      </div>
      <div className="tm-actions">
        <button type="button" className="tm-ctl" onClick={onEdit}>
          Edit shift
        </button>
        <PressAct
          className="tm-ctl tm-ctl--quiet"
          disabled={calloutPending}
          doneLabel="Reported"
          onAct={onCallout}
        >
          Report a call-out
        </PressAct>
        <PressAct
          className="tm-ctl tm-ctl--quiet"
          disabled={coverPending || candidates.length === 0}
          doneLabel="Offered"
          onAct={onCover}
        >
          {`Offer cover to ${candidates.length}`}
        </PressAct>
        <button type="button" className="tm-ctl tm-ctl--quiet" onClick={(e) => onMore(e.currentTarget)}>
          Copy or delete
        </button>
      </div>
      {calloutFailed && (
        <p className="tm-alert" role="alert">
          The call-out was not reported. {calloutFailed}
        </p>
      )}
      {coverFailed && (
        <p className="tm-alert" role="alert">
          The cover offer did not send. Nobody was asked.
        </p>
      )}
    </div>
  );
}
