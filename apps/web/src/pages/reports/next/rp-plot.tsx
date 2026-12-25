/**
 * The plotting kit — recharts (already a dependency, `apps/web/package.json`)
 * dressed in the İznik/paper tokens so a chart reads on both grounds without a
 * second palette. The seal is the ONE chromatic colour (ADR 0042): every
 * series is `--seal`, every rule and axis is paper or ink. No categorical
 * rainbow, because a rainbow would be nine more brand hues.
 *
 * Four rules the components below enforce rather than document:
 *
 *  1. A register that has not answered draws SKELETONS; a register that
 *     answered "unknown" draws an EM DASH. They are never the same element —
 *     a shimmering bar that means "failed" is the absence-reported-as-health
 *     fault in visual form.
 *  2. A chart with no producer is an honest sentence, not an empty axis. An
 *     empty plot frame reads as "the restaurant did nothing", which is a
 *     claim; `<Nothing>` says which register is empty instead.
 *  3. **Every plot names its axes and its unit.** A number with no unit is a
 *     number the reader has to guess at, and a guess about money is expensive.
 *     Both axes are named in ONE caption above the plot (never a rotated
 *     title on the axis, which sat on the tick labels); the tooltip repeats
 *     the unit in words.
 *  4. **A reference line is the SERVER's threshold or it does not exist.** The
 *     quadrant crosshair is `menuEngineering.medians`; the forecast seam is
 *     where measurement stops. Nothing on this page draws a rule we invented.
 *
 * The heat map is the one drawing that is not recharts. Recharts 2.x has no
 * heat-map primitive, and the two ways of faking one (a ScatterChart of fat
 * squares, or a stacked bar) both lose the row and column headers that make a
 * calendar readable — and neither can tell a day with no takings apart from a
 * day nobody recorded. It is a real `<table>` instead: headers are headers,
 * every cell states its own date and figure, an unrecorded cell is blank paper
 * rather than the coldest colour on the ramp, and the whole thing is legible to
 * a screen reader without a second description.
 */

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Customized,
  LabelList,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Symbols,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { tipMotion, useAfterPaint, useDrawIn } from './rp-draw';
import { EM, MONO, axisDigits } from './rp-format';
import { choose, planCombo, type ComboPick, type ComboPlan, type ComboRow } from './rp-combo';
import type { AxisFormat, Cat, CatSeries, Point, PointSeries, Ref } from './rp-view';
import type { Bridge, BridgeBar } from './rp-bridge';
import { NO_STRETCH, stretchSpan, stretchStep } from './rp-stretch';
import { zoomAllLabel, zoomKey, zoomNote, zoomOffered, zoomSeries, zoomSpan, zoomStep } from './rp-zoom';

// Re-exported so `./rp-plot` still names everything; the chart-free parts live
// in `rp-plot-chrome.tsx`, which the page loads without recharts.
export * from './rp-plot-chrome';
// integ 2026-11-28: MAX_DRAWN and RankLine (#2632) live in the chart-free chrome, so Cutting reads them without recharts (#2041).
import { MAX_DRAWN } from './rp-plot-chrome';

/* ─────────────────────────────────────────────────── shared chrome ─────── */

/** The smallest type on a plot: a tick, a reference label (N-03, 11 px floor). */
const TICK_PX = 11;

const AXIS = {
  stroke: 'transparent',
  tick: { fill: 'var(--ink-4)', fontSize: TICK_PX, fontFamily: MONO, fontVariantNumeric: 'tabular-nums' },
  tickLine: false,
  axisLine: false,
} as const;

/**
 * Room for the first x label on a line or an area. Its centre sits on the
 * plot's left edge, so half of "Oct 20" used to print over the "$0" of the
 * value axis. Twenty pixels clears half of a six-glyph label at tick size.
 * The right is for the last label, centred on the plot's right edge, whose
 * second half used to run out of the svg ("Sat" ended a pixel past the plot).
 * Bars keep their band padding and need none.
 */
export const X_ORIGIN_PAD = { left: 20, right: 14 } as const;

/** A hairline at 6% ink: the grid is there to be read against, not looked at. */
const GRID = { stroke: 'var(--ink-1)', strokeOpacity: 0.06 } as const;

/** The hover crosshair: one 1 px hairline in ink, not a second colour. */
const CROSSHAIR = { stroke: 'var(--ink-3)', strokeWidth: 1 } as const;

/** Where measurement stops: a solid 1 px divider (the dashed rule is for thresholds the server sent). */
const SEAM = { stroke: 'var(--ink-3)', strokeWidth: 1 } as const;

const RULE = { stroke: 'var(--ink-3)', strokeDasharray: '2 3' } as const;

/** One mono glyph at tick size, kept a touch generous: jsdom and a server render cannot measure text. */
const TICK_GLYPH_PX = TICK_PX * 0.62;

/**
 * A value axis's width, from its widest tick label (N-03), so a long figure
 * never runs under the plot's edge and a short one does not waste the left
 * gutter. `labels` are the tick strings the axis will print: the extremes of
 * the data run through the same formatter the axis uses.
 */
export function gutterFor(labels: ReadonlyArray<string>): number {
  const longest = labels.reduce((n, l) => Math.max(n, l.length), 0);
  return Math.max(32, Math.ceil(longest * TICK_GLYPH_PX) + 8);
}

/** The ticks a value axis is likely to print: zero, the extremes, and one step past the top. */
function tickLabels(values: ReadonlyArray<number | null | undefined>, format: (v: number) => string): string[] {
  const real = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (real.length === 0) return [format(0)];
  const hi = Math.max(...real);
  const lo = Math.min(...real);
  return [format(0), format(lo), format(hi), format(Math.ceil(hi * 1.2))];
}

/** A value axis's own formatter: the series', with the decimals a small axis needs (`axisDigits`). */
function axisFormat(values: ReadonlyArray<number | null | undefined>, format: AxisFormat): (v: number) => string {
  const digits = axisDigits(values);
  return (v) => format(v, digits);
}

/** Room above and beside the drawing; the titles live in the caption now, so the bottom is tight. */
const MARGIN = { top: 8, right: 8, bottom: 4, left: 2 } as const;

/**
 * The hover detail never runs past the plot's edge, where `.rp-plot` clips it
 * (audit G16, r28 gap 18). recharts keeps a tooltip at or right of the plotting
 * area's left edge (the margin and the value axis) and flips it left when it
 * would pass the right edge; a tooltip wider than the room right of that edge
 * still ran out of the box and lost its end. Bounding its width to that room,
 * and letting a long name wrap (`.rp-tip`), keeps the whole of it on the plot
 * at any cutting width. The room depends on the axis's own gutter.
 */
export function tipWrapper(gutter: number): CSSProperties {
  return { maxWidth: `calc(100% - ${MARGIN.left + gutter}px)`, zIndex: 2 };
}

/** "taken" and "₺ a day" read as "Taken, ₺ a day"; a unit that only repeats the name is left out. */
function titled(name: string, unit?: string): string {
  const head = name.charAt(0).toUpperCase() + name.slice(1);
  let u = (unit ?? '').trim();
  const n = name.trim().toLowerCase();
  // "taken" over "taken, a usual day" reads "Taken, a usual day", not "Taken, taken, a usual day".
  if (u.toLowerCase().startsWith(`${n},`)) u = u.slice(n.length + 1).trim();
  if (!u || u.toLowerCase() === n) return head;
  return `${head}, ${u}`;
}

/**
 * What a plot is drawing, said once above it (N-03). It replaces the rotated
 * title on each value axis, which sat on the tick labels: one caption in the
 * reader's reading order, 11 px, never in the way of a figure.
 */
function PlotCaption({ children }: { children: ReactNode }) {
  return <p className="rp-plot-cap">{children}</p>;
}

/* ── the legend that hides and shows a series (r109 g4) ───────────────────────
   Highcharts' legendItemClick, in this page's terms: a drawing with two or more
   series gets one button per series. View-only: held in the plot, so it is per
   cutting, separate in full screen, and gone when "Draw as" changes. Hiding
   never rescales (the y domain is fixed from every series), never moves the
   gutters, and drops the series from the hover detail and the spoken summary.
   The last series still shown cannot be hidden. */
interface LegendItem {
  key: string;
  /** The series said as a phrase: "the prior 30 days". */
  name: string;
  swatch: 'bar' | 'line' | 'dash' | 'hollow' | 'ring';
}

function useLegend(scope: string, keys: ReadonlyArray<string>) {
  const [state, setState] = useState<{ scope: string; hidden: string[]; seen: string[] }>({
    scope,
    hidden: [],
    seen: [],
  });
  const cur = state.scope === scope ? state : { scope, hidden: [], seen: [] };
  const hidden = cur.hidden.filter((k) => keys.includes(k));
  const shown = keys.filter((k) => !hidden.includes(k));
  const toggle = (k: string) =>
    setState(() => {
      if (hidden.includes(k)) return { ...cur, hidden: cur.hidden.filter((h) => h !== k) };
      if (shown.length <= 1) return cur; // One series stays drawn.
      return { ...cur, hidden: [...cur.hidden, k], seen: cur.seen.includes(k) ? cur.seen : [...cur.seen, k] };
    });
  return { hidden, shown, again: cur.seen, toggle, on: (k: string) => !hidden.includes(k) };
}

function PlotLegend({
  items,
  hidden,
  onToggle,
}: {
  items: ReadonlyArray<LegendItem>;
  hidden: ReadonlyArray<string>;
  onToggle: (key: string) => void;
}) {
  const noteId = useId();
  const lastOne = items.length - hidden.length <= 1;
  return (
    <div className="rp-legend rp-no-drag" role="group" aria-label="Series drawn">
      {items.map((it) => {
        const off = hidden.includes(it.key);
        const locked = !off && lastOne;
        return (
          <button
            key={it.key}
            type="button"
            className="rp-legend__btn rp-focus"
            data-off={off ? 'true' : undefined}
            aria-pressed={!off}
            aria-disabled={locked ? true : undefined}
            aria-describedby={locked ? noteId : undefined}
            onClick={() => onToggle(it.key)}
          >
            <span className="rp-legend__swatch" data-swatch={it.swatch} aria-hidden />
            {off ? `Show ${it.name}` : `Hide ${it.name}`}
          </button>
        );
      })}
      <span id={noteId} className="rp-sr-only">
        One series stays drawn
      </span>
    </div>
  );
}

/** The y domain every series shares, fixed from ALL of them once any is hidden. */
/** The unit after a figure: "12 checks", but "62% of takings" when the unit begins with its own sign. */
function unitTail(unit: string): string {
  return unit.startsWith('%') ? unit : ` ${unit}`;
}

function fixedDomain(values: ReadonlyArray<number | null | undefined>, anyHidden: boolean) {
  if (!anyHidden) return {};
  const top = Math.max(0, ...values.filter((v): v is number => typeof v === 'number'));
  return top > 0 ? { domain: [0, top] as [number, number] } : {};
}

/** The one-sentence reading a screen reader gets in place of the picture: the high and the low. */
export function readingOf(
  rows: ReadonlyArray<{ label: string; v: number | null | undefined }>,
  format: (v: number) => string,
  unit: string,
): string {
  const real = rows.filter((r): r is { label: string; v: number } => typeof r.v === 'number');
  if (real.length < 2) return '';
  let hi = real[0];
  let lo = real[0];
  for (const r of real) {
    if (r.v > hi.v) hi = r;
    if (r.v < lo.v) lo = r;
  }
  if (hi.v === lo.v) return `. Every point is ${format(hi.v)} ${unit}`.trimEnd();
  return `. Highest ${hi.label}, ${format(hi.v)} ${unit}; lowest ${lo.label}, ${format(lo.v)} ${unit}`.trimEnd();
}

