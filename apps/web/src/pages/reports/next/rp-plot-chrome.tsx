/**
 * The parts of the plot module that draw no chart: the four honest states, the
 * basis line, figures of record, the heat grid and the plain table. They live
 * apart from `rp-plot.tsx` so the page can paint these without waiting for
 * recharts to parse (r104 g4); `rp-plot.tsx` re-exports them unchanged.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { turn } from '@/lib/mudavym';
import { EM, failureLine, type Failure } from './rp-format';
import { workingLines } from './rp-working-words';
import type { Fig, MatrixSeries, TableSpec } from './rp-view';
import { nextSort, sortRows, sortable, unsortedWhy, type TableSort } from './rp-table-sort';
import { tableBars } from './rp-table-bars';
import type { RankEnd } from './rp-rank';
import { heatFit, ROW_HEAD, type HeatFit } from './rp-heat-fit';

/* ───────────────────────────────────────────── the four honest states ──── */

/** A register in flight. Bars, because something IS coming. */
export function Waiting({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: 'grid', gap: 6 }} role="status" aria-label="Reading the register">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rp-skel" style={{ height: 10, width: `${94 - i * 13}%` }} />
      ))}
    </div>
  );
}

/** A register that answered and had nothing in it. A real, quiet empty. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="rp-quiet">{children}</p>;
}

/** A register that refused or broke. Words, and a retry only when one helps. */
export function Refused({
  register,
  failure,
  onRetry,
}: {
  register: string;
  failure: Failure;
  onRetry: () => void;
}) {
  return (
    <div role="status" style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
      <p className="rp-note">{failureLine(register, failure)}</p>
      {!failure.forbidden && (
        <button type="button" className="rp-mini rp-ink rp-focus" onClick={onRetry}>
          Read it again
        </button>
      )}
    </div>
  );
}

/**
 * One register, four surfaces. Every cutting on the sheet goes through this,
 * so no block can accidentally render a failure as an empty chart.
 */
export function RegisterBody<T>({
  register,
  loading,
  failure,
  data,
  onRetry,
  children,
}: {
  register: string;
  loading: boolean;
  failure: Failure | null;
  data: T | undefined;
  onRetry: () => void;
  children: (value: T) => ReactNode;
}) {
  if (failure) return <Refused register={register} failure={failure} onRetry={onRetry} />;
  if (loading || data === undefined) return <Waiting />;
  return <>{children(data)}</>;
}

/* ─────────────────────────────────────── "show the working" (the basis) ── */

/**
 * The line back to the data — and it is the SERVER'S sentence, not ours.
 * Every analytics endpoint returns a `basis` describing the rows it actually
 * covered (`financial.basis.revenue`, `menuEngineering.basis.margin`), written
 * precisely because a hand-written basis once claimed "on-hand qty × WAC" for
 * a figure computed from WAC on 2 rows in 72. Reprinting it is the only
 * version of this line that cannot go stale; it is reprinted in the house's
 * words (`workingLines`), which change the vocabulary and never the claim.
 */
