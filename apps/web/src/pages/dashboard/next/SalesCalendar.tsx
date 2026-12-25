/**
 * SalesCalendar — the headline of the page (founder: "an important thing for
 * me"). A TradeZella-style month grid where each day carries its own result,
 * and clicking a day opens everything that happened on it (DayDetail, in a
 * Collapse).
 *
 * Honesty rules encoded here (ADR 0290):
 *  - Days are the HOUSE's days. "Today" and "future" come from the gateway's
 *    `today` (the house's clock), not the browser's; the browser date is a
 *    fallback only for a gateway older than ADR 0290.
 *  - With net sales shown (an owner or manager, a register connected), each
 *    cell headlines the day's NET sales — the checks' stated subtotals,
 *    voided left out (before tax and surcharge where the POS adapter sends
 *    it so; ADR 0290 §8) — and is shaded by them; the delivery mark
 *    stays. Otherwise the cell carries money paid to vendors, labelled so.
 *    The cell is the founder's F2, "Sales in the cell (Recommended)".
 *  - Count and say (netsales F1): a day where only some checks carried a
 *    subtotal says "from N of M checks" under its figure; a day whose checks
 *    carried none reads "not recorded", never $0. The month line sums the
 *    days the register counted and says "from N of M days" when that is
 *    short of the days begun (the founder, 2026-10-05).
 *  - A quiet day is a quiet blank ('·'), not "$0 of results"; an unknown day
 *    is the em dash; a FUTURE day carries no figure at all.
 *  - A house with no time zone gets em dashes and one line saying so, with
 *    the way to set it (DASH-G2) — never a UTC guess.
 *  - When the endpoint is unreachable the grid keeps its day numbers and the
 *    figures are skeletons/em dashes — never fabricated zeros.
 *
 * Motion: a month's days settle in once, in reading order. All of it collapses under prefers-reduced-motion via lib/mudavym.animate.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Collapse } from '@/components/mudavym/Collapse';
import { animate, settle } from '@/lib/mudavym';
import type { ActivityItem, AlertItem } from './useDashboardNextData';
import {
  NOT_RECORDED,
  fromChecks,
  fromDays,
  useDayOrders,
  useMonthLedger,
  type DayLedger,
  type MonthLedger,
  type MonthLedgerState,
} from './useDashboardNextData';
import { DASH, dateIn, figure, longDay, monthName } from './format';
import { moneyIn, type HouseMoney } from './useHouseMoney';
import DayDetail from './DayDetail';
import { TryAgain } from './TryAgain';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const MONTH_PARAM = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_PARAM = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * DASH-W29 (P7; ADR 0160, "the URL holds it"): the month on show and the day
 * opened live in the address — `?month=YYYY-MM` (absent for the house's
 * current month) and `?day=YYYY-MM-DD` — so a reload, a shared link or a
 * phone coming back to the tab lands on the same day. A day names its own
 * month; anything malformed is ignored rather than guessed at.
 *
 * DASH-W36: not exported — a component file that also exports a plain
 * function cannot be Fast Refreshed, so every save reloaded the page.
 */
function readCalendarParams(params: URLSearchParams): {
  month: { year: number; month: number } | null;
  day: string | null;
} {
  const d = params.get('day');
  const day = d && DAY_PARAM.test(d) ? d : null;
  if (day) return { month: { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }, day };
  const m = MONTH_PARAM.exec(params.get('month') ?? '');
  return { month: m ? { year: Number(m[1]), month: Number(m[2]) } : null, day: null };
}

export interface SalesCalendarProps {
  restaurantId: string | null;
  /** undefined = loading · null = unreachable · [] = genuinely nothing */
  alerts: AlertItem[] | null | undefined;
  /** undefined = loading · null = unreachable · [] = genuinely nothing */
  activity: ActivityItem[] | null | undefined;
  /** DASH-W20: the house's IANA zone; null until the stats answer. */
  zone?: string | null;
  /**
   * DASH-W22 (founder, 2026-10-01, "A: hide amounts for staff"): false for a
   * role that sees counts, not money. The squares then carry deliveries and
   * their shade measures deliveries; no dollar figure is drawn.
   */
  seesAmounts?: boolean;
  /** The house's money; without it amounts carry no sign. */
  money?: HouseMoney;
  /** Today's net sales, each time today's month answers; null when none may be said. */
  onToday?: (sales: TodaySales | null) => void;
}