/**
 * What the keyboard and a screen reader are told about the point the tooltip is on (r108 g2). A tooltip
 * reports its sentence here (`useSpoken`); `Plot` speaks it in one polite line, and Escape hides the tip.
 */
const PlotTip = createContext<{ say: (sentence: string) => void; hidden: boolean } | null>(null);

/** One line of a tooltip: a measure's figure, or `null` for a day that is not stated (never 0). */
export interface TipLine {
  name?: string;
  value: string | null;
  tail: string;
  /** What a null value says when it is a stated absence (a day with no check), not an unstated figure. */
  absent?: string;
}
export interface TipModel {
  head: string;
  lines: TipLine[];
  /** A sentence after the figures (a bullet bar's schedule, r110 g3). */
  note?: string;
}

/** The tip as words, in the order the eye reads it. The visible tooltip and the live line both come from the model. */
export function tipSentence(m: TipModel): string {
  const lines = m.lines.map(
    (l) => `${l.name ? `${l.name}: ` : ''}${l.value === null ? (l.absent ?? 'Not stated').toLowerCase() : `${l.value}${l.tail}`}`,
  );
  return `${m.head}. ${lines.join('; ')}${m.note ? `. ${m.note}` : ''}`;
}

/** A tooltip's sentence to the plot's live line, and gone when the tip is. Returns whether Escape has hidden it. */
function useSpoken(model: TipModel | null): boolean {
  const k = useContext(PlotTip);
  const say = k?.say;
  const sentence = model ? tipSentence(model) : '';
  useEffect(() => {
    say?.(sentence);
  }, [say, sentence]);
  return k?.hidden ?? false;
}

/**
 * The frame every recharts drawing sits in. It names itself for a screen
 * reader in words (`label`), and a drawing that can be walked by keyboard
 * (`keys`) is a group the reader can arrow through: the chart's own surface is
 * the one tab stop (recharts' `accessibilityLayer`), the tooltip follows
 * Left and Right, one polite line says what it shows, and Escape hides it. A
 * scatter has no order to walk, so it stays a picture with its table as the
 * keyboard path.
 */
function Plot({
  children,
  label,
  caption,
  held = false,
  stretch,
  keys = true,
  legend,
  zoom,
  settled = false,
  across = false,
}: {
  children: ReactNode;
  label: string;
  /** Ranked bars drawn across (r112 g1): Up and Down walk the rows too. */
  across?: boolean;
  /** The series buttons, when the drawing carries two or more (r109 g4). */
  legend?: ReactNode;
  /** The slot is drawn, the drawing is not yet (`useAfterPaint`): a heavy plot's first frame. */
  held?: boolean;
  /** What is drawn, said once above the plot (N-03). */
  caption?: ReactNode;
  /** The till's "Read a stretch" (r108 g3): its readout slot, always reserved when offered. */
  stretch?: Stretch;
  /** Arrow keys walk the points; false for a scatter. */
  keys?: boolean;
  /** Full screen's "Draw only these days" (r110 g1): its 44 px row, always reserved when offered. */
  zoom?: PlotZoom;
  /** Paint at rest: a drawing replaced by a zoom never replays `rp-grow` (MOTIONS, drawing changes). */
  settled?: boolean;
}) {
  const { ref, state: drawState } = useDrawIn();
  const state = settled ? 'settled' : drawState;
  const allRef = useRef<HTMLButtonElement>(null);
  const focusAll = zoom?.all?.focus === true;
  useEffect(() => {
    if (focusAll) allRef.current?.focus();
  }, [focusAll]);
  // r113 g4: a step replaces the drawing, so the button that was pressed is a new element; it takes focus back
  // (or All, when the step reached that edge and the pressed button is now disabled).
  const earlierRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);
  const stepFocus = zoom?.step?.focus ?? null;
  useEffect(() => {
    if (!stepFocus) return;
    const to = stepFocus === 'earlier' ? earlierRef.current : laterRef.current;
    (to && !to.disabled ? to : allRef.current)?.focus();
  }, [stepFocus]);
  const span = stretch?.state === 'read' ? stretch.span : null;
  const drawOnly = zoom?.onDraw && span && span[1] > span[0] ? span : null;
  const [said, setSaid] = useState('');
  const [hidden, setHidden] = useState(false);
  const tip = useMemo(() => ({ say: setSaid, hidden }), [hidden]);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || (across && (e.key === 'ArrowUp' || e.key === 'ArrowDown')))
      setHidden(false);
    else if (e.key === 'Escape' && said !== '' && !hidden) {
      // The tip was showing: this Escape is for it. The full-screen view reads `defaultPrevented`, so it stays up.
      e.preventDefault();
      setHidden(true);
    }
  };
  const stretchAttrs = stretch ? { 'data-stretch-id': stretch.id, 'data-stretching': stretch.span ? 'true' : 'false' } : {};
  const drawing = !held && (
    <ResponsiveContainer width="100%" height="100%" debounce={1}>
      {children as never}
    </ResponsiveContainer>
  );
  return (
    <>
      {legend != null ? (
        <div className="rp-plot-head">
          {caption != null && <PlotCaption>{caption}</PlotCaption>}
          {legend}
        </div>
      ) : (
        caption != null && <PlotCaption>{caption}</PlotCaption>
      )}
      {keys ? (
        <div
          className="rp-plot"
          role="group"
          aria-roledescription="chart"
          aria-label={label}
          ref={ref}
          data-draw={state}
          data-tip-hidden={hidden || undefined}
          onKeyDown={onKeyDown}
          onKeyDownCapture={stretch?.keyCapture}
          onPointerMove={hidden ? () => setHidden(false) : undefined}
          {...stretchAttrs}
        >
          <PlotTip.Provider value={tip}>{drawing}</PlotTip.Provider>
          <p className="rp-sr-only" aria-live="polite" data-testid="rp-plot-live">
            {hidden ? '' : said}
          </p>
        </div>
      ) : (
        <div className="rp-plot" role="img" aria-label={label} ref={ref} data-draw={state} {...stretchAttrs}>
          {drawing}
        </div>
      )}
      {stretch && (
        <p className="rp-stretch" data-stretch-id={stretch.id} data-state={stretch.state} aria-live="polite" title={stretch.words}>
          {stretch.words}
        </p>
      )}
      {zoom && (
        <div className="rp-zoom rp-no-drag" {...(stretch ? { 'data-stretch-id': stretch.id } : {})}>
          {zoom.all && (
            <button ref={allRef} type="button" className="rp-zoom__all rp-chip rp-focus" onClick={zoom.all.onAll}>
              {zoom.all.label}
            </button>
          )}
          {zoom.step && (
            <>
              <button ref={earlierRef} type="button" className="rp-zoom__step rp-chip rp-focus" disabled={!zoom.step.earlier} onClick={zoom.step.earlier ?? undefined}>
                {`‹ Earlier ${zoom.step.n} days`}
              </button>
              <button ref={laterRef} type="button" className="rp-zoom__step rp-chip rp-focus" disabled={!zoom.step.later} onClick={zoom.step.later ?? undefined}>
                {`Later ${zoom.step.n} days ›`}
              </button>
              <span className="rp-zoom__track" aria-hidden="true" data-testid="rp-zoom-track">
                <span
                  className="rp-zoom__band"
                  style={{ left: `${zoom.step.band[0] * 100}%`, width: `${(zoom.step.band[1] - zoom.step.band[0]) * 100}%` }}
                />
              </span>
            </>
          )}
          {drawOnly && (
            <button
              type="button"
              className="rp-zoom__draw rp-ink rp-focus"
              onClick={() => zoom.onDraw?.(drawOnly[0], drawOnly[1])}
            >
              {`Draw only these ${drawOnly[1] - drawOnly[0] + 1} days`}
            </button>
          )}
        </div>
      )}
    </>
  );
}

/* ─────────────────────────────────────── draw only these days (r110 g1) ───── */

/** What a full-screen drawing hands its plot for "Draw only these days". */
export interface PlotZoom {
  /** Offered: a read stretch of two days or more shows the button, which calls this with its slots. */
  onDraw?: (a: number, b: number) => void;
  /** Zoomed: the caption's tail ("41 of 365 days, Oct 3 to Nov 12"). */
  note?: string;
  /** Zoomed: the way back, and whether it takes focus (it does, right after the zoom). */
  all?: { label: string; onAll: () => void; focus: boolean };
  /**
   * Zoomed (r113 g4): move the span by its own length. `earlier` / `later` are null at that edge (the button is
   * disabled); `band` is the span's share of the window, `lo/n` to `(hi+1)/n`, for the 6 px overview track;
   * `focus` names the button just pressed, which the replaced drawing hands focus back to.
   */
  step?: { n: number; earlier: (() => void) | null; later: (() => void) | null; band: [number, number]; focus: 'earlier' | 'later' | null };
}

type FlatKind = 'line' | 'area' | 'bars' | 'combo';

/**
 * A full-screen till drawing that can be zoomed to a marked stretch. The zoom
 * is view-only (never in the URL) and is dropped by anything that changes the
 * drawing under it: a window, a grain, a Draw as, a withheld read (`zoomKey`).
 * A step to another cutting mounts another of these, so it starts unzoomed.
 * Escape inside it, with no stretch marked, goes back to every day; with one
 * marked, it clears the stretch and keeps full screen up.
 */
