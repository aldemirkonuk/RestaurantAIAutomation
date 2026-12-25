/**
 * One cutting on the sheet — and the two controls the founder asked for.
 *
 *   "…while we're editing the /reports page for our personalized customized
 *    versions, we should ask them either to change the type of graph or to
 *    change the graph or the data analysis itself."      — the review, 2026-09-03
 *
 * So a cutting has two questions attached to it while the sheet is being
 * arranged, and neither is asked while it is being read:
 *
 *   **Show instead** — which analysis occupies this square of paper. The list
 *   is the catalogue (`rp-catalogue.tsx`), which holds only analyses the
 *   gateway actually serves. An analysis already on the sheet is offered as
 *   "<title>: trade places" (r112 g2): choosing it exchanges the two squares
 *   exactly, because two cuttings showing the same register is a duplicate,
 *   not a comparison.
 *
 *   **Draw as** — how that analysis is drawn. The options are the ones that are
 *   TRUE of its data, never the full set: the week's shape offers no heat map
 *   because seasonality has one dimension, and figures of record offers no bars
 *   because its eight figures are in four different units. `graphNote` says why
 *   in one line, under the controls, so the missing option is legible rather
 *   than mysterious.
 *
 * Everything else on this component exists to keep the four honest states
 * intact through both switches: a register in flight is a skeleton, a refusal
 * is a sentence naming the register, an unknown is an em dash, and a true
 * answer that must be SAID rather than drawn (`view.say`) suppresses the chart
 * whatever type is selected.
 *
 * While reading, a cutting with a register also offers "full screen"
 * (`CuttingFlat.tsx`, `?flat=<id>`), drawn here over the same register.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartNoAxesCombined,
  ChartScatter,
  ChartSpline,
  ChartColumnStacked,
  Grid3x3,
  Hash,
  Maximize2,
  Table,
} from 'lucide-react';
import {
  BigFigure,
  DataTable,
  FigureRow,
  HeatGrid,
  MAX_DRAWN,
  Nothing,
  RankLine,
  RegisterBody,
  Working,
} from './rp-plot-chrome';
import { BridgePlot, CatPlot, ComboPlot, FlatCats, PointPlot } from './rp-plot-lazy';
import { CATALOGUE, graphOrDefault, type ViewCtx } from './rp-catalogue';
import { DrawKey, useArrangeControls } from './rp-draw';
import { readsRegister } from './rp-spec';
import { compareOffered, yearOffered } from './rp-registers-trade';
import { compareMode, type Compare } from './rp-spec';
import { grainOf, grainsOffered, type Grain } from './rp-grain';
import { WD_KEYS, toggleWeekday, weekdaysOffered } from './rp-weekdays';
import { cannotDraw, drawnRegister, type LastRead } from './rp-strip';
import { naturalPx } from './rp-fit';
import { Grip, PlacingBar } from './Placing';
import RuledOff from './RuledOff';
import CuttingFlat, { FLAT_PARAM, ONLY_PARAM, type FlatStep } from './CuttingFlat';
import type { ArrangeApi } from './rp-arrange';
import type { ComboPick } from './rp-combo';
import { ranked, type RankEnd } from './rp-rank';
import { GRAPH_LABEL, type AnalysisId, type GraphType } from './rp-sheet';
import { createPortal } from 'react-dom';
import { Collapse } from '@/components/mudavym/Collapse';
import { BESIDE_PARAM, besideOptions, useBesideSlot } from './rp-beside';
import type { AnalysisView } from './rp-view';
import { TILL_WINDOWS, type Register } from './useReportsNextData';
export { TILL_WINDOWS };

/**
 * The drawing the cutting is currently set to, as a mark rather than a word.
 * Icons come from `lucide-react`, the set this app already ships; they are ink,
 * never the seal, because a control is not a commitment (ADR 0042).
 */
const GRAPH_ICON: Record<GraphType, typeof ChartLine> = {
  line: ChartLine,
  bars: ChartColumn,
  combo: ChartNoAxesCombined,
  area: ChartArea,
  heatmap: Grid3x3,
  scatter: ChartScatter,
  table: Table,
  figure: Hash,
  running: ChartSpline,
  bridge: ChartColumnStacked,
};

function GraphIcon({ graph }: { graph: GraphType }) {
  const Icon = GRAPH_ICON[graph];
  return <Icon size={13} strokeWidth={1.6} color="var(--ink-4)" aria-hidden />;
}

/**
 * The till windows a reader can pick, in house days. The gateway allows any
 * 1–365, but the page offers these four, so a window in the link that is not
 * one of them reads as the default rather than as a picker with no chip held.
 */
export const DEFAULT_TILL_DAYS = 30;
/** The page link's name for the till window: `/reports?days=90`. */
export const DAYS_PARAM = 'days';

/** The page link's name for laying the till beside the window just before it: `/reports?compare=prior`. */
export const COMPARE_PARAM = 'compare';
export const COMPARE_PRIOR = 'prior';
export const COMPARE_YEAR = 'year';

/** The till window a link names, or the default when it names none we offer. */
export function tillDaysOf(raw: string | null): number {
  const n = Number(raw);
  return (TILL_WINDOWS as readonly number[]).includes(n) ? n : DEFAULT_TILL_DAYS;
}

/**
 * What a cutting says while the window just picked is still being read and the
 * window before it stays drawn (r41 gap 4).
 */
