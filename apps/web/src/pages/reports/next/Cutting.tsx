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

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartNoAxesCombined,
  ChartScatter,
  Grid3x3,
  Hash,
  Maximize2,
  Table,
} from 'lucide-react';
import {
  BigFigure,
  CatPlot,
  ComboPlot,
  FlatCats,
  DataTable,
  FigureRow,
  HeatGrid,
  MAX_DRAWN,
  Nothing,
  PointPlot,
  RankLine,
  RegisterBody,
  Working,
} from './rp-plot';
import { CATALOGUE, graphOrDefault, type ViewCtx } from './rp-catalogue';
import { DrawKey } from './rp-draw';
import { readsRegister } from './rp-spec';
import { compareOffered } from './rp-registers-trade';
import { grainOf, grainsOffered, type Grain } from './rp-grain';
import { cannotDraw, drawnRegister, type LastRead } from './rp-strip';
import { naturalPx } from './rp-fit';
import { Grip, PlacingBar } from './Placing';
import RuledOff from './RuledOff';
import CuttingFlat, { FLAT_PARAM, type FlatStep } from './CuttingFlat';
import type { ArrangeApi } from './rp-arrange';
import type { ComboPick } from './rp-combo';
import { ranked, type RankEnd } from './rp-rank';
import { GRAPH_LABEL, type AnalysisId, type GraphType } from './rp-sheet';
import type { AnalysisView } from './rp-view';
import type { Register } from './useReportsNextData';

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
export const TILL_WINDOWS = [7, 30, 90, 365] as const;
export const DEFAULT_TILL_DAYS = 30;
/** The page link's name for the till window: `/reports?days=90`. */
export const DAYS_PARAM = 'days';

/** The page link's name for laying the till beside the window just before it: `/reports?compare=prior`. */
export const COMPARE_PARAM = 'compare';
export const COMPARE_PRIOR = 'prior';

/** The till window a link names, or the default when it names none we offer. */
export function tillDaysOf(raw: string | null): number {
  const n = Number(raw);
  return (TILL_WINDOWS as readonly number[]).includes(n) ? n : DEFAULT_TILL_DAYS;
}

/** Window picker for the till — the only period control on the whole sheet. */
export function TillWindowPicker({
  days,
  onChange,
  compare = false,
  onCompare,
  grain,
  onGrain,
}: {
  days: number;
  onChange: (d: number) => void;
  compare?: boolean;
  onCompare?: (on: boolean) => void;
  /** Day, week or month bars (r109 g3); the pill shows only where the window offers more than days. */
  grain?: Grain;
  onGrain?: (g: Grain) => void;
}) {
  // A year is the window an owner reads a season against (audit G19); the
  // gateway already allows 1–365 house days (`analytics.controller.ts`).
  const options = TILL_WINDOWS;
  const at = options.findIndex((d) => d === days);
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
        >
          {d} days
        </button>
      ))}
    </div>
    {onGrain && <TillGrainPicker days={days} grain={grain} onGrain={onGrain} />}
    {onCompare && !compareOffered(days) && (
      <span className="rp-note rp-no-drag" role="note">
        A year has no year before it to read against, so no compare is offered at {days} days.
      </span>
    )}
    {onCompare && compareOffered(days) && (
      <button
        type="button"
        className="rp-mini rp-ink rp-focus rp-no-drag"
        aria-pressed={compare}
        onClick={() => onCompare(!compare)}
      >
        Against the prior {days} days
      </button>
    )}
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
      // cap, or every row (up to MAX_DRAWN) in full screen (rp-rank.ts).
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
      return (
        <>
          {line}
          {flat ? (
            // Full screen can draw only a marked stretch (r110 g1); the card cannot.
            <FlatCats series={r.series} kind={graph} pick={combo?.pick} onPick={combo?.onPick} />
          ) : graph === 'combo' ? (
            <ComboPlot series={r.series} pick={combo?.pick} onPick={combo?.onPick} />
          ) : (
            <CatPlot series={r.series} kind={graph} />
          )}
        </>
      );
    }
    case 'scatter':
      return <PointPlot series={view.points!} />;
    case 'heatmap':
      return <HeatGrid series={view.matrix!} />;
    case 'figure':
      return <BigFigure fig={view.figures[0]} window={windowLine} />;
    case 'table':
    default:
      if (view.node) return <>{view.node}</>;
      return <DataTable table={view.table!} />;
  }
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
      {(flat ? figures.length > 0 : view.figures.length > 0) && (
        <dl className="rp-dl">
          {(flat ? figures : view.figures).map((f) => (
            <FigureRow key={f.label} label={f.label} value={f.value} note={f.note} held={!figures.includes(f)} />
          ))}
        </dl>
      )}
      {notes.map((n, i) => (
        <Note key={i} note={n} />
      ))}
      <Working lines={view.basis} defaultOpen={workingOpen} />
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