export function FlatCats({
  series,
  kind,
  pick,
  onPick,
}: {
  series: CatSeries;
  kind: FlatKind;
  pick?: Partial<ComboPick>;
  onPick?: (p: ComboPick) => void;
}) {
  const key = zoomKey(series, kind);
  const [z, setZ] = useState<{ key: string; lo: number; hi: number; via?: 'earlier' | 'later' } | null>(null);
  // Changed once a zoom has been drawn: every later drawing in this view is a replacement, painted at rest.
  const [replaced, setReplaced] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const backFocus = useRef(false);
  if (z && z.key !== key) setZ(null);
  if (replaced != null && replaced !== key) setReplaced(null);
  const zoom = z && z.key === key ? z : null;
  useEffect(() => {
    if (zoom || !backFocus.current) return;
    backFocus.current = false;
    wrap.current?.focus();
  }, [zoom]);
  if (!zoomOffered(series)) return kind === 'combo' ? <ComboPlot series={series} pick={pick} onPick={onPick} /> : <CatPlot series={series} kind={kind} />;
  const drawOnly = (base: number) => (a: number, b: number) => {
    const s = zoomSpan(series, base + a, base + b);
    if (!s) return;
    setZ({ key, lo: s[0], hi: s[1] });
    setReplaced(key);
  };
  const shown = zoom ? zoomSeries(series, zoom.lo, zoom.hi) : series;
  const stepTo = (dir: -1 | 1) => {
    if (!zoom) return null;
    const next = zoomStep(series, zoom.lo, zoom.hi, dir);
    if (!next) return null;
    return () => setZ({ key, lo: next[0], hi: next[1], via: dir < 0 ? 'earlier' : 'later' });
  };
  const plotZoom: PlotZoom = zoom
    ? {
        onDraw: drawOnly(zoom.lo),
        note: zoomNote(series, zoom.lo, zoom.hi),
        all: {
          label: zoomAllLabel(series),
          focus: true,
          onAll: () => {
            backFocus.current = true;
            setZ(null);
          },
        },
        step: {
          n: zoom.hi - zoom.lo + 1,
          earlier: stepTo(-1),
          later: stepTo(1),
          band: [zoom.lo / series.data.length, (zoom.hi + 1) / series.data.length],
          focus: zoom.via ?? null,
        },
      }
    : { onDraw: drawOnly(0) };
  const settled = replaced === key;
  const plotKey = zoom ? `${zoom.lo}:${zoom.hi}` : 'all';
  return (
    <div
      ref={wrap}
      className="rp-zoom-wrap"
      tabIndex={-1}
      data-zoomed={zoom ? 'true' : 'false'}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        const marked = wrap.current?.querySelector('[data-stretching="true"]') != null;
        // A marked stretch: its own listener clears it; full screen stays up.
        if (marked) {
          e.preventDefault();
          return;
        }
        if (!zoom) return;
        e.preventDefault();
        backFocus.current = true;
        setZ(null);
      }}
    >
      {kind === 'combo' ? (
        <ComboPlot key={plotKey} series={shown} pick={pick} onPick={onPick} zoom={plotZoom} settled={settled} />
      ) : (
        <CatPlot key={plotKey} series={shown} kind={kind} zoom={plotZoom} settled={settled} />
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────── read a stretch (g3) ───── */

/** Said in the reserved slot before anything is marked. */
export const STRETCH_HINT = 'Drag across days, tap a first and a last day, or hold Shift with the arrow keys, to read a stretch.';

interface Stretch {
  id: string;
  /** The marked slots of the drawing's rows, low to high. */
  span: [number, number] | null;
  words: string;
  state: 'hint' | 'half' | 'read';
  /** The chart's pointer handlers; empty when the drawing offers no stretch. */
  on: Record<string, (st: { activeTooltipIndex?: number } | null, e?: { target?: unknown }) => void>;
  /**
   * Shift+Left and Shift+Right mark the stretch from the keyboard (DD-r108-41).
   * It runs in the capture phase, before recharts' own arrow handler moves the
   * point; the move then lands in `onMouseMove`, which extends the stretch.
   */
  keyCapture: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
}

/**
 * The stretch on one drawing. Indices are slots of `series.data` (the whole
 * window, never the thinned rows); `slotOf` maps a drawn row back to its slot.
 * Escape, or a press outside this drawing, clears it. A press on a sheet being
 * arranged is the cutting's drag, never a stretch.
 */
function useStretch(
  series: CatSeries,
  slotOf: (drawn: number) => number | undefined,
  hint: string = STRETCH_HINT,
): Stretch | undefined {
  const [s, send] = useReducer(stretchStep, NO_STRETCH);
  const id = useId();
  // The slot the keyboard (or pointer) is on, and a Shift+Arrow waiting for
  // recharts to move off it: recharts walks its points by spoofing a mouse
  // move, so the new slot arrives in `onMouseMove`.
  const onSlot = useRef<number | undefined>(undefined);
  const keyFrom = useRef<number | undefined>(undefined);
  const offered = series.stretch != null;
  const marked = s.anchor != null;
  useEffect(() => {
    if (!offered || !marked) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') send({ type: 'clear' });
    };
    const press = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.(`[data-stretch-id="${CSS.escape(id)}"]`)) send({ type: 'clear' });
    };
    // A release outside the drawing still ends the press.
    const release = () => send({ type: 'up' });
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', press);
    document.addEventListener('pointerup', release);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('pointerup', release);
    };
  }, [offered, marked, id]);
  if (!series.stretch) return undefined;
  const at = (st: { activeTooltipIndex?: number } | null) => {
    const i = st?.activeTooltipIndex;
    return typeof i === 'number' ? slotOf(i) : undefined;
  };
  const span = stretchSpan(s);
  const half = span != null && !s.settled && !s.down;
  const words = span == null
    ? hint
    : half
      ? (series.stretchFrom?.(span[0]) ?? STRETCH_HINT)
      : (series.stretch(span[0], span[1]) ?? STRETCH_HINT);
  return {
    id,
    span,
    words,
    state: span == null ? 'hint' : half ? 'half' : 'read',
    on: {
      onMouseDown: (st, e) => {
        const t = e?.target as Element | undefined;
        if (t?.closest?.('[data-arranging="true"]')) return;
        const i = at(st);
        if (i != null) send({ type: 'down', at: i });
      },
      onMouseMove: (st) => {
        const i = at(st);
        if (i != null) onSlot.current = i;
        const from = keyFrom.current;
        keyFrom.current = undefined;
        if (from != null && i != null) {
          send({ type: 'key', from, to: i });
          return;
        }
        if (!s.down) return;
        if (i != null) send({ type: 'move', at: i });
      },
      onMouseUp: (st) => send({ type: 'up', at: at(st) }),
    },
    keyCapture: (e) => {
      if (!e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      if (onSlot.current != null) keyFrom.current = onSlot.current;
    },
  };
}

/** The marked days as a band behind the drawing: the house's tint, no animation (it follows the pointer 1:1). */
function stretchBand(stretch: Stretch | undefined, all: ReadonlyArray<{ label: string }>, yAxisId?: string) {
  if (!stretch?.span) return null;
  const x1 = all[stretch.span[0]]?.label;
  const x2 = all[stretch.span[1]]?.label;
  if (x1 == null || x2 == null) return null;
  return (
    <ReferenceArea
      x1={x1}
      x2={x2}
      {...(yAxisId ? { yAxisId } : {})}
      fill="var(--seal-tint)"
      fillOpacity={1}
      stroke="none"
      ifOverflow="hidden"
      className="rp-stretch-band"
    />
  );
}

/** One tooltip for the whole page: the label, then each value with its unit. */
function Tip({
  active,
  payload,
  label,
  unit,
  format,
  projectedLabel,
  priorLabel,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; value?: number | null; payload?: unknown }>;
  label?: string | number;
  unit: string;
  format: (v: number) => string;
  projectedLabel?: string;
  priorLabel?: string;
}) {
  const row = payload?.[0]?.payload as
    | { full?: string; isProjected?: boolean; noCheck?: boolean; partWord?: string; note?: string }
    | undefined;
  const numeric = (payload ?? []).filter((p) => typeof p.value === 'number');
  const model: TipModel | null =
    !active || !payload || payload.length === 0
      ? null
      : {
          head: row?.full ?? String(label ?? ''),
          ...(row?.note ? { note: row.note } : {}),
          // A day with no figure says so; it is never drawn as 0 (ADR 0020).
          lines:
            numeric.length === 0
              ? [{ value: null, tail: '', ...(row?.noCheck ? { absent: 'No check' } : {}) }]
              : numeric
                  // The dashed part-bucket series shares a whole neighbour's figure so the line joins; say it once (#2572).
                  .filter((p) => !(p.dataKey === 'partValue' && numeric.some((r) => r.dataKey === 'value')))
                  .map((p) => {
                  // A bar drawing carries one series, so a projected bar says so itself.
                  const projected =
                    p.dataKey === 'projected' || (p.dataKey === 'shown' && row?.isProjected === true);
                  return {
                    value: format(p.value as number),
                    tail: ` ${unit}${projected && projectedLabel ? ` · ${projectedLabel}` : ''}${
                      p.dataKey === 'partValue' ? ` · ${row?.partWord ?? 'part'}` : ''
                    }${p.dataKey === 'prior' && priorLabel ? ` · ${priorLabel}` : ''}`,
                  };
                }),
        };
  const hidden = useSpoken(model);
  if (!model || hidden) return null;
  return (
    <div className="rp-tip">
      <span className="rp-tip__head">{model.head}</span>
      {model.lines.map((l, i) =>
        l.value === null ? (
          <span key={i} className="rp-tip__row">
            {l.absent ?? 'Not stated'}
          </span>
        ) : (
          <span key={i} className="rp-tip__row">
            <b>{l.value}</b>
            {l.tail}
          </span>
        ),
      )}
      {model.note && <span className="rp-tip__row">{model.note}</span>}
    </div>
  );
}

/**
 * Bullet ticks (r110 g3): a 2 px rule across each bar at its `mark`, drawn
 * from the chart's own scales so it sits on the bar's value axis. It is a
 * mark on the paper, not a bar: `rp-grow` lifts `.recharts-bar-rectangle`
 * only, so the tick never rises, under any motion setting.
 */
function MarkTicks(props: {
  xAxisMap?: Record<string, { scale?: ((v: unknown) => number) & { bandwidth?: () => number } }>;
  yAxisMap?: Record<string, { scale?: (v: number) => number }>;
  data?: Array<{ label: string; mark?: number | null }>;
}) {
  const xs = props.xAxisMap ? Object.values(props.xAxisMap)[0]?.scale : undefined;
  const ys = props.yAxisMap ? Object.values(props.yAxisMap)[0]?.scale : undefined;
  if (!xs || !ys) return null;
  const band = typeof xs.bandwidth === 'function' ? xs.bandwidth() : 0;
  return (
    <g className="rp-marks">
      {(props.data ?? []).map((r, i) => {
        if (r.mark == null || !Number.isFinite(r.mark)) return null;
        const x = xs(r.label);
        const y = ys(r.mark);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return (
          <line
            key={i}
            className="rp-mark"
            data-mark={r.mark}
            x1={x + band * 0.02}
            x2={x + band * 0.98}
            y1={y}
            y2={y}
            stroke="var(--ink-1)"
            strokeWidth={2}
          />
        );
      })}
    </g>
  );
}

/**
 * Days out of the ordinary (r115 g2): a 2 px ring on the bar's top or the
 * line's point, from the chart's own scales. Like the tick it is a mark on the
 * paper, so it never rises; on a drawing that rises it waits for the bars
 * (`rp-value-in`, once its bar has risen) and shows at once on a settled or still one.
 */
function OddRings(props: {
  xAxisMap?: Record<string, { scale?: ((v: unknown) => number) & { bandwidth?: () => number } }>;
  yAxisMap?: Record<string, { scale?: (v: number) => number }>;
  data?: Array<{ label: string; value?: number | null; shown?: number | null; odd?: { dir: string } }>;
  bars?: boolean;
}) {
  const xs = props.xAxisMap ? Object.values(props.xAxisMap)[0]?.scale : undefined;
  const ys = props.yAxisMap ? Object.values(props.yAxisMap)[0]?.scale : undefined;
  if (!xs || !ys) return null;
  const half = typeof xs.bandwidth === 'function' ? xs.bandwidth() / 2 : 0;
  return (
    <g className="rp-odds">
      {(props.data ?? []).map((r, i) => {
        const v = props.bars ? r.shown : r.value;
        if (!r.odd || v == null || !Number.isFinite(v)) return null;
        const x = xs(r.label) + half;
        const y = ys(v);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return (
          <circle
            key={i}
            className="rp-odd"
            data-odd={r.odd.dir}
            cx={x}
            cy={y}
            r={4.5}
            fill="var(--paper-0)"
            stroke="var(--ink-1)"
            strokeWidth={2}
          />
        );
      })}
    </g>
  );
}

/* ─────────────────────────────────────────────────────── the charts ────── */

/**
 * One categorical or dated series, drawn as a line, an area or bars — the
 * reader's choice, because the same true series is legitimately all three.
 * `projected` is always the dashed/hollow half: a forecast that looks like a
 * measurement is a lie told with a stroke width.
 */
