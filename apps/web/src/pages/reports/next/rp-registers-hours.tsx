/**
 * "When the till rings" (reports-r114-g1): the till's takings by weekday and
 * hour, as the mean trading day of each weekday. The arithmetic is
 * `rp-hours.ts`; the grid is the gateway's (`hourGrid`, `tradingDays` on the
 * till window).
 *
 * ONE READ. Its path is the till's own URL for the window shown
 * (`?days=N`): the till's path when compare is off, the till's `shownPath`
 * when it is on. `readRaw` keys a payload by URL, so the till and this
 * cutting on one sheet cost one GET (useReportsNextData.ts `readRaw`).
 *
 * Session's calls (r114): a separate cutting, not a till drawing, so the two
 * can be read together; OFF on new and stored sheets (not in
 * IDS_ADDED_IN_V3), so nobody's cards move; Takings is the drawn measure and
 * Checks rides every tip and the table, rather than a measure pill.
 */
import { ZONE_FIRST, zoneUnsetSay } from './rp-registers-trade';
import { EM, WEEKDAY_SHORT, countOf, figure, moneyIn, num, shortDay } from './rp-format';
import { analysis, arr, obj, str } from './rp-spec';
import type { CatSeries, Cell, MatrixSeries, TableSpec } from './rp-view';
import { WEEKDAY_LONG, hourLabel, hoursShape, type HourCell } from './rp-hours';

export interface HoursRead {
  posConnected: boolean;
  salesWithheld: boolean;
  zoneUnset: boolean;
  from: string;
  to: string;
  days: number;
  timezone: string | null;
  /** Null from a gateway that does not send the till by hour. */
  hourGrid: HourCell[] | null;
  tradingDays: number[] | null;
}

/** The day before a house date, by the calendar. */
const dayBefore = (d: string): string => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
};

const one = (v: number): string => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

export const OVERNIGHT_NOTE =
  'A check paid after midnight sits on the next day’s row, at its hour, as the till files it.';

