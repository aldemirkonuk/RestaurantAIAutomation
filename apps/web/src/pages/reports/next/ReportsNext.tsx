/**
 * ReportsNext — the Mudavym redesign of `/reports` (ADR 0044 p4 wave).
 * Verdict: **MERGE**. Live in code for every house since ADR 0149 row 36
 * (2026-09-17) — `mudavym_design_reports` is no longer read.
 *
 *   "Used to like today's drag-to-rearrange canvas — where we can just swipe
 *    and change everything to its place." The new version is "more modern."
 *    Wants: some blocks moved, some actions removed, more graphs, and "more
 *    focus on the insights plus the reports part." Be more creative here.
 *                          — MAKEOVER-VERDICTS.md:177-181, `/reports`
 *
 * Second pass, after the founder read the first one (2026-09-03):
 *
 *   "…we still need to have those functionality and flexibility, especially
 *    different type of graphs — some people might need lines, some bar charts,
 *    some heat maps… we should ask them either to change the type of graph or
 *    to change the graph or the data analysis itself… are we still able to drag
 *    and drop, or now it's fixed locations? If it's drag and drop and we can
 *    still adjust it, then it's perfect."
 *
 * THE STRUCTURE THAT ENFORCES IT — the grid is the paper's ruling, and a
 * cutting is a QUESTION, not a chart.
 * ---------------------------------------------------------------------------
 * A report in this house is a sheet of paper with cuttings laid on it. While
 * you read, the sheet is plain: the cuttings sit flush, no handles, no chrome,
 * each with its window printed under its title. Press "Arrange the sheet" and
 * the twelve-column feint ruling fades up (`settle`), every cutting takes a
 * dashed edge and a grab cursor, one lifted under the finger rises on `tuck` —
 * and each cutting grows two questions: **Show instead** (which of the eleven
 * catalogued analyses occupies this square) and **Draw as** (which of the
 * drawings that are TRUE of that analysis it takes). "Rule it off" writes the
 * whole arrangement — positions, sizes, subjects and drawings — to the reader's
 * own preferences and presses the die dry.
 *
 * Drag and resize are untouched by all of it (`Sheet.tsx`): move by dragging
 * anywhere on a cutting, resize from the bottom-right corner, both live only
 * while arranging, both persisted.
 *
 * The global 7/30/90 selector is still gone on purpose rather than for
 * tidiness: only ONE catalogued register takes a window (`pos-revenue?days=`).
 * The others are computed over windows the server fixes — 90 days of
 * consumption, 180 of purchasing, 365 of COGS, 120 of forecast history. A
 * control that appeared to move all of them would be lying about ten of the
 * eleven, so the window picker lives inside the one cutting it governs, and
 * every other cutting prints its own window under its title.
 *
 * Both grounds ship: paper by default, Warm Charcoal under `.dark .mudavym` or
 * an explicit `ground="charcoal"` (ADR 0042). The root carries `.mudavym`
 * itself so the page stands alone in tests and sandboxes — see PageGate's
 * header for why the ground lives on the page and not on the gate.
 */

import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Seal, Wordmark } from '@/components/mudavym';
import { openStack } from '@/components/mudavym/overlayState';
import { animate, settle } from '@/lib/mudavym';
import AskTheBook from './AskTheBook';
import { compareOffered, tillAnswersCompare, yearOffered } from './rp-registers-trade';
import { compareMode, type Compare } from './rp-spec';
import { GRAIN_PARAM, grainOf, type Grain } from './rp-grain';
import { WD_PARAM, parseWeekdays, weekdaysOffered, writeWeekdays } from './rp-weekdays';
import Cutting, { COMPARE_PARAM, COMPARE_PRIOR, COMPARE_YEAR, DAYS_PARAM, DEFAULT_TILL_DAYS, tillDaysOf } from './Cutting';
import { ArrangeAnnouncer, ArrangeHelp } from './Placing';
import { projectCuttings, tradePlaces, tradedWords, useArrange } from './rp-arrange';
import { isUndoKey, pushStep, undoLabel, undoneWords, type UndoStep } from './rp-undo';
import { readsRegister } from './rp-spec';
import { CATALOGUE, defaultGraph } from './rp-catalogue';
import { READING, failureLine, type MoneyIn } from './rp-format';
import { warmWords } from './rp-warm';
import {
  ANALYSIS_IDS,
  DEFAULT_SLOTS,
  HOUSE_LAYOUT_CUTTINGS,
  HOUSE_LAYOUT_IDS,
  HOUSE_LAYOUT_NOTE,
  HOUSE_LAYOUT_TITLE,
  outlineSlots,
  packSlots,
  slotHeightPx,
  swapSlot,
  type AnalysisId,
  type Cutting as SheetSlotCutting,
  type GraphType,
  type HouseLayoutId,
  type SheetState,
  type Slot,
} from './rp-sheet';
import { heldMark, layoutFor } from './rp-readable';
import { flatAsked, flatVisit, refusedFlatSentence } from './rp-flat-visit';
import { FLAT_PARAM } from './CuttingFlat';
import { NextStep } from './rp-next-step';
import { readingAge, withheldSentences, type ReadingRows } from './rp-registers-trade';
import { FIT_IDS, fittedRows, controlRows, COMPARE_ANSWER_PX, COMPARE_GRID_ROWS } from './rp-fit';
import { isStrip, sparkOf, SPARK_IDS, STRIP_ROWS, type SparkSeries, drawnRegister, type LastRead } from './rp-strip';
import { Spark } from './rp-spark';
import { preloadDrawings } from './rp-plot-lazy';
import type { ComboPick } from './rp-combo';
import ExportsShelf from './ExportsShelf';
import Sheet, { type SheetCutting } from './Sheet';
import { defaultSheet, useReportsNextData, type Register } from './useReportsNextData';
import './reports-next.css';

export interface ReportsNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

/** The page's whole action vocabulary: four buttons, down from the legacy
 *  page's edit mode + add block + preset + reset + spotlight + export menu. */