/**
 * Which category ticks to draw. A week (seven short names) always fits, so it
 * shows every day: `preserveStartEnd` with a 26px gap dropped Mon, Wed and Sat
 * from "The week's shape" on a 340px plot. Longer runs keep the first and last
 * and thin the middle rather than overprint.
 */
export function tickInterval(rows: ReadonlyArray<{ label: string }>): 0 | 'preserveStartEnd' {
  return rows.length <= 7 && rows.every((r) => r.label.length <= 5) ? 0 : 'preserveStartEnd';
}

/** One bar's place in the rise: `--rp-i` of `--rp-n` fixes its delay inside the 160 ms sweep (reports-next.css, `rp-grow`). */
const stagger = (i: number, n: number): CSSProperties =>
  ({ ['--rp-i' as string]: i, ['--rp-n' as string]: n }) as CSSProperties;

/** Value labels over bars hold when the bars are few enough that they cannot touch. */
export const LABEL_BARS_MAX = 8;

/** A bar below the zero line rises from that line, not from its tip (reports-next.css `rp-bar--neg`). */
export const NEG_BAR = 'rp-bar--neg';
const negClass = (v: number | null | undefined) => (typeof v === 'number' && v < 0 ? NEG_BAR : undefined);

/**
 * A bar's figure in tabular mono over it (N-15); the formatter is the axis's own.
 * `position="top"` is the bar's outer end for either sign: recharts flips it for
 * a bar below zero, so a negative figure sits under its tip, never on the zero
 * line (pinned in rp-plot-motion.test.tsx).
 */
function valueLabels(dataKey: string, format: (v: number) => string) {
  return (
    <LabelList
      dataKey={dataKey}
      position="top"
      className="rp-bar-value"
      formatter={(v: unknown) => (typeof v === 'number' ? format(v) : '')}
      style={{ fontFamily: MONO, fontSize: TICK_PX, fontVariantNumeric: 'tabular-nums', fill: 'var(--ink-2)' }}
    />
  );
}

const KIND_WORDS = { line: 'A line', area: 'An area', bars: 'Bars' } as const;

/** A part week or month (r109 g3) is drawn this light, so a short bucket never reads as a slow one. */
export const PART_OPACITY = 0.45;


/** A row the drawing has something to put at: a measured, projected or prior value. A gap slot (a day with no check) has none. */
export const drawable = (d: { value?: number | null; projected?: number | null; prior?: number | null }): boolean =>
  d.value != null || d.projected != null || d.prior != null;

/**
 * At most `max` drawable rows, in order: the first and last, the seam where
 * measurement stops (and any row a reference line names), and the highest row
 * of each stretch between. A row kept is a real row, never an average, so a
 * tooltip still tells a day that happened. A gap slot (no value, no projection,
 * no prior) draws nothing, so it is never counted against `max`, never kept as
 * an edge and never picked as a stretch's top: a house closed on Mondays keeps
 * its Tuesdays. When the drawable rows fit, every row comes back as it was.
 *
 * With a prior drawn beside it, each stretch keeps BOTH lines' highest row:
 * keeping only the current's would draw the current at its peaks and the prior
 * at arbitrary days, so an equal prior would read as a fall (r104 review).
 */
export function thinCats<
  T extends { label: string; value?: number | null; projected?: number | null; prior?: number | null; odd?: unknown },
>(
  data: readonly T[],
  refs: ReadonlyArray<{ x?: string | number | null }> = [],
  max: number = MAX_DRAWN,
): T[] {
  const live = data.map((_, i) => i).filter((i) => drawable(data[i]));
  if (live.length <= max) return data as T[];
  const must = new Set<number>([live[0], live[live.length - 1]]);
  const named = new Set(refs.map((r) => r.x).filter((x) => x != null).map(String));
  data.forEach((d, i) => {
    // A day out of the ordinary (r115 g2) is never thinned away: a low one is not a stretch's highest.
    if (named.has(d.label) || (d.odd && drawable(d))) must.add(i);
  });
  // The seam, in drawing order: a drawable row whose drawable neighbour is measured where it is not, and only
  // where measurement hands over to the projection. A plain closed day is an ordinary row: counting every
  // null/non-null edge made a house closed on Mondays carry 2 rows a week and overrun the cap (r104 review).
  live.forEach((i, k) => {
    if (k === 0) return;
    const j = live[k - 1];
    if ((data[j].value == null) !== (data[i].value == null) && (data[i].projected != null || data[j].projected != null)) must.add(i);
  });
  const rest = live.filter((i) => !must.has(i));
  const paired = live.some((i) => data[i].prior != null);
  const buckets = Math.max(Math.floor((max - must.size) / (paired ? 2 : 1)), 1);
  const size = Math.ceil(rest.length / buckets);
  for (let at = 0; at < rest.length; at += size) {
    const chunk = rest.slice(at, at + size);
    const highest = (top: (i: number) => number) =>
      chunk.reduce((best, i) => (top(i) > top(best) ? i : best), chunk[0]);
    must.add(highest((i) => data[i].value ?? data[i].projected ?? -Infinity));
    if (paired) must.add(highest((i) => data[i].prior ?? -Infinity));
  }
  return [...must].sort((a, b) => a - b).map((i) => data[i]);
}

/* ─────────────────────────────────── ranked bars drawn across (r112 g1) ───── */

/**
 * A ranking of 30 rows or fewer is drawn across, so every name reads. Upright,
 * the category axis kept its first and last label and thinned the middle
 * (`tickInterval`), and the room's ten tables lost every other name (WALK-r111
 * finding 6). Across, each row has its own line for its name. Time series never
 * draw across (they carry no `rank`), nor do a till's stretch or a goal's
 * bullet ticks, and more than 30 rows (full screen) stay upright.
 */
export const ACROSS_MAX = 30;

/** The name column never takes more than this share of the plot; a longer name ends in an ellipsis. */
export const ACROSS_LABEL_SHARE = 0.4;

/** A bar's figure is printed at its end only when its band is at least this tall (px). */
export const ACROSS_VALUE_BAND = 16;

/** recharts' own height for a number axis under the plot. */
const X_AXIS_PX = 30;

export function drawsAcross(series: CatSeries, kind: 'line' | 'area' | 'bars', drawn: number): boolean {
  return kind === 'bars' && series.rank != null && drawn <= ACROSS_MAX && !series.markLabel && series.stretch == null;
}

/** The name column: the longest name at tick size, capped at 40% of the plot's width. */
export function acrossLabelWidth(labels: ReadonlyArray<string>, plotWidth: number): number {
  const longest = labels.reduce((n, l) => Math.max(n, l.length), 0);
  return Math.max(24, Math.min(Math.ceil(longest * TICK_GLYPH_PX) + 8, Math.floor(plotWidth * ACROSS_LABEL_SHARE)));
}

/** A name cut to its column, ending in an ellipsis; the whole name is in the tick's title and the tip. */
export function fitLabel(label: string, width: number): string {
  const room = Math.max(2, Math.floor((width - 8) / TICK_GLYPH_PX));
  return label.length <= room ? label : `${label.slice(0, room - 1).trimEnd()}\u2026`;
}

/** The number axis always takes in 0, so a bar runs from zero and a negative one runs left from it. */
export const ACROSS_DOMAIN = [(lo: number) => Math.min(0, lo), (hi: number) => Math.max(0, hi)] as const;

/**
 * The same axis with room for a negative bar's figure. A negative bar's value
 * label is anchored 'end' at its tip and runs LEFT, and the most negative bar
 * reaches the domain's low end, which is the plot's left edge: the figure would
 * be drawn over the names on the axis. The low end is moved out so the lowest tip
 * stands `share` of the plot's width in from the edge, a share the figure fills.
 */
export function acrossDomainWithRoom(values: ReadonlyArray<number>, share: number): [number, number] {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  if (lo >= 0) return [0, hi];
  const f = Math.min(0.5, Math.max(0, share));
  return [(lo - f * hi) / (1 - f), hi];
}

const ACROSS_CLASS = 'rp-bar--x';

function AcrossTick(props: {
  x?: number;
  y?: number;
  payload?: { value?: unknown; index?: number };
  room: number;
  fulls: ReadonlyArray<string>;
}) {
  const { x = 0, y = 0, payload, room, fulls } = props;
  const name = String(payload?.value ?? '');
  const shown = fitLabel(name, room);
  const full = fulls[payload?.index ?? -1] ?? name;
  return (
    <text
      x={x}
      y={y}
      dy="0.32em"
      textAnchor="end"
      className="rp-across-tick"
      fill="var(--ink-4)"
      fontSize={TICK_PX}
      fontFamily={MONO}
    >
      {shown !== name && <title>{full}</title>}
      {shown}
    </text>
  );
}

type AcrossRow = Cat & { shown: number | null; isProjected: boolean };

/**
 * The bars, across. ResponsiveContainer hands this its size, so the name
 * column and the value labels are fitted to the real plot. recharts 2.15's
 * keyboard layer walks only an upright chart (AccessibilityManager returns
 * early for `layout="vertical"`), so the walk is kept here: focus reads rank 1,
 * Down or Right the next row, Up or Left the one before, through the Tooltip's
 * `defaultIndex`, which is the same tip and the same spoken line a pointer gets.
 */