export const hours = analysis<HoursRead>({
  title: 'When the till rings',
  register: 'till register by hour',
  answers: 'Which hours of which weekdays take the money, on a usual day',
  window: (ctx) => `the last ${ctx.days} days of POS checks by hour, today left out`,
  // The till's own URL for the window it shows, so one GET serves both (see the header).
  path: (rid, ctx) => `/analytics/pos-revenue/${rid}?days=${ctx.days}`,
  followsWindow: true,
  readers: ['owner', 'manager'],
  graphs: ['heatmap', 'bars', 'table'],
  graphNote:
    'A heat map of weekday against hour, bars for the hours of a usual trading day, or the table. No line: hours are not a trend, and no single figure: the shape is the answer.',
  select: (raw) => {
    const d = obj(raw);
    const grid = Array.isArray(d.hourGrid)
      ? arr(d.hourGrid)
          .map((c) => ({
            weekday: num(c.weekday) ?? -1,
            hour: num(c.hour) ?? -1,
            revenue: num(c.revenue) ?? 0,
            checks: num(c.checks) ?? 0,
            pricedChecks: num(c.pricedChecks) ?? 0,
          }))
          .filter((c) => c.weekday >= 0 && c.weekday <= 6 && c.hour >= 0 && c.hour <= 23)
      : null;
    const td = Array.isArray(d.tradingDays) && d.tradingDays.length === 7 ? (d.tradingDays as unknown[]).map((v) => num(v) ?? 0) : null;
    return {
      posConnected: d.posConnected === true,
      salesWithheld: d.salesWithheld === true,
      zoneUnset: d.zoneUnset === true,
      from: str(d.from),
      to: str(d.to),
      days: num(d.days) ?? 0,
      timezone: str(d.timezone) || null,
      hourGrid: grid,
      tradingDays: td,
    };
  },
  view: (w, ctx) => {
    const money = moneyIn(ctx.currency);
    if (w.salesWithheld)
      return {
        say: 'The till register is written for owners and managers. Nothing below is claimed.',
        withheld: true,
        figures: [],
        notes: [],
        basis: [],
      };
    if (!w.posConnected)
      return {
        say: 'No POS check has ever landed for this restaurant, so no hour of it can be read. That is an absent feed, not a quiet hour.',
        figures: [],
        notes: [],
        basis: [],
      };
    if (w.zoneUnset)
      return { say: zoneUnsetSay('no check can be filed on an hour of the house’s day yet'), glance: ZONE_FIRST, figures: [], notes: [], basis: [] };
    if (!w.hourGrid || !w.tradingDays)
      return { say: 'The till answered without its hours, so this map has nothing to draw yet.', figures: [], notes: [], basis: [] };
    const shape = hoursShape({ hourGrid: w.hourGrid, tradingDays: w.tradingDays });
    const lastWhole = w.to ? dayBefore(w.to) : '';
    if (shape.hours.length === 0)
      return {
        say:
          w.days <= 1
            ? 'One day is today, still trading, and the hours are read over whole days only. Pick 7 days or more.'
            : `No check fell in this window’s whole days (${w.from ? shortDay(w.from) : EM} to ${lastWhole ? shortDay(lastWhole) : EM}).`,
        glance: w.days <= 1 ? { label: 'Needs 7 days or more', value: EM } : { label: 'Checks on whole days', value: figure(0) },
        figures: [],
        notes: [],
        basis: [],
      };
    const tradingDays = w.tradingDays;
    const allDays = tradingDays.reduce((a, n) => a + n, 0);
    const per = (wd: number) => WEEKDAY_LONG[wd].toLowerCase();

    const notes: string[] = [];
    if (shape.idle.length > 0)
      notes.push(
        `${shape.idle.map((wd) => `${WEEKDAY_LONG[wd]}s`).join(', ')} ${shape.idle.length === 1 ? 'has' : 'have'} no trading day in this window, so ${shape.idle.length === 1 ? 'its row is' : 'their rows are'} empty, not zeros.`,
      );
    if (shape.unpriced > 0)
      notes.push(
        `${countOf(shape.unpriced, 'check', 'checks')} carried no total, so the takings of ${shape.unpriced === 1 ? 'its hour are' : 'their hours are'} not known; ${shape.unpriced === 1 ? 'it is' : 'they are'} still counted as checks.`,
      );
    notes.push(OVERNIGHT_NOTE);

    // Ranked by mean checks, which are always known; takings are only said when the hour is fully priced.
    const busiest = shape.byHour.reduce<{ hour: number; takings: number | null; checks: number } | null>(
      (b, h) => (h.checks > 0 && (b === null || h.checks > b.checks) ? h : b),
      null,
    );
    const figures = [
      { label: 'Busiest hour', value: busiest ? hourLabel(busiest.hour) : EM, note: 'The hour with the most checks on a usual day' },
      {
        label: 'Taken then, a usual day',
        value: money(busiest?.takings ?? null, 'table'),
        note: busiest && busiest.takings == null ? 'Not known: a check in that hour carried no total' : 'The mean takings of that hour',
      },
      { label: 'Trading days', value: figure(allDays) },
    ];
    const basis = [
      `Checks that were not voided, from ${w.from ? shortDay(w.from) : EM} to ${lastWhole ? shortDay(lastWhole) : EM}; today is still trading and is left out. Each check is filed by when it closed, else when it opened, on the house's clock${w.timezone ? ` in ${w.timezone}` : ''}.`,
      'Each cell is the mean of a trading day of its weekday (a date of that weekday that rang at least one check), never of calendar days.',
    ];

    const getMatrix = (): MatrixSeries => {
      const cells: Cell[] = [];
      for (const c of shape.cells) {
        const head = `${WEEKDAY_LONG[c.weekday]} ${hourLabel(c.hour)}`;
        const checks = `${one(c.checks)} checks a ${per(c.weekday)}, over ${countOf(tradingDays[c.weekday], 'trading day', 'trading days')}`;
        cells.push({
          row: WEEKDAY_SHORT[c.weekday],
          col: hourLabel(c.hour),
          value: c.takings,
          title: `${head}, ${checks}`,
          ...(c.takings == null ? { absent: `takings not known: ${countOf(c.unpriced, 'check', 'checks')} carried no total` } : {}),
        });
      }
      return {
        rows: [...WEEKDAY_SHORT],
        cols: shape.hours.map(hourLabel),
        cells,
        xLabel: 'hour',
        yLabel: 'weekday',
        unit: 'taken, a usual day',
        format: (v) => money(v, 'compact'),
      };
    };
    const getCats = (): CatSeries => ({
      data: shape.byHour.map((h) => ({
        label: hourLabel(h.hour).slice(0, 2),
        value: h.takings,
        full: `${hourLabel(h.hour)}, a usual trading day`,
        note: `${one(h.checks)} checks`,
      })),
      xLabel: 'hour',
      yLabel: 'taken',
      unit: 'taken, a usual day',
      format: (v) => money(v, 'compact'),
      measureLabel: 'Taken',
    });
    const getTable = (): TableSpec => ({
      cols: [
        { key: 'day', label: 'Weekday' },
        { key: 'hour', label: 'Hour' },
        { key: 'taken', label: 'Taken, a usual day', numeric: true },
        { key: 'checks', label: 'Checks, a usual day', numeric: true },
      ],
      rows: [...shape.cells]
        .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour)
        .map((c) => {
          const known = c.takings;
          return {
            key: `${c.weekday}|${c.hour}`,
            cells: [WEEKDAY_LONG[c.weekday], hourLabel(c.hour), known == null ? 'Not known' : money(known, 'table'), one(c.checks)],
            raw: [c.weekday, c.hour, known, c.checks],
          };
        }),
      whole: true,
    });
    return {
      get matrix() {
        return getMatrix();
      },
      get cats() {
        return getCats();
      },
      get table() {
        return getTable();
      },
      figures,
      notes,
      basis,
    };
  },
});
