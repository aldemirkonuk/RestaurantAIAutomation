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

import { bridgeOf, unevenWords } from './rp-bridge';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { withStep } from './rp-next-step';
import ReadingList from './ReadingList';
import {
  EM,
  MONO,
  WEEKDAY_SHORT,
  categoryLabel,
  UNFILED,
  countOf,
  figure,
  moneyIn,
  num,
  pct,
  shortDay,
  weekLabel,
  weekStart,
  weekdayIndex,
} from './rp-format';
import { analysis, arr, compareMode, obj, str, type Compare } from './rp-spec';
import type { AnalysisView, Cat, CatSeries, Cell, Fig, MatrixSeries, Measure, TableSpec } from './rp-view';
import { gapAtLastWholeDay, gapWords, runningOf } from './rp-running';
import { halfWords, readStretch, stretchWords } from './rp-stretch';
import { TRAIL_DAYS, startsLate, trailingAverage, trendTip } from './rp-till-trend';
import { bucketPrior, bucketTill, grainOf } from './rp-grain';
import { filterSlots, filteredFigures, weekdaysSaid } from './rp-weekdays';
import { oddDays, oddTip } from './rp-odd';

/* ───────────────────────────────────────────────────── 1. the reading ──── */

export interface ReadingRow {
  ruleKey: string;
  sentence: string;
  category: string;
  score: number;
  entityLabel: string | null;
  /** When the engine wrote it (`analytics_insights.computed_at`); null from a live compute. */
  computedAt: string | null;
}

/**
 * When the oldest of `rows` was computed, in words: "today at 6:00 AM",
 * "yesterday at 6:00 AM", "on Nov 11 at 6:00 AM". Null when no row carries a
 * time (a live compute, written as the page asked).
 *
 * The reading said "recomputed hourly"; the scheduler's default is once a day
 * at 06:00 on the server's clock, so the page opened on a sentence up to a day
 * older than the live registers under it, with no date (r36 reports gap 4).
 */
export function readingAge(rows: ReadonlyArray<Pick<ReadingRow, 'computedAt'>>, now = new Date()): string | null {
  const times = rows
    .map((r) => (r.computedAt ? Date.parse(r.computedAt) : NaN))
    .filter((t) => Number.isFinite(t));
  if (times.length === 0) return null;
  const at = new Date(Math.min(...times));
  const clock = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayOf(now) - dayOf(at)) / 86400000);
  if (days <= 0) return `today at ${clock}`;
  if (days === 1) return `yesterday at ${clock}`;
  return `on ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${clock}`;
}

/**
 * The sentences, and how many the gateway withheld for the reader's role (ADR
 * 0348: staff are never shown the till, a spend, a margin or a named server's
 * ranking). `withheldForRole` rides on the list so every reader of the rows
 * (Ask the book, the sentence list) keeps reading an array.
 */
export type ReadingRows = ReadingRow[] & { withheldForRole?: number };

/** The sentence a reader is told about the ones written for owners and managers. */
export function withheldSentences(n: number): string {
  return `${countOf(n, 'sentence is', 'sentences are')} about money, the till or a named person, and ${n === 1 ? 'is' : 'are'} written for owners and managers.`;
}