export function standInSentence({ shownDays, readingDays }: { shownDays: number; readingDays: number }): string {
  return `Reading the last ${readingDays} days. Until they arrive, the figures shown are the last ${shownDays} days.`;
}

/** Window picker for the till — the only period control on the whole sheet. */
export function TillWindowPicker({
  days,
  onChange,
  compare = false,
  onCompare,
  grain,
  onGrain,
  weekdays = null,
  onWeekdays,
  onWarm,
  folded = false,
}: {
  days: number;
  /** On a card: the window alone, with compare, grain and weekdays one press away. */
  folded?: boolean;
  onChange: (d: number) => void;
  /** `true` is the window before, as callers wrote it before last year was offered (r114 g4). */
  compare?: Compare;
  onCompare?: (on: Compare) => void;
  /** Called when a chip is hovered, focused or touched, before any click. */
  onWarm?: (d: number) => void;
  /** Day, week or month bars (r109 g3); the pill shows only where the window offers more than days. */
  grain?: Grain;
  onGrain?: (g: Grain) => void;
  /** "Only these weekdays" (r115 g1): the chips show by day at 30+ days, where the page offers them. */
  weekdays?: number[] | null;
  onWeekdays?: (picked: number[]) => void;
}) {
  // A year is the window an owner reads a season against (audit G19); the
  // gateway already allows 1–365 house days (`analytics.controller.ts`).
  const options = TILL_WINDOWS;
  const at = options.findIndex((d) => d === days);
  const mode = compareMode(compare);
  const offered =
    (onGrain !== undefined && grainsOffered(days).length > 0) ||
    (onWeekdays !== undefined && weekdaysOffered(days, grainOf(grain, days))) ||
    onCompare !== undefined;
  const ways = (
    <>
    {onGrain && <TillGrainPicker days={days} grain={grain} onGrain={onGrain} />}
    {onWeekdays && weekdaysOffered(days, grainOf(grain, days)) && (
      <TillWeekdayPicker weekdays={weekdays} onWeekdays={onWeekdays} />
    )}
    {onCompare && !compareOffered(days) && !yearOffered(days) && (
      <span className="rp-note rp-no-drag" role="note">
        A year has no year before it to read against, so no compare is offered at {days} days.
      </span>
    )}
    {onCompare && compareOffered(days) && (
      <button
        type="button"
        className="rp-mini rp-ink rp-focus rp-no-drag"
        aria-pressed={mode === 'prior'}
        onClick={() => onCompare(mode !== 'prior')}
      >
        Against the prior {days} days
      </button>
    )}
    {/* r114 g4: one of the two at a time; pressing the one held lets go. */}
    {onCompare && yearOffered(days) && (
      <button
        type="button"
        className="rp-mini rp-ink rp-focus rp-no-drag"
        aria-pressed={mode === 'year'}
        onClick={() => onCompare(mode === 'year' ? false : 'year')}
      >
        Same weeks last year
      </button>
    )}
    </>
  );
  // One thumb slides under the pressed window (transform only), so the window
  // changes with a movement the reader can follow instead of a hard swap. The
  // segments are equal-width so the thumb needs no measuring.
  return (
    <>
    <div
      role="group"
      aria-label="Till window"
      className="rp-seg rp-no-drag"
      style={{ ['--rp-n' as string]: options.length, ['--rp-i' as string]: Math.max(at, 0) }}
    >
      {at >= 0 && <span className="rp-seg__thumb" aria-hidden />}
      {options.map((d) => (
        <button
          key={d}
          type="button"
          className="rp-seg__btn rp-ink rp-focus rp-no-drag"
          aria-pressed={days === d}
          onClick={() => onChange(d)}
          onPointerEnter={onWarm && (() => onWarm(d))}
          onFocus={onWarm && (() => onWarm(d))}
          onTouchStart={onWarm && (() => onWarm(d))}
        >
          {d} days
        </button>
      ))}
    </div>
    {folded ? offered && (
      <TillFold opened={mode !== null || grainOf(grain, days) !== 'day' || (weekdays?.length ?? 0) > 0}>{ways}</TillFold>
    ) : (
      ways
    )}
    </>
  );
}