export function Working({
  lines,
  defaultOpen = false,
}: {
  lines: Array<string | null | undefined>;
  /** Open on first paint. The flat view starts open: it has the room. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // The server's sentences, in the house's words (rp-working-words.ts, #1156):
  // the lineage stays, the table names and payload fields do not.
  const real = workingLines(lines);
  if (real.length === 0) return null;
  return (
    <div style={{ marginTop: 'auto' }}>
      <button
        type="button"
        className="rp-eyebrow rp-ink rp-focus rp-no-drag rp-working-toggle rp-hit"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{ background: 'transparent', border: 0, cursor: 'pointer' }}
      >
        {open ? 'Hide the working' : 'Show the working'}
      </button>
      <div
        className="rp-working"
        data-open={open}
        style={{ transitionDuration: `${turn.ms}ms`, transitionTimingFunction: turn.easing }}
      >
        <div>
          <ul style={{ margin: '4px 0 0', padding: '0 0 0 14px', display: 'grid', gap: 3 }}>
            {/* Keyed by position AND text: a server can return the same
                sentence twice, and a text-only key collapsed the pair into one. */}
            {real.map((l, i) => (
              <li key={`${i}:${l}`} className="rp-cap">
                {l}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────── figures of record ─────── */

/** One labelled figure. Tabular mono; an unknown is the dash, always. */
const NBSP = '\u00a0';

export function FigureRow({
  label,
  value,
  note,
  held = false,
}: {
  label: string;
  value: string;
  note?: string;
  /** Not shown for this drawing: on a phone its row keeps the space (hidden), elsewhere it is not drawn. */
  held?: boolean;
}) {
  const unknown = value === EM;
  return (
    <div className="rp-fig" data-held={held ? '' : undefined} aria-hidden={held ? true : undefined}>
      {/* A held row says nothing (a non-breaking space), so the figure is never on the page twice. */}
      <dt>{held ? NBSP : label}</dt>
      <dd data-unknown={unknown} title={unknown ? note : undefined}>
        {held ? NBSP : value}
      </dd>
    </div>
  );
}

/**
 * The "one figure" drawing: the analysis reduced to its headline number.
 * An unknown stays an em dash at any size — a big dash is the point.
 */
export function BigFigure({ fig, window }: { fig: Fig; window: string }) {
  const unknown = fig.value === EM;
  return (
    <div className="rp-big">
      <span className="rp-eyebrow">{fig.label}</span>
      <strong className="rp-big__value" data-unknown={unknown} title={unknown ? fig.note : undefined}>
        {fig.value}
      </strong>
      <span className="rp-cap">{window}</span>
    </div>
  );
}


/**
 * The heat map — a real table, for the reasons in this file's header.
 *
 * The ramp is one hue: the seal at an opacity proportional to the cell's share
 * of the largest cell. A cell with NO recorded row is left as blank paper with
 * a hairline, because "nobody rang anything up" and "the quietest service of
 * the quarter" must not look like each other.
 */
export function HeatGrid({ series }: { series: MatrixSeries }) {
  const { rows, cols, cells, xLabel, yLabel, unit, format } = series;
  const byKey = new Map(cells.map((c) => [`${c.row}|${c.col}`, c]));
  const known = cells.map((c) => c.value).filter((v): v is number => v != null);
  const max = known.length > 0 ? Math.max(...known) : 0;
  // r113 g2: laid flat, the cells fill the slot (rp-heat-fit.ts). On the card nothing is measured or set.
  const wrap = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<HeatFit | null>(null);
  const [nCols, nRows] = [cols.length, rows.length];
  useEffect(() => {
    const el = wrap.current;
    if (!el || !el.closest('.rp-flat__slot') || typeof ResizeObserver === 'undefined') return;
    // offsetWidth/Height include the scrollbars, so one appearing cannot resize what is being measured.
    const measure = () => setFit(heatFit({ width: el.offsetWidth, height: el.offsetHeight, cols: nCols, rows: nRows }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [nCols, nRows]);
  const fitted = fit
    ? ({
        '--rp-heat-w': `${fit.w}px`,
        '--rp-heat-h': `${fit.h}px`,
        '--rp-heat-head': `${ROW_HEAD}px`,
        width: fit.tableWidth,
      } as CSSProperties)
    : undefined;
  return (
    <div className="rp-heat-wrap" ref={wrap}>
      <table className="rp-heat" data-fitted={fit ? 'true' : undefined} style={fitted}>
        <caption className="rp-cap" style={{ textAlign: 'left', paddingBottom: 4 }}>
          {yLabel} against {xLabel}, in {unit}. A blank cell is a day with nothing recorded, not a
          day of nothing.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="rp-heat__corner">
              <span className="rp-eyebrow">{yLabel}</span>
            </th>
            {cols.map((c, i) => (
              <th key={c} scope="col" className="rp-heat__col">
                <span className="rp-heat__label" data-thin={fit && i % fit.every !== 0 ? 'true' : undefined}>
                  {c}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r}>
              <th scope="row" className="rp-heat__row">
                {r}
              </th>
              {cols.map((c) => {
                const cell = byKey.get(`${r}|${c}`);
                const v = cell?.value ?? null;
                const t = v == null || max <= 0 ? 0 : v / max;
                return (
                  <td
                    key={c}
                    className="rp-heat__cell"
                    data-blank={v == null}
                    title={cell ? `${cell.title} — ${heatWords(v, format, unit)}` : undefined}
                    aria-label={cell ? `${cell.title}, ${heatWords(v, format, unit)}` : undefined}
                  >
                    <span style={{ opacity: v == null ? 0 : 0.1 + 0.9 * t }} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A heat cell's figure in words; a cell with no value is "nothing recorded", never a formatted null. */
function heatWords(v: number | null, format: (n: number) => string, unit: string): string {
  return v == null ? 'nothing recorded' : `${format(v)} ${unit}`;
}

/** The plain register: rows as they are, already formatted, dashes intact. */
const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const;

/**
 * The plain register as rows. A whole table with raw values (r112 g3) sorts by
 * any column: the header is a button with `aria-sort`, and the rows re-order at
 * once (MOTIONS: a sort is a subject change, nothing travels). The sort is this
 * drawing's own and never saved, so full screen starts in the register's order.
 */
export function DataTable({ table }: { table: TableSpec }) {
  const [sort, setSort] = useState<TableSort | null>(null);
  const offered = sortable(table);
  const why = offered ? null : unsortedWhy(table);
  const on = offered && sort && sort.col < table.cols.length ? sort : null;
  const rows = sortRows(table.rows, on);
  const bars = useMemo(() => tableBars(table), [table]);
  return (
    <div className="rp-table-wrap">
      <table className="rp-table">
        <thead>
          <tr>
            {table.cols.map((c, i) => (
              <th
                key={c.key}
                scope="col"
                data-numeric={c.numeric}
                aria-sort={on?.col === i ? ARIA_SORT[on.dir] : undefined}
                title={why ?? undefined}
              >
                {offered ? (
                  <button
                    type="button"
                    className="rp-th-sort rp-focus"
                    data-dir={on?.col === i ? on.dir : undefined}
                    title={`Sort by ${c.label}`}
                    onClick={() => setSort((cur) => nextSort(cur, i, c.numeric === true))}
                  >
                    {c.label}
                    <span className="rp-th-sort__mark" aria-hidden="true">
                      {on?.col === i ? (on.dir === 'asc' ? '\u2191' : '\u2193') : ''}
                    </span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((cell, i) => {
                // r112 g4: a bar behind the figure, from zero, painted at its final width; the figure is the text.
                const bar = bars.get(r.key)?.get(i);
                return (
                  <td
                    key={table.cols[i]?.key ?? i}
                    data-numeric={table.cols[i]?.numeric}
                    data-unknown={cell === EM}
                    data-bar={bar ? 'true' : undefined}
                  >
                    {bar ? (
                      <>
                        <span
                          className="rp-cell-bar"
                          aria-hidden="true"
                          style={{ left: `${(bar.left * 100).toFixed(2)}%`, width: `${(bar.width * 100).toFixed(2)}%` }}
                        />
                        <span className="rp-cell-fig">{cell}</span>
                      </>
                    ) : (
                      cell
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {table.more && <p className="rp-cap">{table.more}</p>}
    </div>
  );
}

/** The most points a drawing carries; the table keeps every one (r102 M7: 365 days drew 365 recharts nodes and froze a frame). */
export const MAX_DRAWN = 150;

/* ──────────────────────────────────────────── ranked bars (r110 g2) ───── */

/**
 * A ranking's line above its drawing: how many of how many are drawn, from
 * which end ("12 of 37 wines, highest margin first"), and the Highest / Lowest
 * pill when the register offers both ends. Only when some rows are left out;
 * a drawing that holds every row says nothing here. The pill is the till
 * window's `rp-seg` (44 px, the 260 ms thumb settle, none under reduced motion).
 */
export function RankLine({
  caption,
  end,
  onEnd,
}: {
  caption: string | null;
  end: RankEnd;
  /** Absent: caption only (restock: the lowest stockout risk answers nothing). */
  onEnd?: (end: RankEnd) => void;
}) {
  if (caption == null) return null;
  const ends: Array<[RankEnd, string]> = [
    ['high', 'Highest'],
    ['low', 'Lowest'],
  ];
  return (
    <div className="rp-row rp-no-drag rp-rank" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {onEnd && (
        <div
          className="rp-seg"
          role="group"
          aria-label="Which end of the ranking"
          style={{ '--rp-n': 2, '--rp-i': end === 'high' ? 0 : 1 } as CSSProperties}
        >
          <span className="rp-seg__thumb" aria-hidden="true" />
          {ends.map(([e, word]) => (
            <button
              key={e}
              type="button"
              className="rp-seg__btn rp-focus"
              aria-pressed={end === e}
              onClick={() => onEnd(e)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      <p className="rp-plot-cap rp-rank__say" aria-live="polite">
        {caption}
      </p>
    </div>
  );
}