/** The drawings the lazy chart module serves; reading, goals, tables, figures and heat maps are not among them. */
const CHART_GRAPHS: ReadonlySet<GraphType> = new Set<GraphType>(['line', 'area', 'bars', 'combo', 'scatter']);
function sheetDraws(cuttings: readonly { id: AnalysisId; graph?: GraphType }[]): boolean {
  return cuttings.some((c) => CHART_GRAPHS.has(c.graph ?? defaultGraph(c.id)));
}

function Action({
  children,
  onClick,
  strong,
  tour,
  disabled,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  strong?: boolean;
  /** The page tour's anchor (guidance/content/reports.ts). */
  tour?: string;
  disabled?: boolean;
  /** The accessible name, when it says more than the visible word ("Undo: …"). */
  label?: string;
}) {
  return (
    <button
      type="button"
      className="rp-btn rp-ink rp-focus"
      data-strong={strong}
      data-tour={tour}
      disabled={disabled}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** The house sheet's footprint, drawn as paper while the reader's own is on its way. */
const OUTLINES = outlineSlots();

export default function ReportsNext({ ground }: ReportsNextProps) {
  // The till window lives in the page link (`?days=90`), so a reload, Back,
  // full screen and a shared link all open on the window the reader picked.
  // Not the sheet: a window is a way of looking, and a sheet write here would
  // race the arranging save. Replaced in place, and the entry's state is
  // deliberately NOT carried: a full-screen view that this page opened closes
  // by going back one entry, and that entry predates the pick, so carrying
  // the mark would close onto the old window. Without it the view closes in
  // place and keeps the window; Back still returns to the window before.
  const [params, setParamsNow] = useSearchParams();
  // react-router hands a new setter whenever the link changes, so a window
  // click would hand every memoised cutting a new `onDays` and redraw it
  // (perf-p4-5, r108). The setters below read the latest one from a ref and
  // stay the same function for the life of the page.
  const setParamsRef = useRef(setParamsNow);
  setParamsRef.current = setParamsNow;
  const setParams = useCallback<typeof setParamsNow>((...a) => setParamsRef.current(...a), []);
  const tillDays = tillDaysOf(params.get(DAYS_PARAM));
  const setTillDays = useCallback(
    (d: number) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (d === DEFAULT_TILL_DAYS) next.delete(DAYS_PARAM);
          else next.set(DAYS_PARAM, String(d));
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  // Laying the till beside the window just before it, or the same weeks last
  // year (r114 g4), lives in the link too (`?compare=prior|year`), for the same
  // reasons the window does. A link from before `year` reads as it always did.
  const asked = params.get(COMPARE_PARAM);
  const tillCompare: Compare =
    asked === COMPARE_PRIOR && compareOffered(tillDays)
      ? 'prior'
      : asked === COMPARE_YEAR && yearOffered(tillDays)
        ? 'year'
        : false;
  const setTillCompare = useCallback(
    (on: Compare) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const mode = compareMode(on);
          if (mode) next.set(COMPARE_PARAM, mode === 'year' ? COMPARE_YEAR : COMPARE_PRIOR);
          else next.delete(COMPARE_PARAM);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  // "Only these weekdays" (`?wd=fri,sat`, r115 g1): in the link like the grain, page state, written with
  // replace. Offered by day at 30+ days; elsewhere the link's pick is kept but not applied.
  const tillWeekdaysRaw = params.get(WD_PARAM);
  const tillWeekdays = useMemo(() => parseWeekdays(tillWeekdaysRaw), [tillWeekdaysRaw]);
  const setTillWeekdays = useCallback(
    (picked: number[]) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const v = writeWeekdays(picked);
          if (v) next.set(WD_PARAM, v);
          else next.delete(WD_PARAM);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  // Day, week or month bars for the till (`?grain=week`, r109 g3): in the
  // link like the window, page state, never written to the sheet. A grain the
  // window does not offer reads as Day; Day leaves the link clean.
  const tillGrain = grainOf(params.get(GRAIN_PARAM), tillDays);
  const setTillGrain = useCallback(
    (g: Grain) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (g === 'day') next.delete(GRAIN_PARAM);
          else next.set(GRAIN_PARAM, g);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  // A bars-and-line pick made before the reader's own sheet is known: shown
  // for this visit, never written (a write then could put the house sheet
  // over theirs). Once the sheet is known the pick lives on the sheet itself.
  const [comboHeld, setComboHeld] = useState<Partial<Record<AnalysisId, ComboPick>>>({});
  /** What a fitted card's content needs, by cutting (`rp-fit.ts`). Display only: never saved. */
  const [needPx, setNeedPx] = useState<Partial<Record<AnalysisId, number>>>({});
  const onFit = useCallback((id: AnalysisId, px: number | null) => {
    setNeedPx((cur) => {
      if ((cur[id] ?? null) === px) return cur;
      const next = { ...cur };
      if (px === null) delete next[id];
      else next[id] = px;
      return next;
    });
  }, []);
  /** How tall each arranged card's controls row is (`Cutting`): the sheet adds it to the card. Display only. */
  const [controlPx, setControlPx] = useState<Partial<Record<AnalysisId, number>>>({});
  const onControls = useCallback((id: AnalysisId, px: number | null) => {
    setControlPx((cur) => {
      if ((cur[id] ?? null) === px) return cur;
      const next = { ...cur };
      if (px === null) delete next[id];
      else next[id] = px;
      return next;
    });
  }, []);
  const [arranging, setArranging] = useState(false);
  const [draft, setDraft] = useState<SheetState | null>(null);
  /* Arranging keeps a step history (r108 g4): each write pushes the WHOLE draft
     it replaced (rp-undo.ts), so an undo puts a displaced neighbour back too.
     The writes read the draft from a ref, so the history is pushed outside the
     state updater and a double-run updater never pushes twice. */
  const draftRef = useRef<SheetState | null>(draft);
  draftRef.current = draft;
  const [past, setPast] = useState<UndoStep[]>([]);
  const [undone, setUndone] = useState('');
  /** "The till and the room traded places. …" (r112 g2), replaced by the next step. */
  const [traded, setTraded] = useState('');
  const writeDraft = useCallback((next: SheetState) => {
    draftRef.current = next;
    setDraft(next);
  }, []);
  /** One step of arranging: `fn` writes the draft and the step before it is kept. */
  const commit = useCallback(
    (fn: (s: SheetState) => SheetState, id: AnalysisId | null) => {
      const d = draftRef.current;
      if (!d) return;
      const next = fn(d);
      if (next === d) return;
      setPast((p) => pushStep(p, { sheet: d, id }, next));
      setUndone('');
      setTraded('');
      writeDraft(next);
    },
    [writeDraft],
  );
  // The fetch follows what is ON SCREEN, draft included: a cutting swapped to
  // another analysis reads it immediately, rather than shimmering until the
  // sheet is ruled off. You cannot choose an analysis you cannot see.
  const showing = useMemo(() => (draft ? draft.cuttings.map((c) => c.id) : null), [draft]);
  // The desk's "put it on the sheet" needs the draft, and the draft's placer
  // needs the desk — so the page hands the data layer a STABLE callback that
  // forwards to whatever `placeProposed` is this render. One seam, no cycle.
  const placeRef = useRef<(cut: { id: AnalysisId; graph: GraphType; days: number | null }) => void>(
    () => {},
  );
  const place = useCallback(
    (cut: { id: AnalysisId; graph: GraphType; days: number | null }) => placeRef.current(cut),
    [],
  );
  // A full-screen link's analysis is read even when it is off the reader's
  // sheet, so the link opens it (r36 gap 9, `rp-flat-visit.ts`).
  const flatParam = params.get(FLAT_PARAM);
  const data = useReportsNextData(tillDays, setTillDays, showing, place, flatAsked(flatParam), tillCompare);
  const role = data.role ?? null;
  const [asking, setAsking] = useState(false);
  const [ruledOff, setRuledOff] = useState(false);
  /* Ruling off is a WRITE to the reader's preferences, so the page says it is
     ruling off until the gateway answers, and says "Ruled off." only after it
     did. While it is in flight the paper is held still (`editing` below): an
     edit made then would be dropped with the draft when the save lands. */
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  /* One stamp timer, restarted by every rule-off and cleared on the way out —
     two stray timers would hide the second stamp 2.4 s after the FIRST. */
  const stampTimer = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (stampTimer.current !== null) window.clearTimeout(stampTimer.current);
      stampTimer.current = null;
    };
  }, []);
  const headRef = useRef<HTMLElement | null>(null);
  const tillLast = useRef<LastRead>(null);

  /* r113 g1: a sheet that will draw a chart asks for the chart module now, not after the registers answer.
     A sheet of only reading, goals or the writing desk never fetches it. Not on rail intent. Asked once, when
     the sheet is KNOWN: until the saved sheet answers, `data.sheet` is the role's default, which draws charts
     whatever the reader saved, so a cold load would fetch the module for a sheet that is then replaced. */
  const preloaded = useRef(false);
  useEffect(() => {
    if (!data.sheetKnown || preloaded.current) return;
    preloaded.current = true;
    if (sheetDraws(data.sheet.cuttings)) preloadDrawings();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the render where the sheet becomes known
  }, [data.sheetKnown]);

  /* One quiet entrance for the opening line — settle, 6px, once. */
  useEffect(() => {
    if (headRef.current) {
      animate(
        headRef.current,
        [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'none' },
        ],
        { easing: settle.easing, ms: 420 },
      );
    }
  }, []);

  /* V lays the cutting you are on full screen, and V again leaves (Grafana's panel `v`; r112 g6). The
     cutting is the one with focus within, else the last one the pointer entered (a fine pointer only).
     It presses that cutting's own full-screen button, so the entry, its `rpFlat` state, Back and the
     focus return are the button's, and a cutting with no such button (the desk, arranging) is left
     alone. Not in a field, not with a modifier, not under any overlay. The flat view closes itself. */
  const arrangingRef = useRef(false);
  arrangingRef.current = arranging;
  useEffect(() => {
    let hovered: Element | null = null;
    const fine = () => {
      try {
        return window.matchMedia('(pointer: fine)').matches;
      } catch {
        return false;
      }
    };
    const onEnter = (e: Event) => {
      const cut = e.target instanceof Element ? e.target.closest('.rp-cut') : null;
      if (cut && fine()) hovered = cut;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'v' || e.repeat || e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (arrangingRef.current || openStack.length > 0) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input,select,textarea,[contenteditable="true"],[contenteditable=""]')) return;
      const focused = document.activeElement instanceof Element ? document.activeElement.closest('.rp-cut') : null;
      const cut = focused ?? (hovered?.isConnected ? hovered : null);
      const opener = cut?.querySelector<HTMLElement>('.rp-flat-open');
      if (!opener) return;
      e.preventDefault();
      opener.click();
    };
    // pointerenter does not bubble; the capture phase still reaches the document.
    document.addEventListener('pointerenter', onEnter, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerenter', onEnter, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const view = draft ?? data.sheet;
  const onSheet = useMemo(() => new Set(view.cuttings.map((c) => c.id)), [view]);

  /* Arranging the HOUSE sheet while the reader's own is still being read —
     or could not be read — and ruling it off would write the house sheet over
     theirs. So the paper only opens once the sheet is known. */
  const startArranging = useCallback(() => {
    if (!data.sheetKnown) return;
    setSaveFailed(false);
    // The history starts empty, after a rule-off too: undoing to the start
    // leaves the sheet as it is now, and a saved sheet is never rewritten by an undo.
    /* The tap's own work (the button answering) stays urgent; the ten cards re-rendering with their controls is a
       transition, so React yields to input between slices instead of holding one 160 ms frame (r104). */
    startTransition(() => {
      setPast([]);
      setUndone('');
      writeDraft({ cuttings: data.sheet.cuttings.map((c) => ({ ...c, slot: { ...c.slot } })) });
      setArranging(true);
    });
  }, [data.sheet, data.sheetKnown, writeDraft]);

  const ruleOff = useCallback(async () => {
    if (saving) return;
    if (!draft) {
      setArranging(false);
      return;
    }
    setSaving(true);
    setSaveFailed(false);
    try {
      await data.saveSheet(draft);
    } catch {
      // The draft and the arranging stay exactly as they were, so "Try again"
      // is one press of the same button. No stamp: nothing was ruled off.
      if (!alive.current) return;
      setSaving(false);
      setSaveFailed(true);
      return;
    }
    if (!alive.current) return;
    setSaving(false);
    setDraft(null);
    setArranging(false);
    setRuledOff(true);
    if (stampTimer.current !== null) window.clearTimeout(stampTimer.current);
    stampTimer.current = window.setTimeout(() => {
      stampTimer.current = null;
      setRuledOff(false);
    }, 2400);
  }, [draft, data, saving]);

  /** The paper takes edits only while it is being arranged and not being saved. */
  const editing = arranging && !saving;

  /* Starts again from the default sheet, and is a step like any other: Undo takes it back. */
  const putBack = useCallback(() => commit(() => defaultSheet(role), null), [commit, role]);

  const edit = useCallback(
    (fn: (s: SheetState) => SheetState, id: AnalysisId | null = null) => commit(fn, id),
    [commit],
  );

  /* Which measure is the bars and which the line is part of how the reader
     set this sheet, like its drawing, so it is saved with it (it was page
     state, and a reload put every cutting back to its default pair). While
     arranging it goes into the draft and is saved on rule-off; while reading
     it is written at once, and a refused write says so (the preferences hook
     rolls the pick back). */
  const onComboPick = useCallback(
    (id: AnalysisId, pick: ComboPick) => {
      const withPick = (s: SheetState): SheetState => ({
        cuttings: s.cuttings.map((c) => (c.id === id ? { ...c, combo: pick } : c)),
      });
      if (saving) return;
      if (draft) {
        edit(withPick, id);
        return;
      }
      if (!data.sheetKnown) {
        setComboHeld((all) => ({ ...all, [id]: pick }));
        return;
      }
      setSaveFailed(false);
      data.saveSheet(withPick(data.sheet)).catch(() => {
        if (alive.current) setSaveFailed(true);
      });
    },
    [saving, draft, edit, data],
  );

  /* ── the keyboard's half of the canvas ──────────────────────────────────
     `useArrange` writes THIS draft — the same state react-grid-layout is
     handed as its `layouts` prop, and the same state `onMove` writes when a
     pointer finishes a drag. One layout, two ways in. */
  const sheetEl = useRef<HTMLElement | null>(null);
  /* A held keyboard move writes the draft at every arrow press; the hold is
     ONE step, pushed when it is placed (below), and a cancelled hold is none. */
  const applyCuttings = useCallback(
    (next: SheetSlotCutting[]) => {
      if (draftRef.current) writeDraft({ cuttings: next });
    },
    [writeDraft],
  );
  /* The rows each card's controls add while arranging: the grid draws slot + these, so the keyboard works on the
     same (r101). Null while reading, so the hook works on the stored slots untouched. */
  const arrangeRows = useMemo(() => {
    if (!editing) return undefined;
    const rows: Partial<Record<AnalysisId, number>> = {};
    for (const [id, px] of Object.entries(controlPx)) rows[id as AnalysisId] = controlRows(px);
    return rows;
  }, [editing, controlPx]);
  const arrange = useArrange({
    cuttings: draft?.cuttings ?? null,
    apply: applyCuttings,
    sheetRef: sheetEl,
    arranging: editing,
    extraRows: arrangeRows,
  });
  const holdBase = useRef<UndoStep | null>(null);
  useEffect(() => {
    if (arrange.picked) {
      if (!holdBase.current && draftRef.current) holdBase.current = { sheet: draftRef.current, id: arrange.picked };
      return;
    }
    const base = holdBase.current;
    holdBase.current = null;
    const now = draftRef.current;
    if (base && now) setPast((p) => pushStep(p, base, now));
  }, [arrange.picked]);

  const titleOf = useCallback((id: AnalysisId) => CATALOGUE[id].title, []);
  /** Step back once. While a cutting is held from the keyboard the first press cancels the hold, as Escape does. */
  const undo = useCallback(() => {
    if (saving) return;
    if (arrange.picked) {
      arrange.cancel();
      return;
    }
    const step = past[past.length - 1];
    const now = draftRef.current;
    if (!step || !now) return;
    setUndone(undoneWords(step, now, titleOf));
    setPast((p) => p.slice(0, -1));
    writeDraft(step.sheet);
  }, [saving, arrange, past, titleOf, writeDraft]);
  const undoRef = useRef(undo);
  undoRef.current = undo;
  /* Cmd-Z / Ctrl-Z while arranging; a field (a select, an input) keeps its own. */
  useEffect(() => {
    if (!arranging) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isUndoKey(e)) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [arranging]);
  const undoName =
    arrange.picked != null
      ? 'Undo: cancel the move'
      : past.length > 0 && draft
        ? undoLabel(past[past.length - 1], draft, titleOf)
        : 'Undo: nothing to undo yet';
  const holdSheetEl = useCallback((node: HTMLDivElement | null) => {
    sheetEl.current = node;
  }, []);

  /**
   * A named house layout — DESIGN-FOUNDATION §6's *"a house layout, not an
   * empty one"*, and the founder's *"editable for personalized screens"*: it
   * writes the DRAFT, so it is a starting point you then edit. Nothing is
   * saved until the sheet is ruled off.
   */
  const applyHouseLayout = useCallback(
    (which: HouseLayoutId) => {
      // Only what this role is sent: "Before service" was three of five
      // held back for the people on the floor (r36 reports gap 3).
      const ids = layoutFor(HOUSE_LAYOUT_CUTTINGS[which], role);
      const slots = packSlots(ids);
      const next = { cuttings: ids.map((id) => ({ id, slot: slots[id], graph: defaultGraph(id) })) };
      const d = draftRef.current;
      setPast((p) => (d ? pushStep(p, { sheet: d, id: null }, next) : []));
      setUndone('');
      writeDraft(next);
      setArranging(true);
    },
    [writeDraft, role],
  );

  const onMove = useCallback(
    (slots: Partial<Record<AnalysisId, Slot>>, order?: AnalysisId[], moved?: AnalysisId) =>
      edit((d) => {
        const moved = d.cuttings.map((c) =>
          slots[c.id] ? { ...c, slot: slots[c.id] as Slot } : c,
        );
        if (!order) return { cuttings: moved };
        // A narrow ruling draws row-mates in list order, so a drag there that
        // changes who comes first is a change of list order (`liftCuttings`).
        const rank = new Map(order.map((id, i) => [id, i]));
        const last = order.length;
        return {
          cuttings: [...moved].sort(
            (a, b) => (rank.get(a.id) ?? last) - (rank.get(b.id) ?? last),
          ),
        };
      }, moved ?? null),
    [edit],
  );

  const onRemove = useCallback(
    (id: AnalysisId) => edit((d) => ({ cuttings: d.cuttings.filter((c) => c.id !== id) }), id),
    [edit],
  );

  /** A cutting put back on lands at the foot of the sheet, full-width-ish, so
   *  it never appears under something the reader is already looking at. */
  const onAdd = useCallback(
    (id: AnalysisId) =>
      edit((d) => {
        if (d.cuttings.some((c) => c.id === id)) return d;
        const foot = d.cuttings.reduce((m, c) => Math.max(m, c.slot.y + c.slot.h), 0);
        return {
          cuttings: [
            ...d.cuttings,
            { id, slot: { ...DEFAULT_SLOTS[id], x: 0, y: foot }, graph: defaultGraph(id) },
          ],
        };
      }, id),
    [edit],
  );

  /** Change of subject, same square of paper: the position is kept, the drawing
   *  resets to the new analysis's own default because the old one may not be
   *  true of the new data, and the square grows to the new analysis's declared
   *  size if it is smaller (`swapSlot`) so the new subject is not crushed. */
  const onSwap = useCallback(
    (from: AnalysisId, to: AnalysisId) => {
      if (from === to) return;
      if (draftRef.current?.cuttings.some((c) => c.id === to)) {
        // r112 g2: an analysis already on the sheet trades places with this one.
        // One step (id null: the step is about both), so one Undo puts both back.
        edit((d) => ({ cuttings: tradePlaces(d.cuttings, from, to) }), null);
        const now = draftRef.current;
        if (now) {
          setTraded(
            tradedWords(now.cuttings, { id: from, title: CATALOGUE[from].title }, { id: to, title: CATALOGUE[to].title }, arrange.cols),
          );
        }
        return;
      }
      edit(
        (d) => ({
          cuttings: d.cuttings.map((c) =>
            c.id === from ? { id: to, slot: swapSlot(c.slot, to), graph: defaultGraph(to) } : c,
          ),
        }),
        // Undoing a swap brings back the cutting that was swapped out.
        from,
      );
    },
    [edit, arrange.cols],
  );

  const onGraph = useCallback(
    (id: AnalysisId, graph: GraphType) =>
      edit((d) => ({ cuttings: d.cuttings.map((c) => (c.id === id ? { ...c, graph } : c)) }), id),
    [edit],
  );

  /** The engine's loudest sentence, verbatim, or the truth about its absence. */
  const opening = useMemo(() => {
    if (data.reading.failure) return failureLine('insight register', data.reading.failure);
    if (data.reading.loading || !data.reading.data) return 'Reading the registers…';
    const rows = data.reading.data as ReadingRows;
    const top = rows[0];
    if (top) return top.sentence;
    // A feed the gateway kept whole from this role is not a quiet house (#2209, r108).
    const withheld = rows.withheldForRole ?? 0;
    return withheld > 0 ? withheldSentences(withheld) : 'The engine has nothing to say about this restaurant yet.';
  }, [data.reading]);
  /** True when the engine answered and has nothing to say: day 1 for a new house (r36 gap 5).
      Not when it has sentences this role is not shown: that house is not on day 1. */
  const openingSilent =
    !data.reading.failure &&
    Array.isArray(data.reading.data) &&
    data.reading.data.length === 0 &&
    !((data.reading.data as ReadingRows).withheldForRole! > 0);
  /** When the opening sentence was written; it can be a day older than the registers (r36 gap 4). */
  const openingAge = useMemo(() => {
    const top = data.reading.failure ? undefined : data.reading.data?.[0];
    return top ? readingAge([top]) : null;
  }, [data.reading]);

  const swapOptions = useMemo(
    () => ANALYSIS_IDS.map((id) => ({ id, taken: onSheet.has(id), held: heldMark(id, role) })),
    [onSheet, role],
  );

  /**
   * Put a cutting the goals desk proposed onto the sheet, and open arranging so
   * the reader lands looking at it with the controls in reach. It writes the
   * draft like every other change: the assistant's proposal is never saved
   * behind the reader's back — "Rule it off" is still what commits it.
   */
  const placeProposed = useCallback(
    (cut: { id: AnalysisId; graph: GraphType; days: number | null }) => {
      // Same rule as "Arrange the sheet": no draft is built on a sheet that is
      // not the reader's. The desk's button lives inside a cutting, and no
      // cutting is drawn until the sheet is known; when it could not be read,
      // the page already says arranging is off.
      if (!data.sheetKnown) return;
      // The paper is held still while the sheet is being saved; the desk's
      // button is disabled then, and this keeps any other caller honest.
      if (saving) return;
      if (cut.days !== null) setTillDays(cut.days);
      const d = draftRef.current;
      const base = d ?? { cuttings: data.sheet.cuttings.map((c) => ({ ...c, slot: { ...c.slot } })) };
      const foot = base.cuttings.reduce((m, c) => Math.max(m, c.slot.y + c.slot.h), 0);
      const next = base.cuttings.some((c) => c.id === cut.id)
        ? { cuttings: base.cuttings.map((c) => (c.id === cut.id ? { ...c, graph: cut.graph } : c)) }
        : {
            cuttings: [
              ...base.cuttings,
              { id: cut.id, slot: { ...DEFAULT_SLOTS[cut.id], x: 0, y: foot }, graph: cut.graph },
            ],
          };
      // Opened from reading, the proposal is the first step: Undo leaves the reader's sheet.
      setPast((p) => pushStep(d ? p : [], { sheet: base, id: cut.id }, next));
      setUndone('');
      writeDraft(next);
      setArranging(true);
    },
    [data.sheet, data.sheetKnown, saving, writeDraft],
  );
  placeRef.current = placeProposed;

  // While the house's currency is still being read every money figure is the
  // dash: never a `$`, and never a bare number that becomes "₺4,210" a moment
  // later (r7, 2026-11-12; the dashboard's rule, #1181).
  const currencyMark: MoneyIn =
    data.currency?.state === 'stated'
      ? data.currency.code
      : data.currency?.state === 'unread' && data.currency.pending
        ? READING
        : null;
  const ctx = useMemo(
    () => ({
      days: tillDays,
      compare: tillCompare,
      goals: { ...data.goalsDesk, placeBlocked: saving },
      currency: currencyMark,
    }),
    [data.goalsDesk, tillDays, tillCompare, currencyMark, saving],
  );
  // Each cutting is handed only what it reads, so a till-window click redraws
  // the till and not the other cards (perf-p4-5, re-expressed on the compare
  // chain in r108). The window and compare matter to the one register that
  // takes a window (ViewCtx says so); the desk to the goals cutting alone;
  // every other cutting gets a context that changes only with the currency.
  // The page-level reads of the till (its sparkline, the compare hold) keep `ctx`;
  // every other card's page-level read uses its own context (pageCtxFor).
  const windowCtx = useMemo(
    () => ({ days: tillDays, compare: tillCompare, currency: currencyMark }),
    [tillDays, tillCompare, currencyMark],
  );
  const goalsCtx = useMemo(
    () => ({ days: DEFAULT_TILL_DAYS, goals: { ...data.goalsDesk, placeBlocked: saving }, currency: currencyMark }),
    [data.goalsDesk, currencyMark, saving],
  );
  const plainCtx = useMemo(() => ({ days: DEFAULT_TILL_DAYS, currency: currencyMark }), [currencyMark]);
  const ctxFor = (id: AnalysisId) =>
    CATALOGUE[id].takesWindow ? windowCtx : id === 'goals' ? goalsCtx : plainCtx;
  // The handlers close over an id only: made once per id, the same function
  // until the sheet's own editors change.
  const handlers = useMemo(
    () =>
      Object.fromEntries(
        ANALYSIS_IDS.map((id) => [
          id,
          {
            onGraph: (g: GraphType) => onGraph(id, g),
            onSwap: (to: AnalysisId) => onSwap(id, to),
            onRemove: () => onRemove(id),
            onComboPick: (p: ComboPick) => onComboPick(id, p),
          },
        ]),
      ) as Record<
        AnalysisId,
        {
          onGraph: (g: GraphType) => void;
          onSwap: (to: AnalysisId) => void;
          onRemove: () => void;
          onComboPick: (p: ComboPick) => void;
        }
      >,
    [onGraph, onSwap, onRemove, onComboPick],
  );
  // The grain is the till card's alone: the sparklines and strips keep their days.
  // Built on windowCtx, so a goals or currency change does not redraw the till (perf-p4-5).
  const tillWd = weekdaysOffered(tillDays, tillGrain) ? tillWeekdays : null;
  const tillCtx = useMemo(() => ({ ...windowCtx, grain: tillGrain, weekdays: tillWd }), [windowCtx, tillGrain, tillWd]);
  // Said once for the whole sheet, never beside each figure (audit G5).
  const moneyLine =
    data.currency?.state === 'unstated'
      ? 'This house has not recorded its currency, so money is printed as plain numbers.'
      : data.currency?.state === 'unread' && !data.currency.pending
        ? 'The house’s currency could not be read, so money is printed as plain numbers.'
        : null;

  /* A register read again (the till laid beside the window before it) keeps the
     sparkline it last drew, so its line is not drawn a second time (r107). Kept
     only for the house that drew it. */
  const lastSparks = useRef<{ rid: string | null; byId: Partial<Record<string, SparkSeries>> }>({
    rid: null,
    byId: {},
  });
  if (lastSparks.current.rid !== data.restaurantId) lastSparks.current = { rid: data.restaurantId, byId: {} };
  /* Sparklines and strips read a card's own view. A till-window click renders
     the page again, and reading every card's view again would redo each card's
     work for a window it does not take (perf-p4-5: a click redraws the till and
     no other). A register keeps its object until its read changes, so an
     answer is kept against the register and the context it was read in: a
     card that takes the window is read again on a click, the rest are not. */
  const pageReads = useRef(new WeakMap<object, Map<string, { at: unknown; value: unknown }>>());
  const keptRead = <T,>(reg: object | undefined, key: string, at: unknown, read: () => T): T => {
    if (!reg) return read();
    let byKey = pageReads.current.get(reg);
    if (!byKey) pageReads.current.set(reg, (byKey = new Map()));
    const hit = byKey.get(key);
    if (hit && hit.at === at) return hit.value as T;
    const value = read();
    byKey.set(key, { at, value });
    return value;
  };
  // A card's page-level reads use the context the card itself is drawn with.
  const pageCtxFor = (id: AnalysisId) => (CATALOGUE[id].takesWindow ? ctx : ctxFor(id));

  const sparkKept = (id: (typeof SPARK_IDS)[number]): SparkSeries | null => {
    const reg = data.registers[id];
    const at = pageCtxFor(id);
    const s = keptRead(reg, 'spark', at, () => sparkOf(id, reg, at));
    if (s) {
      lastSparks.current.byId[id] = s;
      return s;
    }
    return reg?.loading ? (lastSparks.current.byId[id] ?? null) : null;
  };
  const sparks = SPARK_IDS.map((id) => sparkKept(id)).filter((s): s is SparkSeries => s !== null);

  /* While the reads behind the headline are in flight its room is held (r75):
     the sentence runs to three lines at 40 px and each sparkline is 66 px tall,
     and a head that grew when they arrived pushed the whole sheet down. */
  const readingPending = data.reading.loading;
  const sparksPending = SPARK_IDS.some(
    (id) => data.registers[id]?.loading && !lastSparks.current.byId[id],
  );

  // The hold follows what the till card draws, stand-in included (Cutting's own rule).
  const tillRead = drawnRegister(!!CATALOGUE.till.takesWindow, data.registers.till as Register<unknown> | undefined, ctx, tillLast, data.restaurantId);
  const tillHeld = tillAnswersCompare(tillRead.data, tillRead.ctx);
  // Full screen steps along the sheet as the phone reads it: the one-column order, only what has a register.
  const flatOrder = projectCuttings(view.cuttings, 1)
    .map((c) => c.id)
    .filter((id) => readsRegister(CATALOGUE[id]));

  const cuttings: SheetCutting[] = view.cuttings.map((c) => {
    const fit = !editing && FIT_IDS.includes(c.id);
    // A cutting whose honest answer is a sentence folds to a strip while the
    // sheet is being READ; arranging gives every cutting its full paper back.
    const stripReg = data.registers[c.id];
    const stripAt = pageCtxFor(c.id);
    const strip =
      !editing && keptRead(stripReg, `strip:${c.graph ?? ''}`, stripAt, () => isStrip(c.id, stripReg, stripAt, c.graph));
    return {
    id: c.id,
    strip,
    slot: strip
      ? { ...c.slot, h: STRIP_ROWS }
      : fit
        ? { ...c.slot, h: fittedRows(c.slot.h, needPx[c.id]) }
        : c.slot,
    extraRows: editing ? controlRows(controlPx[c.id]) : undefined,
    // Phone: the till holds the compare answer's row while compare is drawn (r107 g5).
    holdPx: c.id === 'till' ? (!strip && tillHeld ? COMPARE_ANSWER_PX : 0) : undefined,
    holdRows: c.id === 'till' ? (!strip && tillHeld ? COMPARE_GRID_ROWS : 0) : undefined,
    body: (
      <Cutting
        id={c.id}
        house={data.restaurantId}
        strip={strip}
        flatOrder={flatOrder}
        onFit={FIT_IDS.includes(c.id) ? onFit : undefined}
        onControls={onControls}
        graph={c.graph}
        register={data.registers[c.id]}
        ctx={c.id === 'till' ? tillCtx : ctxFor(c.id)}
        arranging={editing}
        swapOptions={swapOptions}
        arrange={arrange}
        comboPick={data.sheetKnown ? c.combo : comboHeld[c.id]}
        onComboPick={handlers[c.id].onComboPick}
        onGraph={handlers[c.id].onGraph}
        onSwap={handlers[c.id].onSwap}
        onRemove={handlers[c.id].onRemove}
        onDays={setTillDays}
        onCompare={data.salesKept ? undefined : setTillCompare}
        onWarmDays={data.warmTillWindow}
        onGrain={setTillGrain}
        onWeekdays={setTillWeekdays}
      />
    ),
    };
  });

  const offSheet = ANALYSIS_IDS.filter((id) => !onSheet.has(id));

  // The sheet is decided once it is read, or known unreadable (the house
  // sheet is then drawn). Before that a visit could open twice.
  const visit = flatVisit(
    flatParam,
    onSheet,
    data.sheetKnown || Boolean(data.sheetUnread),
    editing,
  );
  const clearFlat = () =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(FLAT_PARAM);
        return next;
      },
      { replace: true },
    );

  const today = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="mudavym rp-page" data-ground={ground}>
      <div className="rp-page__inner">
        <header ref={headRef} className="rp-head">
          <div className="rp-head__lead">
            <Wordmark size={13} />
            <p className="rp-eyebrow rp-dateline" style={{ display: 'block', margin: '6px 0 0' }}>
              Reports · {today}
              {/* A kept read on screen while the page reads again (r108 g8). On
                  the date line, which never wraps, so it comes and goes without
                  moving anything below it. */}
              {data.warmAt != null && <span data-testid="rp-warm"> · {warmWords(data.warmAt)}</span>}
            </p>
            <h1 className="rp-title">
              What the books say<span>.</span>
            </h1>
            {/* Fraunces speaks only what the ENGINE said — verbatim, or the truth
                about why it said nothing. This page never writes a sentence. */}
            <p className="rp-voice" data-pending={readingPending || undefined}>
              {opening}
            </p>
            {openingSilent && (
              <p className="rp-cap" data-testid="rp-opening-step">
                <NextStep source="start" />
              </p>
            )}
            {openingAge && (
              <p className="rp-cap" data-testid="rp-opening-age">
                Written by the engine {openingAge}. The registers below are read live.
              </p>
            )}

            {(sparks.length > 0 || sparksPending) && (
              <div className="rp-sparks" data-pending={sparksPending || undefined}>
                {sparks.map((s) => (
                  <Spark key={s.id} series={s} />
                ))}
              </div>
            )}
            {moneyLine && (
              <p className="rp-cap" data-testid="rp-money-line">
                {moneyLine}{' '}
                {data.currency?.state === 'unstated' && (
                  <Link to="/settings?tab=currency" className="rp-link rp-ink rp-focus">
                    Record it in Settings
                  </Link>
                )}
              </p>
            )}
          </div>

          <div className="rp-row" style={{ gap: 8 }}>
            {saveFailed && (
              <span className="rp-note" role="alert">
                The sheet was not saved. Try again.
              </span>
            )}
            {ruledOff && (
              <span className="rp-stamp" role="status">
                {/* The die pressed DRY — no wax. Arranging your own sheet is
                    routine; wax is reserved for committing to someone else. */}
                <Seal size={18} pressed color="var(--paper-2)" />
                Ruled off.
              </span>
            )}
            <Action tour="reports-ask" onClick={() => setAsking(true)}>Ask the book</Action>
            {arranging ? (
              <>
                <Action
                  onClick={undo}
                  disabled={saving || (past.length === 0 && arrange.picked == null)}
                  label={undoName}
                >
                  Undo
                </Action>
                <Action onClick={putBack} disabled={saving}>
                  Put it all back
                </Action>
                <Action strong onClick={() => void ruleOff()} disabled={saving}>
                  {saving ? 'Ruling off…' : 'Rule it off'}
                </Action>
              </>
            ) : (
              <Action tour="reports-arrange" onClick={startArranging} disabled={!data.sheetKnown}>
                Arrange the sheet
              </Action>
            )}
          </div>
        </header>

        <hr className="rp-rule" style={{ marginBottom: 16 }} />

        {editing && (
          <div className="rp-arrange">
            <p className="rp-note" style={{ margin: 0 }}>
              Drag a cutting anywhere on the ruling; pull its corner to resize. Each one can change
              what it shows and how it is drawn — a drawing is only offered where it is true of that
              register.
            </p>
            {/* The keyboard sentence lives in ArrangeHelp and nowhere else: it is
                what every grip's `aria-describedby` points at, so saying it twice
                would read it twice to the reader who most needs it once. */}
            <ArrangeHelp stacked={arrange.cols === 1} />
            <p className="rp-row" style={{ margin: 0 }}>
              <span className="rp-eyebrow">Start from a house layout</span>
              {HOUSE_LAYOUT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="rp-mini rp-ink rp-focus"
                  title={HOUSE_LAYOUT_NOTE[id]}
                  onClick={() => applyHouseLayout(id)}
                >
                  {HOUSE_LAYOUT_TITLE[id]}
                </button>
              ))}
            </p>
            {offSheet.length > 0 && (
              <p className="rp-row" style={{ margin: 0 }}>
                <span className="rp-eyebrow">Add a cutting</span>
                {offSheet.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="rp-mini rp-ink rp-focus"
                    onClick={() => onAdd(id)}
                  >
                    {CATALOGUE[id].title}
                    {heldMark(id, role)}
                  </button>
                ))}
              </p>
            )}
          </div>
        )}

        {visit.kind === 'refused' && (
          <p role="status" className="rp-note" style={{ marginBottom: 12 }}>
            {refusedFlatSentence(visit)}{' '}
            <button type="button" className="rp-link rp-ink rp-focus" onClick={clearFlat}>
              Clear it from the link
            </button>
          </p>
        )}

        {visit.kind === 'visit' && data.restaurantId !== null && (
          <Cutting
            id={visit.id}
            graph={defaultGraph(visit.id)}
            register={data.registers[visit.id]}
            ctx={ctx}
            arranging={false}
            swapOptions={swapOptions}
            arrange={arrange}
            onGraph={() => {}}
            onSwap={() => {}}
            onRemove={() => {}}
            onDays={setTillDays}
            flatOnly
            flatOrder={flatOrder}
          />
        )}

        {data.sheetUnread && data.restaurantId !== null && (
          <p role="status" className="rp-note" style={{ marginBottom: 12 }}>
            {data.sheetUnread}
          </p>
        )}

        {data.sheetStale && data.restaurantId !== null && (
          <p role="status" className="rp-note" style={{ marginBottom: 12 }}>
            {data.sheetStale}
          </p>
        )}

        {data.restaurantId === null && !data.housePending ? (
          <p role="status" className="rp-note">
            No restaurant is active yet, so none of these registers is addressed to anyone. Pick a
            restaurant and the sheet fills in.
          </p>
        ) : data.housePending || (!data.sheetKnown && !data.sheetUnread) ? (
          /* The reader's own arrangement is still on its way. Plain paper on the
             house sheet's footprint (r75: its height is held so the paper below
             does not drop when the sheet lands), not the house sheet: drawing the house sheet first and then swapping it
             for theirs is a layout jump, and arranging it would save it over
             theirs. The reads behind the sheet are already in flight. */
          <div className="rp-outlines" role="status">
            <span className="rp-sr-only">Reading how you arranged this sheet…</span>
            <div className="rp-outlines__ruling">
            {OUTLINES.map(({ id, slot }) => (
              <div
                key={id}
                className="rp-outline"
                aria-hidden
                style={
                  {
                    '--rp-col': `${slot.x + 1} / span ${slot.w}`,
                    '--rp-row': `${slot.y + 1} / span ${slot.h}`,
                    '--rp-h': `${slotHeightPx(slot.h)}px`,
                  } as CSSProperties
                }
              />
            ))}
            </div>
          </div>
        ) : view.cuttings.length === 0 ? (
          <p role="status" className="rp-note">
            Every cutting has been taken off this sheet. Nothing is being read — press “Arrange the
            sheet” and add one back.
          </p>
        ) : (
          <Sheet
            cuttings={cuttings}
            arranging={editing}
            onMove={onMove}
            containerRef={holdSheetEl}
            ghost={arrange.origin}
          />
        )}

        {/* OD-81: the written-up cuttings. Not while arranging — a layout in
            progress is not yet what the reader is exporting. */}
        {data.restaurantId !== null && !arranging && (
          <ExportsShelf
            desk={data.exportDesk}
            onSheet={view.cuttings.map((c) => c.id)}
            tillDays={tillDays}
          />
        )}

        {/* The footer waits for the same read the sheet waits on (the insight
            register), so it is drawn once under the settled sheet, not at the
            top on first paint and shoved down as the cuttings fill in. No
            restaurant, or a failed read, has nothing left to wait for. */}
        {(data.restaurantId === null || !data.reading.loading) && (
          <footer className="rp-foot">
            <Wordmark size={13} />
            <p>
              Spend is money paid to vendors; “through the till” is money taken from guests. This
              sheet never adds one to the other, and it prints an em dash wherever the engine could
              not compute a figure.
            </p>
          </footer>
        )}
      </div>

      {/* One live region for the whole sheet. It reports the position the
          RULING gave, never the one that was asked for — see `rp-arrange.ts`. */}
      <ArrangeAnnouncer message={arrange.message} />
      <div className="rp-sr-only" aria-live="polite" aria-atomic="true" data-undone>
        {undone}
      </div>
      <div className="rp-sr-only" aria-live="polite" aria-atomic="true" data-traded>
        {traded}
      </div>

      <AskTheBook open={asking} onClose={() => setAsking(false)} reading={data.reading} />
    </div>
  );
}
