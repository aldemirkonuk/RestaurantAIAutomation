import { InternalServerErrorException } from "@nestjs/common";
import { foldMenuName } from "./menus.service";

/**
 * The till's price beside the menu's (r112 menu-g3, decision D3 of
 * GAP-menu-gap-r112). Read-only: what the till RANG for a current line over
 * the last 14 days, against what the menu prints. Nothing is written and
 * nothing is called wrong: house prices move only through make-current.
 *
 * Per current line, over the house's closed, not-voided checks:
 * - a POS line pairs by pos_item_mappings.inventory_id = the line's
 *   inventory_item_id; an unmapped POS line pairs by folded name only when
 *   that name is unique on BOTH sides (one current line, one POS item);
 * - comps (price <= 0) and voids/refunds (qty <= 0) are left out;
 * - each ring is one sale at its unit price, in integer minor units of the
 *   house money (compared only where that has two minor digits, TRY or USD;
 *   see tillPrices);
 * - the modal price is reported only with >= 5 sales and >= 60% share, and
 *   only when it equals none of the line's glass, bottle or printed sizes.
 * The mode, not the mean: one discount moves a mean, and Toast sends the
 * price after discount (pos-adapters.ts).
 */

export const TILL_WINDOW_DAYS = 14;
export const TILL_PAGE_ROWS = 1000;
export const TILL_MAX_PAGES = 20;
export const TILL_MIN_SALES = 5;
export const TILL_MIN_SHARE = 0.6;
export const TILL_CACHE_MS = 10 * 60_000;

type Db = { from: (table: string) => any };

export interface TillPriceLine {
  menuItemId: string;
  name: string;
  /** The till's modal unit price, minor units. */
  tillMinor: number;
  /** The menu's printed price nearest to it, minor units. */
  menuMinor: number;
  /** Rings at the modal price, and all rings counted. */
  sales: number;
  of: number;
  /** The first counted ring's close time. */
  firstSale: string;
  pairedBy: "good" | "name";
  /**
   * How many till items (external ids) rang into this line, all rings counted.
   * Mappings pair by good and carry no serving, so a glass item and a bottle
   * item of one wine both land on one line: more than one means the mode is
   * one item's price, not the line's.
   */
  tillItems?: number;
}

export interface TillPrices {
  currency: string | null;
  /** Minor digits of the house money; null when it has none set. */
  exponent: number | null;
  since: string;
  checksRead: number;
  /** "read the latest N checks" when the read stopped at TILL_MAX_PAGES; else null. */
  said: string | null;
  /** Why nothing could be compared (no money set); null when it could. */
  reason: string | null;
  lines: TillPriceLine[];
}

/** Minor digits of an ISO 4217 currency, or null when it is not one. */
export function currencyExponent(currency: unknown): number | null {
  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency.trim())) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: currency.trim().toUpperCase() }).resolvedOptions().maximumFractionDigits ?? null;
  } catch {
    return null;
  }
}

export function toMinor(major: unknown, exponent: number): number | null {
  if (major === null || major === undefined || major === "") return null;
  const n = Number(major);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10 ** exponent);
}

export interface CheckRow {
  restaurant_id?: unknown;
  source?: unknown;
  closed_at?: unknown;
  items?: unknown;
}

export interface MenuLineIn {
  id: unknown;
  name: unknown;
  inventory_item_id?: unknown;
  by_glass_price?: unknown;
  bottle_price?: unknown;
  printed_sizes?: unknown;
}

/** external item id -> inventory id, by `${source}|${id}`; source '*' matches any feed. */
export type Mappings = Map<string, string>;

export function mappingKey(source: unknown, externalItemId: unknown): string {
  return `${String(source ?? "*")}|${String(externalItemId ?? "")}`;
}

function menuPrices(line: MenuLineIn, exponent: number): number[] {
  const out = [toMinor(line.by_glass_price, exponent), toMinor(line.bottle_price, exponent)];
  for (const s of Array.isArray(line.printed_sizes) ? line.printed_sizes : []) out.push(toMinor((s as { price?: unknown })?.price, exponent));
  return [...new Set(out.filter((p): p is number => p !== null && p > 0))];
}