const reading = analysis<ReadingRows>({
  title: 'The reading',
  register: 'insight register',
  answers: 'What the engine has noticed, in its own sentences',
  window: () => 'the stored insight feed',
  path: (rid) => `/analytics/insights/${rid}?limit=40`,
  graphs: ['table', 'bars'],
  graphNote:
    'Bars count the sentences in each category — nothing more. There is no line, area or heat map here because a sentence has no magnitude and no date to plot it against.',
  select: (raw) => {
    const withheld = num(obj(raw).withheldForRole);
    const rows: ReadingRows = arr(obj(raw).insights)
      .map((row) => {
        const candidate = str(row.candidate_key ?? row.candidateKey);
        const entity = str(row.entity_key ?? row.entityKey);
        return {
          ruleKey: `insight:${candidate}${entity ? `:${entity}` : ''}`,
          sentence: str(row.sentence),
          // A sentence with no category is not filed under Sales (r28 gap 20).
          category: str(row.category) || UNFILED,
          score: num(row.score) ?? 0,
          entityLabel: (row.entity_label ?? row.entityLabel ?? null) as string | null,
          computedAt: str(row.computed_at ?? row.computedAt) || null,
        };
      })
      .filter((r) => r.sentence !== '')
      .sort((a, b) => b.score - a.score);
    if (withheld !== null && withheld > 0) rows.withheldForRole = withheld;
    return rows;
  },
  view: (rows) => {
    const withheld = rows.withheldForRole ?? 0;
    if (rows.length === 0)
      return {
        say:
          withheld > 0
            ? `Nothing here is written for your role. ${withheldSentences(withheld)}`
            : withStep(
                'The engine has produced no insight for this restaurant yet. It computes once a day, and again whenever this page finds nothing stored — there is nothing to say, rather than nothing to show.',
                'start',
              ),
        figures: [],
        notes: [],
        basis: [],
      };
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    const age = readingAge(rows);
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
        { label: 'Computed', value: age ?? 'as this page asked' },
      ],
      notes: [
        'Computed once a day unless the house set another cadence.',
        'Sentences are printed as the engine wrote them. This page never composes one.',
        ...(withheld > 0 ? [withheldSentences(withheld)] : []),
        ...(age
          ? [
              `The oldest sentence here was computed ${age}. The registers below are read live, so a figure in a sentence can be older than the same figure below.`,
            ]
          : []),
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
  /** The house day of its first POS check (YYYY-MM-DD); absent from an older gateway, null when there is none. */
  firstCheckDay?: string | null;
  /**
   * Sparse; a `null` revenue is a day the server could not state. `checks` is
   * that day's count of checks; `null` from a gateway that does not send it,
   * and then the till offers no bars and a line. `pricedChecks` is how many of
   * them carry a total (revenue counts a check with none as 0); `null` from a
   * gateway that does not send it, and then every check is taken as priced.
   */
  dailySeries: Array<{ date: string; revenue: number | null; checks: number | null; pricedChecks?: number | null }>;
  /** True when the gateway withheld the till from this reader (ADR 0298 decision 9). */
  salesWithheld: boolean;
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
    /** `checks` (r114 g3): the day's count, so the running total of checks has a prior too; absent from an older split. */
    dailySeries: Array<{ date: string; revenue: number | null; checks?: number | null }>;
    /** Checks of the prior half with no total (the doubled read less the shown read); null when the shown read is missing. */
    unpriced?: number | null;
  } | null;
  /** Set by `splitTill` when it held the prior back because the till's first check falls inside it: that day. */
  priorBeganAt?: string | null;
  /**
   * Only on a `compare=year` read (r114 g4): last year's same weeks as the gateway
   * answered them, kept apart from `prior` (which `yearTill` fills from it), so a
   * read drawn without compare never shows them. `refused`: the gateway's words.
   */
  year?: { prior: NonNullable<TillWindow['prior']>; since: string | null } | { refused: string } | null;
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
    // A day's average is over the checks that carry a total, never the ones that do not (r101 review, ADR 0020).
    const priced = new Map(w.dailySeries.map((d) => [d.date, pricedOf(d)]));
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
        format: (v, d) => money(v, 'compact', d),
        values: shown.map((date) => {
          const r = taken.get(date);
          const c = priced.get(date);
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
      format: (v, d) => money(v, 'compact', d),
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

/** A day's checks that carry a total; every check from a gateway that does not say (an older one). */
export const pricedOf = (d: { checks: number | null; pricedChecks?: number | null }): number | null =>
  d.pricedChecks != null && d.checks != null ? Math.min(d.pricedChecks, d.checks) : d.checks;

/**
 * The checks the window's revenue was taken over: the ones that carry a total. The card's Average check
 * divides by this, as each day on the line does, so the figure and the line agree (ADR 0020). An older
 * gateway that does not say which checks were priced falls back to every check.
 */
export function pricedTotal(w: TillWindow): number | null {
  if (w.checkCount == null) return null;
  if (w.dailySeries.length === 0 || w.dailySeries.some((d) => d.pricedChecks == null || d.checks == null))
    return w.checkCount;
  return w.dailySeries.reduce((n, d) => n + Math.min(d.pricedChecks as number, d.checks as number), 0);
}

/**
 * Said under the till when checks came with no total: each day's average check divides by the checks that
 * carry one (ADR 0020). Empty from a gateway that does not say, and when every check was priced.
 */
export function unpricedNote(w: TillWindow): string[] {
  let checks = 0;
  let priced = 0;
  for (const d of w.dailySeries) {
    if (d.checks == null || d.pricedChecks == null) return [];
    checks += d.checks;
    priced += Math.min(d.pricedChecks, d.checks);
  }
  const none = checks - priced;
  if (none <= 0) return [];
  return [
    `${none} of the window's ${checks} checks carried no total, so each day's average check is over the checks that did.`,
  ];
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
  // The prior half's checks that carried no total, so a rise across uneven
  // coverage is not stated (r112 reports). Counted off the prior's own days when
  // the gateway sends per-day priced checks; else the doubled read less the
  // N-day read the card shows; else unknown.
  const perDay = was.length > 0 && was.every((d) => d.checks != null && d.pricedChecks != null);
  const wholeUnpriced =
    w.checkCount != null ? w.checkCount - (w.pricedCheckCount ?? w.checkCount) : null;
  const shownUnpriced =
    w.shownChecks != null ? w.shownChecks - (w.shownPriced ?? w.shownChecks) : null;
  const priorUnpriced = perDay
    ? was.reduce((n, d) => n + ((d.checks as number) - Math.min(d.pricedChecks as number, d.checks as number)), 0)
    : wholeUnpriced != null && shownUnpriced != null
      ? wholeUnpriced - shownUnpriced
      : null;
  const cut: TillWindow = {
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
    prior: null,
  };
  if (before.length !== days) return cut;
  // A prior that starts before the till's first check is not a window the house
  // traded in: its early days are not days that rang nothing, there was no till.
  // The series is sparse, so only the gateway's first-check day can tell them apart.
  if (w.firstCheckDay && w.firstCheckDay > before[0]) return { ...cut, priorBeganAt: w.firstCheckDay };
  return {
    ...cut,
    prior: {
      from: before[0],
      to: before[before.length - 1],
      revenue: sumKnown(was.map((d) => d.revenue)),
      dailySeries: was.map((d) => ({ date: d.date, revenue: d.revenue, checks: d.checks })),
      unpriced: priorUnpriced,
    },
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
export function tillAnswersCompare(data: unknown, ctx: { days: number; compare?: Compare }): boolean {
  if (!ctx.compare || data === undefined || data === null) return false;
  return till.view(data as TillWindow, ctx).figures.some((f) => f.label === AGAINST[compareMode(ctx.compare) ?? 'prior']);
}

/** The compare answer's label, by what the window is laid beside. */
export const AGAINST = { prior: 'Against the prior window', year: 'Against the same weeks last year' } as const;

/**
 * "Same weeks last year" (r114 g4) is one read, `?days=N&compare=year`, never a
 * doubled one: the gateway moves the window back 364 days, 52 whole weeks, so
 * every day meets its own weekday. Past 364 days the two would overlap, so the
 * year is offered for windows up to that (7, 30 and 90 of the page's windows).
 */
export function yearOffered(days: number): boolean {
  return days > 0 && days <= 364;
}

/** The read laid beside last year's same weeks: its `prior` is the gateway's, and a partly rung year is held back. */
export function yearTill(w: TillWindow): TillWindow {
  const y = w.year;
  if (!y || 'refused' in y) return { ...w, prior: null };
  if (y.since) return { ...w, prior: null, priorBeganAt: y.since };
  return { ...w, prior: y.prior };
}

/** A `compare=year` answer's `prior` (and its `since`), or the gateway's refusal; null when it sent neither. */
function yearOf(d: Record<string, unknown>): TillWindow['year'] {
  if (typeof d.priorRefused === 'string') return { refused: d.priorRefused };
  if (d.prior == null) return null;
  const p = obj(d.prior);
  const checks = num(p.checkCount);
  return {
    since: str(p.since) || null,
    prior: {
      from: str(p.from),
      to: str(p.to),
      revenue: num(p.revenue),
      dailySeries: arr(p.dailySeries).map((r) => {
        const n = num(r.checks);
        // A day whose checks all came with no total stays unknown, as in the window (r112 reports).
        return { date: str(r.date), revenue: n != null && n > 0 && num(r.pricedChecks) === 0 ? null : num(r.revenue), checks: n };
      }),
      unpriced: checks != null ? checks - (num(p.pricedCheckCount) ?? checks) : null,
    },
  };
}

const till = analysis<TillWindow>({
  title: 'Through the till',
  register: 'till register',
  answers: 'What guests actually paid, day by day',
  window: (ctx) => `the last ${ctx.days} days of POS checks`,
  // Comparing asks for twice the window and splits it here (DD-r104-22): no
  // gateway parameter, and a window that cannot be doubled offers no compare.
  path: (rid, ctx) => {
    const mode = compareMode(ctx.compare);
    if (mode === 'year' && yearOffered(ctx.days)) return `/analytics/pos-revenue/${rid}?days=${ctx.days}&compare=year`;
    return `/analytics/pos-revenue/${rid}?days=${mode === 'prior' && compareOffered(ctx.days) ? ctx.days * 2 : ctx.days}`;
  },
  // The till's takings are a sales figure (ADR 0298 decision 9, ADR 0348):
  // staff keep the page, and this register is held back for them, never asked.
  readers: ['owner', 'manager'],
  // 'running' (r114 g3): always by day, so the card hides the grain pill for it (Cutting.tsx).
  // 'bridge' ("What moved it", r114 g2) is offered only while compare is on (Cutting.tsx `offered`).
  graphs: ['area', 'line', 'running', 'bars', 'combo', 'bridge', 'heatmap', 'table', 'figure'],
  graphNote:
    'This is the one register with a date on every row, so it is the one that can be a heat map: weekday against week. Bars and a line put each day’s takings beside its checks or its average check, each on its own axis, or beside the average trading day of the 7 days to it, on the takings’ own axis. No scatter — a day’s checks and its takings move together by construction, so a scatter would only draw that.',
  // With compare on, the card's Checks and Average come from the N-day read it shows
  // when compare is off (same key, so cached), never from the doubled read's days.
  shownPath: (rid, ctx) =>
    compareMode(ctx.compare) === 'prior' && compareOffered(ctx.days) ? `/analytics/pos-revenue/${rid}?days=${ctx.days}` : null,
  // Checks come from the N read only when it is the same read as the split's window: same
  // dates and same takings (the two reads are cached apart, up to a minute old). Otherwise a
  // dash, never a count for other days than the line's.
  withShown: (w, shown) => {
    const mine = shown ? splitTill(w, shown.days) : null;
    const same =
      shown != null &&
      mine != null &&
      mine.from === shown.from &&
      mine.to === shown.to &&
      mine.revenue != null &&
      shown.revenue != null &&
      Math.abs(mine.revenue - shown.revenue) < 0.005;
    return {
      ...w,
      shownChecks: same ? shown.checkCount : null,
      shownPriced: same ? (shown.pricedCheckCount ?? null) : null,
    };
  },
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
      firstCheckDay: str(d.firstCheckDay) || null,
      // A day the server sent with no figure stays unknown (null), never 0. So
      // does a day whose checks all came with no total: it stays in the series
      // with its count, and is never drawn as a $0 day (r112 reports).
      dailySeries: arr(d.dailySeries).map((r) => {
        const checks = num(r.checks);
        const pricedChecks = num(r.pricedChecks);
        const unpricedDay = checks != null && checks > 0 && pricedChecks === 0;
        return { date: str(r.date), revenue: unpricedDay ? null : num(r.revenue), checks, pricedChecks };
      }),
      prior: null,
      year: yearOf(d),
    };
  },
  view: (read, ctx) => {
    const mode = compareMode(ctx.compare);
    const w = mode === 'prior' ? splitTill(read, ctx.days) : mode === 'year' ? yearTill(read) : read;
    const yearly = mode === 'year';
    const money = moneyIn(ctx.currency);
    // A role the page took for a manager, which the gateway reads as staff
    // (a demotion mid-session): the answer carries no figure, and saying "no
    // till" here would be a claim about the house, not about the reader.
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
        glance: ZONE_FIRST,
        figures: [],
        notes: [],
        basis: [],
      };
    // One denominator with the Average check line (and, with #2584, the week/month bars): #2540's pricedTotal.
    // The gateway's window count of priced checks when it sends one (r111/r112 reports), else the days' own.
    const priced = w.pricedCheckCount ?? pricedTotal(w);
    const avg = w.revenue != null && priced != null && priced > 0 ? w.revenue / priced : null;
    const unpriced =
      w.checkCount != null && priced != null && priced < w.checkCount ? w.checkCount - priced : 0;
    // Said once: the days' own note when the series says which checks were priced, else the window's.
    const perDayNote = unpricedNote(w);
    const pricedWords: string[] =
      perDayNote.length > 0
        ? perDayNote
        : unpriced > 0 && priced != null && w.checkCount != null
          ? [
              `Taken is over ${figure(priced)} of ${figure(w.checkCount)} checks: ${countOf(unpriced, 'check carried', 'checks carried')} no total, so the takings and the average check leave ${unpriced === 1 ? 'it' : 'them'} out.`,
            ]
          : [];
    // Checks rang and not one carried a total: the takings are not known, and
    // the card must not read that as a day the till rang nothing (r112 reports).
    if ((w.revenue == null || w.revenue === 0) && w.checkCount != null && w.checkCount > 0 && priced === 0)
      return {
        say: `${countOf(w.checkCount, 'check rang', 'checks rang')} and ${w.checkCount === 1 ? 'it carried no total' : 'none carried a total'}, so the takings are not known.`,
        glance: { label: 'Checks with no total', value: figure(w.checkCount) },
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
        glance: { label: 'Checks', value: figure(w.checkCount ?? 0) },
        figures,
        notes: pricedWords,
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
    const notes: string[] = [];
    const against = AGAINST[yearly ? 'year' : 'prior'];
    // Last year is one read the gateway answers (r114 g4): said when it refused it, or did not send it.
    if (yearly && !w.prior && !w.priorBeganAt)
      notes.push(
        read.year && 'refused' in read.year
          ? read.year.refused
          : 'The till answered without last year’s same weeks, so nothing is set against this window.',
      );
    if (yearly && w.prior)
      notes.push(
        `Set against ${shortDay(w.prior.from)} to ${shortDay(w.prior.to)} last year: 364 days back, so each weekday meets its own weekday. Holidays move, so one that fell in either span may have no match in the other.`,
      );
    if (ctx.compare && w.priorBeganAt)
      figures.push({
        label: against,
        value: EM,
        note: `The till's first check is on ${shortDay(w.priorBeganAt)}, inside ${yearly ? 'the same weeks last year' : 'the window before this one'}, so there is no whole window to read against`,
      });
    if (ctx.compare && w.prior) {
      // Two sums over different coverage are not a rise or a fall: a check with
      // no total in either window leaves the percentage unsaid (r112 reports).
      const priorUnpriced = w.prior.unpriced ?? 0;
      const uneven = unpriced > 0 || priorUnpriced > 0;
      if (uneven) notes.push(unevenWords(unpriced, priorUnpriced, yearly));
      // Today is part-rung, and the prior's matching slot is a whole day: set against each other they read as
      // a fall that has not happened. The percent is worked over the days both windows have complete, so the
      // window's last day and the prior's last day are left out of it. A prior the till only partly covers
      // never reaches here: `splitTill` holds it back as `priorBeganAt` (above).
      const lastOf = (series: Array<{ date: string; revenue: number | null }>, day: string) =>
        series.find((d) => d.date === day)?.revenue ?? 0;
      const now = w.revenue != null ? w.revenue - lastOf(w.dailySeries, w.to) : null;
      const before = w.prior.revenue != null ? w.prior.revenue - lastOf(w.prior.dailySeries, w.prior.to) : null;
      const pct = !uneven && now != null && before != null && before > 0 ? ((now - before) / before) * 100 : null;
      figures.push(
        {
          label: yearly ? `Same ${w.days} days last year` : `Prior ${w.days} days`,
          value: money(w.prior.revenue),
          note: 'No POS revenue recorded',
        },
        {
          label: against,
          value: pct == null ? EM : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
          note: 'Whole days only (today and its matching prior day are left out), and it needs takings in both windows',
        },
      );
    }
    // Week or month bars (r109 g3): every day of the window inside its bucket,
    // so a long window is no longer drawn as the highest of each stretch.
    const grain = grainOf(ctx.grain, ctx.days);
    const priorWords = yearly ? `the same ${w.days} days last year` : `the prior ${w.days} days`;
    const grained = grain !== 'day' && span.length > 0 ? bucketTill(span, w.dailySeries, grain) : null;
    // "Only these weekdays" (r115 g1): by day, 30 days or more. Slot k of the drawing is shown[keep[k]].
    const picked = grain === 'day' && ctx.days >= 30 && ctx.weekdays?.length ? ctx.weekdays : null;
    const keep = picked ? filterSlots(shown, picked) : null;
    const slots = keep ? keep.map((i) => shown[i]) : shown;
    // The window before is a window-length back (30 % 7 = 2), so its slot i is another weekday: only the
    // 364-day year lays a weekday on its own, so only it is drawn while filtering.
    const priorHeld = picked != null && prior != null && !yearly;
    const slotPrior = prior && !priorHeld ? (keep ? keep.map((i) => prior[i]) : prior) : null;
    if (picked && keep)
      notes.push(...weekdaysSaid(picked, filteredFigures(w.dailySeries, shown, keep, picked), (v) => money(v, 'table'), priorHeld));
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
        ...(priorB ? { priorLabel: `${priorWords}, in the same ${grain}s` } : {}),
        xLabel: grain,
        yLabel: 'taken',
        unit: 'taken',
        format: (v, d) => money(v, 'compact', d),
        measureLabel: 'Taken',
        // Bucket sums only. The 7-day average (tillMeasures) is a daily trail and
        // is never offered at Week or Month (r110 reports-r110-2).
        measures: counted
          ? [
              { key: 'checks', label: 'Checks', unit: 'checks', format: (v) => figure(v), values: b.map((x) => x.checks) },
              { key: 'avg', label: 'Average check', unit: 'a check', format: (v, d) => money(v, 'compact', d), values: b.map((x) => x.avg) },
            ]
          : undefined,
      };
    };
    // Only the drawing the cutting is set to is ever read, so each is built when (and if) it is
    // asked for, once: the default drawing no longer pays for the heat map's dates and the table's
    // formatted rows on every window click (perf-p10-4, #2459, ported onto the grain/stretch view).
    const once = <T,>(build: () => T): (() => T) => {
      let built: { v: T } | null = null;
      return () => (built ??= { v: build() }).v;
    };
    const getCats = once((): CatSeries => {
      if (grained) return grainedCats(grained);
      // Days out of the ordinary (r115 g2): each judged against its own weekday in this window, by day only.
      // Judged over every shown day, so a weekday filter (r115 g1) keeps each picked day's own ring: slot i is shown[keep[i]].
      const odd = oddDays(w.dailySeries, shown, w.to || null);
      return {
        data: slots.map((date, i) => {
          const o = odd[keep ? keep[i] : i];
          const v = byDate.get(date) ?? null;
          return {
            label: shortDay(date),
            value: v,
            ...(slotPrior ? { prior: slotPrior[i] } : {}),
            full: byDate.has(date) ? shortDay(date) : `${shortDay(date)} · no check`,
            noCheck: !byDate.has(date),
            ...(o && v != null
              ? {
                  odd: o,
                  note: oddTip(`${WEEKDAY_SHORT[weekdayIndex(date)]} ${shortDay(date)}`, date, money(v, 'compact'), o, (x) => money(x, 'compact')),
                }
              : {}),
          };
        }),
        ...(slotPrior ? { priorLabel: priorWords } : {}),
        xLabel: 'day',
        yLabel: 'taken',
        unit: 'taken',
        format: (v, d) => money(v, 'compact', d),
        measureLabel: 'Taken',
        // Filtering hides the 7-day trail (no `read`): its points average every weekday.
        measures: tillMeasures(w, slots, money, picked ? undefined : read, ctx.days),
        // Read a stretch (r108 g3): the drawn days, as the gateway keyed them; filtered, the picked ones only.
        stretch: (a, b) => {
          const priorDays = slotPrior && w.prior ? daysBetween(w.prior.from, w.prior.to) : null;
          const r = readStretch(w, slots, a, b, priorDays && keep ? keep.map((i) => priorDays[i]) : priorDays);
          return r ? stretchWords(r, money) : undefined;
        },
        stretchFrom: (a) => halfWords(slots[a] ?? ''),
      };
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
          { key: 'taken', label: 'Taken', numeric: true, bar: true as const },
          ...(counted ? [{ key: 'checks', label: 'Checks', numeric: true, bar: true as const }] : []),
        ],
        rows: (picked ? w.dailySeries.filter((d) => picked.includes(weekdayIndex(d.date))) : w.dailySeries).map((d) => ({
          key: d.date,
          cells: [
            shortDay(d.date),
            money(d.revenue, 'table'),
            ...(counted ? [figure(d.checks)] : []),
          ],
          // The day sorts by its ISO date, so A to Z is first day to last.
          raw: [d.date, d.revenue ?? null, ...(counted ? [d.checks ?? null] : [])],
        })),
        // Every day that rang up a check: `more` says the rest are absent, not that rows were cut.
        whole: true,
        more: picked
          ? undefined
          : w.dailySeries.length < w.days
            ? `${w.dailySeries.length} of the ${w.days} days in the window rang up a check; the rest are absent rather than zero.`
            : undefined,
      }));
    // "Running total" (r114 g3): by day whatever the grain, and only measures that sum. The prior is
    // laid slot for slot; across uneven coverage its takings would not cover the same checks, so that
    // line is left out and said, as is a prior the till only partly covers (`priorBeganAt`).
    const notDrawn = yearly ? 'The same weeks last year are not drawn' : 'The window before is not drawn';
    const getRunning = once((): NonNullable<AnalysisView['running']> => {
      const nowDays = new Map(w.dailySeries.map((d) => [d.date, d]));
      const priorDays = new Map((w.prior?.dailySeries ?? []).map((d) => [d.date, d]));
      const priorSpan = ctx.compare && w.prior ? daysBetween(w.prior.from, w.prior.to) : null;
      const began =
        ctx.compare && w.priorBeganAt
          ? `${notDrawn}: the till's first check is on ${shortDay(w.priorBeganAt)}, inside it.`
          : null;
      const last = shown.length - 1;
      type Day = { revenue: number | null; checks?: number | null } | undefined;
      const line = (
        key: 'takings' | 'checks',
        label: string,
        unit: string,
        format: CatSeries['format'],
        of: (d: Day) => number | null | undefined,
        priorWhy: string | null,
        stopAtUnknown = false,
      ) => {
        // Only the line drawn is built: offering the drawing reads the keys alone (Cutting.tsx `offered`).
        const built = once(() => {
          const r = runningOf(shown, (date) => of(nowDays.get(date)), priorWhy ? null : priorSpan, (date) => of(priorDays.get(date)), stopAtUnknown);
          const dark = r.now.findIndex((v) => v === null);
          const gap = gapAtLastWholeDay(r);
          const series: CatSeries = {
            data: shown.map((date, i) => ({
              label: shortDay(date),
              value: r.now[i],
              ...(r.prior ? { prior: r.prior[i] } : {}),
              full: i === last ? `${shortDay(date)} · so far today` : shortDay(date),
              // Today is still trading: its point rides the dashed part segment, never the solid line.
              ...(i === last && last > 0 ? { part: true } : {}),
            })),
            ...(r.prior ? { priorLabel: `${yearly ? `the same ${w.days} days last year` : `the prior ${w.days} days`}, summed the same way` } : {}),
            xLabel: 'day',
            yLabel: unit,
            unit,
            format,
          };
          return {
            series,
            said: [
              ...(priorWhy ? [priorWhy] : []),
              ...(dark >= 0 ? [`The line stops at ${shortDay(shown[dark])}: that day's checks carried no total, so the sum is not known from there on.`] : []),
              ...(gap ? [gapWords(gap, format, yearly ? 'the same weeks last year' : undefined)] : []),
            ],
          };
        });
        return {
          key,
          label,
          get series() {
            return built().series;
          },
          get said() {
            return built().said;
          },
        };
      };
      const uneven = unpriced > 0 || (w.prior?.unpriced ?? 0) > 0;
      const takingsWhy =
        began ??
        (priorSpan && uneven
          ? `${notDrawn}: ${countOf(unpriced, 'check', 'checks')} in this window and ${countOf(w.prior?.unpriced ?? 0, 'check', 'checks')} in ${yearly ? 'last year’s' : 'the prior'} carried no total, so the two lines would not cover the same checks.`
          : priorSpan && w.prior?.revenue == null
            ? `${notDrawn}: none of its days could be stated.`
            : null);
      const checksWhy =
        began ??
        (priorSpan && [...priorDays.values()].some((d) => d.checks == null)
          ? `${notDrawn}: its days carry no check count.`
          : null);
      const lines: NonNullable<AnalysisView['running']> = [];
      if (w.revenue != null)
        lines.push(line('takings', 'Takings', 'taken so far', (v, d) => money(v, 'compact', d), (d) => d?.revenue, takingsWhy, true));
      if (counted && w.dailySeries.length > 0)
        lines.push(line('checks', 'Checks', 'checks so far', (v) => figure(v), (d) => d?.checks, checksWhy));
      return lines;
    });
    // "What moved it" (r114 g2): the same whole days and the same refusals as "Against the prior window".
    const bridge = ctx.compare && compareOffered(ctx.days) ? bridgeOf(w, unpriced, (v, d) => money(v, 'compact', d), yearly) : undefined;
    return {
      get cats() {
        return getCats();
      },
      // Filtered (r115 g1): the heat map keeps only the picked weekdays' rows; the running total and the
      // bridge sum every weekday, so they are not offered.
      get matrix() {
        const m = getMatrix();
        if (!picked) return m;
        const rows = picked.map((i) => WEEKDAY_SHORT[i] as string);
        return { ...m, rows, cells: m.cells.filter((c) => rows.includes(c.row)) };
      },
      get running() {
        return picked ? undefined : getRunning();
      },
      ...(bridge && !picked ? { bridge } : {}),
      get table() {
        return getTable();
      },
      figures,
      notes: [...notes, ...pricedWords],
      basis,
    };
  },
});

