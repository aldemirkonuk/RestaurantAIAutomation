/**
 * The one shape every analysis reduces to before it is drawn.
 *
 * Pass one gave each register its own component, which meant each register
 * also owned its own chart. The founder asked for the opposite: *"we should
 * ask them either to change the type of graph or to change the graph or the
 * data analysis itself"* — a cutting whose drawing and whose subject are both
 * the reader's choice. That is only possible if every analysis speaks one
 * language, so each catalogue entry turns its payload into an `AnalysisView`
 * and the renderer decides how to draw it.
 *
 * Two properties of this shape are load-bearing rather than convenient:
 *
 *  1. **`say` outranks every drawing.** When the true answer must be said and
 *     not drawn — no POS check has ever landed, every weekday reads zero, no
 *     model would fit — the builder sets `say` and NOTHING is plotted, whatever
 *     graph type the reader picked. An empty axis claims the restaurant did
 *     nothing; a sentence says which register is empty. One rule, enforced in
 *     one place, instead of eleven components each remembering it.
 *  2. **A missing series is not an empty series.** `cats`, `points` and
 *     `matrix` are absent when the analysis cannot be drawn that way at all;
 *     an individual `value: null` inside them is a gap in a series that exists.
 *     The plots skip nulls (`connectNulls={false}`, a blank heat cell) rather
 *     than resting them on the floor at zero.
 */

import type { BridgeAnswer } from './rp-bridge';
import type { ReactNode } from 'react';

/** One point of a categorical or dated series. `null` is a gap, never a zero. */
export interface Cat {
  label: string;
  value: number | null;
  /** A model's expectation for the same slot — drawn dashed, never solid. */
  projected?: number | null;
  /** The same slot of the window just before this one — drawn dashed beside the measured value. `null` is a gap, never a zero. */
  prior?: number | null;
  /** Long form for the tooltip when `label` is abbreviated for the axis. */
  full?: string;
  /** The till rang no check this day: a stated absence, which the tip says as such, not as "not stated". */
  noCheck?: boolean;
  /** An edge week or month that does not hold its whole span: its bar is drawn lighter, and `full` says so. */
  part?: boolean;
  /** A bullet bar's tick (r110 g3), on the same scale as `value`: where a schedule says the bar should be by now. `null`/absent: no tick. */
  mark?: number | null;
  /** One more sentence for the tooltip: why there is no tick, the projection, the figures behind the bar. */
  note?: string;
  /**
   * A day out of the ordinary for its weekday in this window (r115 g2, `rp-odd`): ringed on the drawing.
   * `usual` is the median of the `n` other same-weekday trading days it was judged against.
   */
  odd?: { dir: 'high' | 'low'; usual: number; n: number };
}

/** A rule drawn across a plot, and the words for why it is there. */
export interface Ref {
  y?: number;
  x?: string | number;
  label: string;
}

/** A figure in words. `digits` is sent by a small value axis only, so its ticks never read alike (`axisDigits`). */
export type AxisFormat = (v: number, digits?: number) => string;

/**
 * A second (or third) thing measured at the very same points as `data`, for
 * the bars-and-line drawing. `values[i]` belongs to `data[i]`; `null` is a gap
 * (no row was recorded), never a zero. The primary measure is NOT repeated
 * here — it is `data[].value`, named by the series' own `yLabel`/`unit`.
 */
export interface Measure {
  key: string;
  /** The reader's words for it: "Days seen", "Checks". */
  label: string;
  /** The noun after the number. Two measures share an axis only when this is identical. */
  unit: string;
  format: AxisFormat;
  values: Array<number | null>;
  /** Words a tooltip puts after `values[i]` ("over 5 trading days"); a gap's reason when it is null. */
  tips?: Array<string | null>;
  /** One sentence printed under the drawing while this measure is drawn. */
  note?: string;
  /**
   * Offered only while a ranking is drawn from this end (r111 g1): a running
   * share is a sum from the top, so it means nothing read from the bottom.
   * Absent: offered from either end.
   */
  end?: 'high' | 'low';
  /** A fixed scale for this measure's own axis (a share runs 0 to 1). Absent: the axis fits the values. */
  domain?: [number, number];
}

export interface CatSeries {
  data: Cat[];
  /** The reader's words for the primary measure in the bars-and-line picker; defaults to `yLabel`. */
  measureLabel?: string;
  /** More measures at the same points. Absent: this cutting cannot be bars-and-line. */
  measures?: Measure[];
  xLabel: string;
  yLabel: string;
  /** The noun a tooltip puts after the number — "taken", "bottles/day". */
  unit: string;
  /** How a value is written out in the tooltip. */
  format: AxisFormat;
  /** Reference lines the SERVER produced. Never one we computed here. */
  refs?: Ref[];
  /** The words for `Cat.mark` ("where the schedule says it should be by now"); present when ticks are drawn. */
  markLabel?: string;
  /** True when `projected` carries a second, dashed series. */
  projectedLabel?: string;
  /** The reader's words for the `prior` series ("the prior 30 days"); present only when one is drawn. */
  priorLabel?: string;
  /**
   * "Read a stretch" (r108 g3): the slots `a..b` of `data`, either order, said
   * in one line. Absent: the drawing offers no stretch (only the till does, and
   * never on a withheld read). Undefined from it: nothing can be said.
   */
  stretch?: (a: number, b: number) => string | undefined;
  /** The prompt once a first day is tapped on the single-pointer path. */
  stretchFrom?: (a: number) => string;
  /**
   * A ranking (r110 g2): `data` is EVERY ranked row, and the drawing cuts it
   * (`rp-rank.ts`): `cap` rows on a card, every row in full screen, ties kept.
   * `noun` and `by` make the caption ("12 of 37 wines, highest margin first");
   * `ends` offers Highest / Lowest. Absent: the series is not a ranking.
   */
  rank?: { cap: number; noun: string; by: string; ends?: boolean };
}

