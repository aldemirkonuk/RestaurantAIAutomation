import { foldMenuName } from "./menus.service";

/**
 * What a new menu changes against the one it replaces, line by line (r111
 * menu-g2). Pure: the plan reads both menus (keyset-paged, the JWT house, no
 * discarded line) and hands them here. Nothing is written and nothing here
 * decides the plan: the result is said, never fingerprinted (a cosmetic list
 * must not refuse a make-current).
 *
 * The rules, each one a way the sentence could lie:
 * - A pair key is the folded name, the folded section and the kind, plus the
 *   folded producer and the vintage for a drink. Two "Mercimek çorbası" in two
 *   sections are two dishes.
 * - A key found twice on either menu is "not compared (on the menu twice)" and
 *   never paired: pairing the first with the first would invent a price move.
 * - Prices compare per kind (bottle, glass) in integer minor units, so 180.1
 *   and 180.10 are the same price and float noise is never a change.
 * - A blank becoming a price is "now priced", a price becoming blank is "no
 *   longer priced": neither is a move, and neither is said with an arrow.
 * - A line printed in another money than the house's is not compared (no line
 *   stores a money today, so this holds only once one does).
 * - Sizes are not compared.
 */

export type DiffKind = "kitchen" | "drink";

export interface DiffLine {
  name: string;
  category?: string | null;
  kind: DiffKind;
  producer?: string | null;
  vintage?: string | number | null;
  bottle_price?: number | string | null;
  by_glass_price?: number | string | null;
  /** The money the line is printed in, when a line says one. */
  price_currency?: string | null;
}

export interface DiffChange {
  name: string;
  section: string | null;
  priceKind: "bottle" | "glass";
  /** Integer minor units (cents, kuruş); null = blank. */
  wasMinor: number | null;
  nowMinor: number | null;
  /** `moved` is the only change of price; the other two are said in words. */
  how: "moved" | "now_priced" | "no_longer_priced";
}

export interface DiffEntry {
  name: string;
  section: string | null;
}

export interface MenuDiff {
  changed: DiffChange[];
  added: DiffEntry[];
  gone: DiffEntry[];
  notCompared: Array<DiffEntry & { why: "twice" | "other_money" }>;
}

/** A money value as integer minor units, or null when blank or unreadable. */
export function toMinor(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

export function diffKey(line: DiffLine): string {
  const base = `${foldMenuName(line.name)}|${foldMenuName(line.category)}|${line.kind}`;
  if (line.kind !== "drink") return base;
  return `${base}|${foldMenuName(line.producer)}|${line.vintage === null || line.vintage === undefined ? "" : String(line.vintage).trim()}`;
}

function sectionOf(line: DiffLine): string | null {
  return typeof line.category === "string" && line.category.trim() ? line.category.trim() : null;
}

function group(lines: DiffLine[]): Map<string, DiffLine[]> {
  const out = new Map<string, DiffLine[]>();
  for (const line of lines) {
    const k = diffKey(line);
    const list = out.get(k);
    if (list) list.push(line);
    else out.set(k, [line]);
  }
  return out;
}

function otherMoney(line: DiffLine, houseCurrency: string | null): boolean {
  const c = typeof line.price_currency === "string" ? line.price_currency.trim().toUpperCase() : "";
  if (!c) return false;
  return !houseCurrency || c !== houseCurrency.trim().toUpperCase();
}

export function menuDiff(previous: DiffLine[], next: DiffLine[], houseCurrency: string | null = null): MenuDiff {
  const before = group(previous);
  const after = group(next);
  const out: MenuDiff = { changed: [], added: [], gone: [], notCompared: [] };
  const said = new Set<string>();
  const entry = (line: DiffLine): DiffEntry => ({ name: line.name, section: sectionOf(line) });

  // In the new menu's order, then whatever is only on the old one.
  for (const line of [...next, ...previous]) {
    const key = diffKey(line);
    if (said.has(key)) continue;
    said.add(key);
    const was = before.get(key) ?? [];
    const now = after.get(key) ?? [];
    if (was.length > 1 || now.length > 1) {
      out.notCompared.push({ ...entry(line), why: "twice" });
      continue;
    }
    if (was.length === 0) {
      out.added.push(entry(now[0]));
      continue;
    }
    if (now.length === 0) {
      out.gone.push(entry(was[0]));
      continue;
    }
    if (otherMoney(was[0], houseCurrency) || otherMoney(now[0], houseCurrency)) {
      out.notCompared.push({ ...entry(now[0]), why: "other_money" });
      continue;
    }
    for (const [priceKind, field] of [
      ["bottle", "bottle_price"],
      ["glass", "by_glass_price"],
    ] as const) {
      const w = toMinor(was[0][field]);
      const n = toMinor(now[0][field]);
      if (w === n) continue;
      const how = w === null ? "now_priced" : n === null ? "no_longer_priced" : "moved";
      out.changed.push({ ...entry(now[0]), priceKind, wasMinor: w, nowMinor: n, how });
    }
  }
  return out;
}

/**
 * The keys of the lines `menuDiff(previous, next).added` lists: once on the new
 * menu and not at all on the old one (a name printed twice is "not compared",
 * never new). A renamed line has a new key, so it reads as added, as in the diff.
 */
export function addedKeys(previous: DiffLine[], next: DiffLine[]): Set<string> {
  const before = group(previous);
  const out = new Set<string>();
  for (const [key, now] of group(next)) {
    if (now.length === 1 && !before.has(key)) out.add(key);
  }
  return out;
}
