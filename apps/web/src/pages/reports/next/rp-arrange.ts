/**
 * Moving and resizing a cutting without a pointer.
 *
 *   "Keyboard drag and resize are not supported by the grid library; everything
 *    else is keyboard-reachable. research web find a way to be able to do that,
 *    engineering part is important research and analyze."
 *                                        — the founder, /reports, 2026-09-03
 *
 * WHAT THE RESEARCH FOUND, AND WHY THIS FILE IS THE ANSWER
 * ========================================================
 * The claim in the note's §9 — *"react-grid-layout exposes no keyboard
 * affordance"* — is true and remains true (the library's own request for one,
 * react-grid-layout#936, was opened in 2019, went stale and was closed
 * unimplemented). What was WRONG was the conclusion drawn from it: that the
 * limitation is the library's to fix. It is not, because RGL's layout is a
 * CONTROLLED prop, and this page already holds that prop.
 *
 * Measured in the installed package, not inferred from the docs
 * (`apps/web/node_modules/react-grid-layout@2.2.2/dist/chunk-XM2M6TC6.mjs`):
 *
 *  - `ResponsiveGridLayout` re-derives its internal layout whenever the
 *    `layouts` prop stops deep-equalling the previous one (`derivedLayout`,
 *    :1348-1361). So a parent that writes a new slot re-renders the grid at
 *    that slot. A keyboard handler needs nothing from the library's event
 *    system at all.
 *  - The library's own pointer path is two calls: `moveElement(...)` then
 *    `compactor.compact(...)` (:800-811 for a drag; :925-930 for a resize). BOTH
 *    are exported from `react-grid-layout/core`, so the keyboard path can run
 *    the SAME arithmetic the mouse runs rather than an approximation of it.
 *    That is the whole engineering point: a keyboard move and a pointer move
 *    to the same square produce a bit-identical layout, because they are the
 *    same function.
 *
 * Hence: no new dependency, no fork of the library, no second layout engine.
 * `@dnd-kit` (whose KeyboardSensor is the canonical implementation of the
 * pick-up/arrow/drop model) and `react-aria`'s `useDrag`/`useDrop` were both
 * read and both rejected for this page — not because their model is wrong, but
 * because adopting either means running a second drag system beside RGL's, and
 * the two would have to agree about collision and compaction on every frame.
 * What was taken from them is their INTERACTION, not their code.
 *
 * THE INTERACTION, AND WHOSE IT IS
 * --------------------------------
 *  - Tab reaches a grip button on each cutting while the sheet is being
 *    arranged. A "drag affordance" — a real, focusable, named control rather
 *    than a `tabIndex` on the panel — is react-aria's prescription, and it is
 *    the exact defect Grafana's own accessibility issue (grafana#79627) records
 *    against its dashboard, which is built on this same library: panels carry
 *    `tabIndex="0"` with no accessible name, and *"keyboard users are unable to
 *    interact with the move panel functionality."*
 *  - Space or Enter picks the cutting up; arrows move it one grid unit;
 *    Shift+arrows resize it; Enter or Space places it; Escape returns it to
 *    where it was. Start/end/cancel are dnd-kit's `KeyboardSensor` defaults
 *    (`start: ['Space','Enter']`, `end: ['Space','Enter']`, `cancel:
 *    ['Escape']`) rather than a house invention.
 *  - Shift+arrow is RESIZE here, where React Flow uses it for a bigger step.
 *    Deliberate: React Flow's canvas is continuous and pixel-nudged, so a
 *    coarse step is worth a modifier; this ruling is twelve columns wide, one
 *    unit is already a twelfth of the sheet, and there is no second gear worth
 *    having. Resize, which has no other keyboard route at all, is worth more.
 *  - Every one of those moves also exists as a BUTTON (`Placing.tsx`), because
 *    WCAG 2.2 SC 2.5.7 Dragging Movements requires a *single-pointer* path, and
 *    the Understanding document is explicit that keyboard equivalence (2.1.1)
 *    and pointer operability "are evaluated independently" — arrow keys alone
 *    do not satisfy it. The W3C's own listed example of a sufficient technique
 *    is "providing up/down buttons to reorder list items".
 *
 * THE COUNTER-ARGUMENT, WHICH IS REAL
 * -----------------------------------
 * Atlassian's `pragmatic-drag-and-drop` accessibility guidance argues the
 * opposite: do not build directional keyboard drag, give each item an action
 * menu of outcomes instead — *"directional arrow movement does not translate
 * well to all experiences"*, and menus avoid screen-reader mode switching. It
 * is the better answer for a Kanban board, where the outcomes are nameable
 * ("move to Doing", "move to top"). It is the weaker answer here, because on a
 * free 12-column canvas the outcomes ARE the coordinates: a menu would have to
 * enumerate 12 columns × n rows, which is not a menu. What their argument wins
 * is the announcement discipline — their guidance that a live region must name
 * the item and both its old and its new position is followed exactly below.
 *
 * THE HOUSE RULE THIS FILE ADDS
 * -----------------------------
 * **Announce the position the sheet gave, never the position that was asked
 * for.** Vertical compaction means a cutting nudged down may be pulled back up,
 * and one nudged into an occupied square displaces its neighbour. Every
 * sentence below is built from the layout AFTER `compact()` has run, and when
 * the result equals what was there before, it says so. Announcing the intent
 * would be the page reporting its own request as an outcome — the same fault
 * as reporting an absence as a health (ADR 0020).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  correctBounds,
  getBreakpointFromWidth,
  getColsFromBreakpoint,
  getCompactor,
  getLayoutItem,
  moveElement,
  calcGridItemPosition,
  type Layout,
  type LayoutItem,
} from 'react-grid-layout/core';
import {
  SHEET_BREAKPOINTS,
  SHEET_BREAKPOINT_COLS,
  SHEET_COLS,
  SHEET_MARGIN,
  SHEET_MIN_H,
  SHEET_MIN_W,
  SHEET_ROW_HEIGHT,
  isStackedWidth,
  liftSlots,
  slotHeightPx,
  type AnalysisId,
  type Cutting,
  type Slot,
} from './rp-sheet';

/** The compaction the sheet is set to. Same string `Sheet.tsx` hands the grid. */
export const SHEET_COMPACT_TYPE = 'vertical' as const;

