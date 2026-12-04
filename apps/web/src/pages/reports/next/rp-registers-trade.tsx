/**
 * The trade registers — what came in, what went out, and what is coming.
 *
 * Five of the eleven catalogue entries (`rp-catalogue.tsx` assembles them all).
 * Each declares four things and nothing else: where its figures come from
 * (`path`), the window it speaks about, the drawings that are TRUE of its data
 * (`graphs`, with `graphNote` saying what is not offered and why), and how to
 * turn its payload into the one shape every cutting is drawn from (`view`).
 *
 * Every `basis` array below holds the SERVER's own sentences, verbatim. This
 * page never writes a basis of its own.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ReadingList from './ReadingList';
import {
  EM,
  MONO,
  WEEKDAY_SHORT,
  categoryLabel,
  countOf,
  figure,
  moneyIn,
  num,
  pct,
  shortDay,
  weekLabel,
  weekStart,
  weekdayIndex,
  withheldSentenceWords,
} from './rp-format';
import { analysis, arr, obj, str } from './rp-spec';
import type { Cat, CatSeries, Cell, MatrixSeries, Measure, TableSpec } from './rp-view';
import { halfWords, readStretch, stretchWords } from './rp-stretch';
import { bucketPrior, bucketTill, grainOf } from './rp-grain';
import { TRAIL_DAYS, startsLate, trailingAverage, trendTip } from './rp-till-trend';

/* ───────────────────────────────────────────────────── 1. the reading ──── */

export interface ReadingRow {
  ruleKey: string;
  sentence: string;
  category: string;
  score: number;
  entityLabel: string | null;
}

/**
 * The feed as this reader may read it: the sentences, and how many the gateway
 * kept back for the reader's role (`withheldForRole`, ADR 0348).
 */
export interface ReadingFeed {
  rows: ReadingRow[];
  withheld: number;
}

const reading = analysis<ReadingFeed>({
  title: 'The reading',
  register: 'insight register',
  answers: 'What the engine has noticed, in its own sentences',
  window: () => 'the stored insight feed, recomputed hourly',
  path: (rid) => `/analytics/insights/${rid}?limit=40`,
  graphs: ['table', 'bars'],
  graphNote:
    'Bars count the sentences in each category — nothing more. There is no line, area or heat map here because a sentence has no magnitude and no date to plot it against.',
  select: (raw) => ({
    withheld: Math.max(0, Math.trunc(num(obj(raw).withheldForRole) ?? 0)),
    rows: arr(obj(raw).insights)
      .map((row) => {
        const candidate = str(row.candidate_key ?? row.candidateKey);
        const entity = str(row.entity_key ?? row.entityKey);
        return {
          ruleKey: `insight:${candidate}${entity ? `:${entity}` : ''}`,
          sentence: str(row.sentence),
          category: str(row.category) || 'sales',
          score: num(row.score) ?? 0,
          entityLabel: (row.entity_label ?? row.entityLabel ?? null) as string | null,
        };
      })
      .filter((r) => r.sentence !== '')
      .sort((a, b) => b.score - a.score),
  }),
  view: ({ rows, withheld }) => {
    if (rows.length === 0)
      return {
        say:
          withheld > 0
            ? `This reader sees none of the engine's sentences. ${withheldSentenceWords(withheld)}`
            : 'The engine has produced no insight for this restaurant yet. It computes hourly and on demand — there is nothing to say, rather than nothing to show.',
        figures: [],
        notes: [],
        basis: [],
      };
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    return {
      node: <ReadingList rows={rows} />,
      cats: {
        data: Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([c, n]) => ({ label: categoryLabel(c), value: n, full: categoryLabel(c) })),
        xLabel: 'category',
        yLabel: 'sentences',
        unit: 'sentences',
        format: (v) => figure(v),
      },
      figures: [
        { label: 'Sentences read', value: figure(rows.length) },
        { label: 'Categories with something to say', value: figure(counts.size) },
      ],
      notes: [
        'Sentences are printed as the engine wrote them. This page never composes one.',
        ...(withheld > 0 ? [withheldSentenceWords(withheld)] : []),
      ],
      basis: [
        `${countOf(rows.length, 'sentence', 'sentences')} read from the stored insight feed; every number in them was computed by the engine from this restaurant's own rows.`,
      ],
    };
  },
});

/* ────────────────────────────────────────────────────── 2. the till ────── */

export interface TillWindow {
  posConnected: boolean;
  /** True when the gateway kept the takings from this reader (staff): a withheld read is not an empty one (ADR 0020). */
  salesWithheld?: boolean;
  /** null — never 0 — when no POS has ever landed a check. */
  revenue: number | null;
  checkCount: number | null;
  /**
   * Of `checkCount`, the checks that carried a total: the takings are the sum
   * of these alone, so the average divides by them. null/undefined from a
   * gateway that does not say, and then every check is taken as priced.
   */
  pricedCheckCount?: number | null;
  from: string;
  to: string;
  days: number;
  /** The house's zone the days were filed in (ADR 0296); null from an older gateway or a house with none. */
  timezone: string | null;
  /** True when the house has no time zone: no day can be filed, so nothing is stated. */
  zoneUnset: boolean;
  /**
   * Sparse; a `null` revenue is a day the server could not state. `checks` is
   * that day's count of checks; `null` from a gateway that does not send it,
   * and then the till offers no bars and a line.
   */
  dailySeries: Array<{ date: string; revenue: number | null; checks: number | null }>;
  /**
   * Only when comparing: the check count of the N-day read the card shows (the split series
   * carries no per-day checks). Undefined: not read (compare off); null: that read failed.
   */
  shownChecks?: number | null;
  /** Only when comparing: `pricedCheckCount` of that same N-day read. */
  shownPriced?: number | null;
  /** Only when comparing: the same-length window just before, cut from the same read (see `splitTill`). Null otherwise. */
  prior: {
    from: string;
    to: string;
    revenue: number | null;
    dailySeries: Array<{ date: string; revenue: number | null }>;
    /** Checks of the prior half with no total (the doubled read less the shown read); null when the shown read is missing. */
    unpriced?: number | null;
  } | null;
}

