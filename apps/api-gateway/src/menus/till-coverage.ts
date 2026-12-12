import { foldMenuName, isKitchenItem } from "./menus.service";
import { mappingKey, readMappings, readTillChecks, type CheckRow, type Mappings, type MenuLineIn, type TillReads } from "./till-price-check";

/**
 * What the till says about the current menu (r113 menu-g1, decision D1 of
 * GAP-menu-gap-r113). Read-only, an owner's or a manager's. Over the last 28
 * days of the house's closed, not-voided checks:
 *
 * - `tillOnly`: names the till rang >= 5 times that pair with no current line,
 *   by its good or by its name. Said as "no current line has that name or its
 *   good", never "missing from the menu": a till name is often an
 *   abbreviation ("BAROLO GL"), so this is an audit list, not a correction.
 * - `notCompared`: a name that is ambiguous against a current line (two till
 *   items under one name that a line has, or two current lines under one
 *   folded name). A name no line has is `tillOnly` however many till items
 *   carry it. It is never called missing.
 * - `notRung`: current lines that paired with no ring. Judged per kind
 *   (kitchen or drink, the menu's own rule, isKitchenItem) only when the till
 *   rang at least one paired line of that kind: a till that rings only drinks
 *   does not make every dish "not rung". Never for a line on the menu fewer
 *   than 14 days (the later of the line's created_at and the menu's
 *   made_current_at; an unknown age is not judged, and the fold says when no
 *   line could be judged). The service falls back to the menu row's created_at
 *   when made_current_at is NULL: only menus from before ADR 0193 have none. Never when the read
 *   stopped at the page cap: an older ring could be the one that was missed.
 *
 * The pairing is till-price-check's: a till line pairs by
 * pos_item_mappings.inventory_id = the line's inventory_item_id, otherwise by
 * folded name only when the name is unique on both sides. A ring is one till
 * line with qty > 0 and price > 0 (comps, voids and refunds are left out;
 * voided checks are never read). Every check is filtered by the house again.
 */

export const COVER_WINDOW_DAYS = 28;
export const COVER_MIN_RINGS = 5;
export const COVER_NEW_LINE_DAYS = 14;
export const COVER_LIST_MAX = 10;

export type CoverKind = "kitchen" | "drink";

export interface CoverLineIn extends MenuLineIn {
  created_at?: unknown;
  kitchen_line?: unknown;
  category?: unknown;
  raw_extracted_text?: unknown;
}

export interface TillName {
  name: string;
  rings: number;
}

export interface TillCoverage {
  since: string;
  checksRead: number;
  /** "read the latest N checks" when the read stopped at the page cap; else null. */
  said: string | null;
  tillOnly: TillName[];
  /** How many more till-only names there are past the first COVER_LIST_MAX. */
  tillOnlyMore: number;
  notCompared: TillName[];
  notComparedMore: number;
  /** null when no line can be judged not rung (capped read); see notRungWhy. */
  notRung: Array<{ menuItemId: string; name: string; kind: CoverKind }> | null;
  /** Kinds on the menu that were judged (the till rang a paired line of them). */
  judgedKinds: CoverKind[];
  /** Kinds on the menu that were NOT judged: the till rang none of them. */
  unjudgedKinds: CoverKind[];
  notRungWhy: string | null;
  /** Lines of a judged kind that have been on the menu long enough to be called not rung. 0 means "not rung" is empty for want of lines to judge, not because every line rang. */
  judgedLines: number;
  /** Lines of a judged kind whose start is not known, so they are not judged. */
  unknownAge: number;
}

function kindOf(line: CoverLineIn): CoverKind {
  return isKitchenItem(line as never) ? "kitchen" : "drink";
}