function AcrossBars({
  width = 0,
  height = 0,
  rows,
  format,
  refs,
  prior,
  tip,
}: {
  width?: number;
  height?: number;
  rows: AcrossRow[];
  format: (v: number) => string;
  refs: ReadonlyArray<Ref>;
  prior: boolean;
  tip: ReactNode;
}) {
  const [kbd, setKbd] = useState<number | null>(null);
  const room = acrossLabelWidth(
    rows.map((r) => r.label),
    width,
  );
  const band = (height - MARGIN.top - MARGIN.bottom - X_AXIS_PX) / Math.max(rows.length, 1);
  const labelled = band >= ACROSS_VALUE_BAND;
  const values = rows.map((r) => r.shown).filter((v): v is number => typeof v === 'number');
  const valueRoom = labelled && values.length > 0 ? gutterFor(values.map(format)) : 0;
  const margin = {
    top: MARGIN.top,
    bottom: MARGIN.bottom,
    right: labelled ? valueRoom : 12,
    left: MARGIN.left,
  };
  // A negative figure runs left from its tip: its room is inside the domain, not
  // outside the axis, where it would sit over the names (acrossDomainWithRoom).
  const plotPx = Math.max(1, width - margin.left - margin.right - room);
  const domain = labelled && values.some((v) => v < 0) ? acrossDomainWithRoom(values, valueRoom / plotPx) : ACROSS_DOMAIN;
  const last = rows.length - 1;
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 || last < 0) return;
    e.preventDefault();
    setKbd((k) => Math.min(last, Math.max(0, (k ?? 0) + step)));
  };
  return (
    <div
      className="rp-across"
      style={{ width, height }}
      onKeyDown={onKeyDown}
      onFocus={() => setKbd((k) => k ?? 0)}
      onMouseMove={kbd != null ? () => setKbd(null) : undefined}
    >
      <BarChart accessibilityLayer layout="vertical" width={width} height={height} data={rows} margin={margin}>
        <CartesianGrid horizontal={false} {...GRID} />
        <XAxis
          type="number"
          {...AXIS}
          domain={domain as unknown as [never, never]}
          tickFormatter={(v: number) => format(v)}
          minTickGap={26}
        />
        <YAxis
          type="category"
          dataKey="label"
          {...AXIS}
          width={room}
          interval={0}
          tick={<AcrossTick room={room} fulls={rows.map((r) => r.full ?? r.label)} />}
        />
        <Tooltip
          wrapperStyle={tipWrapper(room)}
          {...tipMotion()}
          filterNull={false}
          cursor={{ fill: 'var(--seal-tint)' }}
          content={tip as never}
          {...(kbd != null ? { defaultIndex: kbd } : {})}
        />
        {refs.map((r) => (
          <ReferenceLine
            key={r.label}
            x={r.y ?? undefined}
            y={r.x ?? undefined}
            {...(r.x != null ? SEAM : RULE)}
            label={{ value: r.label, position: 'insideTopRight', fill: 'var(--ink-4)', fontSize: TICK_PX, fontFamily: MONO }}
          />
        ))}
        <Bar dataKey="shown" radius={[0, 3, 3, 0]} isAnimationActive={false}>
          {labelled && (
            <LabelList
              dataKey="shown"
              position="right"
              className="rp-bar-value"
              formatter={(v: unknown) => (typeof v === 'number' ? format(v) : '')}
              style={{ fontFamily: MONO, fontSize: TICK_PX, fontVariantNumeric: 'tabular-nums', fill: 'var(--ink-2)' }}
            />
          )}
          {rows.map((r, i) => {
            const cls = [ACROSS_CLASS, negClass(r.shown)].filter(Boolean).join(' ');
            return r.isProjected ? (
              <Cell
                key={`${i}:${r.label}`}
                fill="var(--seal-tint)"
                stroke="var(--seal-deep)"
                strokeDasharray="3 2"
                data-projected="true"
                className={cls}
                style={stagger(i, rows.length)}
              />
            ) : (
              <Cell
                key={`${i}:${r.label}`}
                fill="var(--seal)"
                fillOpacity={r.part ? PART_OPACITY : undefined}
                data-projected="false"
                data-part={r.part ? 'true' : undefined}
                className={cls}
                style={stagger(i, rows.length)}
              />
            );
          })}
        </Bar>
        {prior && (
          <Bar
            dataKey="prior"
            fill="transparent"
            stroke="var(--seal-deep)"
            strokeDasharray="3 2"
            radius={[0, 3, 3, 0]}
            isAnimationActive={false}
            data-prior="true"
          />
        )}
      </BarChart>
    </div>
  );
}
/** More drawn points than this (a 365-day till: 124 bars) mount a frame after the tap, not in it. */
export const HOLD_OVER = 100;

/** A phone cannot tell 124 bars on 375 px apart (about 2.5 px each), so it draws at most this many: under HOLD_OVER, so a 365-day switch is as light as the 90-day one (r104). */
export const PHONE_DRAWN = 90;
const PHONE_QUERY = '(max-width: 767px)';

/** The phone width, following a rotation. A browser that cannot say is read as a desk. */
function usePhone(): boolean {
  return useSyncExternalStore(
    (notify) => {
      try {
        const m = window.matchMedia(PHONE_QUERY);
        m.addEventListener('change', notify);
        return () => m.removeEventListener('change', notify);
      } catch {
        return () => {};
      }
    },
    () => {
      try {
        return window.matchMedia(PHONE_QUERY).matches;
      } catch {
        return false;
      }
    },
    () => false,
  );
}

/** What a thinned drawing leaves out, said where it does not cost a line: the label and the caption's title. */
export const THINNED_SAID = 'the highest of each stretch; the table has every one';
/** r111-8: a thinned drawing's reserved line, while nothing is marked: the thinning, then how to read a stretch. */
export const THINNED_HINT = `Drawn: ${THINNED_SAID}. ${STRETCH_HINT}`;

export function CatPlot({
  series,
  kind,
  zoom,
  settled,
}: {
  series: CatSeries;
  kind: 'line' | 'area' | 'bars';
  /** Full screen only (`FlatCats`). */
  zoom?: PlotZoom;
  settled?: boolean;
}) {
  const { data: all, xLabel, yLabel, unit, format, refs, projectedLabel, priorLabel } = series;
  const phone = usePhone();
  const data = thinCats(all, refs, phone ? PHONE_DRAWN : MAX_DRAWN);
  const slots = new Map(all.map((d, i) => [d as object, i]));
  // Counted on drawable rows: a gap slot is neither drawn nor left out.
  const liveOf = all.filter(drawable).length;
  const drawnOf = data.filter(drawable).length;
  const stretch = useStretch(series, (i) => (data[i] ? slots.get(data[i]) : undefined), drawnOf < liveOf ? THINNED_HINT : STRETCH_HINT);
  const band = stretchBand(stretch, all);
  const heavy = drawnOf > HOLD_OVER;
  const painted = useAfterPaint(heavy ? `${kind}:${data.length}` : null);
  const held = heavy && !painted;
  const thinned = drawnOf < liveOf;
  const hasProjection = all.some((d) => d.projected != null);
  // The window just before, dashed beside the measured one. Drawn only when
  // some day of it is known; a day that is not stays a gap, never a zero.
  const hasPrior = all.some((d) => d.prior != null);
  // Days out of the ordinary (r115 g2), counted on the days that have a figure to ring.
  const oddCount = all.filter((d) => d.odd && d.value != null).length;
  // r109 g4: the series a reader may hide. Only a drawing with two or more has a legend.
  const keys = ['value', ...(hasProjection ? ['projected'] : []), ...(hasPrior ? ['prior'] : []), ...(oddCount > 0 ? ['odd'] : [])];
  const lg = useLegend(kind, keys);
  const ringed = oddCount > 0 && lg.on('odd') && lg.on('value');
  const oddWords = `${oddCount} ${oddCount === 1 ? 'day' : 'days'} out of the ordinary, ringed`;
  const priorName = priorLabel ?? 'the prior window';
  const names: Record<string, string> = {
    value: hasProjection ? 'the measured days' : yLabel.toLowerCase(),
    projected: `the ${projectedLabel ?? 'projected'} part`,
    prior: priorName,
    odd: 'days out of the ordinary',
  };
  const items: LegendItem[] = keys.map((k) => ({
    key: k,
    name: names[k],
    swatch: k === 'odd' ? 'ring' : k === 'prior' ? 'dash' : k === 'projected' ? 'hollow' : kind === 'bars' ? 'bar' : 'line',
  }));
  const legend = keys.length >= 2 ? <PlotLegend items={items} hidden={lg.hidden} onToggle={lg.toggle} /> : undefined;
  const hiddenWords = lg.hidden.length > 0 ? `, ${lg.hidden.map((k) => names[k]).join(' and ')} hidden` : '';
  // An edge week or month that does not hold its whole span (r109 g3). Bars draw it lighter. A line or an
  // area would read it as a slow bucket, so there it leaves the solid series and rides a dashed one that
  // joins its whole neighbour, as a projection does (#2572).
  const hasPart = all.some((d) => d.part);
  const partWords = hasPart ? (kind === 'bars' ? `part ${xLabel}s lighter` : `part ${xLabel}s dashed`) : '';
  const label = `${KIND_WORDS[kind]} of ${yLabel} by ${xLabel}${hasPart ? `, ${partWords}` : ''}${
    hasProjection ? `, the ${projectedLabel ?? 'projected'} part dashed` : ''
  }${hasPrior ? `, ${priorName} dashed beside it` : ''}${ringed ? `, ${oddWords}` : ''}${hiddenWords}${
    thinned ? `, ${drawnOf} of ${liveOf} drawn, ${THINNED_SAID}` : ''
  }${
    series.markLabel ? `, a tick on each bar ${series.markLabel}` : ''
  }${readingOf(
    all.map((d) => ({ label: d.full ?? d.label, v: d.value ?? d.projected })),
    format,
    unit,
  )}`;
  const markLabel = series.markLabel;
  // One line on a 375 px card: a third line, landing after the read, grew the till card (r109 CLS 0.088).
  // The caption keeps only the count (#2654); "the highest of each stretch; the table has every one" rides the
  // drawing's label for a screen reader and the caption's title for a pointer.
  const drawnWords = `${drawnOf} of ${liveOf}${xLabel === 'day' ? ' days' : ''} drawn`;
  const captionText = `${titled(yLabel, unit)} · by ${xLabel}${zoom?.note ? ` · ${zoom.note}` : ''}${markLabel ? ` · the tick is ${markLabel}` : ''}${ringed ? ` · ${oddWords}` : ''}${
    thinned ? ` · ${drawnWords}` : ''
  }`;
  const captionLine = thinned ? <span title={THINNED_SAID}>{captionText}</span> : captionText;
  // The dashed drawing is named beside a swatch of itself: "Taken · by day, dashed: prior 30 days".
  const caption = hasPrior ? (
    <>
      {captionLine}, dashed: <span className="rp-plot-key" data-kind={kind} aria-hidden="true" />
      {(priorLabel ?? 'the prior window').replace(/^the /, '')}
    </>
  ) : (
    captionLine
  );
  // Bullet bars: the value axis always takes in every tick and every rule, so none is cut off the top.
  const markTop = markLabel
    ? Math.max(...all.map((d) => d.mark ?? -Infinity), ...(refs ?? []).map((r) => r.y ?? -Infinity))
    : -Infinity;
  const reach = [...all.map((d) => d.value), ...all.map((d) => d.projected), ...all.map((d) => d.prior)];
  const tickFormat = axisFormat(reach, format);
  const gutter = gutterFor(tickLabels([...reach, ...(refs ?? []).map((r) => r.y)], tickFormat));
  // Hiding never rescales: once any series is hidden the domain is fixed from all of them.
  const domain = fixedDomain(
    [...all.map((d) => d.value ?? d.projected), ...all.map((d) => d.prior)],
    lg.hidden.length > 0,
  );
  const tip = (
    <Tooltip
      wrapperStyle={tipWrapper(gutter)}
      {...tipMotion()}
      filterNull={false}
      cursor={kind === 'bars' ? { fill: 'var(--seal-tint)' } : CROSSHAIR}
      content={
        <Tip unit={unit} format={format} projectedLabel={projectedLabel} priorLabel={priorLabel} /> as unknown as never
      }
    />
  );
  const axes = (
    <>
      <CartesianGrid vertical={false} {...GRID} />
      <XAxis
        dataKey="label"
        {...AXIS}
        interval={tickInterval(data)}
        minTickGap={26}
        padding={kind === 'bars' ? undefined : X_ORIGIN_PAD}
      />
      <YAxis
        {...AXIS}
        width={gutter}
        tickFormatter={(v: number) => tickFormat(v)}
        {...(Number.isFinite(markTop)
          ? { domain: [(lo: number) => Math.min(0, lo), (hi: number) => Math.max(hi, markTop, domain.domain?.[1] ?? -Infinity)] as [never, never] }
          : domain)}
      />
      {band}
      {tip}
      {(refs ?? []).map((r) => (
        <ReferenceLine
          key={r.label}
          y={r.y}
          x={r.x}
          {...(r.x != null ? SEAM : RULE)}
          label={{
            value: r.label,
            position: 'insideTopRight',
            fill: 'var(--ink-4)',
            fontSize: TICK_PX,
            fontFamily: MONO,
          }}
        />
      ))}
      {(refs ?? []).flatMap((r) => {
        // The seam where measurement stops: a 4 px dot on the line where it crosses.
        const at = r.x != null ? data.find((d) => d.label === r.x) : undefined;
        const y = at && lg.on('value') ? (at.value ?? at.projected) : null;
        return typeof y === 'number'
          ? [<ReferenceDot key={`${r.label}:dot`} x={r.x} y={y} r={4} fill="var(--seal)" stroke="var(--paper-0)" strokeWidth={1.5} className="rp-seam-dot" />]
          : [];
      })}
    </>
  );

  if (kind === 'bars') {
    // ONE bar series, so every day keeps a full-width slot. A day that was
    // measured is drawn measured, including the seam day the line drawings
    // share between both halves; a day that is only expected is the hollow,
    // dashed bar in the same slot. Two grouped series put a measured and a
    // projected bar side by side at half width, and drew the seam twice.
    const rows = data.map((d) => ({
      ...d,
      shown:
        d.value != null
          ? lg.on('value')
            ? d.value
            : null
          : d.projected != null && lg.on('projected')
            ? d.projected
            : null,
      isProjected: d.value == null && d.projected != null,
    }));
    if (drawsAcross(series, kind, rows.length)) {
      return (
        <Plot label={label} caption={caption} held={held} legend={legend} zoom={zoom} settled={settled} across>
          <AcrossBars
            rows={rows}
            format={format}
            refs={refs ?? []}
            prior={hasPrior && lg.on('prior')}
            tip={<Tip unit={unit} format={format} projectedLabel={projectedLabel} priorLabel={priorLabel} />}
          />
        </Plot>
      );
    }
    const labelled = rows.length <= LABEL_BARS_MAX;
    return (
      <Plot label={label} caption={caption} held={held} stretch={stretch} legend={legend} zoom={zoom} settled={settled}>
        <BarChart accessibilityLayer data={rows} margin={labelled ? { ...MARGIN, top: 20 } : MARGIN} {...stretch?.on}>
          {axes}
          <Bar dataKey="shown" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {labelled && valueLabels('shown', format)}
            {rows.map((r, i) =>
              r.isProjected ? (
                <Cell
                  key={`${i}:${r.label}`}
                  fill="var(--seal-tint)"
                  stroke="var(--seal-deep)"
                  strokeDasharray="3 2"
                  data-projected="true"
                  className={negClass(r.shown)}
                  style={stagger(i, rows.length)}
                />
              ) : (
                <Cell
                  key={`${i}:${r.label}`}
                  fill="var(--seal)"
                  fillOpacity={r.part ? PART_OPACITY : undefined}
                  data-projected="false"
                  data-part={r.part ? 'true' : undefined}
                  className={negClass(r.shown)}
                  style={stagger(i, rows.length)}
                />
              ),
            )}
          </Bar>
          {hasPrior && lg.on('prior') && (
            <Bar
              dataKey="prior"
              fill="transparent"
              stroke="var(--seal-deep)"
              strokeDasharray="3 2"
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
              data-prior="true"
            />
          )}
          {markLabel && <Customized component={MarkTicks as never} />}
          {ringed && <Customized component={(<OddRings bars />) as never} />}
        </BarChart>
      </Plot>
    );
  }

  // Line and area: a part bucket and its whole neighbours ride `partValue` (dashed), and the part bucket
  // leaves `value`, so the solid series is whole buckets only (#2572). It shows and hides with `value`.
  const drawn = hasPart
    ? data.map((d, i) => {
        const nearPart = data[i - 1]?.part === true || data[i + 1]?.part === true;
        return {
          ...d,
          value: d.part ? null : d.value,
          partValue: d.part || nearPart ? d.value : null,
          partWord: `part ${xLabel}`,
        };
      })
    : data;

  if (kind === 'area')
    return (
      <Plot label={label} caption={caption} held={held} stretch={stretch} legend={legend} zoom={zoom} settled={settled}>
        <AreaChart accessibilityLayer data={drawn} margin={MARGIN} {...stretch?.on}>
          {axes}
          {lg.on('value') && (
            <Area
              type="monotone"
              dataKey="value"
              className="rp-line"
              stroke="var(--seal)"
              strokeWidth={1.6}
              fill="var(--seal-tint)"
              isAnimationActive={false}
              connectNulls={false}
              dot={false}
            />
          )}
          {hasPart && lg.on('value') && (
            <Area
              type="monotone"
              dataKey="partValue"
              className="rp-part"
              stroke="var(--seal)"
              strokeWidth={1.6}
              strokeDasharray="4 3"
              fill="transparent"
              isAnimationActive={false}
              connectNulls={false}
              dot={false}
            />
          )}
          {hasProjection && lg.on('projected') && (
            <Area
              type="monotone"
              dataKey="projected"
              className="rp-proj"
              stroke="var(--seal-deep)"
              strokeWidth={1.4}
              strokeDasharray="4 3"
              fill="transparent"
              isAnimationActive={false}
              connectNulls={false}
              dot={false}
            />
          )}
          {hasPrior && lg.on('prior') && (
            <Area
              type="monotone"
              dataKey="prior"
              className="rp-prior"
              data-again={lg.again.includes('prior') ? 'true' : undefined}
              stroke="var(--ink-3)"
              strokeWidth={1.2}
              strokeDasharray="2 3"
              fill="transparent"
              isAnimationActive={false}
              connectNulls={false}
              dot={false}
            />
          )}
          {ringed && <Customized component={(<OddRings />) as never} />}
        </AreaChart>
      </Plot>
    );

  return (
    <Plot label={label} caption={caption} held={held} stretch={stretch} legend={legend} zoom={zoom} settled={settled}>
      <LineChart accessibilityLayer data={drawn} margin={MARGIN} {...stretch?.on}>
        {axes}
        {lg.on('value') && (
          <Line
            type="monotone"
            dataKey="value"
            className="rp-line"
            stroke="var(--seal)"
            strokeWidth={1.6}
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        )}
        {hasPart && lg.on('value') && (
          <Line
            type="monotone"
            dataKey="partValue"
            className="rp-part"
            stroke="var(--seal)"
            strokeWidth={1.6}
            strokeDasharray="4 3"
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        )}
        {hasProjection && lg.on('projected') && (
          <Line
            type="monotone"
            dataKey="projected"
            className="rp-proj"
            stroke="var(--seal-deep)"
            strokeWidth={1.4}
            strokeDasharray="4 3"
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        )}
        {hasPrior && lg.on('prior') && (
          <Line
            type="monotone"
            dataKey="prior"
            className="rp-prior"
            data-again={lg.again.includes('prior') ? 'true' : undefined}
            stroke="var(--ink-3)"
            strokeWidth={1.2}
            strokeDasharray="2 3"
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        )}
        {ringed && <Customized component={(<OddRings />) as never} />}
      </LineChart>
    </Plot>
  );
}

