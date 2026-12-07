/**
 * The heat map's cell size in full screen (r113 g2). On the card the cells are a fixed 17 by 15; laid
 * flat they fill the slot instead, so a 365-day map is not a thumbnail in a 800 px box.
 *
 * Pure: it takes the slot's measured box and the grid's counts and says how big a cell is. The card
 * never calls it, so the card is unchanged. All numbers are CSS pixels.
 */

/** The smallest a cell gets; below it the map keeps this size and scrolls sideways. */
export const CELL_MIN = 15;
/** The largest a cell gets, so five columns are tiles, not slabs. */
export const CELL_MAX = 96;
/** Taller than this many widths reads as a bar, not a day. */
export const CELL_TALL = 2;
/** Border spacing between cells (`.rp-heat`), counted twice in a pitch. */
export const GAP = 2;
/** The row labels' column. */
export const ROW_HEAD = 51;
/** The column labels' row. */
export const COL_HEAD = 18;
/** The caption above the grid (it wraps to two lines at 12px). */
export const CAPTION = 36;
/** The room the colour key takes below the grid. */
export const KEY = 28;

const clamp = (lo: number, v: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface HeatFit {
  /** A cell's width and height. */
  w: number;
  h: number;
  /** Every how-many-th column label is drawn; the others stay in the page for a screen reader. */
  every: number;
  /** The whole grid's width, so a fixed table layout needs no measuring of its labels. */
  tableWidth: number;
}

/** A label like "Aug 3" at 12px mono, with its padding: the room a drawn column label wants. */
export const LABEL_PX = 44;

export function heatFit(box: { width: number; height: number; cols: number; rows: number }): HeatFit {
  const cols = Math.max(1, box.cols);
  const rows = Math.max(1, box.rows);
  const w = clamp(CELL_MIN, (box.width - ROW_HEAD) / cols - GAP, CELL_MAX);
  const room = (box.height - COL_HEAD - CAPTION - KEY) / rows - GAP;
  const h = clamp(CELL_MIN, Math.min(room, CELL_TALL * w), CELL_MAX);
  const pitch = w + GAP;
  return {
    w: Math.floor(w),
    h: Math.floor(h),
    every: Math.max(1, Math.ceil(LABEL_PX / pitch)),
    tableWidth: Math.floor(ROW_HEAD + cols * pitch + GAP),
  };
}