function moment(v: unknown): number | null {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function topOf(map: Map<string, TillName>): { list: TillName[]; more: number } {
  const all = [...map.values()].sort((a, b) => b.rings - a.rings || a.name.localeCompare(b.name));
  return { list: all.slice(0, COVER_LIST_MAX), more: Math.max(0, all.length - COVER_LIST_MAX) };
}

/** The pure audit. `house` filters every check again: a row of another house is never counted. */
export function tillCoverage(input: {
  house: string;
  lines: CoverLineIn[];
  checks: CheckRow[];
  mappings: Mappings;
  capped: boolean;
  since: string;
  now: Date;
  madeCurrentAt: string | null;
}): TillCoverage {
  const { house, mappings } = input;
  const lines = input.lines.filter((l) => typeof l.id === "string" && typeof l.name === "string");
  const byGood = new Map<string, CoverLineIn[]>();
  const byName = new Map<string, CoverLineIn[]>();
  for (const l of lines) {
    if (typeof l.inventory_item_id === "string" && l.inventory_item_id) byGood.set(l.inventory_item_id, [...(byGood.get(l.inventory_item_id) ?? []), l]);
    const k = foldMenuName(l.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), l]);
  }

  const rung = new Set<string>();
  // A line any ring reached, even ambiguously: it is never called not rung.
  const touched = new Set<string>();
  const rungKinds = new Set<CoverKind>();
  const ring = (l: CoverLineIn) => {
    rung.add(String(l.id));
    touched.add(String(l.id));
    rungKinds.add(kindOf(l));
  };

  type Left = { rings: number; items: Set<string>; shown: Map<string, number> };
  const left = new Map<string, Left>();
  let checksRead = 0;
  for (const check of input.checks) {
    if (check.restaurant_id !== house) continue;
    checksRead++;
    for (const raw of Array.isArray(check.items) ? check.items : []) {
      const it = raw as { name?: unknown; externalItemId?: unknown; qty?: unknown; price?: unknown };
      const qty = Number(it.qty);
      const price = it.price === null || it.price === undefined || it.price === "" ? NaN : Number(it.price);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) continue;
      const ext = typeof it.externalItemId === "string" && it.externalItemId ? it.externalItemId : null;
      const good = ext ? (mappings.get(mappingKey(check.source, ext)) ?? mappings.get(mappingKey("*", ext)) ?? null) : null;
      const on = good ? (byGood.get(good) ?? []) : [];
      if (on.length === 1) {
        ring(on[0]);
        continue;
      }
      if (on.length > 1) {
        for (const l of on) touched.add(String(l.id));
        continue;
      }
      // No current line has its good: its name decides.
      const name = foldMenuName(it.name);
      if (!name) continue;
      const g = left.get(name) ?? { rings: 0, items: new Set<string>(), shown: new Map<string, number>() };
      g.rings++;
      g.items.add(ext ?? `name:${name}`);
      const shown = String(it.name).trim();
      g.shown.set(shown, (g.shown.get(shown) ?? 0) + 1);
      left.set(name, g);
    }
  }

  const tillOnly = new Map<string, TillName>();
  const notCompared = new Map<string, TillName>();
  for (const [name, g] of left) {
    const on = byName.get(name) ?? [];
    const shown = [...g.shown.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    if (on.length === 1 && g.items.size === 1) {
      ring(on[0]);
      continue;
    }
    for (const l of on) touched.add(String(l.id));
    if (g.rings < COVER_MIN_RINGS) continue;
    // Ambiguity on the till side cannot pair a line that does not exist: no line, so tillOnly.
    if (on.length > 1 || (on.length === 1 && g.items.size > 1)) notCompared.set(name, { name: shown, rings: g.rings });
    else tillOnly.set(name, { name: shown, rings: g.rings });
  }

  const kindsOnMenu = new Set(lines.map(kindOf));
  const judgedKinds = (["drink", "kitchen"] as const).filter((k) => kindsOnMenu.has(k) && rungKinds.has(k));
  const unjudgedKinds = (["drink", "kitchen"] as const).filter((k) => kindsOnMenu.has(k) && !rungKinds.has(k));

  let notRung: TillCoverage["notRung"] = null;
  let notRungWhy: string | null = null;
  let judgedLines = 0;
  let unknownAge = 0;
  if (input.capped) {
    notRungWhy = `The read stopped at the latest ${checksRead} checks, so a line that rang before them could be missed: no line is called not rung.`;
  } else {
    const menuFrom = moment(input.madeCurrentAt);
    const floor = input.now.getTime() - COVER_NEW_LINE_DAYS * 86_400_000;
    notRung = [];
    for (const l of lines) {
      const kind = kindOf(l);
      if (!rungKinds.has(kind)) continue;
      const lineFrom = moment(l.created_at);
      // An unknown age is not judged: a line that might be new is never called not rung.
      if (lineFrom === null || menuFrom === null) {
        unknownAge++;
        continue;
      }
      if (Math.max(lineFrom, menuFrom) > floor) continue;
      judgedLines++;
      if (touched.has(String(l.id))) continue;
      notRung.push({ menuItemId: String(l.id), name: String(l.name), kind });
    }
    notRung.sort((a, b) => a.name.localeCompare(b.name));
  }

  const a = topOf(tillOnly);
  const b = topOf(notCompared);
  return {
    since: input.since,
    checksRead,
    said: input.capped ? `read the latest ${checksRead} checks` : null,
    tillOnly: a.list,
    tillOnlyMore: a.more,
    notCompared: b.list,
    notComparedMore: b.more,
    notRung,
    judgedKinds: [...judgedKinds],
    unjudgedKinds: [...unjudgedKinds],
    notRungWhy,
    judgedLines,
    unknownAge,
  };
}

/** The till's checks and item links over the coverage window, on the same pages and cap as the till price. */
export async function readTillCoverage(sb: { from: (table: string) => any }, house: string, now: Date): Promise<TillReads> {
  const since = new Date(now.getTime() - COVER_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ checks, capped }, mappings] = await Promise.all([readTillChecks(sb, house, since), readMappings(sb, house)]);
  return { since, checks, capped, mappings };
}