/** A point's mark (r111 g3): the menu-engineering quadrant, never by colour alone. */
export type PointShape = 'star' | 'diamond' | 'square' | 'circle';

export interface Point {
  x: number;
  y: number;
  name: string;
  /** The mark, from the SERVER's own filing of the point; absent: a hollow ring (filed nowhere). */
  shape?: PointShape;
  /** The tip's words for what the point is ("Star") and what to do about it (the server's action). */
  kind?: string;
  note?: string;
}

export interface PointSeries {
  data: Point[];
  xLabel: string;
  yLabel: string;
  formatX: (v: number) => string;
  formatY: AxisFormat;
  refX?: number | null;
  refY?: number | null;
  /**
   * The words in the four corners the rules make (r111 g3). Present only when
   * both rules are the engine's medians: with no rule there is no corner.
   */
  corners?: { topRight: string; topLeft: string; bottomRight: string; bottomLeft: string };
}

/** One cell of a heat map. `value: null` means no row was recorded for it. */
export interface Cell {
  row: string;
  col: string;
  value: number | null;
  /** What the cell is, in words, for its tooltip and its accessible name. */
  title: string;
  /** Why a null cell has no figure, when it is not "nothing recorded" (r114 g1: takings not known). */
  absent?: string;
}

export interface MatrixSeries {
  rows: string[];
  cols: string[];
  cells: Cell[];
  xLabel: string;
  yLabel: string;
  unit: string;
  format: (v: number) => string;
}

export interface TableSpec {
  /**
   * `bar` (r112 g4): draw a bar from zero behind each figure, scaled over the whole column. Only on a
   * whole table, and never on a ratio or an average column, where a bar from zero invites a sum.
   */
  cols: Array<{ key: string; label: string; numeric?: boolean; bar?: true }>;
  /**
   * `raw` (r112 g3): each cell's value before it was printed, one per column, null where the cell is
   * an em dash. A table sorts by these, never by the printed strings.
   */
  rows: Array<{ key: string; cells: string[]; raw?: Array<number | string | null> }>;
  /**
   * The table holds every row of the register (r112 g3). Only a whole table sorts: a table showing 40
   * of N, or the riskiest few, would rank the shown rows as if they were all of them. `false` says why
   * on its headers; absent, the register has not opted in.
   */
  whole?: boolean;
  /** Printed under the table when it shows only part of a longer register. */
  more?: string;
}

/** One labelled figure of record. `value` is already formatted (or the dash). */
export interface Fig {
  label: string;
  value: string;
  /** Why it is a dash, shown on hover when it is one. */
  note?: string;
}

export interface AnalysisView {
  /** When set, this sentence IS the rendering. No chart is drawn. */
  say?: ReactNode;
  /** The read was kept from this reader by role: the card offers no compare over it. */
  withheld?: boolean;
  /**
   * What the register's one row says when its first figure would mislead:
   * `unread`: every read behind it failed, so it is a failure, never an empty register.
   * `quiet`: figures of nothing recorded yet. A `Fig`: the answer, or the thing to put
   * right, that `say` states in words. Absent with `say`: the register is empty.
   */
  glance?: 'unread' | 'quiet' | Fig;
  /** Some, not all, of the reads behind it failed: the row says so beside its figure. */
  partUnread?: boolean;
  /** With `say`: a short plain line shown above it, and the cutting keeps its slot instead of folding to a strip. */
  empty?: string;
  cats?: CatSeries;
  points?: PointSeries;
  matrix?: MatrixSeries;
  table?: TableSpec;
  /**
   * "Running total" (r114 g3, `rp-running.ts`): one line per measure that sums
   * (takings, checks), each with the sentences said under it (how far ahead of
   * the window before, or why the window before is not drawn). Absent: the
   * drawing is not offered.
   */
  running?: Array<{ key: 'takings' | 'checks'; label: string; series: CatSeries; said: string[] }>;
  /**
   * "What moved it" (r114 g2): the change against the compared window, weekday by
   * weekday, or the sentence saying why it is not broken down. Absent when nothing
   * is compared, and then the drawing is not offered.
   */
  bridge?: BridgeAnswer;
  /** Replaces the table rendering for an analysis whose rows are not a grid. */
  node?: ReactNode;
  figures: Fig[];
  /** Sentences printed under the drawing — caveats, counts, what is off-plot. */
  notes: ReactNode[];
  /**
   * Why `cats`/`points`/`matrix` are absent, in the register's own words.
   * When the reader's drawing needs the missing shape, this sentence is said
   * IN PLACE of the generic "cannot be drawn as …" line, and is not repeated
   * from `notes` below it (Cutting.tsx `Body`). Put the same value in `notes`
   * so a table or figure drawing still says it.
   */
  undrawn?: ReactNode;
  /** The SERVER's own `basis` strings, verbatim. Nulls are dropped. */
  basis: Array<string | null | undefined>;
}