const UNSIGNED = moneyIn(null);

const MONO_FIG = { fontWeight: 600, fontVariantNumeric: 'tabular-nums' } as const;

/*
 * A cell sizes what it holds by its OWN width, never the viewport's (ADR 0290
 * §9): with the rooms rail and the counter open a cell at a 1280 px window is
 * narrower than on a phone. The cell is a size container, its side padding
 * narrows with it, and its figure is sized in `cqi`, hundredths of its inner
 * width. Nothing goes under 11 px: a figure that would is not drawn at all
 * (`@container` in dashboard-next.css) and the square keeps its shade.
 */
export const CELL_SIDE = 'clamp(5px, 9%, 8px)';
const CELL_BOX = { containerType: 'inline-size', paddingLeft: CELL_SIDE, paddingRight: CELL_SIDE } as const;

/** The widest digit-and-letter advance of the text face at 600, in em. */
const FIG_ADVANCE_EM = 0.62;

/**
 * The cell headline's size: 12 px where it fits, else the size at which the
 * month's longest headline exactly fills the cell's inner width, never under
 * 11 px. One size for the whole month, so a figure's size never stands in for
 * its magnitude.
 */
export function cellFigureSize(longest: number): string {
  if (longest <= 1) return '12px';
  const cqi = Math.floor((100 / (FIG_ADVANCE_EM * longest)) * 100) / 100;
  return `max(11px, min(12px, ${cqi}cqi))`;
}

/** The cell's words ("from N of M checks", "not recorded", "N orders"). */
export const CELL_WORDS_SIZE = '11px';

/**
 * A size, carried as `--dn-cell-size` and read back as the font size: the
 * custom property keeps the `cqi` value inspectable where a CSS parser does
 * not know the unit (jsdom drops it from `font-size`).
 */
function cellSized(size: string): CSSProperties {
  return { ['--dn-cell-size' as string]: size, fontSize: 'var(--dn-cell-size)' };
}

const CELL_WORDS: CSSProperties = {
  ...cellSized(CELL_WORDS_SIZE),
  lineHeight: '14px',
  overflowWrap: 'anywhere',
};
const NOT_RECORDED_FIG: CSSProperties = {
  ...CELL_WORDS,
  fontWeight: 400,
  color: 'var(--ink-2)',
};

/**
 * What a cell says. `salesShown` picks the headline (F2, ADR 0290); a role
 * that sees no money (DASH-W22) gets no figure on a day with deliveries — its
 * count is in the cell's marks.
 */
function cellFigure(
  day: DayLedger | undefined,
  salesShown: boolean,
  zoneUnset: boolean,
  seesAmounts: boolean,
  money: HouseMoney,
): string {
  if (!day || zoneUnset) return DASH;
  if (salesShown) {
    if (day.checks == null) return DASH;
    if (day.checks === 0) return '·';
    return day.net_sales == null ? NOT_RECORDED : money.short(day.net_sales);
  }
  if (!seesAmounts) {
    if (day.order_count == null) return DASH;
    return day.order_count > 0 ? '' : '·';
  }
  if (day.procurement_spend == null) return DASH;
  return day.procurement_spend > 0 ? money.short(day.procurement_spend) : '·';
}

/** A day's net sales in words, for its label (count and say, netsales F1). */
function salesSaid(day: DayLedger, money: HouseMoney): string {
  if (day.checks == null) return 'net sales unknown';
  if (day.checks === 0) return 'no sales';
  if (day.net_sales == null) return `net sales ${NOT_RECORDED}`;
  const from = fromChecks(day.net_checks, day.checks);
  return `net sales ${money.full(day.net_sales)}${from ? ` ${from}` : ''}`;
}

/**
 * The month's net sales in words: the figure, then how much of the month it
 * covers. "not recorded" when the counted days' checks carried no subtotal.
 */