/** The pure comparison. `house` filters every check again: a row of another house is never counted. */
export function compareTillPrices(input: {
  house: string;
  lines: MenuLineIn[];
  checks: CheckRow[];
  mappings: Mappings;
  exponent: number;
}): TillPriceLine[] {
  const { house, exponent, mappings } = input;
  const lines = input.lines.filter((l) => typeof l.id === "string" && typeof l.name === "string");

  const byGood = new Map<string, MenuLineIn[]>();
  const byName = new Map<string, MenuLineIn[]>();
  for (const l of lines) {
    if (typeof l.inventory_item_id === "string" && l.inventory_item_id) byGood.set(l.inventory_item_id, [...(byGood.get(l.inventory_item_id) ?? []), l]);
    const k = foldMenuName(l.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), l]);
  }

  type Ring = { minor: number; at: string; line: MenuLineIn; by: "good" | "name"; item: string };
  const unmapped: Array<{ name: string; item: string; minor: number; at: string }> = [];
  const rings: Ring[] = [];
  for (const check of input.checks) {
    if (check.restaurant_id !== house) continue;
    const at = typeof check.closed_at === "string" ? check.closed_at : null;
    if (!at) continue;
    for (const raw of Array.isArray(check.items) ? check.items : []) {
      const it = raw as { name?: unknown; externalItemId?: unknown; qty?: unknown; price?: unknown };
      const qty = Number(it.qty);
      const minor = toMinor(it.price, exponent);
      if (!Number.isFinite(qty) || qty <= 0 || minor === null || minor <= 0) continue;
      const ext = typeof it.externalItemId === "string" && it.externalItemId ? it.externalItemId : null;
      const good = ext ? (mappings.get(mappingKey(check.source, ext)) ?? mappings.get(mappingKey("*", ext)) ?? null) : null;
      if (good) {
        // A mapped POS line pairs only by its good, never by name as well.
        const on = byGood.get(good) ?? [];
        if (on.length === 1) rings.push({ minor, at, line: on[0], by: "good", item: ext as string });
        continue;
      }
      const name = foldMenuName(it.name);
      if (name) unmapped.push({ name, item: ext ?? `name:${name}`, minor, at });
    }
  }
  // menuDiff's rule: a name pairs only when it is unique on both sides.
  const itemsPerName = new Map<string, Set<string>>();
  for (const u of unmapped) itemsPerName.set(u.name, (itemsPerName.get(u.name) ?? new Set()).add(u.item));
  for (const u of unmapped) {
    const on = byName.get(u.name) ?? [];
    if (on.length === 1 && itemsPerName.get(u.name)?.size === 1) rings.push({ minor: u.minor, at: u.at, line: on[0], by: "name", item: u.item });
  }

  const perLine = new Map<string, Ring[]>();
  for (const r of rings) perLine.set(String(r.line.id), [...(perLine.get(String(r.line.id)) ?? []), r]);
  const out: TillPriceLine[] = [];
  for (const line of lines) {
    const got = perLine.get(String(line.id));
    if (!got || got.length === 0) continue;
    const counts = new Map<number, number>();
    for (const r of got) counts.set(r.minor, (counts.get(r.minor) ?? 0) + 1);
    let mode = 0;
    let modeCount = 0;
    for (const [p, c] of counts) if (c > modeCount) [mode, modeCount] = [p, c];
    if (modeCount < TILL_MIN_SALES || modeCount / got.length < TILL_MIN_SHARE) continue;
    const printed = menuPrices(line, exponent);
    if (printed.length === 0 || printed.includes(mode)) continue;
    const nearest = printed.reduce((a, b) => (Math.abs(b - mode) < Math.abs(a - mode) ? b : a));
    const firstSale = got.map((r) => r.at).sort()[0];
    out.push({ menuItemId: String(line.id), name: String(line.name), tillMinor: mode, menuMinor: nearest, sales: modeCount, of: got.length, firstSale, pairedBy: got[0].by, tillItems: new Set(got.map((r) => r.item)).size });
  }
  return out;
}

/**
 * The house's checks closed in the window, newest first, TILL_PAGE_ROWS a
 * page by .range(), at most TILL_MAX_PAGES pages; every page names the house.
 */