/**
 * A measure named for the caption: "Label (unit)", and just "Label" when the
 * unit only repeats the label ("Checks" in checks, "Taken" in taken), which
 * would read as "Checks, in checks".
 */
function named(m: { label: string; unit: string }): string {
  const same = m.unit.trim().toLowerCase() === m.label.trim().toLowerCase();
  return same ? m.label : `${m.label} (${m.unit})`;
}

/**
 * Bars for one measure and a line for another, on the same points — see
 * `rp-combo.ts` for the three rules (one axis per unit, a gap is a gap, the
 * picker never names a measure twice).
 *
 * The picker is shown only when the register offers more than two measures; with
 * exactly two there is nothing to choose. `pick`/`onPick` make it controlled
 * (the sheet keeps the choice above the cutting, keyed by its id, so moving the
 * cutting never loses it). The full-screen view holds its own choice the same
 * way, one level up in `CuttingFlat`, so it survives a "Draw as" flip there and
 * is never written to the sheet. With no `onPick` at all it keeps its own.
 */
export function ComboPlot({
  series,
  pick,
  onPick,
  zoom,
  settled,
}: {
  series: CatSeries;
  pick?: Partial<ComboPick>;
  onPick?: (p: ComboPick) => void;
  /** Full screen only (`FlatCats`). */
  zoom?: PlotZoom;
  settled?: boolean;
}) {
  const [own, setOwn] = useState<Partial<ComboPick> | undefined>(pick);
  const lg = useLegend('combo', ['bars', 'line']);
  const plan = planCombo(series, onPick ? pick : own);
  // Rows are the series' slots one for one (rp-combo.ts), so a row is its slot.
  const stretch = useStretch(series, (i) => (i >= 0 && i < series.data.length ? i : undefined));
  if (!plan) return null;
  const set = (side: keyof ComboPick, key: string) => {
    const next = choose(plan.pick, side, key);
    if (onPick) onPick(next);
    else setOwn(next);
  };
  const { bars, line, split, rows: all } = plan;
  // The same cap as the single-measure drawings (r102 M7): the highest bar of each stretch, a real day each, and
  // the table has every one. The reading below and the tooltip still speak from `all`.
  const rows = thinCats(all.map((r) => ({ ...r, value: r.bar })));
  const thinned = rows.length < all.length;
  const shared = split ? null : bars.unit;
  const barReach = rows.flatMap((r) => (split ? [r.bar] : [r.bar, r.line]));
  const barFormat = axisFormat(barReach, bars.format);
  const lineFormat = axisFormat(rows.map((r) => r.line), line.format);
  const barGutter = gutterFor(tickLabels(barReach, barFormat));
  const lineGutter = split ? gutterFor(tickLabels(rows.map((r) => r.line), lineFormat)) : 0;
  const zoomed = zoom?.note ? ` · ${zoom.note}` : '';
  const caption =
    (split
      ? `${titled(bars.label, bars.unit)} (bars, left) · ${titled(line.label, line.unit)} (line, right) · by ${series.xLabel}${zoomed}`
      : `${titled(bars.label, shared ?? undefined)} · by ${series.xLabel}${zoomed}`) +
    (thinned ? ` · ${rows.length} of ${all.length}, the highest of each stretch; the table has every one` : '');
  const barTop = Math.max(0, ...rows.map((r) => r.bar).filter((v): v is number => typeof v === 'number'));
  const lineTop = Math.max(0, ...rows.map((r) => r.line).filter((v): v is number => typeof v === 'number'));
  const anyOff = lg.hidden.length > 0;
  // A measure with its own fixed scale (a running share, 0 to 1) keeps it on its own axis.
  const barsDomain =
    split && bars.domain ? { domain: bars.domain } : fixedDomain([split ? barTop : Math.max(barTop, lineTop)], anyOff);
  const lineDomain = line.domain ? { domain: line.domain } : fixedDomain([lineTop], anyOff);
  const words = split
    ? `Bars: ${named(bars)}, on the left scale. Line: ${named(line)}, on the right scale.`
    : `Bars: ${bars.label}. Line: ${line.label}. Both are in ${bars.unit}, so they share one scale.`;
  return (
    <>
      {plan.measures.length > 2 && (
        <div className="rp-row rp-no-drag" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="rp-field">
            <span className="rp-eyebrow">Bars show</span>
            <select
              className="rp-select rp-focus"
              aria-label="Bars show"
              value={plan.pick.bars}
              onChange={(e) => set('bars', e.target.value)}
            >
              {plan.measures.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="rp-field">
            <span className="rp-eyebrow">Line shows</span>
            <select
              className="rp-select rp-focus"
              aria-label="Line shows"
              value={plan.pick.line}
              onChange={(e) => set('line', e.target.value)}
            >
              {plan.measures.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <Plot
        label={`Bars of ${bars.label} and a line of ${line.label} by ${series.xLabel}${readingOf(
          all.map((r) => ({ label: r.full ?? r.label, v: r.bar })),
          bars.format,
          bars.unit,
        )}${lg.hidden.length > 0 ? `, ${lg.hidden.map((k) => (k === 'bars' ? 'the bars' : 'the line')).join(' and ')} hidden` : ''}`}
        caption={caption}
        stretch={stretch}
        legend={
          <PlotLegend
            items={[
              { key: 'bars', name: bars.label.toLowerCase(), swatch: 'bar' },
              { key: 'line', name: line.label.toLowerCase(), swatch: 'line' },
            ]}
            hidden={lg.hidden}
            onToggle={lg.toggle}
          />
        }
        zoom={zoom}
        settled={settled}
      >
        <ComposedChart
          accessibilityLayer
          data={rows}
          margin={{ ...MARGIN, ...(split ? { right: 2 } : {}), ...(rows.length <= LABEL_BARS_MAX ? { top: 20 } : {}) }}
          {...stretch?.on}
        >
          <CartesianGrid vertical={false} {...GRID} />
          <XAxis dataKey="label" {...AXIS} interval={tickInterval(rows)} minTickGap={26} />
          <YAxis
            yAxisId="bars"
            {...AXIS}
            width={barGutter}
            tickFormatter={(v: number) => barFormat(v)}
            {...barsDomain}
          />
          {split && (
            <YAxis
              yAxisId="line"
              orientation="right"
              {...AXIS}
              width={lineGutter}
              tickFormatter={(v: number) => lineFormat(v)}
              {...lineDomain}
            />
          )}
          {stretchBand(stretch, rows, 'bars')}
          <Tooltip
            wrapperStyle={tipWrapper(barGutter)}
            {...tipMotion()}
            filterNull={false}
            cursor={{ fill: 'var(--seal-tint)' }}
            content={<ComboTip plan={plan} hidden={lg.hidden} /> as unknown as never}
          />
          {lg.on('bars') && (
          <Bar
            yAxisId="bars"
            dataKey="bar"
            name={bars.label}
            fill="var(--seal)"
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          >
            {rows.length <= LABEL_BARS_MAX && valueLabels('bar', bars.format)}
            {rows.map((r, i) => (
              <Cell
                key={`${i}:${r.label}`}
                fill="var(--seal)"
                fillOpacity={r.part ? PART_OPACITY : undefined}
                data-part={r.part ? 'true' : undefined}
                className={negClass(r.bar)}
                style={stagger(i, rows.length)}
              />
            ))}
          </Bar>
          )}
          {lg.on('line') && (
          <Line
            yAxisId={split ? 'line' : 'bars'}
            dataKey="line"
            className="rp-line"
            name={line.label}
            type="monotone"
            stroke="var(--ink-2)"
            strokeWidth={1.8}
            dot={{ r: 2.4, fill: 'var(--ink-2)', stroke: 'var(--ink-2)' }}
            isAnimationActive={false}
            connectNulls={false}
          />
          )}
        </ComposedChart>
      </Plot>
      <p className="rp-cap">{words}</p>
      {[bars, line].map((m) =>
        m.note ? (
          <p key={m.key} className="rp-cap">
            {m.note}
          </p>
        ) : null,
      )}
    </>
  );
}

/** The tooltip for the combination: each measure in its OWN unit, in words. */
function ComboTip({
  active,
  payload,
  plan,
  hidden: off = [],
}: {
  active?: boolean;
  payload?: Array<{ payload?: ComboRow }>;
  plan: ComboPlan;
  /** The legend's hidden series: not in the hover detail either. */
  hidden?: ReadonlyArray<string>;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  const model: TipModel | null = row
    ? {
        head: row.full ?? '',
        lines: (
          [
            [row.bar, plan.bars, row.barTip],
            [row.line, plan.line, row.lineTip],
          ] as Array<[number | null, ComboPlan['bars'], string | null | undefined]>
        )
          // The legend's hidden series are not in the hover detail either (#2411).
          .filter((_, i) => !off.includes(i === 0 ? 'bars' : 'line'))
          .map(([v, m, tip]) => ({
          name: m.label,
          value: v == null ? null : m.format(v),
          // A measure's own words after its figure (#2394: "over 5 trading days").
          tail: `${v == null ? '' : unitTail(m.unit)}${tip ? ` ${tip}` : ''}`,
        })),
      }
    : null;
  const hidden = useSpoken(model);
  if (!model || hidden) return null;
  return (
    <div className="rp-tip">
      <span className="rp-tip__head">{model.head}</span>
      {model.lines.map((l) => (
        <span key={l.name} className="rp-tip__row">
          {l.name}: {l.value === null ? <b>{EM}</b> : <b>{l.value}</b>}
          {l.tail}
        </span>
      ))}
    </div>
  );
}

/**
 * Two measures against each other, with the engine's own medians as the
 * crosshair. A row with no y is NOT plotted — dropping it to y=0 would file
 * every uncosted wine as a "dog" (the server refuses that too: `quadrant:
 * null`), so the count of them is printed beneath instead.
 */
export function PointPlot({ series, flat = false }: { series: PointSeries; flat?: boolean }) {
  const { data, xLabel, yLabel, formatX, formatY, refX, refY, corners } = series;
  const tickFormat = axisFormat(data.map((d) => d.y), formatY);
  const gutter = gutterFor(tickLabels(data.map((d) => d.y), tickFormat));
  // Names beside the points (r111 g3): full screen only, and only while the
  // plot is sparse enough for a name to belong to one point.
  const named = flat && data.length <= NAMED_POINTS_MAX;
  return (
    <Plot
      label={`${yLabel} against ${xLabel}, one point each`}
      caption={`${titled(yLabel)} · against ${xLabel}`}
      keys={false}
    >
      <ScatterChart margin={MARGIN}>
        <CartesianGrid {...GRID} />
        <XAxis type="number" dataKey="x" {...AXIS} tickFormatter={(v: number) => formatX(v)} />
        <YAxis
          type="number"
          dataKey="y"
          {...AXIS}
          width={gutter}
          tickFormatter={(v: number) => tickFormat(v)}
        />
        <ZAxis range={[36, 36]} />
        <Tooltip
          wrapperStyle={tipWrapper(gutter)}
      {...tipMotion()}
          cursor={CROSSHAIR}
          content={
            (({
              active,
              payload,
            }: {
              active?: boolean;
              payload?: Array<{ payload?: Point }>;
            }) => {
              const p = active ? payload?.[0]?.payload : undefined;
              if (!p) return null;
              return (
                <div className="rp-tip">
                  <span className="rp-tip__head">{p.name}</span>
                  <span className="rp-tip__row">
                    <b>{formatX(p.x)}</b> {xLabel}
                  </span>
                  <span className="rp-tip__row">
                    <b>{formatY(p.y)}</b> {yLabel}
                  </span>
                  {p.kind && (
                    <span className="rp-tip__row">
                      <b>{p.kind}</b>
                      {p.note ? `: ${p.note}` : ''}
                    </span>
                  )}
                </div>
              );
            }) as unknown as never
          }
        />
        {refX != null && <ReferenceLine x={refX} {...RULE} />}
        {refY != null && <ReferenceLine y={refY} {...RULE} />}
        <Scatter data={data} fill="var(--seal)" isAnimationActive={false} shape={PointMark as never} />
        {(corners || named) && (
          <Customized
            component={(p: ChartGeometry) => (
              <MatrixWords geometry={p} data={data} corners={corners} named={named} refX={refX} refY={refY} />
            )}
          />
        )}
      </ScatterChart>
    </Plot>
  );
}

/** The most points a full-screen scatter names; past it a name could not say which point it is. */
export const NAMED_POINTS_MAX = 40;
/** The corner words and the point names: 11px, the smallest the sheet prints. */
const POINT_WORD_PX = 11;

/** What `Customized` hands its component: the plot area and the axes' scales. */
interface ChartGeometry {
  offset?: { top: number; left: number; width: number; height: number };
  xAxisMap?: Record<string, { scale: (v: number) => number }>;
  yAxisMap?: Record<string, { scale: (v: number) => number }>;
}

/**
 * One point's mark, from the server's own filing (`Point.shape`): a star, a
 * diamond, a square or a circle, so the quadrant never rests on colour alone.
 * A point filed nowhere is a hollow ring. No animation.
 */
function PointMark(props: { cx?: number; cy?: number; payload?: Point }) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null) return null;
  const shape = payload?.shape;
  return (
    <g className="rp-point" data-shape={shape ?? 'none'}>
      <Symbols
        cx={cx}
        cy={cy}
        type={shape ?? 'circle'}
        size={shape === 'star' ? 90 : 48}
        fill={shape ? 'var(--seal)' : 'none'}
        stroke="var(--seal)"
        strokeWidth={shape ? 0 : 1.4}
      />
    </g>
  );
}

/** A word's or a mark's box on the plot, for the overlap test. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const within = (b: Box, r: Box) => b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;

/** Half the widest mark (the star, 17px drawn in Chromium, r112 walk), rounded up: a word never starts on a mark. */
export const MARK_R = 9;
/** A mark's box, for the words to keep off it. */
export const markBox = (px: number, py: number): Box => ({ x0: px - MARK_R, y0: py - MARK_R, x1: px + MARK_R, y1: py + MARK_R });

/** A word's width at 11px. jsdom cannot measure text, so there a glyph is 0.6em, as the ticks are. */
export type WordWidth = (word: string, weight?: number) => number;
export const glyphWidth: WordWidth = (word) => word.length * POINT_WORD_PX * 0.6;

/** The sheet's face, as `.rp-page` sets it (reports-next.css). */
const SHEET_FACE = "'Plus Jakarta Sans', 'DM Sans', system-ui, sans-serif";

let measureCanvas: HTMLCanvasElement | null = null;
/**
 * The browser's own width for a word in the sheet's face (r112 walk: Plus
 * Jakarta Sans runs 0.75 to 1.20 of the 0.6em guess, so guessed names
 * collided in Chromium). Falls back to the guess where there is no canvas.
 */
function textWidth(family: string): WordWidth {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return glyphWidth;
  measureCanvas ??= typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const ctx = measureCanvas?.getContext('2d');
  if (!ctx) return glyphWidth;
  return (word, weight = 400) => {
    ctx.font = `${weight} ${POINT_WORD_PX}px ${family}`;
    return ctx.measureText(word).width;
  };
}

/** The corner words' box from their baseline: the cap height above it, the descender below. */
const wordBox = (x: number, baseline: number, w: number, anchor: 'start' | 'end', px: number): Box => {
  const x0 = anchor === 'start' ? x : x - w;
  return { x0, y0: baseline - px, x1: x0 + w, y1: baseline + px * 0.25 };
};

export interface PlacedWord {
  word: string;
  x: number;
  y: number;
  anchor: 'start' | 'end';
}

/**
 * Where each corner word goes (r112 walk: in a card, "Stars" sat on the
 * top-right star and "Plowhorses" under two squares). Each word starts in its
 * corner and steps inward, 8px at a time, nearest first, staying inside its
 * own quadrant (the medians split the plot); the first spot that covers no
 * mark and no other word wins. A word with no free spot is left out: a point
 * is data and a corner word is only a reading aid, and the marks' shapes
 * still say each wine's quadrant.
 */
export function placeCorners(
  words: NonNullable<PointSeries['corners']>,
  area: { left: number; top: number; width: number; height: number },
  split: { x: number; y: number },
  marks: ReadonlyArray<Box>,
  measure: WordWidth = glyphWidth,
  px: number = POINT_WORD_PX,
): PlacedWord[] {
  const pad = 6;
  const step = 8;
  const steps = 12;
  const L = area.left;
  const R = area.left + area.width;
  const T = area.top;
  const B = area.top + area.height;
  const cells: Array<[string, 'start' | 'end', 'top' | 'bottom', Box]> = [
    [words.topLeft, 'start', 'top', { x0: L, y0: T, x1: split.x, y1: split.y }],
    [words.topRight, 'end', 'top', { x0: split.x, y0: T, x1: R, y1: split.y }],
    [words.bottomLeft, 'start', 'bottom', { x0: L, y0: split.y, x1: split.x, y1: B }],
    [words.bottomRight, 'end', 'bottom', { x0: split.x, y0: split.y, x1: R, y1: B }],
  ];
  const offsets: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) offsets.push([i * step, j * step]);
  offsets.sort((a, b) => a[0] + a[1] - (b[0] + b[1]) || a[1] - b[1]);
  const taken: Box[] = [];
  const out: PlacedWord[] = [];
  for (const [word, anchor, edge, quad] of cells) {
    const w = measure(word, 600) + word.length * px * 0.02; // .rp-corner: weight 600, 0.02em tracking
    for (const [dx, dy] of offsets) {
      const x = anchor === 'start' ? L + pad + dx : R - pad - dx;
      const y = edge === 'top' ? T + pad + px + dy : B - pad - dy;
      const box = wordBox(x, y, w, anchor, px);
      if (!within(box, quad) || marks.some((m) => overlaps(m, box)) || taken.some((t) => overlaps(t, box))) continue;
      taken.push(box);
      out.push({ word, x, y, anchor });
      break;
    }
  }
  return out;
}

/**
 * Where each point's name goes, greedily in the series' order (the register
 * puts the fattest margin first): right of the point, else left of it, else
 * the name is skipped. A name never covers another name, a mark or anything in
 * `obstacles` (the corner words), and never leaves the plot.
 */
export function placeNames(
  points: ReadonlyArray<{ name: string; px: number; py: number }>,
  area: { left: number; top: number; width: number; height: number },
  px: number = POINT_WORD_PX,
  obstacles: ReadonlyArray<Box> = [],
  measure: WordWidth = glyphWidth,
): Array<{ i: number; x: number; y: number; anchor: 'start' | 'end' }> {
  const marks = points.map((p) => markBox(p.px, p.py));
  const placed: Box[] = [];
  const out: Array<{ i: number; x: number; y: number; anchor: 'start' | 'end' }> = [];
  const gap = MARK_R + 3;
  points.forEach((p, i) => {
    const w = measure(p.name);
    // The line box, not the em: at 1em, rows 12px apart passed while Chromium's boxes (14px, room for Ö and g) met.
    const h = px * 1.3;
    for (const side of ['start', 'end'] as const) {
      const x0 = side === 'start' ? p.px + gap : p.px - gap - w;
      const box = { x0, y0: p.py - h / 2, x1: x0 + w, y1: p.py + h / 2 };
      const inside =
        box.x0 >= area.left && box.x1 <= area.left + area.width && box.y0 >= area.top && box.y1 <= area.top + area.height;
      if (!inside) continue;
      if (placed.some((q) => overlaps(q, box)) || marks.some((m) => overlaps(m, box))) continue;
      if (obstacles.some((o) => overlaps(o, box))) continue;
      placed.push(box);
      out.push({ i, x: side === 'start' ? box.x0 : box.x1, y: p.py + px * 0.35, anchor: side });
      return;
    }
  });
  return out;
}

/** The corner words first (four words orient every reading), then the names, which keep off the words. */
export function placeMatrixWords(
  points: ReadonlyArray<{ name: string; px: number; py: number }>,
  area: { left: number; top: number; width: number; height: number },
  split: { x: number; y: number },
  corners: PointSeries['corners'] | undefined,
  named: boolean,
  measure: WordWidth = glyphWidth,
) {
  const marks = points.map((p) => markBox(p.px, p.py));
  const words = corners ? placeCorners(corners, area, split, marks, measure) : [];
  const wordBoxes = words.map((c) =>
    wordBox(c.x, c.y, measure(c.word, 600) + c.word.length * POINT_WORD_PX * 0.02, c.anchor, POINT_WORD_PX),
  );
  const spots = named ? placeNames(points, area, POINT_WORD_PX, wordBoxes, measure) : [];
  return { words, spots };
}

/** The corner words, then (full screen) the point names, each kept off the marks and off each other. */
function MatrixWords({
  geometry,
  data,
  corners,
  named,
  refX,
  refY,
}: {
  geometry: ChartGeometry;
  data: ReadonlyArray<Point>;
  corners?: PointSeries['corners'];
  named: boolean;
  refX?: number | null;
  refY?: number | null;
}) {
  // The sheet's face may land after the first paint; measure again once it has.
  const [, fontsIn] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && fontsIn(1));
    return () => {
      live = false;
    };
  }, []);
  const area = geometry.offset;
  const xs = geometry.xAxisMap ? Object.values(geometry.xAxisMap)[0] : undefined;
  const ys = geometry.yAxisMap ? Object.values(geometry.yAxisMap)[0] : undefined;
  if (!area || !xs || !ys) return null;
  const measure = textWidth(SHEET_FACE);
  const points = data.map((d) => ({ name: d.name, px: xs.scale(d.x), py: ys.scale(d.y) }));
  const split = {
    x: refX != null ? xs.scale(refX) : area.left + area.width / 2,
    y: refY != null ? ys.scale(refY) : area.top + area.height / 2,
  };
  const { words, spots } = placeMatrixWords(points, area, split, corners, named, measure);
  return (
    <g aria-hidden="true">
      {words.length > 0 && (
        <g className="rp-corners">
          {words.map((c) => (
            <text key={c.word} className="rp-corner" x={c.x} y={c.y} textAnchor={c.anchor} fontSize={POINT_WORD_PX}>
              {c.word}
            </text>
          ))}
        </g>
      )}
      {spots.length > 0 && (
        <g className="rp-point-names">
          {spots.map((s) => (
            <text key={s.i} className="rp-point-name" x={s.x} y={s.y} textAnchor={s.anchor} fontSize={POINT_WORD_PX}>
              {data[s.i].name}
            </text>
          ))}
        </g>
      )}
    </g>
  );
}