function monthSalesSaid(ledger: MonthLedger | null, money: HouseMoney): { figure: string; from: string[] } {
  if (!ledger) return { figure: DASH, from: [] };
  if (
    ledger.monthlyNetSales == null &&
    ledger.monthlyChecks != null &&
    ledger.monthlyChecks > 0 &&
    ledger.monthlyNetChecks === 0
  ) {
    return { figure: NOT_RECORDED, from: [] };
  }
  if (ledger.monthlyNetSales == null) return { figure: DASH, from: [] };
  const from = [
    fromDays(ledger.monthlyDaysCounted, ledger.monthlyDaysBegun),
    fromChecks(ledger.monthlyNetChecks, ledger.monthlyChecks),
  ].filter((x): x is string => x !== null);
  return { figure: money.full(ledger.monthlyNetSales), from };
}

/** Today's net sales: `amount` is the figure, null when it was not read; `words` stands in for a figure nobody recorded. */
export interface TodaySales {
  amount: number | null;
  words?: string;
  note: string | null;
}

/** Undefined while today's month is read, null when no sales may be said. */
function todaySalesSaid(month: MonthLedgerState, clockToday: string): TodaySales | null | undefined {
  if (month.state === 'loading') return undefined;
  if (month.state === 'unknown') return { amount: null, note: null };
  const l = month.ledger;
  const today = l.today ?? clockToday;
  // A ledger of another month says nothing about today, not even that it sold nothing.
  if (today.slice(0, 7) !== `${l.year}-${String(l.month).padStart(2, '0')}`) return undefined;
  const row = l.daily.find((d) => d.date === today);
  if (!row || l.zoneUnset || l.amounts === 'withheld' || l.sales !== 'shown') return null;
  if (row.checks == null) return { amount: null, note: null };
  if (row.checks > 0 && row.net_sales == null) return { amount: null, words: NOT_RECORDED, note: checksSaid(row) };
  return { amount: row.net_sales, note: checksSaid(row) };
}

function checksSaid(day: DayLedger): string | null {
  return (
    fromChecks(day.net_checks, day.checks) ??
    (day.checks ? `${day.checks} ${day.checks === 1 ? 'check' : 'checks'}` : null)
  );
}

/**
 * DASH-W35: the square is named in words — the day, then what it holds — and
 * says which day is today. The figures follow ADR 0290: sales when shown,
 * "unknown" for a figure the gateway could not file.
 */
function cellLabel(
  dateStr: string,
  day: DayLedger | undefined,
  o: { salesShown: boolean; zoneUnset: boolean; seesAmounts: boolean; isToday: boolean; money: HouseMoney },
): string {
  const head = `${longDay(dateStr)}${o.isToday ? ', today' : ''}`;
  if (!day) return head;
  const parts: string[] = [];
  if (o.zoneUnset) parts.push('figures unknown, the house time zone is not set');
  else {
    if (o.salesShown) parts.push(salesSaid(day, o.money));
    if (o.seesAmounts) {
      parts.push(
        day.procurement_spend == null
          ? 'paid to vendors unknown'
          : day.procurement_spend > 0
            ? `${o.money.full(day.procurement_spend)} paid to vendors`
            : 'no deliveries',
      );
    } else {
      parts.push(
        day.order_count == null
          ? 'deliveries unknown'
          : day.order_count > 0
            ? `${day.order_count} ${day.order_count === 1 ? 'delivery' : 'deliveries'}`
            : 'no deliveries',
      );
    }
  }
  parts.push(day.events.length === 0 ? 'nothing on the calendar' : `${day.events.length} on the calendar`);
  return `${head}: ${parts.join(', ')}`;
}