export async function readTillChecks(sb: Db, house: string, since: string): Promise<{ checks: CheckRow[]; capped: boolean }> {
  const checks: CheckRow[] = [];
  for (let page = 0; page < TILL_MAX_PAGES; page++) {
    const from = page * TILL_PAGE_ROWS;
    const { data, error } = await sb
      .from("pos_checks")
      .select("id, restaurant_id, source, closed_at, items")
      .eq("restaurant_id", house)
      .eq("voided", false)
      .gte("closed_at", since)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + TILL_PAGE_ROWS - 1);
    if (error) throw new InternalServerErrorException(`The till's checks could not be read just now. Try again (${error.message}).`);
    const rows = (data ?? []) as CheckRow[];
    checks.push(...rows);
    if (rows.length < TILL_PAGE_ROWS) return { checks, capped: false };
  }
  return { checks, capped: true };
}

export async function readMappings(sb: Db, house: string): Promise<Mappings> {
  const out: Mappings = new Map();
  for (let page = 0; page < TILL_MAX_PAGES; page++) {
    const from = page * TILL_PAGE_ROWS;
    const { data, error } = await sb
      .from("pos_item_mappings")
      .select("source, external_item_id, inventory_id, restaurant_id")
      .eq("restaurant_id", house)
      .order("id", { ascending: true })
      .range(from, from + TILL_PAGE_ROWS - 1);
    if (error) throw new InternalServerErrorException(`The till's item links could not be read just now. Try again (${error.message}).`);
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    for (const r of rows) {
      if (r.restaurant_id === house && typeof r.inventory_id === "string" && r.external_item_id) out.set(mappingKey(r.source, r.external_item_id), r.inventory_id);
    }
    if (rows.length < TILL_PAGE_ROWS) break;
  }
  return out;
}

/** What the till feeds said, kept apart from the menu so the menu is read fresh on every call. */
export interface TillReads {
  since: string;
  checks: CheckRow[];
  capped: boolean;
  mappings: Mappings;
}

export async function readTill(sb: Db, house: string, now: Date): Promise<TillReads> {
  const since = new Date(now.getTime() - TILL_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ checks, capped }, mappings] = await Promise.all([readTillChecks(sb, house, since), readMappings(sb, house)]);
  return { since, checks, capped, mappings };
}

/**
 * The comparison of one read of the till against the menu lines handed in.
 * `read` is the cacheable part (checks and item links); the lines are never
 * cached, so a price saved a moment ago is compared as it now is.
 *
 * Only a money with two minor digits is compared (founder-safe, r112 review):
 * the Square and Clover adapters divide every amount by 100 whatever the
 * currency (pos-adapters.ts), so a stored yen price is 100 times too small and
 * a till check that scaled it by yen's own exponent would print a false gap.
 * Those houses are told so instead of being shown a number.
 */
export async function tillPrices(
  sb: Db,
  input: { house: string; lines: MenuLineIn[]; currency: unknown },
  now: Date = new Date(),
  read: (sb: Db, house: string, now: Date) => Promise<TillReads> = readTill,
): Promise<TillPrices> {
  const since = new Date(now.getTime() - TILL_WINDOW_DAYS * 86_400_000).toISOString();
  const currency = typeof input.currency === "string" && input.currency.trim() ? input.currency.trim().toUpperCase() : null;
  const exponent = currencyExponent(currency);
  if (exponent === null) {
    return { currency, exponent: null, since, checksRead: 0, said: null, reason: "The house has no money set, so the till's prices cannot be read as its money.", lines: [] };
  }
  if (exponent !== 2) {
    return {
      currency,
      exponent,
      since,
      checksRead: 0,
      said: null,
      reason: `The till's prices cannot be compared in ${currency} yet: the till feeds send amounts in hundredths, and ${currency} has ${exponent === 0 ? "no" : exponent} minor digit${exponent === 1 ? "" : "s"}.`,
      lines: [],
    };
  }
  const { checks, capped, mappings, since: readSince } = await read(sb, input.house, now);
  return {
    currency,
    exponent,
    since: readSince,
    checksRead: checks.length,
    said: capped ? `read the latest ${checks.length} checks` : null,
    reason: null,
    lines: compareTillPrices({ house: input.house, lines: input.lines, checks, mappings, exponent }),
  };
}
