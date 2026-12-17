/**
 * The sheet — the founder's drag-to-rearrange canvas, back.
 *
 *   "Used to like today's drag-to-rearrange canvas — where we can just swipe
 *    and change everything to its place."   (MAKEOVER-VERDICTS: /reports, MERGE)
 *
 *   "…are we still able to drag and drop, or now it's fixed locations? If it's
 *    drag and drop and we can still adjust it, then it's perfect."
 *                                            (the second-pass review, 2026-09-03)
 *
 * Both, and unchanged by the new controls: **move by dragging anywhere on a
 * cutting, resize by pulling its bottom-right corner** — `isDraggable` and
 * `isResizable` are the same flag, on together while arranging and off together
 * while reading, and both `onDragStop` and `onResizeStop` write the new slot
 * into the draft. The "Show instead" and "Draw as" selects sit inside
 * `draggableCancel`, so choosing from them never starts a drag.
 *
 * Same engine as the page it merges from — `react-grid-layout`, already a
 * dependency and already the canvas under `components/reports/DashboardCanvas`
 * — so this is a re-clothing of a proven interaction, not a second one. No new
 * package (ADR 0042's motion rule: this system is CSS easings + WAAPI).
 *
 * The one idea: THE GRID IS THE PAPER'S RULING. While you are reading, the
 * sheet is plain paper and the cuttings sit flush. Press "Arrange the sheet"
 * and the twelve-column feint ruling fades up (`settle`), every cutting takes a
 * dashed edge and a grab cursor, and lifting one raises it on `tuck`. Letting
 * go rules the account off and writes the arrangement to the reader's own
 * preferences. The ruling is the promise that a cutting lands square.
 *
 * FOURTH PASS, 2026-09-03 — the same paper is now movable from the keyboard.
 * `layouts` was always a CONTROLLED prop (react-grid-layout re-derives from it
 * whenever it stops deep-equalling the previous one), so `rp-arrange.ts` writes
 * the same draft this component reads and the grid follows. Nothing in the
 * pointer path below changed; the keyboard is a second writer of one state, not
 * a second interaction. The only thing this file gained is the GHOST: the
 * outline of where a picked-up cutting started, so "Escape puts it back" names
 * a place the reader can see.
 */

import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Responsive,
  type LayoutItem,
  type ResponsiveLayouts,
} from 'react-grid-layout/legacy';
import 'react-grid-layout/css/styles.css';
import { animate, tuck, type MotionToken } from '@/lib/mudavym';
import { reducedMotion, useAfterPaint } from './rp-draw';
import {
  colsForWidth,
  deflateLayout,
  gridBoxes,
  inflateCuttings,
  liftCuttings,
  projectCuttings,
  sheetLayouts,
  slotRect,
} from './rp-arrange';
import {
  ANALYSIS_IDS,
  SHEET_BREAKPOINTS,
  SHEET_BREAKPOINT_COLS,
  SHEET_MARGIN,
  SHEET_ROW_HEIGHT,
  TEXT_IDS,
  isStackedWidth,
  slotHeightPx,
  type AnalysisId,
  type Slot,
} from './rp-sheet';

const Grid = Responsive;

/** The most a held card grows beyond its held height to show content it would clip. */
const HELD_GROW_MAX_PX = 240;

/**
 * The phone card that holds a height (the till): the slot plus the compare answer's room, and the room
 * its own content needs beyond that. The held height was a constant, so a header that wraps to five
 * lines at 375 pushed "Show the working" out of a clipped body in the default state (r108 walk P1).
 * The body reports how far its content overflows it (`scrollHeight` over `clientHeight`); the card
 * grows by that and by no more, so a card whose content fits stands exactly where it did. The growth is
 * dropped when the hold or the slot changes, and read again.
 */