export function SalesCalendar({ restaurantId, alerts, activity, zone = null, seesAmounts: mayShow = true, money = UNSIGNED, onToday }: SalesCalendarProps) {
  const now = new Date();
  // DASH-W20: the clock's today is the house's (the stats' zone) — it picks the
  // month the address leaves out. ADR 0290: once the month answers, its own
  // `today` (null when the house has no zone) decides past, future and the mark.
  const clockToday = dateIn(now, zone);
  // The house's today as a month last said it: a string, null (no zone), or
  // undefined (not said yet / an older gateway). Kept across months, so the
  // grid opens on the house's month even when the browser's has turned.
  const [saidToday, setSaidToday] = useState<string | null | undefined>(undefined);
  const openOn = saidToday ?? clockToday;
  const [todayYear, todayMonth] = openOn.split('-').map(Number);
  const [params, setParams] = useSearchParams();
  const fromUrl = readCalendarParams(params);
  // With no month in the address the grid follows the house's today, so a
  // zone that lands a beat after the first paint still opens the right month.
  const cursor = fromUrl.month ?? { year: todayYear, month: todayMonth };
  const selected = fromUrl.day;
  // Replace, not push: paging months or opening days does not stack history.
  const show = (month: { year: number; month: number } | null, day: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (day || !month || (month.year === todayYear && month.month === todayMonth)) next.delete('month');
        else next.set('month', `${month.year}-${String(month.month).padStart(2, '0')}`);
        if (day) next.set('day', day);
        else next.delete('day');
        return next;
      },
      { replace: true },
    );
  const { month, refetch: refetchMonth } = useMonthLedger(restaurantId, cursor.year, cursor.month);
  const ledger = month.state === 'ready' ? month.ledger : null;
  // With another month on show, today's own is still read, so the Today card
  // is neither missing on a linked day nor left stale by a live refresh.
  const onTodaysMonth = cursor.year === todayYear && cursor.month === todayMonth;
  const { month: apart } = useMonthLedger(onTodaysMonth || !onToday ? null : restaurantId, todayYear, todayMonth);
  const todaysMonth = onTodaysMonth ? month : apart;
  useEffect(() => {
    if (ledger && ledger.today !== undefined) setSaidToday(ledger.today);
  }, [ledger]);
  const houseToday = ledger && ledger.today !== undefined ? ledger.today : saidToday;
  const todayStr = houseToday ?? clockToday;
  // A future day has no deliveries to list; don't ask the ledger for them
  // (DASH-W13). Deliveries are matched in the zone the month is filed in.
  const dayOrders = useDayOrders(restaurantId, selected && selected <= todayStr ? selected : null, ledger?.timezone);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const monthKey = `${cursor.year}-${cursor.month}`;
  const [todayY, todayM] = todayStr.split('-').map(Number);
  const isCurrentMonth = cursor.year === todayY && cursor.month === todayM;

  const daily: DayLedger[] = useMemo(() => ledger?.daily ?? [], [ledger]);
  // A month the gateway sent without its money reads as counts even if the
  // caller's role was expected to see it: a withheld figure is never a $0.
  const seesAmounts = mayShow && ledger?.amounts !== 'withheld';
  // G5: a role the page has not read yet sees no sales either — the gateway
  // gates sales and amounts on the same roles (owner, manager).
  const salesShown = seesAmounts && ledger?.sales === 'shown';
  const zoneUnset = ledger?.zoneUnset === true;
  // undefined = still being read: what was said stands until this read answers.
  const sales = mayShow ? todaySalesSaid(todaysMonth, clockToday) : undefined;
  const saidKey = sales === undefined ? undefined : JSON.stringify(sales);
  useEffect(() => {
    if (saidKey !== undefined) onToday?.(JSON.parse(saidKey) as TodaySales | null);
  }, [saidKey, onToday]);
  const monthSales = monthSalesSaid(ledger, money);
  const headline = (d: DayLedger | undefined): number | null =>
    d ? (salesShown ? d.net_sales : seesAmounts ? d.procurement_spend : d.order_count) : null;
  const maxHead = useMemo(
    () =>
      Math.max(
        1,
        ...daily.map((d) => (salesShown ? d.net_sales : seesAmounts ? d.procurement_spend : d.order_count) ?? 0),
      ),
    [daily, salesShown, seesAmounts],
  );
  // The month's longest headline sets the one figure size every cell uses.
  const figSize = useMemo(
    () =>
      cellFigureSize(
        Math.max(
          0,
          ...daily.map((d) => {
            const f = cellFigure(d, salesShown, zoneUnset, seesAmounts, money);
            return f === NOT_RECORDED ? 0 : f.length;
          }),
        ),
      ),
    [daily, salesShown, zoneUnset, seesAmounts, money],
  );

  // Monday-first leading blanks.
  const firstWeekday = (new Date(cursor.year, cursor.month - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(cursor.year, cursor.month, 0).getDate();

  const selectedDay = selected ? daily.find((d) => d.date === selected) ?? null : null;
  // The day being put away stays drawn while its panel folds.
  const [leaving, setLeaving] = useState<DayLedger | null>(null);
  useEffect(() => {
    if (selectedDay) {
      setLeaving(selectedDay);
      return;
    }
    const t = setTimeout(() => setLeaving(null), 300);
    return () => clearTimeout(t);
  }, [selectedDay]);

  /* Staggered arrival — once per month load, on the real cells. */
  useEffect(() => {
    if (month.state !== 'ready' || !gridRef.current) return;
    const cells = gridRef.current.querySelectorAll<HTMLElement>('.dn-cell:not([data-blank="true"])');
    let delay = 0;
    let gap = 12;
    cells.forEach((cell) => {
      animate(
        cell,
        [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'none' },
        ],
        { easing: settle.easing, ms: 320 },
        { delay },
      );
      delay += gap;
      gap *= 0.94; // decaying interval — deliberate head, tail keeps up
    });
  }, [month.state, monthKey]);

  const nav = (delta: number) => {
    const d = new Date(cursor.year, cursor.month - 1 + delta, 1);
    show({ year: d.getFullYear(), month: d.getMonth() + 1 }, null);
  };

  const pick = (date: string) => show(cursor, selected === date ? null : date);

  return (
    <section
      className="dn-card"
      aria-label={salesShown ? 'Sales calendar — net sales per day' : seesAmounts ? 'Month calendar — paid to vendors per day' : 'Month calendar — deliveries per day'}
    >
      <div className="dn-cardhead">
        <h2 className="dn-h2">
          {monthName(cursor.month)} <span className="font-normal text-inkm-4">{cursor.year}</span>
        </h2>
        <div className="flex items-center gap-2">
          {!isCurrentMonth && (
            <button type="button" onClick={() => show(null, null)} className="dn-btn">
              Today
            </button>
          )}
          <button type="button" onClick={() => nav(-1)} aria-label="Previous month" className="dn-icon">
            ‹
          </button>
          <button type="button" onClick={() => nav(1)} aria-label="Next month" className="dn-icon">
            ›
          </button>
        </div>
      </div>
      <p className="dn-note" data-testid="dn-month-totals">
        {salesShown && (
          <>
            net sales{' '}
            <span className="text-inkm-1" style={monthSales.figure === NOT_RECORDED ? undefined : MONO_FIG}>
              {monthSales.figure}
            </span>
            {monthSales.from.map((f) => (
              <span key={f} data-testid="dn-month-from">
                {' · '}
                {f}
              </span>
            ))}
            {' · '}
          </>
        )}
        {seesAmounts && (
          <>
            paid to vendors{' '}
            <span className="text-inkm-1" style={MONO_FIG}>
              {money.full(ledger?.monthlySpend)}
            </span>
            {' · '}
          </>
        )}
        <span className="text-inkm-1" style={MONO_FIG}>
          {figure(ledger?.monthlyBottles)}
        </span>{' '}
        {month.state === 'ready' && month.ledger.monthlyBottles === 1 ? 'bottle' : 'bottles'} in
      </p>

      {zoneUnset && (
        <p className="dn-note mt-2" data-testid="dn-zone-unset">
          {DASH} This house’s time zone isn’t set, so no day’s figures can be filed yet.{' '}
          <Link
            to="/settings?tab=time-zone"
            className="text-inkm-1 underline underline-offset-2"
          >
            Set the time zone
          </Link>
        </p>
      )}

      {/* weekday header */}
      <div className="dn-cal-grid mt-4" aria-hidden>
        {WEEKDAYS.map((w) => (
          <p key={w} className="dn-weekday">
            {w}
          </p>
        ))}
      </div>

      {/* the grid */}
      <div ref={gridRef} className="dn-cal-grid mt-2">
        {Array.from({ length: firstWeekday }, (_, i) => (
          <div key={`b${i}`} className="dn-cell" data-blank="true" aria-hidden />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const dayNum = i + 1;
          const dateStr = `${cursor.year}-${String(cursor.month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          const day = daily.find((d) => d.date === dateStr);
          const isFuture = dateStr > todayStr;
          // No today mark when the house has no zone (ADR 0290).
          const isToday = houseToday !== null && dateStr === todayStr;
          const head = zoneUnset ? null : headline(day);
          const heat = head != null && head > 0 ? 0.05 + 0.17 * (head / maxHead) : 0;
          const fig = cellFigure(day, salesShown, zoneUnset, seesAmounts, money);
          // Count and say: a figure short of its day's checks says so here.
          const from = salesShown && !zoneUnset && day ? fromChecks(day.net_checks, day.checks) : null;
          return (
            <button
              key={dateStr}
              type="button"
              className="dn-cell dn-ink"
              data-date={dateStr}
              data-selected={selected === dateStr}
              data-today={isToday}
              data-past={dateStr < todayStr}
              data-future={isFuture}
              disabled={isFuture && !(day && day.events.length > 0)}
              onClick={() => pick(dateStr)}
              // DASH-W35: the square is named in words — the day, then what it
              // holds — and says which day is open and which is today.
              aria-pressed={selected === dateStr}
              aria-current={isToday ? 'date' : undefined}
              aria-label={cellLabel(dateStr, day, { salesShown, zoneUnset, seesAmounts, isToday, money })}
              // color-mix keeps the heat on the seal TOKEN, so both grounds
              // (İznik on paper, lifted teal on charcoal) resolve correctly;
              // browsers without color-mix quietly keep the paper-1 ground.
              style={
                heat > 0
                  ? { ...CELL_BOX, backgroundColor: `color-mix(in srgb, var(--seal) ${Math.round(heat * 100)}%, transparent)` }
                  : CELL_BOX
              }
            >
              <span className="dn-cell-num">{dayNum}</span>
              <span className="dn-cell-marks" style={{ flexWrap: 'wrap' }}>
                {day && day.events.length > 0 && <span className="dn-dot" aria-hidden />}
                {day && day.order_count != null && day.order_count > 0 && (
                  <span className="dn-cell-orders text-inkm-4" style={{ ...CELL_WORDS, fontVariantNumeric: 'tabular-nums' }}>
                    {day.order_count} {day.order_count === 1 ? 'order' : 'orders'}
                  </span>
                )}
              </span>
              {(month.state === 'loading' || (money.read === 'reading' && fig === '…')) && !isFuture ? (
                <span className="dn-skel h-3 w-8" aria-hidden />
              ) : (
                <span
                  className="dn-cell-fig"
                  data-wide={!isFuture && fig.length > 2}
                  // "not recorded" is words, not a figure: the text face, the
                  // cell's word size, free to wrap inside a narrow cell.
                  style={!isFuture && fig === NOT_RECORDED ? NOT_RECORDED_FIG : cellSized(figSize)}
                >
                  {isFuture ? '' : fig}
                </span>
              )}
              {!isFuture && fig === NOT_RECORDED && (
                <span className="dn-cell-narrow" aria-hidden>
                  {DASH}
                </span>
              )}
              {!isFuture && month.state !== 'loading' && from && (
                <span className="dn-cell-from text-inkm-4" style={CELL_WORDS} aria-hidden>
                  {from}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {month.state === 'unknown' && (
        <p className="dn-note mt-2">
          {DASH} This month’s ledger couldn’t be reached. The days keep their places.
          <TryAgain onRetry={refetchMonth} />
        </p>
      )}

      <Collapse open={!!selectedDay}>
        <DayDetail
          money={money}
          day={selectedDay ?? leaving}
          daily={daily}
          zone={ledger?.timezone}
          sales={seesAmounts ? ledger?.sales : undefined}
          today={todayStr}
          dayOrders={dayOrders}
          seesAmounts={seesAmounts}
          alerts={alerts}
          activity={activity}
          onScrub={(d) => show(cursor, d)}
          onClose={() => {
            const closing = selected;
            show(cursor, null);
            // DASH-W34: hand focus back to the square that opened the panel,
            // so a keyboard isn't sent back to the top of the page.
            if (closing) gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${closing}"]`)?.focus();
          }}
        />
      </Collapse>
    </section>
  );
}

export default SalesCalendar;
