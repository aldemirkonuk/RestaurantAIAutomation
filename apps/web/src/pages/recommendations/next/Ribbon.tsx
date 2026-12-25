/**
 * The ribbon — the day strip above the docket, as a SELECTOR.
 *
 * The founder liked the day strip and asked for "a calendar strip that we can
 * select and see that is highly advanced and elegant looking". The decision
 * (2026-09-03) was to keep sketch 094b's docket as the spine and put 094a's
 * strip above it as a ribbon rather than the axis: selecting a day narrows the
 * docket to the entries that touch it, and selecting nothing leaves the whole
 * book standing. The docket never disappears behind the calendar.
 *
 * THE STRIP ITSELF IS NO LONGER THIS FILE'S. Since 2026-09-04 the drawing, the
 * keyboard map, the hatch rule and the month window live in the house
 * component `components/mudavym/DayStrip.tsx`, shared with `/notifications`
 * (whose own `DayRail.tsx` was deleted for it). What is left here is what is
 * genuinely this page's: which marks a day carries, what the strip may claim
 * about records, and the day-exclusion control.
 *
 * THE WINDOW IS A CALENDAR MONTH (founder, 2026-09-04), replacing 21-behind
 * and 7-ahead. The future half of the current month is drawn EMPTY, never
 * hatched — a day that has not happened is neither a record nor an absence,
 * and the cell's title says exactly that.
 *
 * Three marks, and one absence:
 *   a solid bar     entries whose first impression landed on that day
 *   an outlined bar something that falls due on it (a goal deadline, a wake)
 *   a hatch         NO RECORD AT ALL — never a bar of zero
 *   a strike        the day is out of the analysis, by the manager's own hand
 *
 * The day-exclusion control lives here rather than in a side list, because on
 * a strip the day IS the object: you rule out the Tuesday you were shut by
 * striking the Tuesday. The write is the one that already existed
 * (`POST /analytics/exclusions/:rid`), and it still asks for a reason before
 * it acts — a standing instruction about the house's own averages is not a
 * thing to store from a single click.
 *
 * Striking a day and counting it again are an owner's or a manager's (OPS-04,
 * 2026-10-07): a struck day leaves every baseline the insight generator builds. The
 * gateway refuses anyone else, so for them the strip draws the strike and its
 * reason read-only and offers neither control (`canRuleOut`).
 */

import { useEffect, useState, type CSSProperties } from 'react';
import { DayStrip, type DayStripDay } from '@/components/mudavym';
import { RcAct } from './RcAct';
import { Why } from '@/components/mudavym/Why';
import { EM } from './rec-format';
import type { HouseCurrency } from '@/services/api/settings';
import {
  barHeight,
  fmtLongDay,
  recordWords,
  sayTill,
  type DayCell,
  type PosVM,
} from './rec-days';

/** Why a day is ruled out. Descriptor labels — nothing here describes a tenant. */
const EXCLUSION_REASONS: Array<{ id: string; label: string }> = [
  { id: 'closed', label: 'Closed' },
  { id: 'private_event', label: 'Private event' },
  { id: 'pos_outage', label: 'Till was down' },
  { id: 'other', label: 'Another reason' },
];

export interface RibbonProps {
  days: DayCell[];
  /** The calendar month on screen, `YYYY-MM`. Controlled by the page. */
  month: string;
  onMonth: (month: string) => void;
  /** Today, as the gateway's UTC business date — the key this page files by. */
  today: string;
  selected: string | null;
  onSelect: (date: string | null) => void;
  /** The POS window behind the record marks — undefined asked, null unreadable. */
  pos: PosVM;
  posProblem: string | null;
  /** The house's currency for the till figure: undefined = being read, null = unreadable. */
  houseCurrency?: HouseCurrency | null;
  /** undefined = the exclusion store has not been read yet. */
  exclusionsReadable: boolean | undefined;
  exclusionsProblem: string | null;
  onExclude: (date: string, reason: string) => Promise<boolean | void> | void;
  onInclude: (date: string) => Promise<boolean | void> | void;
  /**
   * Whether this person may strike a day or count one again (owners and
   * managers). False draws the strike read-only, with neither control.
   */
  canRuleOut: boolean;
  /** Standing entries with no first-fired date — said, never hidden. */
  undated: number;
  /** How many entries the current selection leaves standing. */
  matching: number;
}