/** One compactor for the file: `getCompactor` is pure and its result is stateless. */
const COMPACTOR = getCompactor(SHEET_COMPACT_TYPE, false, false);

/* ────────────────────────────────────────────────── the ruling in play ─── */

/**
 * How many columns the sheet is actually ruled into right now.
 *
 * Read through react-grid-layout's own breakpoint functions from the sheet
 * element's measured width, so the keyboard and the pointer cannot disagree
 * about the ruling. A width of 0 — jsdom, or a sheet not yet laid out — is
 * read from the window, as `Sheet` does, and on a wide window falls back to the
 * sheet's declared twelve: "we could not measure" must not silently become
 * "this is a phone". Below `SHEET_STACK_BELOW` the answer is 1.
 */
export function colsForWidth(width: number): number {
  // Below the stack line the sheet is one CSS column (r74): there is one
  // column on screen, so that is the ruling the keys and the words speak of.
  if (isStackedWidth(width)) return 1;
  if (!Number.isFinite(width) || width <= 0) return SHEET_COLS;
  const bp = getBreakpointFromWidth(SHEET_BREAKPOINTS, width);
  return getColsFromBreakpoint(bp, SHEET_BREAKPOINT_COLS);
}

/** The pixel rectangle of one slot, from the library's own position maths. */
export function slotRect(
  slot: Slot,
  containerWidth: number,
  cols: number,
): { left: number; top: number; width: number; height: number } | null {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return null;
  const p = calcGridItemPosition(
    {
      margin: SHEET_MARGIN,
      containerPadding: [0, 0],
      containerWidth,
      cols,
      rowHeight: SHEET_ROW_HEIGHT,
      maxRows: Infinity,
    },
    slot.x,
    slot.y,
    slot.w,
    slot.h,
  );
  return { left: p.left, top: p.top, width: p.width, height: p.height };
}

/**
 * The boxes the grid will draw for a layout handed to it at this width: its own bounds and compaction, then its
 * own position maths. `height` is the grid's. Null when the width is not known.
 */
export function gridBoxes(layouts: Partial<Record<string, readonly LayoutItem[]>>, width: number) {
  if (!Number.isFinite(width) || width <= 0) return null;
  const bp = getBreakpointFromWidth(SHEET_BREAKPOINTS, width);
  const cols = getColsFromBreakpoint(bp, SHEET_BREAKPOINT_COLS);
  const items = COMPACTOR.compact(correctBounds((layouts[bp] ?? []).map((l) => ({ ...l })), { cols }), cols);
  const rows = items.reduce((n, l) => Math.max(n, l.y + l.h), 0);
  return {
    height: slotHeightPx(rows),
    boxes: items.map((l) => ({ i: l.i, ...slotRect({ x: l.x, y: l.y, w: l.w, h: l.h }, width, cols)! })),
  };
}

/* ─────────────────────────────────────────────── the layout arithmetic ── */

/** Anything laid on the ruling: a draft cutting, or the sheet's own item. */
interface Placed {
  id: AnalysisId;
  slot: Slot;
  /** Folded to a strip (`rp-strip.ts`): a sentence, not a card. Reading only. */
  strip?: boolean;
  /** Rows the arrange controls add to the card while arranging (r101). The grid's floor rises by the same. */
  extraRows?: number;
}

