import type { MenuReadWarning, WineExtractItem } from "./wine-extract-item.interface";

/**
 * "Read the missed pages again" (r114 menu, DD-r113-26, absorbs DD-r113-31).
 * A draft whose read left page ranges unread (a cut-off reply, a failed chunk,
 * a reply that was not a list) reads ONLY those ranges again from its kept
 * file, into the same draft. Pure parts here; the run is MenusService's.
 *
 * Invariants:
 * - a re-read never removes a line that was there before it, read or reviewed;
 * - it never touches `read_state` (a 'reading' version is swept, and a failed
 *   read drops every line of its version);
 * - only the warned ranges are sent to the reader, never the whole file;
 * - a line equal to one the draft already has is not added twice.
 */

/** Kinds that mean "these pages were not read"; page_cap is the OD-55 spend bound, not a miss. */
export const REREAD_KINDS: ReadonlySet<MenuReadWarning["kind"]> = new Set(["truncated", "chunk_failed", "unreadable_reply"]);

/** The most pages one re-read sends (the reader's own cap, OD-55). */
export const REREAD_MAX_PAGES = 120;

/** A re-read nobody has heard from for this long is taken to have stopped. */
export const REREAD_STALE_MS = 30 * 60 * 1000;

export type PageRange = { first: number; last: number };

function wholePage(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1;
}

/**
 * The ranges a re-read would read, merged and in page order, and how many
 * missed-page warnings name no range (those cannot be re-read by page).
 */
export function rereadRanges(warnings: unknown): { ranges: PageRange[]; unranged: number } {
  const list = Array.isArray(warnings) ? (warnings as Array<Partial<MenuReadWarning> | null>) : [];
  const raw: PageRange[] = [];
  let unranged = 0;
  for (const w of list) {
    if (!w || !REREAD_KINDS.has(w.kind as MenuReadWarning["kind"])) continue;
    const p = w.pages;
    if (p && wholePage(p.first) && wholePage(p.last) && p.first <= p.last) raw.push({ first: p.first, last: p.last });
    else unranged++;
  }
  raw.sort((a, b) => a.first - b.first || a.last - b.last);
  const ranges: PageRange[] = [];
  for (const r of raw) {
    const last = ranges[ranges.length - 1];
    if (last && r.first <= last.last + 1) last.last = Math.max(last.last, r.last);
    else ranges.push({ ...r });
  }
  return { ranges, unranged };
}

export function pagesIn(ranges: PageRange[]): number {
  return ranges.reduce((n, r) => n + (r.last - r.first + 1), 0);
}

const inside = (p: PageRange, ranges: PageRange[]) => ranges.some((r) => p.first >= r.first && p.last <= r.last);

/**
 * The draft's warnings after a re-read of `read`: a missed-page warning inside
 * a range read again goes, every other warning stays, and what the re-read
 * itself missed (already in whole-file pages) is added.
 */
export function warningsAfter(before: unknown, read: PageRange[], fresh: MenuReadWarning[]): MenuReadWarning[] {
  const kept = (Array.isArray(before) ? (before as MenuReadWarning[]) : []).filter(
    (w) => !(w && REREAD_KINDS.has(w.kind) && w.pages && inside(w.pages, read)),
  );
  return [...kept, ...fresh];
}

/** Moves a sub-file's pages onto the whole file's: page 1 of a copy of pages 7-9 is page 7. */
export function onWholeFile(items: WineExtractItem[], warnings: MenuReadWarning[], range: PageRange): { items: WineExtractItem[]; warnings: MenuReadWarning[] } {
  const off = range.first - 1;
  return {
    items: items.map((it) => {
      const { printed_page: p, ...rest } = it as WineExtractItem & { printed_page?: unknown };
      if (!wholePage(p)) return it;
      // A page past the copy is a guess the review must not jump to (placeOnPage's rule).
      return p + off <= range.last ? ({ ...rest, printed_page: p + off } as WineExtractItem) : (rest as WineExtractItem);
    }),
    // A miss inside the copy with no narrower range is still inside this range.
    warnings: warnings.map((w) =>
      w.pages ? { ...w, pages: { first: w.pages.first + off, last: w.pages.last + off } } : REREAD_KINDS.has(w.kind) ? { ...w, pages: { ...range } } : w,
    ),
  };
}

/** foldMenuName's rule (menus.service.ts), kept here so this file imports no service. */
function fold(v: unknown): string {
  return String(v ?? "")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function priceKey(v: unknown): string {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n.toFixed(2) : "";
}

/** One line's identity for "already on the draft": folded name, producer, vintage, bottle, glass. */
export function sameLineKey(line: Record<string, unknown>): string {
  return [fold(line.name), fold(line.producer), String(line.vintage ?? "").trim(), priceKey(line.bottle_price), priceKey(line.by_glass_price)].join("|");
}

/** Folded name and printed page: the same printed line on the same page, whatever its price or producer now reads. */
function pageKey(line: Record<string, unknown>): string | null {
  const p = line.printed_page;
  const name = fold(line.name);
  return wholePage(p) && name !== "" ? `${name}|${p}` : null;
}

/**
 * The re-read's lines that the draft does not already have, each once.
 *
 * `earlier` is the first read of the file (its stored extraction, never hand
 * edited) and the page ranges now read again. A truncated range keeps the lines
 * salvaged before the cut, so the re-read returns them again; a line the owner
 * corrected in review, or one the second pass reads differently (a producer now
 * filled in), no longer matches on price and producer. For a re-read line whose
 * page is inside a re-read range, a line of the same folded name on that page,
 * in the first read or on the draft, is the same line. A vintage printed on
 * both sides and different keeps them apart (two vintages of one wine).
 */
export function newLinesOnly(
  read: WineExtractItem[],
  kept: Array<Record<string, unknown>>,
  earlier?: { lines: Array<Record<string, unknown>>; ranges: PageRange[] },
): { add: WineExtractItem[]; same: number } {
  const seen = new Set(kept.map(sameLineKey));
  const onPage = new Map<string, string[]>();
  if (earlier) {
    for (const l of [...earlier.lines, ...kept]) {
      const k = pageKey(l);
      if (!k || !earlier.ranges.some((r) => (l.printed_page as number) >= r.first && (l.printed_page as number) <= r.last)) continue;
      const v = String(l.vintage ?? "").trim();
      onPage.set(k, [...(onPage.get(k) ?? []), v]);
    }
  }
  const add: WineExtractItem[] = [];
  let same = 0;
  for (const it of read) {
    const rec = it as unknown as Record<string, unknown>;
    const key = sameLineKey(rec);
    const pk = pageKey(rec);
    const vintage = String(rec.vintage ?? "").trim();
    const onEarlierPage = pk !== null && (onPage.get(pk) ?? []).some((v) => v === "" || vintage === "" || v === vintage);
    if (seen.has(key) || onEarlierPage) {
      same++;
      continue;
    }
    seen.add(key);
    add.push(it);
  }
  return { add, same };
}

/** What the page is told about re-reading this draft. */
export interface RereadStatus {
  menuId: string;
  /** reading: one is running. done / failed: how the last one ended. none: never re-read. */
  state: "reading" | "done" | "failed" | "none";
  /** Ranges a re-read would read now (the draft's missed pages). */
  missed: PageRange[];
  /** Missed-page warnings that name no range, so cannot be re-read by page. */
  unranged: number;
  outcome: { at: string | null; pages: PageRange[]; added: number; same: number; failure: string | null } | null;
}