/* ─────────────────────────────────────────── what moved it (r114 g2) ─── */

/** The class each bridge bar's shape carries: its sign sets where it grows from (reports-next.css). */
export const BRIDGE_CLASS: Record<BridgeBar['kind'], string> = {
  end: 'rp-bridge__end',
  up: 'rp-bridge__step--up',
  down: 'rp-bridge__step--down',
  flat: 'rp-bridge__step--flat',
};

const BRIDGE_FILL: Record<BridgeBar['kind'], string> = {
  end: 'var(--ink-3)',
  up: 'var(--seal)',
  down: 'var(--seal-deep)',
  flat: 'var(--ink-4)',
};

/** A bridge bar's figure: an end's takings, or a step's signed change. The tip and the bar's label say it alike. */
export function bridgeFigure(bar: BridgeBar, format: (v: number) => string): string {
  return bar.kind === 'end' ? format(bar.value) : `${bar.value > 0 ? '+' : bar.value < 0 ? '−' : ''}${format(Math.abs(bar.value))}`;
}

function BridgeTip({
  active,
  payload,
  format,
}: {
  active?: boolean;
  payload?: Array<{ payload?: unknown }>;
  format: (v: number) => string;
}) {
  const bar = payload?.[0]?.payload as BridgeBar | undefined;
  const model: TipModel | null =
    !active || !bar
      ? null
      : {
          head: bar.full,
          lines: [
            {
              value: bridgeFigure(bar, format),
              tail: bar.kind === 'end' ? ' taken' : ' against before',
            },
          ],
          ...(bar.note ? { note: bar.note } : {}),
        };
  const hidden = useSpoken(model);
  if (!model || hidden) return null;
  return (
    <div className="rp-tip">
      <span className="rp-tip__head">{model.head}</span>
      {model.lines.map((l, i) => (
        <span key={i} className="rp-tip__row">
          <b>{l.value}</b>
          {l.tail}
        </span>
      ))}
      {model.note && <span className="rp-tip__row">{model.note}</span>}
    </div>
  );
}