/**
 * The measures the till offers beside its takings for bars and a line
 * (founder /goal 2026-11-07: "bar graph and their combinations").
 *
 * Checks and Average check only when every day the gateway sent carries its
 * count: a count missing on some days would draw those days as having none.
 *
 * "Average a trading day, last 7" (r109 g2) whenever the window is longer than
 * its trail, counted or not: it needs only the takings. It is read from `read`,
 * the whole read before any compare split, so with compare on the first shown
 * days take their trail from the doubled read's earlier days (`rp-till-trend`).
 * Its unit is the takings' own, so it shares their axis (rp-combo rule 1).
 * A withheld read offers nothing. `undefined` when nothing is offered, and the
 * drawing says it cannot be drawn that way.
 */
export function tillMeasures(
  w: TillWindow,
  shown: string[],
  money: ReturnType<typeof moneyIn>,
  read?: TillWindow,
  days?: number,
): Measure[] | undefined {
  if (w.salesWithheld || w.dailySeries.length === 0) return undefined;
  const out: Measure[] = [];
  if (w.dailySeries.every((d) => d.checks != null)) {
    const taken = new Map(w.dailySeries.map((d) => [d.date, d.revenue]));
    const checks = new Map(w.dailySeries.map((d) => [d.date, d.checks as number]));
    out.push(
      {
        key: 'checks',
        label: 'Checks',
        unit: 'checks',
        format: (v) => figure(v),
        values: shown.map((date) => checks.get(date) ?? null),
      },
      {
        key: 'avg',
        label: 'Average check',
        unit: 'a check',
        format: (v) => money(v, 'compact'),
        values: shown.map((date) => {
          const r = taken.get(date);
          const c = checks.get(date);
          return r != null && c != null && c > 0 ? r / c : null;
        }),
      },
    );
  }
  if (read && !read.salesWithheld && days != null && days > TRAIL_DAYS) {
    const points = trailingAverage(read.dailySeries, shown, read.from);
    out.push({
      key: 'trail7',
      label: 'Average a trading day, last 7',
      unit: 'taken',
      format: (v) => money(v, 'compact'),
      values: points.map((p) => p.value),
      tips: points.map(trendTip),
      ...(startsLate(points)
        ? {
            note: `The 7-day average starts on the ${TRAIL_DAYS}th day: the ${TRAIL_DAYS - 1} days before it have no 7 days behind them in this read.`,
          }
        : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Week columns spanning [from, to] — so a week with no takings is a BLANK
 *  column rather than a week that quietly does not exist. */
function weekColumns(from: string, to: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
  const cols: string[] = [];
  let cursor = weekStart(from);
  const last = weekStart(to);
  for (let guard = 0; guard < 60; guard++) {
    cols.push(cursor);
    if (cursor >= last) break;
    const d = new Date(`${cursor}T00:00:00`);
    d.setDate(d.getDate() + 7);
    cursor = weekStart(`${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`);
  }
  return cols;
}

/** Every YYYY-MM-DD from `from` to `to`, both inclusive; [] when either is unusable. */
export function daysBetween(from: string, to: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return [];
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00`);
  for (let guard = 0; guard < 400; guard++) {
    const day = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
    out.push(day);
    if (day >= to) break;
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** The longest window the gateway answers (`days` 1-365): the compare reads twice the window, so it fits only up to this. */
const READ_MAX_DAYS = 365;

/** True when a window of `days` can be laid beside the same-length one before it in one read (2N within the gateway's cap). */
export function compareOffered(days: number): boolean {
  return days > 0 && days * 2 <= READ_MAX_DAYS;
}

const sumKnown = (rows: Array<number | null>): number | null => {
  if (rows.length === 0) return 0;
  const known = rows.filter((v): v is number => v != null);
  return known.length === 0 ? null : known.reduce((a, v) => a + v, 0);
};

/**
 * One read of 2N house days, split at the house-clock day boundary into the
 * window (the last N days) and the prior (the N before it). The split is by the
 * dates the gateway filed (ADR 0296), never by timestamps. Totals are summed
 * from the days kept, so a day the server could not state stays out of the
 * sum and out of the line (a gap, never 0); a withheld read (revenue null, no
 * series) gives no prior and no figure. Web only: the gateway's `?compare`
 * parameter is not used (DD-r104-22).
 */
export function splitTill(w: TillWindow, days: number): TillWindow {
  const span = daysBetween(w.from, w.to);
  if (!compareOffered(days) || span.length < days || w.revenue == null)
    return { ...w, prior: null };
  const mine = new Set(span.slice(-days));
  const before = span.slice(0, span.length - days).slice(-days);
  const theirs = new Set(before);
  const win = w.dailySeries.filter((d) => mine.has(d.date));
  const was = w.dailySeries.filter((d) => theirs.has(d.date));
  const from = span[span.length - days];
  // The prior half is the doubled read less the N-day read the card shows, so
  // its unpriced checks are known whenever both reads are (r112 reports).
  const wholeUnpriced =
    w.checkCount != null ? w.checkCount - (w.pricedCheckCount ?? w.checkCount) : null;
  const shownUnpriced =
    w.shownChecks != null ? w.shownChecks - (w.shownPriced ?? w.shownChecks) : null;
  const priorUnpriced =
    wholeUnpriced != null && shownUnpriced != null ? wholeUnpriced - shownUnpriced : null;
  return {
    ...w,
    from,
    days,
    dailySeries: win,
    revenue: sumKnown(win.map((d) => d.revenue)),
    checkCount:
      w.shownChecks !== undefined
        ? w.shownChecks
        : win.length > 0 && win.every((d) => d.checks != null) ? win.reduce((a, d) => a + (d.checks ?? 0), 0) : win.length === 0 ? 0 : null,
    pricedCheckCount: w.shownChecks !== undefined ? (w.shownPriced ?? null) : null,
    prior:
      before.length === days
        ? {
            from: before[0],
            to: before[before.length - 1],
            revenue: sumKnown(was.map((d) => d.revenue)),
            dailySeries: was.map((d) => ({ date: d.date, revenue: d.revenue })),
            unpriced: priorUnpriced,
          }
        : null,
  };
}

/**
 * The prior window laid beside the shown one, day for day: slot i of the
 * prior is the day `days` before slot i of the window. A day the till rang
 * nothing on is null (a gap), never 0; a prior that does not line up with the
 * window slot for slot is not drawn at all.
 */
export function priorSlots(w: TillWindow, shown: string[]): Array<number | null> | null {
  if (!w.prior) return null;
  const span = daysBetween(w.prior.from, w.prior.to);
  if (span.length === 0 || span.length !== shown.length) return null;
  const byDate = new Map(w.prior.dailySeries.map((d) => [d.date, d.revenue]));
  return span.map((date) => byDate.get(date) ?? null);
}

/** True when the till's card is drawing the compare answer ("Against the prior window") for this read. */
export function tillAnswersCompare(data: unknown, ctx: { days: number; compare?: boolean }): boolean {
  if (!ctx.compare || data === undefined || data === null) return false;
  return till.view(data as TillWindow, ctx).figures.some((f) => f.label === 'Against the prior window');
}

const till = analysis<TillWindow>({
  title: 'Through the till',
  register: 'till register',
  answers: 'What guests actually paid, day by day',
  window: (ctx) => `the last ${ctx.days} days of POS checks`,
  // Comparing asks for twice the window and splits it here (DD-r104-22): no
  // gateway parameter, and a window that cannot be doubled offers no compare.
  path: (rid, ctx) =>
    `/analytics/pos-revenue/${rid}?days=${ctx.compare && compareOffered(ctx.days) ? ctx.days * 2 : ctx.days}`,
  graphs: ['area', 'line', 'bars', 'combo', 'heatmap', 'table', 'figure'],
  graphNote:
    'This is the one register with a date on every row, so it is the one that can be a heat map: weekday against week. Bars and a line put each day’s takings beside its checks or its average check, each on its own axis, or beside the average trading day of the 7 days to it, on the takings’ own axis. No scatter — a day’s checks and its takings move together by construction, so a scatter would only draw that.',
  // With compare on, the card's Checks and Average come from the N-day read it shows
  // when compare is off (same key, so cached), never from the doubled read's days.
  shownPath: (rid, ctx) =>
    ctx.compare && compareOffered(ctx.days) ? `/analytics/pos-revenue/${rid}?days=${ctx.days}` : null,
  withShown: (w, shown) => ({
    ...w,
    shownChecks: shown ? shown.checkCount : null,
    shownPriced: shown ? (shown.pricedCheckCount ?? null) : null,
  }),
  takesWindow: true,
  select: (raw) => {
    const d = obj(raw);
    return {
      posConnected: d.posConnected === true,
      salesWithheld: d.salesWithheld === true,
      revenue: num(d.revenue),
      checkCount: num(d.checkCount),
      pricedCheckCount: num(d.pricedCheckCount),
      from: str(d.from),
      to: str(d.to),
      days: num(d.days) ?? 0,
      timezone: str(d.timezone) || null,
      zoneUnset: d.zoneUnset === true,
      // A day the server sent with no figure stays unknown (null), never 0.
      dailySeries: arr(d.dailySeries).map((r) => ({
        date: str(r.date),
        revenue: num(r.revenue),
        checks: num(r.checks),
      })),
      prior: null,
    };
  },
  view: (read, ctx) => {
    const w = ctx.compare ? splitTill(read, ctx.days) : read;
    const money = moneyIn(ctx.currency);
    // Takings kept to the owner and managers: say so, and draw, count and
    // cite nothing, so a staff reader is never told the till rang nothing.
    // `?compare=prior` is ignored here, and the card offers no compare.
    if (w.salesWithheld)
      return {
        say: 'Takings are kept to the owner and managers.',
        withheld: true,
        figures: [],
        notes: [],
        basis: [],
      };
    if (!w.posConnected)
      return {
        say: (
          <>
            No POS check has ever landed for this restaurant, so there is no sales revenue to read.
            That is an absent feed, not a day of {money(0)} — nothing is drawn here.{' '}
            <Link to="/settings?tab=pos" className="rp-link rp-ink rp-focus rp-no-drag">
              Connect a till in Settings
            </Link>
          </>
        ),
        figures: [],
        notes: [],
        basis: [],
      };
    // A house with no time zone has no days to file a check on (ADR 0296), so
    // the till states no figure rather than UTC days dressed as the house's.
    if (w.zoneUnset)
      return {
        say: zoneUnsetSay('no sale can be filed on the house’s day yet'),
        figures: [],
        notes: [],
        basis: [],
      };
    // The takings are the sum of the checks that carried a total, so the
    // average divides by those, never by every check (an unpriced check is no
    // $0 sale). A gateway that does not say how many were priced is read as
    // all of them.
    const priced = w.pricedCheckCount ?? w.checkCount;
    const avg =
      w.revenue != null && priced != null && priced > 0 ? w.revenue / priced : null;
    const unpriced =
      w.checkCount != null && priced != null && priced < w.checkCount ? w.checkCount - priced : 0;
    const pricedNotes: ReactNode[] =
      unpriced > 0 && priced != null && w.checkCount != null
        ? [
            `Taken is over ${figure(priced)} of ${figure(w.checkCount)} checks: ${countOf(unpriced, 'check carried', 'checks carried')} no total, so the takings and the average check leave ${unpriced === 1 ? 'it' : 'them'} out.`,
          ]
        : [];
    // Checks rang and not one carried a total: the takings are not known, and
    // the card must not read that as a day the till rang nothing (r112 reports).
    if (w.revenue == null && w.checkCount != null && w.checkCount > 0 && priced === 0)
      return {
        say: `${countOf(w.checkCount, 'check rang', 'checks rang')} and ${w.checkCount === 1 ? 'it carried no total' : 'none carried a total'}, so the takings are not known.`,
        figures: [
          { label: 'Taken', value: EM, note: 'No check in this window carried a total' },
          { label: 'Checks', value: figure(w.checkCount) },
          { label: 'Average check', value: EM, note: 'Needs checks that carry a total' },
        ],
        notes: [],
        basis: [],
      };
    const figures = [
      { label: 'Taken', value: money(w.revenue), note: 'No POS revenue recorded' },
      { label: 'Checks', value: figure(w.checkCount) },
      {
        label: 'Average check',
        value: money(avg, 'table'),
        note: 'Needs both revenue and a check count',
      },
    ];
    const basis = [
      w.timezone
        ? `Takings of checks that were not voided, between ${w.from || EM} and ${w.to || EM}, each check filed on the house's day in ${w.timezone} by when it closed, else when it opened.`
        : `Takings of checks that were not voided, between ${w.from || EM} and ${w.to || EM}.`,
      'The series is sparse on purpose: a day with no check is absent, not plotted at zero.',
    ];
    if (w.dailySeries.length === 0)
      return {
        say: 'The till answered, and no check fell inside this window.',
        figures,
        notes: pricedNotes,
        basis,
      };

    const byDate = new Map(w.dailySeries.map((d) => [d.date, d.revenue]));
    // Every house day of the window gets its slot, so a day with no check is
    // a gap in the line or an empty bar slot, not a day the axis skips and
    // the line quietly bridges.
    const span = daysBetween(w.from, w.to);
    const counted = w.dailySeries.every((d) => d.checks != null);
    const shown = span.length > 0 ? span : w.dailySeries.map((d) => d.date);
    const prior = ctx.compare ? priorSlots(w, shown) : null;
    if (ctx.compare && w.prior) {
      // Two sums over different coverage are not a rise or a fall: a check with
      // no total in either window leaves the percentage unsaid (r112 reports).
      const priorUnpriced = w.prior.unpriced ?? 0;
      const uneven = unpriced > 0 || priorUnpriced > 0;
      if (uneven)
        pricedNotes.push(
          `The change against the prior window is not stated: ${countOf(unpriced, 'check', 'checks')} in this window and ${countOf(priorUnpriced, 'check', 'checks')} in the prior carried no total, so the two takings do not cover the same checks.`,
        );
      const pct =
        !uneven && w.revenue != null && w.prior.revenue != null && w.prior.revenue > 0
          ? ((w.revenue - w.prior.revenue) / w.prior.revenue) * 100
          : null;
      figures.push(
        { label: `Prior ${w.days} days`, value: money(w.prior.revenue), note: 'No POS revenue recorded' },
        {
          label: 'Against the prior window',
          value: pct == null ? EM : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
          note: 'Needs takings in both windows, and takings before to measure against',
        },
      );
    }
    // Week or month bars (r109 g3): every day of the window inside its bucket,
    // so a long window is no longer drawn as the highest of each stretch.
    const grain = grainOf(ctx.grain, ctx.days);
    const grained = grain !== 'day' && span.length > 0 ? bucketTill(span, w.dailySeries, grain) : null;
    const grainedCats = (b: NonNullable<typeof grained>): CatSeries => {
      const priorB =
        ctx.compare && w.prior ? bucketPrior(b, span, daysBetween(w.prior.from, w.prior.to), w.prior.dailySeries) : null;
      return {
        data: b.map((x, i) => ({
          label: x.label,
          value: x.revenue,
          full: x.full,
          ...(x.whole ? {} : { part: true }),
          ...(priorB ? { prior: priorB[i] } : {}),
        })),
        ...(priorB ? { priorLabel: `the prior ${w.days} days, in the same ${grain}s` } : {}),
        xLabel: grain,
        yLabel: 'taken',
        unit: 'taken',
        format: (v) => money(v, 'compact'),
        measureLabel: 'Taken',
        // Bucket sums only. The 7-day average (tillMeasures) is a daily trail and
        // is never offered at Week or Month (r110 reports-r110-2).
        measures: counted
          ? [
              { key: 'checks', label: 'Checks', unit: 'checks', format: (v) => figure(v), values: b.map((x) => x.checks) },
              { key: 'avg', label: 'Average check', unit: 'a check', format: (v) => money(v, 'compact'), values: b.map((x) => x.avg) },
            ]
          : undefined,
      };
    };
    // Only the drawing the cutting is set to is ever read, so each of the three is built when (and if)
    // it is asked for, once: an area drawing no longer pays for the heat map's dates and the table's
    // formatted rows on every window click (perf-p10-4, ported onto the grain and compare till).
    const once = <T,>(build: () => T): (() => T) => {
      let built: { v: T } | null = null;
      return () => (built ??= { v: build() }).v;
    };
    const getCats = once((): CatSeries => grained ? grainedCats(grained) : {
        data: shown.map((date, i) => ({
          label: shortDay(date),
          value: byDate.get(date) ?? null,
          ...(prior ? { prior: prior[i] } : {}),
          full: byDate.has(date) ? shortDay(date) : `${shortDay(date)} · no check`,
        })),
        ...(prior ? { priorLabel: `the prior ${w.days} days` } : {}),
        xLabel: 'day',
        yLabel: 'taken',
        unit: 'taken',
        format: (v) => money(v, 'compact'),
        measureLabel: 'Taken',
        measures: tillMeasures(w, shown, money, read, ctx.days),
        // Read a stretch (r108 g3): the shown window's own days, as the gateway keyed them.
        stretch: (a, b) => {
          const r = readStretch(w, shown, a, b, prior && w.prior ? daysBetween(w.prior.from, w.prior.to) : null);
          return r ? stretchWords(r, money) : undefined;
        },
        stretchFrom: (a) => halfWords(shown[a] ?? ''),
      });
    const getMatrix = once((): MatrixSeries => {
      const cols = weekColumns(w.from, w.to);
      const cells: Cell[] = [];
      for (const [date, revenue] of byDate) {
        if (revenue == null) continue;
        cells.push({
          row: WEEKDAY_SHORT[weekdayIndex(date)],
          col: weekLabel(weekStart(date)),
          value: revenue,
          title: shortDay(date),
        });
      }
      return {
        rows: [...WEEKDAY_SHORT],
        cols: cols.map(weekLabel),
        cells,
        xLabel: 'week beginning',
        yLabel: 'weekday',
        unit: 'taken',
        format: (v) => money(v, 'compact'),
      };
    });
    const getTable = once((): TableSpec => ({
        cols: [
          { key: 'day', label: 'Day' },
          { key: 'taken', label: 'Taken', numeric: true },
          ...(counted ? [{ key: 'checks', label: 'Checks', numeric: true }] : []),
        ],
        rows: w.dailySeries.map((d) => ({
          key: d.date,
          cells: [
            shortDay(d.date),
            money(d.revenue, 'table'),
            ...(counted ? [figure(d.checks)] : []),
          ],
        })),
        more:
          w.dailySeries.length < w.days
            ? `${w.dailySeries.length} of the ${w.days} days in the window rang up a check; the rest are absent rather than zero.`
            : undefined,
      }));
    return {
      get cats() {
        return getCats();
      },
      get matrix() {
        return getMatrix();
      },
      get table() {
        return getTable();
      },
      figures,
      notes: pricedNotes,
      basis,
    };
  },
});

/**
 * A house with no time zone has no day to file anything on (ADR 0296): the
 * register states no figure and says so, with the way to set it.
 */
export function zoneUnsetSay(what: string): ReactNode {
  return (
    <>
      This house&rsquo;s time zone isn&rsquo;t set, so {what} — nothing is drawn here.{' '}
      <Link to="/settings?tab=time-zone" className="rp-link rp-ink rp-focus rp-no-drag">
        Set the time zone in Settings
      </Link>
    </>
  );
}

/* ───────────────────────────────────────────────────── 3. spend pacing ── */

export interface PacingRegister {
  basis?: { outflow?: string; uncosted?: string };
  /** True when the house has no time zone: spend is withheld, commitments are not. */
  zoneUnset: boolean;
  spendLast30d: number | null;
  spendPrev30d: number | null;
  paceDeltaPct: number | null;
  projectedNext4Weeks: number[] | null;
  committedOpenOrders: number | null;
  openOrderCount: number | null;
}

const pacing = analysis<PacingRegister>({
  title: 'Spend pacing',
  register: 'cashflow register',
  answers: 'Whether buying is running hot or cold against the month before',
  window: () => '180 days of purchasing, compared in two 30-day windows',
  path: (rid) => `/analytics/cashflow/${rid}`,
  // What was bought and what is committed: an owner's or a manager's (r108).
  readers: ['owner', 'manager'],
  graphs: ['bars', 'table', 'figure'],
  graphNote:
    'Two windows are two bars; a line through two points would draw a trend that has not been measured. The four-week projection is printed rather than plotted — a weekly figure and a 30-day total do not share an axis.',
  select: (raw) => {
    const d = obj(raw);
    return {
      basis: d.basis as PacingRegister['basis'],
      zoneUnset: d.zoneUnset === true,
      spendLast30d: num(d.spendLast30d),
      spendPrev30d: num(d.spendPrev30d),
      paceDeltaPct: num(d.paceDeltaPct),
      projectedNext4Weeks: Array.isArray(d.projectedNext4Weeks)
        ? (d.projectedNext4Weeks as number[])
        : null,
      committedOpenOrders: num(d.committedOpenOrders),
      openOrderCount: num(d.openOrderCount),
    };
  },
  view: (c, ctx) => {
    const money = moneyIn(ctx.currency);
    const figures = [
      { label: 'Pace', value: pct(c.paceDeltaPct), note: 'Needs two comparable 30-day windows' },
      { label: 'Committed, not yet delivered', value: money(c.committedOpenOrders) },
      { label: 'Open orders', value: figure(c.openOrderCount) },
    ];
    const projection = c.projectedNext4Weeks;
    const notes = [
      projection && projection.length > 0 ? (
        <>
          Projected, next four weeks:{' '}
          <span style={{ fontFamily: MONO }}>
            {projection.map((v) => money(v, 'compact')).join(' · ')}
          </span>{' '}
          — a Holt projection, not a measurement.
        </>
      ) : (
        <>
          Too few weeks of purchasing to project — {EM} rather than a line drawn through two points.
        </>
      ),
    ];
    const basis = [
      c.basis?.outflow ? `Outflow: ${c.basis.outflow}.` : null,
      c.basis?.uncosted ?? null,
    ];
    if (c.zoneUnset)
      return {
        say: zoneUnsetSay('no delivery can be filed on the house’s day yet; what is committed is still stated'),
        figures: figures.slice(1),
        notes: [],
        basis: [],
      };
    // Two invisible bars are not a chart. The orders are read whole (ADR
    // 0292), so two zeros are a quiet stretch, never a read that came back
    // empty; the sentence is the honest rendering and names WHICH windows.
    if (c.spendLast30d === 0 && c.spendPrev30d === 0)
      return {
        say: 'No delivered purchase order falls in either 30-day window, so there is no pace to draw — two bars at zero would say the same thing less clearly.',
        figures,
        notes,
        basis,
      };
    return {
      cats: {
        data: [
          { label: 'Prev 30', value: c.spendPrev30d, full: 'The 30 days before last' },
          { label: 'Last 30', value: c.spendLast30d, full: 'The last 30 days' },
        ],
        xLabel: 'window',
        yLabel: 'paid out',
        unit: 'paid out',
        format: (v) => money(v, 'compact'),
      },
      table: {
        cols: [
          { key: 'w', label: 'Window' },
          { key: 'v', label: 'Paid out', numeric: true },
        ],
        rows: [
          { key: 'prev', cells: ['The 30 days before last', money(c.spendPrev30d, 'table')] },
          { key: 'last', cells: ['The last 30 days', money(c.spendLast30d, 'table')] },
        ],
      },
      figures,
      notes,
      basis,
    };
  },
});

/* ───────────────────────────────────────────────── 4. the week's shape ── */

export interface WeekRegister {
  weekdayProfile: Array<{ day: string; mean: number; stdev: number | null; n: number }>;
  bestDay: string | null;
  worstDay: string | null;
  /** Since 2026-09-03: true when an extreme is shared and both are withheld. */
  tie: boolean | null;
  trendPerDayPct: number | null;
  /** True when the house has no time zone: no weekday can be named. */
  zoneUnset: boolean;
  /** Lines are logged in the window but none carries a bottle figure: a known-unknown, not an absence. */
  uncountedOnly?: boolean;
  basis?: { weekday?: string; extremes?: string; units?: string };
}

const week = analysis<WeekRegister>({
  title: 'The week’s shape',
  register: 'seasonality register',
  answers: 'Which nights carry the week',
  window: () => 'the last 90 days of the consumption log',
  path: (rid) => `/analytics/seasonality/${rid}`,
  graphs: ['bars', 'combo', 'line', 'area', 'table'],
  graphNote:
    'Bars and a line puts the mean beside its spread or the days seen. No heat map: seasonality returns one dimension — a mean per weekday — and a heat map needs two. No scatter, and no reference line: the endpoint publishes no median or threshold for this register, and a rule we invented is not the engine’s.',
  select: (raw) => {
    const d = obj(raw);
    return {
      weekdayProfile: arr(d.weekdayProfile).map((p) => ({
        day: str(p.day),
        mean: num(p.mean) ?? 0,
        // Null stays null: one observation has no sample spread (not zero).
        stdev: num(p.stdev),
        n: num(p.n) ?? 0,
      })),
      bestDay: (d.bestDay ?? null) as string | null,
      worstDay: (d.worstDay ?? null) as string | null,
      tie: typeof d.tie === 'boolean' ? d.tie : null,
      trendPerDayPct: num(d.trendPerDayPct),
      zoneUnset: d.zoneUnset === true,
      uncountedOnly: d.uncountedOnly === true,
      basis: d.basis as WeekRegister['basis'],
    };
  },
  view: (w) => {
    const basis = [
      w.basis?.weekday ??
        'Mean units per weekday over the last 90 days, from the house’s record of bottles poured and sold; a weekday with no observation is left blank rather than drawn at zero.',
      w.basis?.extremes,
    ];
    if (w.zoneUnset)
      return {
        say: zoneUnsetSay('no pour can be filed on the house’s weekday yet'),
        figures: [],
        notes: [],
        basis: [],
      };
    if (w.weekdayProfile.length === 0 && w.uncountedOnly)
      return {
        // Lines exist; none carries a bottle figure (ADR 0297). Not an absence, so not said as one.
        say: 'Consumption is logged, but no line carries a bottle figure, so the week has no shape to draw.',
        empty: 'No pours read this week',
        figures: [],
        notes: [],
        basis: [...basis, w.basis?.units],
      };
    if (w.weekdayProfile.length === 0)
      return {
        say: 'No consumption is recorded in the last 90 days, so the week has no shape yet.',
        empty: 'No pours read this week',
        figures: [],
        notes: [],
        basis,
      };
    const data: Cat[] = w.weekdayProfile.map((d) => ({
      label: d.day.slice(0, 3),
      value: d.n > 0 ? Number(d.mean.toFixed(2)) : null,
      full: `${d.day} · ${countOf(d.n, 'observation', 'observations')}`,
    }));
    // A tie is not a ranking. The server withholds only the extreme that is
    // shared and sets `tie` when either is (`separableExtremes`), so a day it
    // still names is a finding and is shown. Before 2026-09-03 it broke the
    // tie by weekday order and reported Sunday as busiest AND quietest; an
    // older gateway sends no `tie`, so the equality check stays the fallback.
    const sent = w.tie !== null || (!!w.bestDay && w.bestDay !== w.worstDay);
    const best = sent ? w.bestDay : null;
    const worst = sent ? w.worstDay : null;
    const shared = w.tie === true || !sent;
    // One measured weekday has nothing to rank against, and shares nothing:
    // the gateway leaves a weekday with no counted line out of the profile
    // (r109, re-deriving #1631), so a house that records only Saturdays gets
    // here. Say that, not a tie.
    const lone = w.weekdayProfile.length < 2;
    const figures = [
      {
        label: 'Busiest day',
        value: best ?? EM,
        note: lone ? 'Fewer than two weekdays have a reading' : 'More than one weekday shares the highest mean',
      },
      {
        label: 'Quietest day',
        value: worst ?? EM,
        note: lone ? 'Fewer than two weekdays have a reading' : 'More than one weekday shares the lowest mean',
      },
      { label: '28-day trend, per day', value: pct(w.trendPerDayPct) },
    ];
    const notes = lone
      ? ['Busiest and quietest are left blank because fewer than two weekdays have a reading in this window, so there is nothing to rank.']
      : !shared
      ? []
      : !best && !worst
        ? [
            'Busiest and quietest are left blank because more than one weekday shares the extreme, and naming one of them would be an arbitrary tie-break rather than a finding.',
          ]
        : !best
          ? [
              'Busiest is left blank because more than one weekday shares the highest mean, and naming one of them would be an arbitrary tie-break rather than a finding.',
            ]
          : !worst
            ? [
                'Quietest is left blank because more than one weekday shares the lowest mean, and naming one of them would be an arbitrary tie-break rather than a finding.',
              ]
            : [];
    if (data.every((b) => (b.value ?? 0) === 0))
      return {
        say: 'Every weekday reads zero over the last 90 days — the consumption log recorded no movement, so the week has no shape to draw yet.',
        empty: 'No pours read this week',
        figures,
        notes,
        basis,
      };
    return {
      cats: {
        data,
        xLabel: 'weekday',
        yLabel: 'bottles/day',
        unit: 'bottles/day',
        format: (v) => figure(v),
        measureLabel: 'Mean per day',
        // Same points as `data`; a weekday never observed is a gap in both.
        measures: [
          {
            key: 'spread',
            label: 'Spread',
            unit: 'bottles/day',
            format: (v) => figure(v),
            values: w.weekdayProfile.map((d) =>
              d.n > 0 && d.stdev != null ? Number(d.stdev.toFixed(2)) : null,
            ),
          },
          {
            key: 'seen',
            label: 'Days seen',
            unit: 'days',
            format: (v) => figure(v),
            values: w.weekdayProfile.map((d) => (d.n > 0 ? d.n : null)),
          },
        ],
      },
      table: {
        cols: [
          { key: 'd', label: 'Weekday' },
          { key: 'm', label: 'Mean/day', numeric: true },
          { key: 's', label: 'Spread', numeric: true },
          { key: 'n', label: 'Days seen', numeric: true },
        ],
        rows: w.weekdayProfile.map((d) => ({
          key: d.day,
          cells: [d.day, figure(d.mean), figure(d.stdev), figure(d.n)],
        })),
      },
      figures,
      notes,
      basis,
    };
  },
});

/* ───────────────────────────────────────────────────── 5. what's coming ── */

export interface AheadRegister {
  model: string | null;
  /** Since 2026-09-03: false when nothing was projected. */
  modelFitted: boolean | null;
  horizon: number;
  history: { dates: string[]; values: number[] };
  forecast: Array<{ date: string; value: number | null }>;
  totalForecastDemand: number | null;
  accuracy: { mape: number | null; scoredPoints: number; basis: string } | null;
  basis?: { demand?: string; model?: string; total?: string };
}

/**
 * How far the projection has missed in past weeks, in words (ADR 0104: people
 * read words, not error statistics). `mape` is the server's backtest error in
 * percent; the number itself stays in the API and in the working the server
 * writes. The bands are the whole rule, pinned by `rp-registers-trade.test.tsx`.
 */
export function heldWords(mape: number | null): string {
  if (mape == null || !Number.isFinite(mape) || mape < 0) return EM;
  if (mape <= 15) return 'Held close in past weeks';
  if (mape <= 35) return 'Off by a fair margin at times; read the total as rough';
  return 'Has missed often; read it as a direction, not a number';
}

/**
 * A projected count of bottles, said the way bottles are counted.
 *
 * The engine's expectation is a real number, and the sheet printed it raw:
 * "Next 14 days 202.964" (browser walk 2026-11-12) — three decimals of a
 * bottle, and no unit. The fortnight's total is said to the nearest bottle,
 * with its noun ("203 bottles"); a total above nothing that rounds to none is
 * "under 1 bottle", never "0". A single day's projection keeps one place,
 * because a slow wine expecting 0.4 of a bottle a day is not a wine expecting
 * none. The raw figure stays in the API.
 */
export function projectedBottles(v: unknown, per: 'total' | 'day'): string {
  const n = num(v);
  if (n === null) return EM;
  if (per === 'day') return figure(Math.round(n * 10) / 10);
  const whole = Math.round(n);
  if (whole === 0 && n > 0) return 'under 1 bottle';
  return countOf(whole, 'bottle', 'bottles');
}

const ahead = analysis<AheadRegister>({
  title: 'What’s coming',
  register: 'forecast register',
  answers: 'What the model expects the next fortnight to take out of the cellar',
  window: () => '120 days of history, 14 days ahead',
  path: (rid) => `/analytics/forecast/${rid}?horizon=14`,
  graphs: ['line', 'area', 'bars', 'table', 'figure'],
  graphNote:
    'The projection is always the dashed half, whichever drawing you pick — a forecast that looks like a measurement is a lie told with a stroke width. No heat map: the history is one series, not a grid.',
  select: (raw) => {
    const d = obj(raw);
    const h = obj(d.history);
    return {
      model: typeof d.model === 'string' ? d.model : null,
      modelFitted: typeof d.modelFitted === 'boolean' ? d.modelFitted : null,
      horizon: num(d.horizon) ?? 14,
      history: {
        dates: Array.isArray(h.dates) ? (h.dates as string[]) : [],
        values: Array.isArray(h.values) ? (h.values as number[]) : [],
      },
      forecast: arr(d.forecast).map((f) => ({ date: str(f.date), value: num(f.value) })),
      totalForecastDemand: num(d.totalForecastDemand),
      accuracy: (d.accuracy ?? null) as AheadRegister['accuracy'],
      basis: d.basis as AheadRegister['basis'],
    };
  },
  view: (a) => {
    const basis = [
      a.basis?.demand,
      a.basis?.model,
      a.basis?.total,
      a.accuracy?.basis,
      a.accuracy ? `Scored on ${figure(a.accuracy.scoredPoints)} out-of-sample points.` : null,
    ];
    // Since 2026-09-03 the endpoint publishes no projection at all when the
    // history holds no observation, so this branch is now the server's own
    // verdict rather than this page inferring one from an empty array.
    if (a.forecast.length === 0 || a.modelFitted === false)
      return {
        say: 'Nothing is projected: no model fitted this history, so no line is drawn and no total is claimed.',
        figures: [
          { label: `Next ${a.horizon} days`, value: EM, note: 'No model fitted this history' },
        ],
        notes: [],
        basis,
      };
    const tail = 28;
    const values = a.history.values.slice(-tail);
    const hist: Cat[] = a.history.dates.slice(-tail).map((d, i) => ({
      label: shortDay(d),
      value: values[i] ?? null,
      projected: null,
      full: shortDay(d),
    }));
    const seam = hist.length > 0 ? hist[hist.length - 1] : null;
    // The seam carries both series so the dashed run starts where the measured
    // one ends, instead of floating a gap between them.
    if (seam) seam.projected = seam.value;
    const fut: Cat[] = a.forecast.map((f) => ({
      label: shortDay(f.date),
      value: null,
      projected: f.value,
      full: shortDay(f.date),
    }));
    return {
      cats: {
        data: [...hist, ...fut],
        xLabel: 'day',
        yLabel: 'bottles',
        unit: 'bottles',
        format: (v) => projectedBottles(v, 'day'),
        projectedLabel: 'projected',
        refs: seam ? [{ x: seam.label, label: 'projected from here' }] : undefined,
      },
      table: {
        cols: [
          { key: 'd', label: 'Day' },
          { key: 'v', label: 'Projected', numeric: true },
        ],
        rows: a.forecast.map((f) => ({ key: f.date, cells: [shortDay(f.date), projectedBottles(f.value, 'day')] })),
        more: 'Every row below is the model’s expectation. None of it is trade that happened.',
      },
      figures: [
        { label: `Next ${a.horizon} days`, value: projectedBottles(a.totalForecastDemand, 'total') },
        {
          label: 'How it has held',
          value: heldWords(a.accuracy?.mape ?? null),
          note: 'Not scoreable on this history',
        },
      ],
      notes: ['The dashed run is projected. It is the model’s expectation, not trade that happened.'],
      basis,
    };
  },
});

export { reading, till, pacing, week, ahead };