function HeldStackItem({ slotPx, holdPx, children }: { slotPx: number; holdPx: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [extra, setExtra] = useState(0);
  useLayoutEffect(() => {
    setExtra(0);
    const body = ref.current?.querySelector<HTMLElement>('.rp-cut__body');
    if (!body) return;
    const measure = () => {
      const over = Math.ceil(body.scrollHeight - body.clientHeight);
      if (over > 0) setExtra((e) => Math.min(HELD_GROW_MAX_PX, e + over));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    return () => ro.disconnect();
  }, [slotPx, holdPx]);
  return (
    <div
      ref={ref}
      className="rp-grid-item rp-stack__item"
      data-holds
      style={{ height: slotPx + holdPx + extra }}
    >
      {children}
    </div>
  );
}

/**
 * The width the sheet is laid out at, known BEFORE the first paint (r61, c2).
 *
 * `WidthProvider` starts at 1280 and only learns the real width when its
 * ResizeObserver first fires, a frame or more later: on a 375 px phone the
 * first paint was the desktop ruling (items 741 px wide, the page 1,296 px
 * across) and then snapped to one column. The width is read synchronously from
 * the sheet's own box in a layout effect, so the grid is first drawn at the
 * ruling it will keep, and the observer only follows later resizes. Until the
 * box exists nothing is drawn (`data-measured='false'`).
 */
function useSheetWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // A box that is not laid out reads 0 (hidden pane, jsdom): the window's
    // own width is the nearest honest answer and the observer corrects it.
    setWidth(el.clientWidth || window.innerWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return width;
}

/** Pointer targets that must never begin a drag — the two new selects included. */
const DRAG_CANCEL =
  '.react-resizable-handle,button,a,input,textarea,select,option,label,[role="button"],.rp-no-drag';

/**
 * The grid's own name for the square each cutting lies in: its id, until "Show instead" changes the subject. Then
 * the newcomer takes over the name, because the grid draws nothing for a name it has not laid out yet: the square
 * stood empty for a painted frame (r115).
 */
function useSquares(cuttings: SheetCutting[]): Map<AnalysisId, string> {
  const held = useRef(new Map<AnalysisId, string>());
  const was = held.current;
  const gone = [...was.keys()].filter((id) => !cuttings.some((c) => c.id === id));
  const come = cuttings.filter((c) => !was.has(c.id));
  if (gone.length === 0 && come.length === 0) return was;
  const now = new Map([...was].filter(([id]) => !gone.includes(id)));
  for (const c of come) {
    let name: string = c.id;
    if (gone.length === 1 && come.length === 1) name = was.get(gone[0])!;
    else while ([...now.values()].includes(name)) name += '+';
    now.set(c.id, name);
  }
  held.current = now;
  return now;
}

export interface SheetCutting {
  id: AnalysisId;
  slot: Slot;
  /** Folded to a strip: it runs the sheet's full width while reading (`flowStrips`). */
  strip?: boolean;
  /** Rows the arrange controls add to the card while arranging (r101): drawn on top of the stored slot, never written back. */
  extraRows?: number;
  /**
   * Phone only: px the card holds beyond its slot while its content is taller than the slot by that much
   * (the till's compare answer). 0 keeps the card's settle ready; undefined opts the card out.
   */
  holdPx?: number;
  /**
   * Twelve-column sheet only, while it is read: rows the card holds beyond its slot for the same answer (the phone
   * holds px, the grid holds whole rows). Arranging draws and stores the slot alone.
   */
  holdRows?: number;
  /** The whole cutting, already rendered — the sheet only lays paper out. */
  body: ReactNode;
}

export interface SheetProps {
  cuttings: SheetCutting[];
  arranging: boolean;
  /** `order` is the list order the move leaves the sheet in: on a narrow
   *  ruling, row-mates are drawn in list order (`liftCuttings`). */
  /** `moved`: the cutting the drag or resize was of, when the grid names it (the undo's words). */
  onMove: (slots: Partial<Record<AnalysisId, Slot>>, order?: AnalysisId[], moved?: AnalysisId) => void;
  /** The sheet element, shared with `useArrange` so both measure one ruling. */
  containerRef?: (el: HTMLDivElement | null) => void;
  /** Where a keyboard-held cutting started. Drawn as an outline, not a child. */
  ghost?: Slot | null;
}

/** r113-6: a card the order moved glides to its new place: 280 ms ease-in-out, a transform only. */
export const GLIDE: MotionToken = { easing: 'cubic-bezier(0.4, 0, 0.2, 1)', ms: 280 };

export function Sheet({ cuttings, arranging, onMove, containerRef, ghost }: SheetProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [ghostBox, setGhostBox] = useState<CSSProperties | null>(null);
  const width = useSheetWidth(el);
  /* Below 768 px the sheet is a plain CSS column, decided here and not by the
     grid (r74): `window.innerWidth` is known on the very first render, so a
     phone never waits on a measurement, and react-grid-layout is not mounted
     there at all. The measured box width takes over as soon as it exists. */
  const stacked = isStackedWidth(width);
  /* Entering Arrange: the page answers in its first frame, the drag and resize handles of ten cards a task later (r103). */
  const handles = useAfterPaint(arranging ? 'arranging' : null);

  /* While arranging, a card's controls row is room the card gains, not room the plot gives up (r101): the grid
     draws the slot plus the rows the controls take, and what the reader moves or resizes is written back without them. */
  const shown = useMemo(
    () =>
      arranging
        ? inflateCuttings(cuttings, (id) => cuttings.find((c) => c.id === id)?.extraRows ?? 0)
        : stacked
          ? cuttings
          : cuttings.map((c) => (c.holdRows ? { ...c, slot: { ...c.slot, h: c.slot.h + c.holdRows } } : c)),
    [cuttings, arranging, stacked],
  );
  const squares = useSquares(cuttings);
  const placeOf = (id: AnalysisId) => ANALYSIS_IDS.indexOf((squares.get(id) ?? id).replace(/\++$/, '') as AnalysisId);
  const layouts = useMemo((): ResponsiveLayouts => {
    const named = Object.entries(sheetLayouts(shown, arranging)).map(([bp, items]) => [
      bp,
      items.map((l) => ({ ...l, i: squares.get(l.i as AnalysisId) ?? l.i })),
    ]);
    return Object.fromEntries(named) as ResponsiveLayouts;
  }, [shown, arranging, squares]);

  /* react-grid-layout copies a new `layouts` into its own state in a passive effect, so it draws a move a task
     later: one painted frame with the cards still in the old squares, and a grip that could not be scrolled to
     because it was not there yet (r115). The boxes it is about to draw are written before the paint, from its own
     maths; its commit then writes the same values. Never under a pointer, which holds the boxes itself. */
  useLayoutEffect(() => {
    const grid = el?.querySelector<HTMLElement>('.react-grid-layout');
    if (!arranging || stacked || !grid || grid.querySelector('.react-grid-placeholder')) return;
    const next = gridBoxes(layouts, width);
    if (!next) return;
    grid.style.height = `${next.height}px`;
    for (const b of next.boxes) {
      const item = Array.from(grid.children).find((n) => (n as HTMLElement).dataset.square === b.i) as HTMLElement | undefined;
      if (!item) continue;
      item.style.transform = `translate(${b.left}px,${b.top}px)`;
      item.style.width = `${b.width}px`;
      item.style.height = `${b.height}px`;
    }
  }, [arranging, el, layouts, stacked, width]);

  /* The grid hands back the layout of the ruling it is drawing. On a narrow
     ruling that is a PROJECTION of the twelve-column sheet, so it is written
     back through `liftCuttings` — the keyboard's path — rather than saved as
     is, which left every cutting four twelfths wide on the desktop after one
     drag on a phone. */
  const handleChange = useCallback(
    // react-grid-layout passes (layout, oldItem, newItem): the third names the cutting that moved.
    (next: readonly LayoutItem[], _old?: LayoutItem | null, item?: LayoutItem | null) => {
      if (!arranging) return;
      const cols = colsForWidth(el?.clientWidth ?? 0);
      const idOf = (i: string) => [...squares].find(([, name]) => name === i)?.[0] ?? (i as AnalysisId);
      const placed = next.map((l) => ({
        id: idOf(l.i),
        slot: { x: l.x, y: l.y, w: l.w, h: l.h },
      }));
      /* Deflate BEFORE lifting (r101): the grid's y values are inflated and uneven under row-mates, so lifting
         them re-sorts the list order and saves the gaps. Take the controls rows off, compact again, and lift
         against the stored, un-inflated sheet. */
      const flat = deflateLayout(placed, (id) => cuttings.find((c) => c.id === id)?.extraRows ?? 0, cols);
      const lifted = liftCuttings(cuttings, projectCuttings(cuttings, cols), flat, cols);
      const slots: Partial<Record<AnalysisId, Slot>> = {};
      for (const c of lifted) slots[c.id] = c.slot;
      onMove(slots, lifted.map((c) => c.id), item ? idOf(item.i) : undefined);
    },
    [arranging, cuttings, el, onMove, squares],
  );

  /* The ghost is positioned from react-grid-layout's OWN `calcGridItemPosition`
     against the measured width, so it lands on the same pixel the item did
     rather than on a second, drifting idea of where column 4 is. Absolute
     inside `.rp-sheet`, which is `position: relative`, and never a grid child:
     a real child would take part in compaction and push the sheet around. */
  useLayoutEffect(() => {
    if (!ghost || !el || stacked) {
      setGhostBox(null);
      return;
    }
    const width = el.clientWidth;
    const rect = slotRect(ghost, width, colsForWidth(width));
    setGhostBox(
      rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null,
    );
  }, [el, ghost, stacked]);

  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      setEl(node);
      containerRef?.(node);
    },
    [containerRef],
  );

  /* r113-6: the phone stack's cards glide when a sort or a trade of places moves
     them (FLIP on the offsetTop the cards had after the last order). Only when
     the ORDER changed, so a hold or a resize moves nothing; reduced motion is
     the instant swap, with no fade in its place. */
  const stackRef = useRef<HTMLDivElement | null>(null);
  const seen = useRef<{ order: string; tops: Map<string, number> } | null>(null);
  useLayoutEffect(() => {
    const root = stackRef.current;
    if (!stacked || !root) {
      seen.current = null;
      return;
    }
    const ids = shown.map((c) => c.id as string);
    const order = ids.join('|');
    const tops = new Map<string, number>();
    ids.forEach((id, i) => {
      const node = root.children[i] as HTMLElement | undefined;
      if (node) tops.set(id, node.offsetTop);
    });
    const before = seen.current;
    seen.current = { order, tops };
    if (!before || before.order === order || reducedMotion()) return;
    ids.forEach((id, i) => {
      const from = before.tops.get(id);
      const to = tops.get(id);
      const node = root.children[i];
      if (from == null || to == null || from === to || !node) return;
      animate(node, [{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], GLIDE, { fill: 'none' });
    });
  }, [shown, stacked]);

  return (
    <div
      ref={attach}
      className="rp-sheet"
      data-arranging={arranging}
      data-measured={stacked || width > 0}
      data-layout={stacked ? 'stack' : 'grid'}
      style={{ ['--rp-tuck' as keyof CSSProperties]: `${tuck.ms}ms ${tuck.easing}` } as CSSProperties}
    >
      {ghostBox && <div className="rp-ghost" style={ghostBox} aria-hidden />}
      {/* Not drawn until the sheet's own width is known (`useSheetWidth`). */}
      {stacked && (
        <div className="rp-stack" ref={stackRef}>
          {/* List order IS the narrow reading order (`projectCuttings`). */}
          {shown.map((c) =>
            c.holdPx !== undefined && !TEXT_IDS.has(c.id) ? (
              <HeldStackItem key={c.id} slotPx={slotHeightPx(c.slot.h)} holdPx={c.holdPx}>
                {c.body}
              </HeldStackItem>
            ) : (
            <div
              key={c.id}
              className="rp-grid-item rp-stack__item"
              data-grows={TEXT_IDS.has(c.id) || undefined}
              data-holds={c.holdPx !== undefined || undefined}
              style={
                TEXT_IDS.has(c.id)
                  ? { minHeight: slotHeightPx(c.slot.h) }
                  : { height: slotHeightPx(c.slot.h) + (c.holdPx ?? 0) }
              }
            >
              {c.body}
            </div>
            ),
          )}
        </div>
      )}
      {!stacked && width > 0 && (
      <Grid
        className="layout"
        width={width}
        layouts={layouts}
        breakpoints={SHEET_BREAKPOINTS}
        cols={SHEET_BREAKPOINT_COLS}
        rowHeight={SHEET_ROW_HEIGHT}
        margin={SHEET_MARGIN}
        containerPadding={[0, 0]}
        compactType="vertical"
        isDraggable={handles}
        isResizable={handles}
        draggableCancel={DRAG_CANCEL}
        onDragStop={handleChange}
        onResizeStop={handleChange}
      >
        {/* A stable DOM order: the list is the narrow reading order and
            changes under a held cutting, and moving the focused grip's node
            would drop keyboard focus mid-move. Position comes from the layout.
            The order goes by the square's name, not the cutting's: reordering the same
            names in the commit that changes the layout set the grid's two layout states
            answering each other without end (r115, the page hung). */}
        {[...cuttings]
          .sort((a, b) => placeOf(a.id) - placeOf(b.id))
          .map((c) => (
            <div key={squares.get(c.id)} data-square={squares.get(c.id)} className="rp-grid-item">
              <Fragment key={c.id}>{c.body}</Fragment>
            </div>
          ))}
      </Grid>
      )}
    </div>
  );
}

export default Sheet;