/**
 * "What moved it": the compared window's takings, seven weekday steps in fixed
 * Monday-to-Sunday order, then this window's takings (rp-bridge.ts). Each step
 * is a visible bar stacked on a transparent one that holds it at its start
 * level. Motion (MOTIONS.md, `rp-grow`): the ends rise from 0, a gain grows
 * upward from where the last bar left off, and a loss grows DOWNWARD from it
 * (`rp-bridge__step--down`, origin at its top), so a fall never reads as a rise.
 * One left-to-right sweep inside the 160 ms stagger, once per cutting and
 * drawing (`useDrawIn`); a re-read paints settled, and reduced motion paints still.
 */
export function BridgePlot({ bridge }: { bridge: Bridge }) {
  const { bars, format } = bridge;
  const tickFormat = axisFormat(bars.map((b) => b.base + b.size), format);
  const gutter = gutterFor(tickLabels(bars.map((b) => b.base + b.size), tickFormat));
  // Eight or nine bars always fit a figure each; a step of $0.7K over a $96K baseline is a sliver, so the number carries it.
  const labelled = bars.map((b) => ({ ...b, shown: bridgeFigure(b, format) }));
  const moved = bridge.now - bridge.before;
  const steps = bars.filter((b) => b.kind !== 'end');
  const words = `From ${format(bridge.before)} to ${format(bridge.now)}, ${moved >= 0 ? 'up' : 'down'} ${format(Math.abs(moved))}: ${steps
    .map((b) => `${b.full} ${b.value > 0 ? '+' : b.value < 0 ? '−' : '±'}${format(Math.abs(b.value))}`)
    .join(', ')}. Whole days only; today and its matching day before are left out.`;
  return (
    <>
      <Plot label={`What moved the takings. ${words}`} keys={false} caption="Taken, whole days: before, each weekday's change, now">
        <BarChart data={labelled} margin={{ ...MARGIN, top: 20 }}>
          <CartesianGrid vertical={false} {...GRID} />
          <XAxis dataKey="label" {...AXIS} interval={0} />
          <YAxis {...AXIS} width={gutter} tickFormatter={(v: number) => tickFormat(v)} />
          <Tooltip
            wrapperStyle={tipWrapper(gutter)}
            {...tipMotion()}
            cursor={{ fill: 'var(--seal-tint)' }}
            content={<BridgeTip format={format} /> as unknown as never}
          />
          <Bar dataKey="base" stackId="bridge" fill="transparent" isAnimationActive={false} />
          <Bar dataKey="size" stackId="bridge" isAnimationActive={false}>
            {bars.map((b, i) => (
              <Cell
                key={b.key}
                fill={BRIDGE_FILL[b.kind]}
                className={BRIDGE_CLASS[b.kind]}
                data-kind={b.kind}
                style={stagger(i, bars.length)}
              />
            ))}
            <LabelList
              dataKey="shown"
              position="top"
              className="rp-bar-value"
              style={{ fontFamily: MONO, fontSize: TICK_PX, fontVariantNumeric: 'tabular-nums', fill: 'var(--ink-2)' }}
            />
          </Bar>
        </BarChart>
      </Plot>
      <p className="rp-cap">{words}</p>
    </>
  );
}