/** The column of a month's 1st in a week that starts on Monday, 1 to 7. */
const firstColumn = (month: string) => ((new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

export default function Ribbon(props: RibbonProps) {
  const { days, selected, onSelect } = props;
  const [askExclude, setAskExclude] = useState(false);
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    setAskExclude(false);
    setReason(null);
  }, [selected]);

  const cell = selected ? (days.find((d) => d.date === selected) ?? null) : null;

  /**
   * What each day of the month carries, for the house strip.
   *
   * The strip owns the four states and the hatch; this owns the MARKS — a
   * solid bar per entry that first fired, an outlined one per thing falling
   * due. `records: 'future'` is never passed: the strip decides that from
   * `today`, so a page can never claim a day that has not happened held
   * nothing.
   */
  const strip: Record<string, DayStripDay> = {};
  for (const d of days) {
    const fired = d.fired.length;
    const due = d.due.length;
    strip[d.date] = {
      records: d.records === 'future' ? 'unknown' : d.records,
      struck: d.excluded,
      says: `${fired} first fired · ${due} falls due${
        d.excluded ? ` · ruled out (${d.excludedReason ?? 'no reason given'})` : ''
      }`,
      mark: (
        <>
          {fired > 0 && (
            <i className="rc-bar rc-bar-fired" style={{ height: `${barHeight(fired)}px` }} />
          )}
          {due > 0 && (
            <i className="rc-bar rc-bar-due" style={{ height: `${barHeight(due)}px` }} />
          )}
        </>
      ),
    };
  }

  /** No day can be marked: said in the open, not behind the explanation. */
  const recordsUnread = !props.pos || (!props.pos.withheld && !props.pos.connected);
  /** What the strip is allowed to claim about records at all. */
  const recordsNote =
    props.pos === undefined
      ? 'Reading which days carry records…'
      : props.pos === null
        ? `The till window could not be read (${props.posProblem ?? 'no reason given'}), so no day below is marked as having no records. An unreadable window is not an empty one.`
        : props.pos.withheld
          ? 'Which days carry records is kept to the owner and managers.'
          : !props.pos.connected
          ? 'No till is connected to this house, so nothing here knows which days carry records. No day is hatched — an absence of a POS is not an absence of trade.'
          : Object.keys(props.pos.byDay).length === 0
            ? `Not one day in this window carries a record. Either the house was shut throughout or the till read failed inside the gateway ${EM} the endpoint does not distinguish the two, so neither is claimed here.`
            : 'A hatched day carries no record at all. It is never drawn as a bar of zero — a closure read as a measurement is the fault this page exists to refuse.';

  return (
    <section
      className="rc-ribbon"
      aria-label="Days"
      style={{ '--rc-first-day': firstColumn(props.month) } as CSSProperties}
    >
      <DayStrip
        month={props.month}
        onMonth={props.onMonth}
        today={props.today}
        days={strip}
        selected={selected}
        onSelect={onSelect}
        label="Select a day to narrow the list"
        aside={
          selected ? (
            <button type="button" className="rc-quiet" onClick={() => onSelect(null)}>
              Show the whole list
            </button>
          ) : null
        }
      >
        <div className="rc-legend" aria-hidden="true">
          <i><span className="rc-sw rc-sw-fired" />first fired</i>
          <i><span className="rc-sw rc-sw-due" />falls due</i>
          <i><span className="rc-sw rc-sw-none" />no records — not a zero</i>
          <i><span className="rc-sw rc-sw-out" />out of the analysis</i>
          <i><span className="rc-sw rc-sw-today" />today</i>
          <i><span className="rc-sw rc-sw-future" />not happened yet</i>
        </div>

      {recordsUnread && (
        <p className="rc-why" data-testid="rc-records-note">
          {recordsNote}
        </p>
      )}

      <Why label="What this calendar can and cannot show">
        {!recordsUnread && (
        <p className="rc-why" data-testid="rc-records-note">
          {recordsNote}
        </p>
        )}
      <p className="rc-why" data-testid="rc-ribbon-limits">
        What this strip cannot draw: first-fired dates are recorded for at most forty rule
        keys and are absent for any rule with no impression row, so an entry without one sits
        on no day rather than on today; and no vendor cutoff exists anywhere in the product,
        so “falls due” is only ever a goal’s deadline or a snoozed entry waking. A day still
        ahead is drawn empty rather than hatched: it has not happened, which is neither a
        record nor an absence.
      </p>

      {props.undated > 0 && (
        <p className="rc-why" data-testid="rc-undated">
          {props.undated} standing {props.undated === 1 ? 'entry has' : 'entries have'} no
          first-fired date, so {props.undated === 1 ? 'it is' : 'they are'} on no day of this
          strip. Impressions are recorded for at most forty rule keys, and a rule with no
          impression row has none {EM} it is withheld from a day rather than drawn on today.
        </p>
      )}
      </Why>

      {cell && (
        <div className="rc-dayhead" data-testid="rc-dayhead">
          <h2>{fmtLongDay(cell.date)}</h2>
          <p className="rc-micro">
            {cell.fired.length} first fired · {cell.due.length} falls due ·{' '}
            {cell.records === 'yes' && cell.revenue !== null
              ? sayTill(cell.revenue, props.houseCurrency)
              : recordWords(cell)}
          </p>
          <p className="rc-why">
            The list is narrowed to the {props.matching}{' '}
            {props.matching === 1 ? 'entry' : 'entries'} that touch this day — first fired on
            it, waking on it, or watched by a goal that falls due on it. Money through the
            till is not money at stake; the feed carries no figure for the second.
          </p>

          {cell.excluded ? (
            <div className="rc-row">
              <span className="rc-said">
                Out of the analysis — “{cell.excludedReason ?? 'no reason given'}”. Its numbers
                count toward no average, here or anywhere else.
              </span>
              {props.canRuleOut ? (
                <button
                  type="button"
                  className="rc-quiet"
                  onClick={() => props.onInclude(cell.date)}
                >
                  Count it again
                </button>
              ) : (
                <span className="rc-why" data-testid="rc-ruleout-withheld">
                  Only an owner or manager can count it again.
                </span>
              )}
            </div>
          ) : props.exclusionsReadable === false ? (
            <p className="rc-said" role="status">
              The excluded-day store could not be read (
              {props.exclusionsProblem ?? 'no reason given'}), so this day cannot be ruled out
              from here. Every average below may still be counting days you meant to exclude.
            </p>
          ) : cell.isFuture ? (
            <p className="rc-said">
              A day that has not happened cannot be ruled out of an analysis of days that have.
            </p>
          ) : !props.canRuleOut ? (
            <p className="rc-why" data-testid="rc-ruleout-withheld">
              Ruling a day out of the analysis is for an owner or manager {EM} it changes the
              usual days every recommendation is measured against.
            </p>
          ) : !askExclude ? (
            <div className="rc-row">
              <button
                type="button"
                className="rc-quiet"
                disabled={props.exclusionsReadable === undefined}
                onClick={() => setAskExclude(true)}
              >
                Rule this day out of the analysis
              </button>
              <span className="rc-said">
                A closure or an outage should not drag an average down.
              </span>
            </div>
          ) : (
            <div className="rc-menu rc-sheet" role="group" aria-label="Rule this day out">
              <span className="rc-micro">Why is this day not a normal day?</span>
              <div className="rc-row">
                {EXCLUSION_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="rc-quiet"
                    aria-pressed={reason === r.id}
                    onClick={() => setReason(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <p className="rc-said rc-sheet-promise">
                After this, {fmtLongDay(cell.date)} stops counting toward every baseline — on
                this page and everywhere else the analysis reads. Undo it from this strip.
              </p>
              <div className="rc-row">
                <RcAct
                  className="rc-act"
                  busyLabel="Ruling it out"
                  failedLabel="Still counted"
                  disabled={!reason}
                  run={async () => {
                    if (!reason) return;
                    const landed = await props.onExclude(cell.date, reason);
                    if (landed !== false) setAskExclude(false);
                    return landed;
                  }}
                >
                  Rule it out
                </RcAct>
                <button type="button" className="rc-quiet" onClick={() => setAskExclude(false)}>
                  Keep counting it
                </button>
                {!reason && (
                  <span className="rc-said">Pick a reason first {EM} it is stored with the day.</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      </DayStrip>
    </section>
  );
}