/**
 * A house with no time zone has no day to file anything on (ADR 0296): the
 * register states no figure and says so, with the way to set it.
 */
/** A register waiting on a setting, not on data. */
export const ZONE_FIRST: Fig = { label: 'Needs the house time zone', value: EM };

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
  /**
   * Why a figure is withheld: an order in its window carries no recorded cost
   * (the purchases goal's own sentence). Null where it was summed whole.
   */
  unread?: {
    spendLast30d: string | null;
    spendPrev30d: string | null;
    projectedNext4Weeks: string | null;
    committedOpenOrders: string | null;
  };
}

const unreadOf = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

const pacing = analysis<PacingRegister>({
  title: 'Spend pacing',
  register: 'cashflow register',
  answers: 'Whether buying is running hot or cold against the month before',
  window: () => '180 days of purchasing, in two 30-day windows',
  path: (rid) => `/analytics/cashflow/${rid}`,
  // What the house paid its vendors is money and suppliers (ADR 0348): staff
  // keep the page, and this register is held back for them, never asked.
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
      unread: {
        spendLast30d: unreadOf(obj(d.unread).spendLast30d),
        spendPrev30d: unreadOf(obj(d.unread).spendPrev30d),
        projectedNext4Weeks: unreadOf(obj(d.unread).projectedNext4Weeks),
        committedOpenOrders: unreadOf(obj(d.unread).committedOpenOrders),
      },
    };
  },
  view: (c, ctx) => {
    const money = moneyIn(ctx.currency);
    const figures = [
      { label: 'Pace', value: pct(c.paceDeltaPct), note: 'Needs two comparable 30-day windows' },
      {
        label: 'Committed, not yet delivered',
        value: money(c.committedOpenOrders),
        note: c.unread?.committedOpenOrders ?? undefined,
      },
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
      ) : c.unread?.projectedNext4Weeks ? (
        <>No projection: {c.unread?.projectedNext4Weeks}</>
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
        glance: ZONE_FIRST,
        figures: figures.slice(1),
        notes: [],
        basis: [],
      };
    // Two invisible bars are not a chart. The orders are read whole (ADR
    // 0292), so two zeros are a quiet stretch, never a read that came back
    // empty; the sentence is the honest rendering and names WHICH windows.
    // A window withheld over an order with no recorded cost is not drawn: a
    // bar beside a missing one would read as a pace, and the purchases goal
    // refuses the same window. The sentence says which window and why.
    const withheld = c.unread?.spendLast30d ?? c.unread?.spendPrev30d;
    if (withheld)
      return {
        say: withheld,
        glance: { label: 'Pace not known, open orders', value: figure(c.openOrderCount) },
        figures: [
          { label: 'Last 30 days', value: money(c.spendLast30d), note: c.unread?.spendLast30d ?? undefined },
          { label: 'The 30 before', value: money(c.spendPrev30d), note: c.unread?.spendPrev30d ?? undefined },
          ...figures,
        ],
        notes,
        basis,
      };
    if (c.spendLast30d === 0 && c.spendPrev30d === 0)
      return {
        say: withStep(
          'No delivered purchase order falls in either 30-day window, so there is no pace to draw — two bars at zero would say the same thing less clearly.',
          'orders',
        ),
        glance: c.openOrderCount ? { label: 'Open orders', value: figure(c.openOrderCount) } : undefined,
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
        format: (v, d) => money(v, 'compact', d),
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
      glance:
        !c.spendLast30d && !c.spendPrev30d && !c.committedOpenOrders && !c.openOrderCount && !c.unread?.committedOpenOrders
          ? 'quiet'
          : undefined,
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
        glance: ZONE_FIRST,
        figures: [],
        notes: [],
        basis: [],
      };
    if (w.weekdayProfile.length === 0 && w.uncountedOnly)
      return {
        // Lines exist; none carries a bottle figure (ADR 0297). Not an absence, so not said as one.
        say: 'Consumption is logged, but no line carries a bottle figure, so the week has no shape to draw.',
        glance: { label: 'Pours carry no bottle figure', value: EM },
        empty: 'No pours read this week',
        figures: [],
        notes: [],
        basis: [...basis, w.basis?.units],
      };
    if (w.weekdayProfile.length === 0)
      return {
        say: withStep(
          'No consumption is recorded in the last 90 days, so the week has no shape yet.',
          'consumption',
        ),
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
    // With fewer than two weekdays measured there is nothing to rank, and no
    // weekday "shares" an extreme: say that, not a tie (R-F10 leaves a weekday
    // with no line out of the profile, so one measured weekday is reachable).
    // Checked before `shared`: a lone weekday says so whether or not the
    // gateway flagged a tie (r109 reports-r109-7).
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
        say: withStep(
          'Every weekday reads zero over the last 90 days — the consumption log recorded no movement, so the week has no shape to draw yet.',
          'consumption',
        ),
        glance: { label: 'Bottles moved in 90 days', value: figure(0) },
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
  /**
   * The days the house has records for (r36 reports gap 1). `young` is true
   * under two of each weekday: nothing is projected, and the page says why
   * rather than "no model fitted".
   */
  observed?: { young: boolean; observedDays: number | null } | null;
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
      observed: d.observed
        ? { young: obj(d.observed).young === true, observedDays: num(obj(d.observed).observedDays) }
        : null,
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
    if (a.forecast.length === 0 || a.modelFitted === false) {
      // A house younger than two of each weekday is not "no model fitted":
      // the gateway did not try (r39 walk, on r36 gap 1).
      const young = a.observed?.young === true;
      const why = young ? 'Too few days of records to project from' : 'No model fitted this history';
      return {
        // The way in only when the history holds no consumption at all; a
        // history with movement that no model fitted is not a missing feed.
        say: young
          ? `Nothing is projected yet: the house has ${a.observed?.observedDays == null ? 'too few' : figure(a.observed.observedDays)} days of records, and a forecast needs two of each weekday.`
          : a.history.values.some((v) => (v ?? 0) !== 0)
            ? 'Nothing is projected: no model fitted this history, so no line is drawn and no total is claimed.'
            : withStep(
                'Nothing is projected: no model fitted this history, so no line is drawn and no total is claimed.',
                'consumption',
              ),
        glance: !young && a.history.values.some((v) => (v ?? 0) !== 0) ? { label: 'No model fitted this history', value: EM } : undefined,
        figures: [
          { label: `Next ${a.horizon} days`, value: EM, note: why },
        ],
        notes: [],
        basis,
      };
    }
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