/** Opens by itself when the link already narrows the till: a filter in force is never out of sight. */
function TillFold({ opened, children }: { opened: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(opened);
  return (
    <>
      <button type="button" className="rp-btn rp-ink rp-focus rp-no-drag" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Compare and filter
      </button>
      <Collapse open={open} className="rp-tillfold">
        <div className="rp-row">{children}</div>
      </Collapse>
    </>
  );
}

const GRAIN_WORDS: Record<Grain, string> = { day: 'Day', week: 'Week', month: 'Month' };

/**
 * Day / Week / Month for the till (r109 g3): the same one-thumb pill as the
 * window (the thumb settles in 260 ms, and not at all under reduced motion,
 * `reports-next.css`). Week from 30 days, Month from 90; no pill at 7, where
 * every day is drawn anyway.
 */
export function TillGrainPicker({ days, grain, onGrain }: { days: number; grain?: Grain; onGrain: (g: Grain) => void }) {
  const options = grainsOffered(days);
  if (options.length === 0) return null;
  const held = grainOf(grain, days);
  return (
    <div
      role="group"
      aria-label="Till bars by"
      className="rp-seg rp-no-drag"
      style={{ ['--rp-n' as string]: options.length, ['--rp-i' as string]: Math.max(options.indexOf(held), 0) }}
    >
      <span className="rp-seg__thumb" aria-hidden />
      {options.map((g) => (
        <button
          key={g}
          type="button"
          className="rp-seg__btn rp-ink rp-focus rp-no-drag"
          aria-pressed={held === g}
          onClick={() => onGrain(g)}
        >
          {GRAIN_WORDS[g]}
        </button>
      ))}
    </div>
  );
}

const WD_WORDS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/**
 * "Only these weekdays" (r115 g1): seven chips, none pressed = every day. A chip's ink moves in 160 ms
 * (`.rp-ink`, none under reduced motion); the drawing swaps at once, a subject change with no rise replayed.
 */
export function TillWeekdayPicker({
  weekdays,
  onWeekdays,
}: {
  weekdays: number[] | null;
  onWeekdays: (picked: number[]) => void;
}) {
  return (
    <div role="group" aria-label="Only these weekdays" className="rp-row rp-no-drag" style={{ gap: 4, flexWrap: 'wrap' }}>
      {WD_KEYS.map((k, i) => (
        <button
          key={k}
          type="button"
          className="rp-chip rp-ink rp-focus rp-no-drag"
          aria-pressed={weekdays?.includes(i) ?? false}
          onClick={() => onWeekdays(toggleWeekday(weekdays, i))}
        >
          {WD_WORDS[i]}
        </button>
      ))}
    </div>
  );
}

/** The chosen drawing, or — when the register cannot honestly be drawn that
 *  way at all — a sentence saying so rather than an empty frame. */
export function Drawing({
  view,
  graph,
  windowLine,
  combo,
  flat = false,
}: {
  view: AnalysisView;
  graph: GraphType;
  windowLine: string;
  combo?: ComboControl;
  /** The full-screen view, where "Draw as" sits in the head, not on a sheet being arranged. */
  flat?: boolean;
}) {
  // Highest / Lowest (r110 g2): this drawing's own, view-only, and back to Highest on a Draw as.
  const [rankEnd, setRankEnd] = useState<{ graph: GraphType; end: RankEnd }>({ graph, end: 'high' });
  if (rankEnd.graph !== graph) setRankEnd({ graph, end: 'high' });
  const end: RankEnd = rankEnd.graph === graph ? rankEnd.end : 'high';
  if (view.say)
    return (
      <>
        {view.empty && <p className="rp-empty-strip">{view.empty}</p>}
        <Nothing>{view.say}</Nothing>
      </>
    );
  if (cannotDraw(view, graph)) return <Undrawable graph={graph} why={view.undrawn} flat={flat} />;
  switch (graph) {
    case 'line':
    case 'area':
    case 'bars':
    case 'combo': {
      // A ranking is cut here, once, bars and measures together: the card's
      // cap, or every row (up to MAX_DRAWN) in full screen (rp-rank.ts, #2632).
      const cats = view.cats!;
      const r = ranked(cats, end, flat ? MAX_DRAWN : (cats.rank?.cap ?? MAX_DRAWN), MAX_DRAWN);
      // A re-read that leaves no row out hides the caption and the pill, so a
      // Lowest chosen earlier would have no words and no way back: go back to Highest.
      if (cats.rank && !r.cut && end === 'low') setRankEnd({ graph, end: 'high' });
      const line = cats.rank ? (
        <RankLine
          caption={r.caption}
          end={end}
          onEnd={cats.rank.ends ? (e) => setRankEnd({ graph, end: e }) : undefined}
        />
      ) : null;
      // Full screen can draw only a marked stretch (r110 g1, #2624); the card cannot.
      return (
        <>
          {line}
          {graph === 'combo' ? (
            flat ? (
              <FlatCats series={r.series} kind="combo" pick={combo?.pick} onPick={combo?.onPick} />
            ) : (
              <ComboPlot series={r.series} pick={combo?.pick} onPick={combo?.onPick} />
            )
          ) : flat ? (
            <FlatCats series={r.series} kind={graph} />
          ) : (
            <CatPlot series={r.series} kind={graph} />
          )}
        </>
      );
    }
    case 'scatter':
      return <PointPlot series={view.points!} flat={flat} />;
    case 'heatmap':
      return <HeatGrid series={view.matrix!} />;
    case 'running':
      return <RunningDrawing lines={view.running!} flat={flat} />;
    case 'bridge': {
      // Refused in its own words (uneven coverage, a partial window): said, never an empty frame.
      const b = view.bridge!;
      return 'refused' in b ? <Nothing>{b.refused}</Nothing> : <BridgePlot bridge={b.bridge} />;
    }
    case 'figure':
      return <BigFigure fig={view.figures[0]} window={windowLine} />;
    case 'table':
    default:
      if (view.node) return <>{view.node}</>;
      return <DataTable table={view.table!} />;
  }
}

/**
 * "Running total" (r114 g3): one line at a time, Takings or Checks, each with
 * its own sentences (ahead or behind at the last whole day, or why the window
 * before is not drawn). The pick is view-only, like the flat view's bars-and-line.
 */
function RunningDrawing({ lines, flat }: { lines: NonNullable<AnalysisView['running']>; flat: boolean }) {
  const [key, setKey] = useState(lines[0].key);
  const i = Math.max(0, lines.findIndex((l) => l.key === key));
  const on = lines[i];
  return (
    <>
      {lines.length > 1 && (
        <div className="rp-row rp-no-drag rp-rank" style={{ gap: 8, alignItems: 'center' }}>
          <div
            className="rp-seg"
            role="group"
            aria-label="What is summed"
            style={{ '--rp-n': lines.length, '--rp-i': i } as CSSProperties}
          >
            <span className="rp-seg__thumb" aria-hidden="true" />
            {lines.map((l) => (
              <button
                key={l.key}
                type="button"
                className="rp-seg__btn rp-focus"
                aria-pressed={l.key === on.key}
                onClick={() => setKey(l.key)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {flat ? <FlatCats series={on.series} kind="line" /> : <CatPlot series={on.series} kind="line" />}
      {on.said.map((n, j) => (
        <Note key={j} note={n} />
      ))}
    </>
  );
}

/** The register answered, and this particular answer has nothing of that
 *  shape in it. Said, never drawn as an empty axis. When the register knows
 *  WHY (`view.undrawn` — say, no order fell in either window), only that real
 *  reason is said: a generic line above it would only bury it (r56). */
function Undrawable({
  graph,
  why,
  flat = false,
}: {
  graph: GraphType;
  why?: ReactNode;
  flat?: boolean;
}) {
  if (why != null) return <Nothing>{why}</Nothing>;
  return (
    <Nothing>
      This register answered, and what it returned cannot be drawn as{' '}
      {GRAPH_LABEL[graph].toLowerCase()} — nothing is plotted rather than an empty frame.{' '}
      {flat ? 'Pick another drawing above.' : 'Pick another drawing while arranging the sheet.'}
    </Nothing>
  );
}

/**
 * A register that answered, rendered whole: the drawing, then its figures of
 * record, then the caveats, then the server's own working. The view is built
 * exactly once here, so the drawing and the figures below it can never come
 * from two different reads of the same payload.
 */
function Body({
  view,
  graph,
  windowLine,
  workingOpen = false,
  combo,
  flat = false,
}: {
  view: AnalysisView;
  graph: GraphType;
  windowLine: string;
  /** The full-screen view: the drawing sits in a slot whose height does not depend on what is drawn. */
  flat?: boolean;
  /** Which measure is the bars and which the line, when the drawing is `combo`. */
  combo?: ComboControl;
  /** Start with the server's working shown — the flat view has the room. */
  workingOpen?: boolean;
}) {
  // With a bespoke table (the reading's sentences, the writing desk) the
  // figures would repeat what the rows already say, so they are left off.
  const figures =
    graph === 'table' && view.node ? [] : graph === 'figure' ? view.figures.slice(1) : view.figures;
  // A table with its own layout already is the list (r103): holding the rows too would draw it twice.
  const rows = flat || (graph === 'table' && view.node) ? figures : view.figures;
  // The reason the drawing is absent was just said in its place; say it once.
  const notes =
    view.undrawn != null && cannotDraw(view, graph)
      ? view.notes.filter((n) => n !== view.undrawn)
      : view.notes;
  return (
    <>
      {flat ? (
        <div className="rp-flat__slot" data-graph={graph}>
          <Drawing view={view} graph={graph} windowLine={windowLine} combo={combo} flat />
        </div>
      ) : (
        <Drawing view={view} graph={graph} windowLine={windowLine} combo={combo} />
      )}
      {/* On a phone the list keeps its slot across Draw as (r103): a row the drawing does not show is drawn
          hidden, so Table and One figure do not take the list out of the card and Area put it back. */}
      {rows.some((r) => figures.includes(r)) && (
        <dl className="rp-dl">
          {rows.map((f) => (
            <FigureRow key={f.label} label={f.label} value={f.value} note={f.note} held={!figures.includes(f)} />
          ))}
        </dl>
      )}
      {flat && notes.map((n, i) => <Note key={i} note={n} />)}
      <Working lines={view.basis} notes={flat ? undefined : notes} defaultOpen={workingOpen} />
    </>
  );
}

/** A note under a chart. The sheet clamps it to three lines, so the whole sentence is its title:
    a JSX note (the projection's figures and its "not a measurement") has no string to give, so
    its rendered text is read back. */
function Note({ note }: { note: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && typeof note !== 'string') el.title = (el.textContent ?? '').trim();
  });
  return (
    <p ref={ref} className="rp-cap" title={typeof note === 'string' ? note : undefined}>
      {note}
    </p>
  );
}

/** The bars-and-line choice. With no `onPick` the drawing keeps its own (the full-screen view). */
interface ComboControl {
  pick?: Partial<ComboPick>;
  onPick?: (p: ComboPick) => void;
}

/** Said on a full-screen view opened by a link, for a cutting off the reader's sheet. */
export const NOT_ON_SHEET =
  'It is not on your sheet: this view was opened by a link, and “Arrange the sheet” adds it.';

export interface CuttingProps {
  id: AnalysisId;
  graph: GraphType;
  /** Absent only for the writing desk, which has no register to read. */
  register?: Register<unknown>;
  ctx: ViewCtx;
  arranging: boolean;
  /** Every analysis, with the ones already on the sheet marked. */
  /** `held`: who a held analysis is written for, " (owners and managers)". */
  swapOptions: Array<{ id: AnalysisId; taken: boolean; held?: string }>;
  /** The keyboard/button path over the same layout state (`rp-arrange.ts`). */
  arrange: ArrangeApi;
  /** The page's memory of which measure is bars and which is the line, by cutting. */
  comboPick?: Partial<ComboPick>;
  onComboPick?: (p: ComboPick) => void;
  onGraph: (g: GraphType) => void;
  onSwap: (to: AnalysisId) => void;
  onRemove: () => void;
  onDays: (d: number) => void;
  /**
   * A visit from a full-screen link (`rp-flat-visit.ts`): the analysis is not
   * on the reader's sheet, so only its full-screen view is drawn, and the
   * view's window line says it is not on their sheet.
   */
  flatOnly?: boolean;
  /** With `flatOnly`: the analysis is on their sheet after all (the glance mounts no cards). */
  listed?: boolean;
  /** Lays the till beside the window just before it, or last year's same weeks (r114 g4); absent where the page does not offer it. */
  onCompare?: (on: Compare) => void;
  /** Day, week or month bars for the till (`ctx.grain`); absent where the page does not offer it. */
  onGrain?: (g: Grain) => void;
  /** "Only these weekdays" for the till (`ctx.weekdays`, r115 g1); absent where the page does not offer it. */
  onWeekdays?: (picked: number[]) => void;
  /** Reports the height this card's content needs (`rp-fit.ts`), so the sheet can draw its slot to fit. */
  onFit?: (id: AnalysisId, px: number | null) => void;
  /** While arranging, the height of the controls row, so the sheet adds it to the card (r101). */
  onControls?: (id: AnalysisId, px: number | null) => void;
  /** Folded to a 72 px strip: the register's honest answer is a sentence (`rp-strip.ts`). */
  strip?: boolean;
  /** Warms a window's read ahead of the click (perf-p6-4). */
  onWarmDays?: (d: number) => void;
  /** The cuttings that can lay flat, in the sheet's read order (the one-column order); steps move along it. */
  flatOrder?: AnalysisId[];
  /** The house being read: a stand-in is only ever the SAME house's last drawing. */
  house?: string | null;
}

/** What the router half hands the body: whether the link lays this card flat, and the two moves. */
interface CuttingBodyProps extends CuttingProps {
  flat: boolean;
  onOpenFlat: () => void;
  onCloseFlat: () => void;
  /** Previous / Next along the sheet's read order, while this card lies flat (the shell builds it). */
  flatStep?: FlatStep;
  /** Which step button the last step came from, so focus lands back on it. */
  flatFocus?: 'prev' | 'next';
  /** Some card lies flat: a step closed this one and opened a neighbour, so focus must not come back here. */
  flatAny?: boolean;
  /** What "Lay beside" offers while this card lies flat (r113 g5). */
  flatBeside?: Array<{ id: AnalysisId; title: string }>;
  /** Another card lies flat with this one beside it: this card portals its body into the pane (rp-beside.ts). */
  besideOn?: boolean;
}

function CuttingBody({
  id,
  graph,
  register,
  ctx,
  arranging,
  swapOptions,
  arrange,
  comboPick,
  onComboPick,
  onGraph,
  onSwap,
  onRemove,
  onDays,
  flatOnly = false,
  listed = false,
  onCompare,
  onGrain,
  onWeekdays,
  strip = false,
  onFit,
  onControls,
  onWarmDays,
  flat: flatAsked,
  onOpenFlat: openFlat,
  onCloseFlat: closeFlat,
  flatStep,
  flatFocus,
  flatAny = false,
  flatBeside,
  besideOn = false,
  house,
}: CuttingBodyProps) {
  const spec = CATALOGUE[id];
  // While a window just picked is still being read, the figures on screen are
  // the window before it (r41 gap 4): they are drawn, and their window line
  // written, over the days and the compare they were read for, never the ones
  // just picked. One rule for the card and the page's phone hold (rp-strip.ts
  // `drawnRegister`): the hook's per-house stand-in (#1670) first, this card's
  // own last drawing for a bare register (#1976), only ever the same house's (#2542).
  const lastRead = useRef<LastRead>(null);
  const drawn0 = drawnRegister(!!spec.takesWindow, register as Register<unknown> | undefined, ctx, lastRead, house);
  const ownStandIn = drawn0.standIn;
  const standIn =
    register?.standIn ?? (ownStandIn ? { shownDays: ownStandIn.days, readingDays: ctx.days } : null);
  const shownCtx: ViewCtx = drawn0.ctx;
  const shownCompare = !!shownCtx.compare;
  const windowLine = spec.window(shownCtx);
  // Laying the till beside the window before it is read again too (#2157):
  // the same days with the other compare say which half is coming.
  const standInLine = !standIn
    ? null
    : standIn.shownDays === standIn.readingDays && shownCompare !== !!ctx.compare
      ? ctx.compare
        ? `Reading the ${ctx.days} days before. Until they arrive, the last ${ctx.days} days are shown alone.`
        : `Reading the last ${ctx.days} days again. Until they arrive, the drawing shown still has the days before beside it.`
      : standInSentence(standIn);
  // The head's line says what is drawn and, while the new window is read, what is coming. It is a line that is
  // always there, so a pick moves nothing (#2542); the whole sentence is a status outside the busy drawing.
  const headLine = !standIn
    ? windowLine
    : standIn.shownDays === standIn.readingDays
      ? `${windowLine} · reading again`
      : `${windowLine} · reading ${standIn.readingDays} days`;
  const answer = drawn0.data;
  // The register's view, built once per answer and window rather than on every render of the cutting
  // (perf-p10-4, #2459): the offered graphs, the compare hold and the body all read this one.
  const answeredView = useMemo(
    () => (readsRegister(spec) && answer !== undefined ? spec.view(answer, shownCtx) : undefined),
    [spec, answer, shownCtx],
  );
  const viewOf = (data: unknown) => (data === answer && answeredView !== undefined ? answeredView : spec.view(data, shownCtx));

  // A drawing the answer cannot carry (bars and a line without per-day checks) is not offered.
  const offered = ((): GraphType[] => {
    if (!readsRegister(spec) || answer === undefined) return spec.graphs;
    const v = viewOf(answer);
    if (v.say) return spec.graphs;
    // "What moved it" only while something is compared (r114 g2).
    return spec.graphs.filter((g) => !((g === 'combo' || g === 'running' || g === 'bridge') && cannotDraw(v, g)));
  })();
  // A withheld till is not compared: there is no window to lay a prior beside.
  const withheld = spec.takesWindow && (answer as { salesWithheld?: boolean } | undefined)?.salesWithheld === true;
  const compareFor = withheld ? undefined : onCompare;
  const stored = graphOrDefault(id, graph);
  const drawn: GraphType = offered.includes(stored) ? stored : (offered[0] ?? 'table');
  // Held from this reader (ADR 0348): never asked for this role, refused by the gateway, or a till
  // answered salesWithheld. Every drawing says that one sentence, so "Draw as", compare and grain
  // are not offered: a choice that cannot draw is no choice (r115 reports-7). `drawn` is kept, so
  // the card keeps its slot and the reader's stored drawing is not overwritten.
  const heldFromReader =
    !!register?.failure?.forbidden || (readsRegister(spec) && answer !== undefined && !!viewOf(answer).withheld);
  const pickable = heldFromReader ? [] : offered;

  // One body, two places: the sheet, and the flat view (working open).
  // The flat view passes its own bars-and-line choice (view-only, kept across
  // its "Draw as" flips); the sheet passes the page's, keyed by cutting id.
  const sheetCombo: ComboControl = { pick: comboPick, onPick: onComboPick };
  // Only the till takes a window; other bodies keep their blocks as direct children.
  const framed = (kids: ReactNode) =>
    spec.takesWindow ? (
      <div className="rp-standin" data-stale={standIn ? '' : undefined}>
        {kids}
      </div>
    ) : (
      kids
    );
  const bodyFor = (g: GraphType, workingOpen = false, combo: ComboControl = sheetCombo) => (
    <DrawKey.Provider value={`${id}:${g}`}>{bodyOf(g, workingOpen, combo)}</DrawKey.Provider>
  );
  const bodyOf = (g: GraphType, workingOpen = false, combo: ComboControl = sheetCombo) =>
    readsRegister(spec) ? (
      <>
        {/* Outside the busy drawing, and out of the flow: assistive technology holds back changes
            inside a busy subtree, and a visible sentence above the drawing moved it (#2542). */}
        {standInLine && (
          <p className="rp-sr-only" role="status">
            {standInLine}
          </p>
        )}
        {framed(
        <RegisterBody
          register={spec.register}
          loading={ownStandIn ? false : (register?.loading ?? true)}
          failure={register?.failure ?? null}
          data={answer}
          onRetry={() => register?.refetch()}
        >
          {(data) => (
            <Body
              view={viewOf(data)}
              graph={g}
              windowLine={windowLine}
              workingOpen={workingOpen}
              combo={combo}
              flat={workingOpen}
            />
          )}
        </RegisterBody>,
        )}
      </>
    ) : (
      <Body
        view={spec.view(null, ctx)}
        graph={g}
        windowLine={windowLine}
        workingOpen={workingOpen}
        combo={combo}
        flat={workingOpen}
      />
    );
  // A till kept from this reader's role has nothing to lay beside a prior.
  const compareHeld = spec.takesWindow && heldFromReader;
  const compareOn = compareHeld ? undefined : compareFor;
  // A withheld till draws nothing, so it offers no grain either.
  // The running total is always by day (r114 g3): a grain pill beside it would change nothing.
  const grainOn = compareHeld || drawn === 'running' ? undefined : onGrain;
  // The running total and the bridge sum every weekday, so they carry no weekday chips. The heat map keeps
  // the picked rows, so it keeps the chips: a filter is undone where it is seen.
  const weekdaysOn = compareHeld || drawn === 'running' || drawn === 'bridge' ? undefined : onWeekdays;
  const body = bodyFor(drawn);

  const held = arrange.picked === id;

  // Laid flat: the router shell below reads the link (see `Cutting`).
  const canLayFlat = readsRegister(spec);
  const flat = canLayFlat && !arranging && flatAsked;
  const openerRef = useRef<HTMLButtonElement | null>(null);
  // Laid beside another flat cutting: the same register, its own window, drawn as on the card; no second read.
  const besideSlot = useBesideSlot(canLayFlat && !arranging && besideOn);
  const besideView =
    besideSlot &&
    createPortal(
      <>
        <p className="rp-cut__window">{headLine}</p>
        {bodyFor(drawn, true)}
      </>,
      besideSlot,
    );
  const flatLabel = `Show ${spec.title} full screen`;

  // A fitted card tells the sheet what its content needs, now and whenever a
  // block inside it changes size. Only while it is read as a table: a chart
  // stretches to whatever room it is given, so it has no natural height.
  const rootRef = useRef<HTMLElement>(null);
  /* Arrange entry: the controls row of a card off screen mounts a task after the first paint (r111-4). */
  const controlsOn = useArrangeControls(arranging, rootRef);
  const fits = onFit !== undefined && !arranging && !strip && drawn === 'table';
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!fits || !root) {
      onFit?.(id, null);
      return;
    }
    const report = () => onFit(id, naturalPx(root));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const body = root.querySelector('.rp-cut__body');
    const ro = new ResizeObserver(report);
    if (body) Array.from(body.children).forEach((k) => ro.observe(k));
    return () => ro.disconnect();
    // `onFit` is stable (a state setter wrapper); the register's arrival is what changes the blocks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fits, id, register?.data]);

  /* The arrange controls are room the card gains: tell the sheet how tall they are, now and as they rewrap. Both
     before the paint (r115): a card that takes another's square rewraps its controls to the new width, and telling
     the sheet a frame late drew every card below in the wrong row once, then moved it 48 px. */
  useLayoutEffect(() => {
    const controls = controlsOn ? rootRef.current?.querySelector<HTMLElement>(':scope > .rp-cut__controls') : null;
    if (!controls) return;
    const report = () => onControls?.(id, Math.ceil(controls.offsetHeight));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => flushSync(report));
    ro.observe(controls);
    return () => ro.disconnect();
  }, [controlsOn, id, onControls]);
  // Clearing waits for the passive phase: clearing before the paint hung the page (r115).
  useEffect(() => {
    if (!controlsOn) onControls?.(id, null);
  }, [controlsOn, id, onControls]);

  // Focus goes back to the control that opened the view, however it closed.
  const wasFlat = useRef(flat);
  useEffect(() => {
    // A step lays the neighbour flat: its dialog takes focus, this opener must not.
    if (wasFlat.current && !flat && !flatAny) openerRef.current?.focus();
    wasFlat.current = flat;
  }, [flat]);

  const flatView = flat && (
    <CuttingFlat
      title={spec.title}
      windowLine={[headLine, flatOnly && !listed ? NOT_ON_SHEET : null]
        .filter(Boolean)
        .join(' ')}
      graphs={pickable}
      initialGraph={drawn}
      initialComboPick={comboPick}
      renderBody={(g, combo) => bodyFor(g, true, combo)}
      windowControl={
        spec.takesWindow ? (
          <TillWindowPicker
            days={ctx.days}
            onChange={onDays}
            compare={ctx.compare}
            onCompare={compareOn}
            onWarm={onWarmDays}
            grain={ctx.grain}
            onGrain={grainOn}
            weekdays={ctx.weekdays}
            onWeekdays={weekdaysOn}
          />
        ) : undefined
      }
      anchorRef={openerRef}
      onClose={closeFlat}
      step={flatStep}
      initialFocus={flatFocus}
      besideOptions={flatBeside}
      offerBeside={!heldFromReader}
      fromGlance={flatOnly}
    />
  );

  // A visit: nothing on the sheet, only the view the link asked for.
  if (flatOnly)
    return (
      <>
        {flatView}
        {besideView}
      </>
    );

  return (
    <section
      ref={rootRef}
      className="rp-cut"
      aria-label={spec.title}
      data-held={held || undefined}
      data-strip={strip || undefined}
    >
      {strip && <RuledOff />}
      {/* Not a <header>: the section's heading is the h2 below it, and a nested
          banner landmark per cutting would drown the page's own. */}
      <div className="rp-cut__head">
        <div style={{ minWidth: 0 }}>
          <h2 className="rp-cut__title">{spec.title}</h2>
          <p className="rp-cut__window">{headLine}</p>
        </div>
        {arranging ? (
          <div className="rp-row" style={{ gap: 6 }}>
            {/* The grip comes FIRST in the tab order, before "Take off": the
                common act while arranging is moving, and putting the
                destructive control on the way to it is how a reader loses a
                cutting they meant to nudge. */}
            <Grip id={id} title={spec.title} arrange={arrange} />
            <button type="button" className="rp-mini rp-ink rp-focus" onClick={onRemove}>
              Take off
            </button>
          </div>
        ) : canLayFlat ? (
          <div className="rp-row" style={{ gap: 6 }}>
            {canLayFlat && (
              <button
                ref={openerRef}
                type="button"
                className="rp-flat-open rp-ink rp-focus rp-no-drag"
                aria-label={flatLabel}
                title={`${flatLabel} (V)`}
                aria-keyshortcuts="v"
                onClick={openFlat}
              >
                <Maximize2 size={14} strokeWidth={1.6} aria-hidden />
              </button>
            )}
          </div>
        ) : null}
      </div>

      {spec.takesWindow && !arranging && (
        <div className="rp-cut__window-row rp-no-drag">
            <TillWindowPicker
              folded
              days={ctx.days}
              onChange={onDays}
              compare={ctx.compare}
              onCompare={compareOn}
              onWarm={onWarmDays}
              grain={ctx.grain}
              onGrain={grainOn}
              weekdays={ctx.weekdays}
              onWeekdays={weekdaysOn}
            />
        </div>
      )}

      {held && <PlacingBar title={spec.title} arrange={arrange} />}

      {controlsOn && (
        <div className="rp-cut__controls rp-no-drag">
          <label className="rp-field">
            <span className="rp-eyebrow">Show instead</span>
            <select
              className="rp-select rp-focus"
              aria-label={`Show instead of ${spec.title}`}
              value={id}
              onChange={(e) => {
                const to = e.target.value as AnalysisId;
                const el = e.currentTarget;
                const trade = swapOptions.some((o) => o.id === to && o.taken);
                onSwap(to);
                // A trade moves this select into the other square: keep focus on it and bring it
                // into view at once, never smoothly (r112 g2, no motion on a subject change).
                if (trade)
                  requestAnimationFrame(() => {
                    if (document.activeElement !== el) el.focus({ preventScroll: true });
                    // 'instant' is said outright: the page's root is `scroll-smooth`, reduced motion or not.
                    el.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
                  });
              }}
            >
              {swapOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {CATALOGUE[o.id].title}
                  {o.held ?? ''}
                  {o.taken && o.id !== id ? ': trade places' : ''}
                </option>
              ))}
            </select>
          </label>
          {pickable.length > 0 ? (
            <label className="rp-field">
              <span className="rp-eyebrow">
                <GraphIcon graph={drawn} /> Draw as
              </span>
              <select
                className="rp-select rp-focus"
                aria-label={`Draw ${spec.title} as`}
                value={drawn}
                onChange={(e) => onGraph(e.target.value as GraphType)}
              >
                {pickable.map((g) => (
                  <option key={g} value={g}>
                    {GRAPH_LABEL[g]}
                  </option>
                ))}
              </select>
            </label>
          ) : heldFromReader ? null : (
            <p className="rp-cap">Not drawn — this cutting has no register behind it.</p>
          )}
          <p className="rp-cap">
            {spec.answers}. {spec.graphNote}
          </p>
        </div>
      )}

      <div className="rp-cut__body">{body}</div>

      {flatView}
      {besideView}
    </section>
  );
}

/** Memoised: the page hands each cutting only what it reads (perf-p4-5, r108). */
const CuttingBodyMemo = memo(CuttingBody);

/**
 * The router half of a cutting. The link changes on every till-window click
 * (`?days=`), and a component that reads it redraws with it, so only this
 * shell reads the link; the body below is handed a boolean and two functions
 * that stay the same, and redraws only when what it draws changes.
 *
 * Laid flat: only with a register, only while reading, only for the id the
 * URL names (`get` answers the first, so two params open one dialog). Opening
 * pushes an entry marked with this id, so close goes back through history and
 * Back, Esc and the button agree; a cold `?flat=` has no entry of ours, so
 * close removes the param in place.
 */
export default function Cutting(props: CuttingProps) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const router = useRef({ params, setParams, navigate, location });
  router.current = { params, setParams, navigate, location };
  const { id } = props;
  const onOpenFlat = useCallback(() => {
    const r = router.current;
    const next = new URLSearchParams(r.params);
    next.set(FLAT_PARAM, id);
    r.setParams(next, { state: { rpFlat: id } });
  }, [id]);
  const onCloseFlat = useCallback(() => {
    const r = router.current;
    if ((r.location.state as { rpFlat?: unknown } | null)?.rpFlat === id) {
      r.navigate(-1);
      return;
    }
    const next = new URLSearchParams(r.params);
    next.delete(FLAT_PARAM);
    // `&only=drawing` and `&beside=` belong to the flat view; they do not outlive it on the sheet's address.
    next.delete(ONLY_PARAM);
    next.delete(BESIDE_PARAM);
    r.setParams(next, { replace: true });
  }, [id]);
  // Previous and Next in the sheet's read order (#2297). A step replaces this entry, never adds one, so Back
  // still leaves full screen in one press; the marker rides along only when the opener's entry was ours.
  // Built here, where the link is read, and only for the card lying flat: the page hands a fresh order array
  // on every render, so the body never sees it and its memo holds.
  const { flatOrder, ...bodyProps } = props;
  const flat = params.get(FLAT_PARAM) === id;
  const orderKey = flat && flatOrder ? flatOrder.join(',') : '';
  const stepState = location.state as { rpFlat?: unknown; rpStep?: 'prev' | 'next' } | null;
  const flatFocus = flat ? stepState?.rpStep : undefined;
  const flatStep = useMemo((): FlatStep | undefined => {
    const order = orderKey ? (orderKey.split(',') as AnalysisId[]) : [];
    const at = order.indexOf(id);
    if (at === -1 || order.length < 2) return undefined;
    return {
      position: at + 1,
      total: order.length,
      prevTitle: at > 0 ? CATALOGUE[order[at - 1]].title : null,
      nextTitle: at < order.length - 1 ? CATALOGUE[order[at + 1]].title : null,
      go: (dir) => {
        const to = order[at + (dir === 'next' ? 1 : -1)];
        if (!to) return;
        const r = router.current;
        const next = new URLSearchParams(r.params);
        next.set(FLAT_PARAM, to);
        // Stepping onto the cutting laid beside it would show it twice: the pane goes.
        if (next.get(BESIDE_PARAM) === to) next.delete(BESIDE_PARAM);
        const ours = (r.location.state as { rpFlat?: unknown } | null)?.rpFlat === id;
        r.setParams(next, { replace: true, state: ours ? { rpFlat: to, rpStep: dir } : { rpStep: dir } });
      },
    };
  }, [orderKey, id]);
  const flatBeside = useMemo(
    () => (orderKey ? besideOptions(orderKey.split(',') as AnalysisId[], id) : undefined),
    [orderKey, id],
  );
  const besideOn = params.get(BESIDE_PARAM) === id && params.has(FLAT_PARAM) && !flat;
  return (
    <CuttingBodyMemo
      {...bodyProps}
      flat={flat}
      onOpenFlat={onOpenFlat}
      onCloseFlat={onCloseFlat}
      flatStep={flatStep}
      flatFocus={flatFocus}
      flatAny={params.has(FLAT_PARAM)}
      flatBeside={flatBeside}
      besideOn={besideOn}
    />
  );
}