export interface CuttingProps {
  id: AnalysisId;
  graph: GraphType;
  /** Absent only for the writing desk, which has no register to read. */
  register?: Register<unknown>;
  ctx: ViewCtx;
  arranging: boolean;
  /** Every analysis, with the ones already on the sheet marked. */
  swapOptions: Array<{ id: AnalysisId; taken: boolean }>;
  /** The keyboard/button path over the same layout state (`rp-arrange.ts`). */
  arrange: ArrangeApi;
  /** The page's memory of which measure is bars and which is the line, by cutting. */
  comboPick?: Partial<ComboPick>;
  onComboPick?: (p: ComboPick) => void;
  onGraph: (g: GraphType) => void;
  onSwap: (to: AnalysisId) => void;
  onRemove: () => void;
  onDays: (d: number) => void;
  /** Lays the till beside the same-length window just before it; absent where the page does not offer it. */
  onCompare?: (on: boolean) => void;
  /** Day, week or month bars for the till (`ctx.grain`); absent where the page does not offer it. */
  onGrain?: (g: Grain) => void;
  /** Reports the height this card's content needs (`rp-fit.ts`), so the sheet can draw its slot to fit. */
  onFit?: (id: AnalysisId, px: number | null) => void;
  /** While arranging, the height of the controls row, so the sheet adds it to the card (r101). */
  onControls?: (id: AnalysisId, px: number | null) => void;
  /** Folded to a 72 px strip: the register's honest answer is a sentence (`rp-strip.ts`). */
  strip?: boolean;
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
  /** Lay the neighbour `to` flat in this one's place (a replace, never a push). */
  onStepFlat: (to: AnalysisId, dir: 'prev' | 'next') => void;
  /** Laid flat by a step from that side: its dialog focuses the way it came. Undefined otherwise. */
  steppedIn?: 'prev' | 'next';
  /** Whether the link lays any cutting flat now (read on demand, so a step redraws no other card). */
  anyFlat: () => boolean;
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
  onCompare,
  onGrain,
  strip = false,
  flatOrder,
  onFit,
  onControls,
  house,
  flat: flatAsked,
  onOpenFlat: openFlat,
  onCloseFlat: closeFlat,
  onStepFlat,
  steppedIn,
  anyFlat,
}: CuttingBodyProps) {
  const spec = CATALOGUE[id];

  /* While a newly picked till window is read, the last drawing stays, dimmed and
     labelled with its own days (ADR 0020); never for a first read or another house. */
  const lastRead = useRef<LastRead>(null);
  const drawn0 = drawnRegister(!!spec.takesWindow, register as Register<unknown> | undefined, ctx, lastRead, house);
  const standIn = drawn0.standIn;
  const viewCtx: ViewCtx = drawn0.ctx;
  const windowLine = spec.window(viewCtx);
  // The head's line says what is drawn and, while the new window is read, what is coming. It is
  // a line that is always there, so a pick moves nothing (a sentence above the drawing did).
  const headLine = standIn ? `${windowLine} · reading ${ctx.days} days` : windowLine;

  // A drawing the answer cannot carry (bars and a line without per-day checks) is not offered.
  const answer = standIn ? standIn.data : register?.data;
  // The register's view, built once per answer and window rather than on every render of the
  // cutting, and shared by the offer, the compare check and the body (perf-p10-4).
  const answerView = useMemo(
    () => (readsRegister(spec) && answer !== undefined ? spec.view(answer, viewCtx) : null),
    [spec, answer, viewCtx],
  );
  const offered = ((): GraphType[] => {
    if (!answerView) return spec.graphs;
    const v = answerView;
    if (v.say) return spec.graphs;
    return spec.graphs.filter((g) => !(g === 'combo' && cannotDraw(v, 'combo')));
  })();
  const stored = graphOrDefault(id, graph);
  const drawn: GraphType = offered.includes(stored) ? stored : (offered[0] ?? 'table');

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
            inside a busy subtree, and a visible sentence above the drawing moved it. */}
        {standIn && (
          <p className="rp-sr-only" role="status">
            Reading the last {ctx.days} days. Until they arrive, the figures shown are the last{' '}
            {standIn.days} days.
          </p>
        )}
        {framed(
        <RegisterBody
          register={spec.register}
          loading={standIn ? false : (register?.loading ?? true)}
          failure={register?.failure ?? null}
          data={standIn ? standIn.data : register?.data}
          onRetry={() => register?.refetch()}
        >
          {(data) => (
            <Body
              view={data === answer && answerView ? answerView : spec.view(data, viewCtx)}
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
  const compareHeld = spec.takesWindow && readsRegister(spec) && !!answerView?.withheld;
  const compareOn = compareHeld ? undefined : onCompare;
  // A withheld till draws nothing, so it offers no grain either.
  const grainOn = compareHeld ? undefined : onGrain;
  const body = bodyFor(drawn);

  const held = arrange.picked === id;

  // Laid flat: the router shell below reads the link (see `Cutting`).
  const canLayFlat = readsRegister(spec);
  const flat = canLayFlat && !arranging && flatAsked;
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const flatLabel = `Show ${spec.title} full screen`;

  // Previous and Next in the sheet's read order. The router half (below) replaces the entry on a step, so
  // Back still leaves full screen in one press; this body only says where it is and which way to go.
  const stepAt = flatOrder ? flatOrder.indexOf(id) : -1;
  const flatStep: FlatStep | undefined =
    flatOrder && stepAt !== -1 && flatOrder.length > 1
      ? {
          position: stepAt + 1,
          total: flatOrder.length,
          prevTitle: stepAt > 0 ? CATALOGUE[flatOrder[stepAt - 1]].title : null,
          nextTitle: stepAt < flatOrder.length - 1 ? CATALOGUE[flatOrder[stepAt + 1]].title : null,
          go: (dir) => {
            const to = flatOrder[stepAt + (dir === 'next' ? 1 : -1)];
            if (to) onStepFlat(to, dir);
          },
        }
      : undefined;

  // A fitted card tells the sheet what its content needs, now and whenever a
  // block inside it changes size. Only while it is read as a table: a chart
  // stretches to whatever room it is given, so it has no natural height.
  const rootRef = useRef<HTMLElement>(null);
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

  // The arrange controls are room the card gains: tell the sheet how tall they are, now and as they rewrap.
  useEffect(() => {
    const controls = arranging ? rootRef.current?.querySelector<HTMLElement>(':scope > .rp-cut__controls') : null;
    if (!controls) {
      onControls?.(id, null);
      return;
    }
    const report = () => onControls?.(id, Math.ceil(controls.offsetHeight));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(report);
    ro.observe(controls);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arranging, id, onControls]);

  // Focus goes back to the control that opened the view, however it closed.
  const wasFlat = useRef(flat);
  useEffect(() => {
    // A step lays the neighbour flat: its dialog takes focus, this opener must not.
    if (wasFlat.current && !flat && !anyFlat()) openerRef.current?.focus();
    wasFlat.current = flat;
  }, [flat]);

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
      <div className="rp-cut__head" data-window={(spec.takesWindow && !arranging) || undefined}>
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
        ) : spec.takesWindow || canLayFlat ? (
          <div className="rp-row" style={{ gap: 6 }}>
            {spec.takesWindow && (
              <TillWindowPicker
                days={ctx.days}
                onChange={onDays}
                compare={ctx.compare}
                onCompare={compareOn}
                grain={ctx.grain}
                onGrain={grainOn}
              />
            )}
            {canLayFlat && (
              <button
                ref={openerRef}
                type="button"
                className="rp-flat-open rp-ink rp-focus rp-no-drag"
                aria-label={flatLabel}
                title={flatLabel}
                onClick={openFlat}
              >
                <Maximize2 size={14} strokeWidth={1.6} aria-hidden />
              </button>
            )}
          </div>
        ) : null}
      </div>

      {held && <PlacingBar title={spec.title} arrange={arrange} />}

      {arranging && (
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
                    el.scrollIntoView?.({ block: 'nearest' });
                  });
              }}
            >
              {swapOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {CATALOGUE[o.id].title}
                  {o.taken && o.id !== id ? ': trade places' : ''}
                </option>
              ))}
            </select>
          </label>
          {offered.length > 0 ? (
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
                {offered.map((g) => (
                  <option key={g} value={g}>
                    {GRAPH_LABEL[g]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="rp-cap">Not drawn — this cutting has no register behind it.</p>
          )}
          <p className="rp-cap">
            {spec.answers}. {spec.graphNote}
          </p>
        </div>
      )}

      <div className="rp-cut__body">{body}</div>

      {flat && (
        <CuttingFlat
          title={spec.title}
          windowLine={headLine}
          graphs={offered}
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
                grain={ctx.grain}
                onGrain={grainOn}
              />
            ) : undefined
          }
          anchorRef={openerRef}
          onClose={closeFlat}
          step={flatStep}
          initialFocus={steppedIn}
        />
      )}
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
    r.setParams(next, { replace: true });
  }, [id]);
  // A step replaces this entry; the marker rides along only when the opener's entry was ours.
  const onStepFlat = useCallback(
    (to: AnalysisId, dir: 'prev' | 'next') => {
      const r = router.current;
      const next = new URLSearchParams(r.params);
      next.set(FLAT_PARAM, to);
      const ours = (r.location.state as { rpFlat?: unknown } | null)?.rpFlat === id;
      r.setParams(next, { replace: true, state: ours ? { rpFlat: to, rpStep: dir } : { rpStep: dir } });
    },
    [id],
  );
  const anyFlat = useCallback(() => router.current.params.get(FLAT_PARAM) != null, []);
  const flat = params.get(FLAT_PARAM) === id;
  const rpStep = (location.state as { rpStep?: 'prev' | 'next' } | null)?.rpStep;
  return (
    <CuttingBodyMemo
      {...props}
      flat={flat}
      onOpenFlat={onOpenFlat}
      onCloseFlat={onCloseFlat}
      onStepFlat={onStepFlat}
      steppedIn={flat ? rpStep : undefined}
      anyFlat={anyFlat}
    />
  );
}