function toLayout(cuttings: Placed[]): LayoutItem[] {
  return cuttings.map((c) => ({
    i: c.id,
    x: c.slot.x,
    y: c.slot.y,
    w: c.slot.w,
    h: c.slot.h,
    minW: SHEET_MIN_W,
    minH: SHEET_MIN_H,
  }));
}

/** Write a computed layout back onto the cuttings, keeping their order. */
function fromLayout<T extends Placed>(cuttings: T[], layout: Layout): T[] {
  const byId = new Map(layout.map((l) => [l.i, l]));
  return cuttings.map((c) => {
    const l = byId.get(c.id);
    return l ? { ...c, slot: { x: l.x, y: l.y, w: l.w, h: l.h } } : c;
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function slotOf(cuttings: Placed[], id: AnalysisId): Slot | null {
  return cuttings.find((c) => c.id === id)?.slot ?? null;
}

export function sameSlot(a: Slot | null, b: Slot | null): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/* ────────────────────────────────────── one sheet, several rulings ──────── */

/**
 * The sheet as a narrower ruling draws it: the cuttings stacked in LIST order,
 * each clamped into the ruling (`correctBounds`), then compacted, so one may
 * rise beside a narrower one above it but never ahead of it. The list is the
 * narrow reading order; the wide sheet's rows do not decide it, because two
 * cuttings side by side on twelve columns have no order of their own there.
 * Identity at twelve, where the sheet IS the layout.
 */
export function projectCuttings<T extends Placed>(cuttings: T[], cols: number): T[] {
  if (cols >= SHEET_COLS) return cuttings;
  let y = 0;
  const stacked = toLayout(cuttings).map((l) => {
    const at = { ...l, y };
    y += l.h;
    return at;
  });
  return fromLayout(cuttings, COMPACTOR.compact(correctBounds(stacked, { cols }), cols));
}

/**
 * The twelve-column sheet as it is READ when some cuttings have folded to a
 * 72 px strip. A strip keeps its slot's columns but gives its rows back, and
 * the cuttings are static while reading, so nothing rises into what it
 * vacated: a strip beside a tall card left a blank block under it, the width of
 * the strip, as tall as the card.
 *
 * So strips leave the shelf they were on and run the full width of the sheet,
 * and the cards are re-set in reading order: each shelf takes cards until the
 * next will not fit, its last card takes the columns left over, and every card
 * on it stands as tall as the tallest (the same ruling the house sheet is
 * drawn on, so a sheet already tiled to twelve comes back unchanged). A strip
 * waits for the shelf in progress to close, so it never sits ahead of a card
 * that read before it. No strip, no change. Pure; the reader's own arrangement
 * is untouched, and arranging (`strip` unset) always gets the real slots.
 */
export function flowStrips<T extends Placed>(cuttings: T[], cols: number = SHEET_COLS): T[] {
  if (!cuttings.some((c) => c.strip)) return cuttings;
  const placed = new Map<AnalysisId, Slot>();
  let y = 0;
  let shelf: T[] = [];
  let used = 0;
  let waiting: T[] = [];
  const laidFull = (c: T) => {
    placed.set(c.id, { x: 0, y, w: cols, h: c.slot.h });
    y += c.slot.h;
  };
  const closeShelf = () => {
    if (shelf.length > 0) {
      const h = Math.max(...shelf.map((c) => c.slot.h));
      let x = 0;
      shelf.forEach((c, i) => {
        const w = i === shelf.length - 1 ? cols - x : Math.min(c.slot.w, cols);
        placed.set(c.id, { x, y, w, h });
        x += w;
      });
      y += h;
    }
    shelf = [];
    used = 0;
    waiting.forEach(laidFull);
    waiting = [];
  };
  for (const c of byRowThenColumn(cuttings)) {
    if (c.strip) {
      if (shelf.length === 0) laidFull(c);
      else waiting.push(c);
      continue;
    }
    const w = Math.min(c.slot.w, cols);
    if (used + w > cols) closeShelf();
    shelf.push(c);
    used += w;
  }
  closeShelf();
  return cuttings.map((c) => ({ ...c, slot: placed.get(c.id) ?? c.slot }));
}

/**
 * What `Sheet.tsx` hands the grid: each ruling its own projection. Handing the
 * twelve-column sheet to every ruling broke the phone sheet once the cuttings
 * went static (arrange off): `correctBounds` pushes a clamped static cutting
 * below every static one it overlaps instead of compacting, so the phone read
 * the whole left column, then the right one. Projected, the grid's own
 * `correctBounds` and `compact` leave every ruling exactly as handed.
 */
export function sheetLayouts(
  cuttings: Placed[],
  arranging: boolean,
): Record<keyof typeof SHEET_BREAKPOINT_COLS, LayoutItem[]> {
  const item = (cols: number) => (c: Placed): LayoutItem => ({
    i: c.id,
    ...c.slot,
    minW: Math.min(SHEET_MIN_W, cols),
    // The controls row is room the card gains, so the plot's floor is SHEET_MIN_H on top of it (r101).
    minH: SHEET_MIN_H + (c.extraRows ?? 0),
    static: !arranging,
  });
  const at = (cols: number): LayoutItem[] => projectCuttings(cuttings, cols).map(item(cols));
  // Read, every cutting is static and the grid closes no gap under a static one, so the rows a
  // held-off cutting leaves behind are closed here (`outlineSlots` draws the same).
  const lifted = (cs: Placed[], cols: number): Placed[] =>
    cs.some((c) => c.strip) ? flowStrips(cs, cols) : liftSlots(cs);
  // The six-column ruling is the one a 1280 px window draws (the sheet box is
  // 964 px beside the rail); a strip there left the same blank block.
  const sm: LayoutItem[] = (arranging
    ? projectCuttings(cuttings, SHEET_BREAKPOINT_COLS.sm)
    : lifted(projectCuttings(cuttings, SHEET_BREAKPOINT_COLS.sm), SHEET_BREAKPOINT_COLS.sm)
  ).map(item(SHEET_BREAKPOINT_COLS.sm));
  const lg = (arranging ? cuttings : lifted(cuttings, SHEET_COLS)).map(item(SHEET_COLS));
  return {
    lg,
    md: lg,
    sm,
    xs: at(SHEET_BREAKPOINT_COLS.xs),
    xxs: at(SHEET_BREAKPOINT_COLS.xxs),
  };
}

/**
 * While arranging, a card's controls row is room the card gains, not room the plot gives up (r101): the grid
 * draws each slot plus the rows its controls take, compacted. `inflateCuttings` is what the reader sees.
 */
export function inflateCuttings<T extends Placed>(cuttings: T[], extra: (id: AnalysisId) => number): T[] {
  if (!cuttings.some((c) => extra(c.id) > 0)) return cuttings;
  const grown = cuttings.map((c) => {
    const e = extra(c.id);
    return e ? { ...c, slot: { ...c.slot, h: c.slot.h + e } } : c;
  });
  // The grid compacts what it is handed, so a card below a taller one sits lower: say where it really is.
  return fromLayout(grown, COMPACTOR.compact(toLayout(grown), SHEET_COLS));
}

/**
 * The reverse, for a layout the grid or the keyboard hands back on a ruling of `cols`: take each card's controls
 * rows off (never below the grid's floor, `SHEET_MIN_H`) and compact again. Compacting is not optional: the
 * inflated y values carry gaps of different sizes under row-mates, and saving them as they are re-sorts the
 * list order (`byRowThenColumn`) and keeps the gaps. Returns the layout untouched when nothing was inflated.
 */
export function deflateLayout<T extends Placed>(
  placed: T[],
  extra: (id: AnalysisId) => number,
  cols: number,
): T[] {
  if (!placed.some((c) => extra(c.id) > 0)) return placed;
  const flat = placed.map((c) => {
    const e = extra(c.id);
    return e ? { ...c, slot: { ...c.slot, h: Math.max(SHEET_MIN_H, c.slot.h - e) } } : c;
  });
  return fromLayout(flat, COMPACTOR.compact(toLayout(flat), cols));
}

/** The wide sheet's reading order: row, then column. */
function byRowThenColumn<T extends Placed>(cs: T[]): T[] {
  return [...cs].sort((a, b) => a.slot.y - b.slot.y || a.slot.x - b.slot.x);
}

/**
 * A move made on any ruling, written back onto the twelve-column sheet.
 *  - Full ruling: the new slots, and the list re-read in the wide reading
 *    order, so the desktop sheet decides the narrow order again once it is
 *    rearranged.
 *  - Narrow ruling: a narrow screen never rewrites the wide sheet's columns or
 *    rows for a cutting it did not move sideways or resize (before this, one
 *    phone drag saved every cutting four twelfths wide). Moved sideways: `x`
 *    scales by 12 / cols. Resized: at least one twelfth in the pressed
 *    direction, and the height as drawn. The list takes the order the narrow
 *    ruling now reads in, which is how a drag up or down on a phone is kept.
 */
export function liftCuttings<T extends Placed>(
  stored: T[],
  before: Placed[],
  after: Placed[],
  cols: number,
): T[] {
  const was = new Map(before.map((c) => [c.id, c.slot]));
  const now = new Map(after.map((c) => [c.id, c.slot]));
  if (stored.every((c) => sameSlot(was.get(c.id) ?? null, now.get(c.id) ?? null))) return stored;
  if (cols >= SHEET_COLS) {
    return byRowThenColumn(
      stored.map((c) => {
        const s = now.get(c.id);
        return s ? { ...c, slot: { ...s } } : c;
      }),
    );
  }
  const scale = SHEET_COLS / cols;
  const lifted = stored.map((c) => {
    const b = was.get(c.id);
    const a = now.get(c.id);
    if (!b || !a) return c;
    let w = c.slot.w;
    if (a.w > b.w) w = Math.max(c.slot.w + 1, Math.round(a.w * scale));
    else if (a.w < b.w) w = Math.min(c.slot.w - 1, Math.round(a.w * scale));
    w = clamp(w, SHEET_MIN_W, SHEET_COLS);
    const x = clamp(a.x === b.x ? c.slot.x : Math.round(a.x * scale), 0, SHEET_COLS - w);
    return { ...c, slot: { x, y: c.slot.y, w, h: a.h } };
  });
  const rank = new Map(byRowThenColumn(after).map((c, i) => [c.id, i]));
  const last = rank.size;
  const listed = lifted.sort((p, q) => (rank.get(p.id) ?? last) - (rank.get(q.id) ?? last));
  return fromLayout(listed, COMPACTOR.compact(toLayout(listed), SHEET_COLS));
}

/**
 * Up or Down on a narrow ruling: one place earlier or later in the list, which
 * is the narrow reading order. The wide sheet is untouched. The same array
 * when there is nowhere to go.
 */
export function reorderCutting<T extends Placed>(cs: T[], id: AnalysisId, dir: -1 | 1): T[] {
  const k = cs.findIndex((c) => c.id === id);
  const j = k + dir;
  if (k < 0 || j < 0 || j >= cs.length) return cs;
  const next = [...cs];
  [next[k], next[j]] = [next[j], next[k]];
  return next;
}

/**
 * The row a vertical arrow takes a cutting to: just past its nearest neighbour
 * sharing any of its columns; null at the top or foot. One-row steps never
 * show on a vertically compacted sheet (the compactor undoes them), so this is
 * dnd-kit's sortable keyboard model.
 */
function verticalTarget(layout: LayoutItem[], item: LayoutItem, dir: -1 | 1): number | null {
  const shares = (o: LayoutItem) => o.i !== item.i && o.x < item.x + item.w && item.x < o.x + o.w;
  if (dir < 0) {
    // The nearest cutting wholly above: the one whose foot is lowest.
    let best: LayoutItem | null = null;
    for (const o of layout) {
      if (!shares(o) || o.y + o.h > item.y) continue;
      if (!best || o.y + o.h > best.y + best.h || (o.y + o.h === best.y + best.h && o.y > best.y))
        best = o;
    }
    return best ? best.y : null;
  }
  // The nearest cutting wholly below: the one whose head is highest.
  let best: LayoutItem | null = null;
  for (const o of layout) {
    if (!shares(o) || o.y < item.y + item.h) continue;
    if (!best || o.y < best.y) best = o;
  }
  return best ? best.y + best.h : null;
}

/**
 * Move one cutting — the keyboard's half of `onDragStop`. Left and right move
 * it one column; up and down move it past its neighbour (`verticalTarget`).
 *
 * `moveElement` then `compact` is exactly what react-grid-layout runs when a
 * pointer is released (chunk-XM2M6TC6.mjs:800-811), with `isUserAction: true`
 * so a displaced neighbour is pushed the way a dragged one pushes it.
 */
export function moveCutting<T extends Placed>(
  cuttings: T[],
  id: AnalysisId,
  dx: number,
  dy: number,
  cols: number,
): T[] {
  const layout = toLayout(cuttings);
  const item = getLayoutItem(layout, id);
  if (!item) return cuttings;
  const x = clamp(item.x + dx, 0, Math.max(0, cols - item.w));
  let y = item.y;
  if (dy !== 0) {
    const to = verticalTarget(layout, item, dy < 0 ? -1 : 1);
    if (to === null) {
      if (x === item.x) return cuttings;
    } else {
      y = to;
    }
  }
  if (x === item.x && y === item.y) return cuttings;
  const moved = moveElement(layout, item, x, y, true, false, SHEET_COMPACT_TYPE, cols, false);
  return fromLayout(cuttings, COMPACTOR.compact(moved, cols));
}

/**
 * Resize one cutting by whole grid units — the keyboard's half of
 * `onResizeStop`, which is "set w/h, then compact" (:925-930).
 *
 * The floor is `SHEET_MIN_W`/`SHEET_MIN_H`, the same one the grid enforces for
 * a pointer resize; the ceiling is the ruling itself, so a cutting can never be
 * widened off the paper.
 */
export function resizeCutting<T extends Placed>(
  cuttings: T[],
  id: AnalysisId,
  dw: number,
  dh: number,
  cols: number,
): T[] {
  const layout = toLayout(cuttings);
  const item = getLayoutItem(layout, id);
  if (!item) return cuttings;
  const w = clamp(item.w + dw, Math.min(SHEET_MIN_W, cols), cols - item.x);
  const h = Math.max(SHEET_MIN_H, item.h + dh);
  if (w === item.w && h === item.h) return cuttings;
  item.w = w;
  item.h = h;
  return fromLayout(cuttings, COMPACTOR.compact(layout, cols));
}

/* ───────────────────────────────────────────────── what is announced ──── */

/** Where a cutting stands in the one-column stack: 1-based, in list order. */
export interface StackAt {
  n: number;
  of: number;
}

export function stackAt(cs: Placed[], id: AnalysisId): StackAt | undefined {
  const k = cs.findIndex((c) => c.id === id);
  return k < 0 ? undefined : { n: k + 1, of: cs.length };
}

/** A slot in the reader's words. 1-based, because paper columns start at one.
 *  In the one-column stack there is no column to name: its place is its
 *  position in the list (`at`) and how tall it is. */
export function positionWords(slot: Slot, cols: number, at?: StackAt): string {
  if (cols === 1)
    return `${at ? `position ${at.n} of ${at.of}, ` : ''}${slot.h} ${slot.h === 1 ? 'row' : 'rows'} tall`;
  return `column ${slot.x + 1} of ${cols}, row ${slot.y + 1}, ${slot.w} ${
    slot.w === 1 ? 'column' : 'columns'
  } wide, ${slot.h} ${slot.h === 1 ? 'row' : 'rows'} tall`;
}

/* ───────────────────────────────────────────── trade places (r112 g2) ──── */

/**
 * "Show instead" an analysis already on the sheet: the two cuttings trade
 * places. A takes B's slot (x, y, w, h) exactly and B takes A's, and they trade
 * list positions too, so the phone stack and every narrower ruling exchange
 * them as well. Each keeps its own drawing and combo. No `swapSlot` growth is
 * applied: the set of rectangles is the one already on the sheet, so nothing
 * can overlap, and every slot already meets the sheet's floor.
 */
export function tradePlaces<T extends Placed>(cs: T[], a: AnalysisId, b: AnalysisId): T[] {
  const i = cs.findIndex((c) => c.id === a);
  const j = cs.findIndex((c) => c.id === b);
  if (i < 0 || j < 0 || i === j) return cs;
  const out = cs.slice();
  out[i] = { ...cs[j], slot: { ...cs[i].slot } };
  out[j] = { ...cs[i], slot: { ...cs[j].slot } };
  return out;
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** "Through the till and the room traded places. Through the till is now at …; the room is now at …." */
export function tradedWords(
  cs: Placed[],
  a: { id: AnalysisId; title: string },
  b: { id: AnalysisId; title: string },
  cols: number,
): string {
  const shown = cols === 1 || cols >= SHEET_COLS ? cs : projectCuttings(cs, cols);
  const at = (id: AnalysisId) => {
    const c = shown.find((x) => x.id === id);
    return c ? positionWords(c.slot, cols, cols === 1 ? stackAt(cs, id) : undefined) : 'off the sheet';
  };
  const other = lowerFirst(b.title);
  return `${a.title} and ${other} traded places. ${a.title} is now at ${at(a.id)}; ${other} is now at ${at(b.id)}.`;
}

export const ARRANGE_KEY_HELP =
  'Left and right move it one column, up and down move it past the cutting above or below, Shift and an arrow key resize it, Enter places it, Escape puts it back.';

/** What the keys do on the one-column stack: no sideways, no width. */
export const ARRANGE_STACK_KEY_HELP =
  'Up and down move it past the cutting above or below, Shift and Up or Down make it shorter or taller, Enter places it, Escape puts it back.';

export function pickedUpWords(title: string, slot: Slot, cols: number, at?: StackAt): string {
  return `${title} picked up at ${positionWords(slot, cols, at)}. ${
    cols === 1 ? ARRANGE_STACK_KEY_HELP : ARRANGE_KEY_HELP
  }`;
}

/**
 * The honest one. `after` is read from the layout the compactor produced, so a
 * cutting that was pulled back by the ruling says the row it actually landed
 * on, and one that could not move says that instead of repeating its own
 * request back as though it had happened.
 */
export function movedWords(
  title: string,
  before: Slot,
  after: Slot,
  cols: number,
  intent: 'move' | 'resize',
  at?: { before?: StackAt; after?: StackAt },
): string {
  const held = at?.before && at?.after && at.before.n !== at.after.n ? false : sameSlot(before, after);
  if (held)
    return `${title} did not ${intent === 'move' ? 'move' : 'change size'} — it is held at ${positionWords(
      after,
      cols,
      at?.after,
    )}.`;
  return `${title} is now at ${positionWords(after, cols, at?.after)}.`;
}

export function placedWords(
  title: string,
  from: Slot,
  to: Slot,
  cols: number,
  at?: { from?: StackAt; to?: StackAt },
): string {
  const same = at?.from && at?.to ? at.from.n === at.to.n && sameSlot(from, to) : sameSlot(from, to);
  if (same) return `${title} placed back where it was: ${positionWords(to, cols, at?.to)}.`;
  return `${title} placed at ${positionWords(to, cols, at?.to)}, from ${positionWords(from, cols, at?.from)}. Rule the sheet off to keep it.`;
}

export function cancelledWords(title: string, back: Slot, cols: number, at?: StackAt): string {
  return `Move cancelled. ${title} is back at ${positionWords(back, cols, at)}.`;
}

/* ──────────────────────────────────────────────────────── the hook ────── */

export interface ArrangeApi {
  /** The cutting currently picked up, or null. */
  picked: AnalysisId | null;
  /** Where the picked cutting was when it was picked up, as the ruling in
   *  play draws it — the ghost's slot. */
  origin: Slot | null;
  /** The live-region sentence. Replaced, never appended to. */
  message: string;
  /** How many columns the ruling is in right now (measured, not assumed). */
  cols: number;
  pickUp: (id: AnalysisId, title: string) => void;
  place: () => void;
  cancel: () => void;
  nudge: (dx: number, dy: number) => void;
  resize: (dw: number, dh: number) => void;
  /** Bind to the grip button. Handles the whole key model, including Escape. */
  keyDown: (id: AnalysisId, title: string) => (e: { key: string; shiftKey: boolean; preventDefault: () => void }) => void;
}

export interface ArrangeInput {
  /** The draft's cuttings — null while the sheet is only being read. */
  cuttings: Cutting[] | null;
  /** Writes the draft. Same setter the pointer path uses. */
  apply: (next: Cutting[]) => void;
  /** The `.rp-sheet` element, for the measured width. */
  sheetRef: { current: HTMLElement | null };
  /** True only while arranging; leaving the mode drops any pick-up. */
  arranging: boolean;
  /** Rows each card's arrange controls add while arranging (r101). The keyboard works on what the grid draws —
   *  slot plus these rows — so the ghost and the spoken square are the ones the reader sees, and the write-back
   *  takes them off again. */
  extraRows?: Partial<Record<AnalysisId, number>>;
}

export function useArrange({ cuttings, apply, sheetRef, arranging, extraRows }: ArrangeInput): ArrangeApi {
  const [picked, setPicked] = useState<AnalysisId | null>(null);
  const [origin, setOrigin] = useState<Slot | null>(null);
  // The whole sheet as it was at pick-up, slots AND order — what Escape puts
  // back. A move can reorder the list and push other cuttings aside.
  const [home, setHome] = useState<Cutting[] | null>(null);
  const [message, setMessage] = useState('');
  const [cols, setCols] = useState(SHEET_COLS);

  // The callbacks below run from event handlers, so they must read the CURRENT
  // draft rather than the one that was current when they were created.
  const extra = useRef(extraRows);
  extra.current = extraRows;
  const extraOf = useCallback((id: AnalysisId) => extra.current?.[id] ?? 0, []);
  const live = useRef<Cutting[] | null>(cuttings);
  live.current = cuttings;
  // The sheet as the reader SEES it: the stored slots, each plus its controls rows (identity when there are none).
  const show = useCallback((cs: Cutting[]) => inflateCuttings(cs, extraOf), [extraOf]);
  const titles = useRef(new Map<AnalysisId, string>());

  const measure = useCallback((): number => {
    const next = colsForWidth(sheetRef.current?.clientWidth ?? 0);
    setCols(next);
    return next;
  }, [sheetRef]);

  /* Leaving arrange mode drops the pick-up: a cutting held on a sheet that is
     no longer being arranged would be held forever, and the grip is gone. */
  useEffect(() => {
    if (!arranging && picked) {
      setPicked(null);
      setOrigin(null);
      setHome(null);
      setMessage('');
    }
  }, [arranging, picked]);

  /* The ruling follows the window while arranging, so the buttons and the help
     text are right before anything is picked up and after a phone is turned. */
  useEffect(() => {
    if (!arranging) return;
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [arranging, measure]);

  const pickUp = useCallback(
    (id: AnalysisId, title: string) => {
      const cs = live.current;
      if (!cs) return;
      const stored = slotOf(cs, id);
      if (!stored) return;
      titles.current.set(id, title);
      const c = measure();
      // Say the square the reader can see, not the saved twelfths.
      const slot = slotOf(projectCuttings(show(cs), c), id) ?? stored;
      setPicked(id);
      setOrigin({ ...slot });
      setHome(cs);
      setMessage(pickedUpWords(title, slot, c, c === 1 ? stackAt(cs, id) : undefined));
    },
    [measure, show],
  );

  const step = useCallback(
    (dx: number, dy: number, dw: number, dh: number) => {
      const cs = live.current;
      if (!cs || !picked) return;
      // The move is made on the ruling in play, then written back onto the
      // twelve-column sheet (`liftCuttings`); identity at the full ruling.
      const drawn = projectCuttings(show(cs), cols);
      const before = slotOf(drawn, picked);
      if (!before) return;
      const intent: 'move' | 'resize' = dw === 0 && dh === 0 ? 'move' : 'resize';
      // One column on screen: nothing moves sideways and nothing changes width.
      if (cols === 1 && (dx !== 0 || dw !== 0)) return;
      // Up and down on a narrow ruling change the reading order, not the wide
      // sheet's rows (`reorderCutting`).
      const next =
        intent === 'move' && dy !== 0 && cols < SHEET_COLS
          ? reorderCutting(cs, picked, dy < 0 ? -1 : 1)
          : // Move on what the reader sees, lift on what is stored: the controls rows come off before the
            // list is re-read, or row-mates with unequal controls swap places (r101).
            liftCuttings(
              cs,
              deflateLayout(drawn, extraOf, cols),
              deflateLayout(
                intent === 'move'
                  ? moveCutting(drawn, picked, dx, dy, cols)
                  : resizeCutting(drawn, picked, dw, dh, cols),
                extraOf,
                cols,
              ),
              cols,
            );
      apply(next);
      // Read the answer back out of the layout the ruling will draw from what
      // was saved. This is the line that makes the announcement a report
      // rather than an echo.
      const after = slotOf(projectCuttings(show(next), cols), picked);
      setMessage(
        movedWords(
          titles.current.get(picked) ?? 'The cutting',
          before,
          after ?? before,
          cols,
          intent,
          cols === 1 ? { before: stackAt(cs, picked), after: stackAt(next, picked) } : undefined,
        ),
      );
    },
    [apply, cols, extraOf, picked, show],
  );

  const nudge = useCallback((dx: number, dy: number) => step(dx, dy, 0, 0), [step]);
  const resize = useCallback((dw: number, dh: number) => step(0, 0, dw, dh), [step]);

  const place = useCallback(() => {
    const cs = live.current;
    if (!picked || !cs || !origin) return;
    const to = slotOf(projectCuttings(show(cs), cols), picked) ?? origin;
    setMessage(
      placedWords(
        titles.current.get(picked) ?? 'The cutting',
        origin,
        to,
        cols,
        cols === 1 && home ? { from: stackAt(home, picked), to: stackAt(cs, picked) } : undefined,
      ),
    );
    setPicked(null);
    setOrigin(null);
    setHome(null);
  }, [cols, home, origin, picked, show]);

  const cancel = useCallback(() => {
    const cs = live.current;
    if (!picked || !cs || !origin || !home) return;
    // Put the sheet back exactly as it was picked up.
    const restored = home;
    apply(restored);
    setMessage(
      cancelledWords(
        titles.current.get(picked) ?? 'The cutting',
        slotOf(projectCuttings(show(restored), cols), picked) ?? origin,
        cols,
        cols === 1 ? stackAt(restored, picked) : undefined,
      ),
    );
    setPicked(null);
    setOrigin(null);
    setHome(null);
  }, [apply, cols, home, origin, picked, show]);

  const keyDown = useCallback(
    (id: AnalysisId, title: string) =>
      (e: { key: string; shiftKey: boolean; preventDefault: () => void }) => {
        const holding = picked === id;

        // dnd-kit's KeyboardSensor defaults: Space and Enter both start and
        // both end. `preventDefault` is what stops the browser turning the key
        // into a second `click` on the grip and toggling twice.
        if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
          e.preventDefault();
          if (holding) place();
          else pickUp(id, title);
          return;
        }
        if (e.key === 'Escape') {
          if (!holding) return;
          e.preventDefault();
          cancel();
          return;
        }
        if (!holding) return; // arrows do nothing until a cutting is held

        const dir =
          e.key === 'ArrowLeft'
            ? [-1, 0]
            : e.key === 'ArrowRight'
              ? [1, 0]
              : e.key === 'ArrowUp'
                ? [0, -1]
                : e.key === 'ArrowDown'
                  ? [0, 1]
                  : null;
        if (!dir) return;
        e.preventDefault();
        if (e.shiftKey) resize(dir[0], dir[1]);
        else nudge(dir[0], dir[1]);
      },
    [cancel, nudge, picked, pickUp, place, resize],
  );

  return useMemo(
    () => ({
      picked,
      origin,
      message,
      cols,
      pickUp,
      place,
      cancel,
      nudge,
      resize,
      keyDown,
    }),
    [cancel, cols, keyDown, message, nudge, origin, picked, pickUp, place, resize],
  );
}
