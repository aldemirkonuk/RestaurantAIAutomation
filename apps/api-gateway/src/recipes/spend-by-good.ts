/**
 * Where the drinks money goes (r114 drinks g1): the house's goods ranked by
 * what they cost the house through the drinks that poured them over the last
 * 30 house days. Pure: the service reads, this adds.
 *
 * INVARIANT: the sum of the priced rows' spend equals the sum, over the
 * included drinks, of serves x the sum of that drink's priced lines' exact
 * cost a serve (to six places), where serves = max(0, net sold) + given.
 *
 * - A row is a stocked good (inventory_id) or a made component (one row,
 *   kind 'made'; its goods are named with no money split, so there is one
 *   cost source, DD-r106-28). A line naming neither is its own 'line' row.
 * - An untracked line is left out and counted.
 * - A drink whose net sold is 0 or less and which gave none adds nothing.
 *   A negative net (more refunds than sales in the window) adds no serve,
 *   never takes money back off a good: the session's call.
 * - A drink with an unreadable till line in the window is left out whole, and
 *   its serves are counted as such; so is a drink sold with no recipe.
 * - A line with no price never adds 0: its good gets a 'Not priced' row with
 *   the serves that poured it and no money, and the total and every share are of
 *   PRICED lines only: leftOut.unpriced says how many lines and serves that is.
 * - Given serves pour real goods, so they are in the spend, and also shown
 *   as their own figure ('of which given').
 */

export const SPEND_DAYS = 30;
export const SPEND_SOURCE =
  "Each drink's serves from the till (closed checks, voided left out, comped as given) times what each of its lines costs a serve at today's prices. Shares are rounded.";
export const SPEND_UNREAD = "Where the drinks money goes could not be read just now. Try again in a moment.";
export const NO_TILL_BUTTON_ANY =
  "No till button names any drink, so the till cannot say what the drinks poured. The till's own lines by name are under What the rest of this house's books say.";

export type SpendLineStatus = "untracked" | "priced" | "unpriced";

export interface SpendLine {
  inventoryId: string | null;
  componentId: string | null;
  /** The good's or component's name, else the line's label. */
  name: string;
  status: SpendLineStatus;
  /** Cost a serve, six places; null unless priced. */
  exact: number | null;
}

export interface SpendDrink {
  id: string;
  name: string;
  /** Null when the drink has no current recipe. */
  lines: SpendLine[] | null;
}

export interface DrinkSales {
  sold: number;
  given: number;
  unread: number;
}

export interface SpendRowDrink {
  cocktailId: string;
  name: string;
  serves: number;
  given: number;
  spendExact: number | null;
}

export interface SpendRow {
  key: string;
  kind: "good" | "made" | "line";
  priced: boolean;
  inventoryId: string | null;
  componentId: string | null;
  name: string;
  /** Null for a 'Not priced' row: never 0. */
  spendExact: number | null;
  givenExact: number | null;
  /** Serves of the drinks that poured it (a drink pouring it twice counts once). */
  serves: number;
  givenServes: number;
  drinks: SpendRowDrink[];
  /** A made component's goods, by name, with no money split. */
  goods?: string[];
}

export interface SpendTotals {
  rows: SpendRow[];
  totalExact: number;
  givenExact: number;
  counted: { drinks: number; serves: number };
  leftOut: {
    unread: { drinks: number; serves: number; lines: number };
    noRecipe: { drinks: number; serves: number };
    untrackedLines: number;
    /** Lines of counted drinks with no price: their goods add no money to the total, so the total is of priced lines only. */
    unpriced: { lines: number; serves: number };
  };
}

/** Comped serves in the window: a net below zero (a comped line refunded after close) takes none off a good. */
export const givenOf = (s: DrinkSales): number => Math.max(0, s.given);

/** Serves a drink poured in the window: a net below zero, sold or given, adds none. */
export const servesOf = (s: DrinkSales): number => Math.max(0, s.sold) + givenOf(s);

const keyOf = (l: SpendLine): { key: string; kind: SpendRow["kind"] } =>
  l.componentId
    ? { key: `made:${l.componentId}`, kind: "made" }
    : l.inventoryId
      ? { key: `good:${l.inventoryId}`, kind: "good" }
      : { key: `line:${l.name.trim().toLowerCase()}`, kind: "line" };

export function spendByGood(drinks: SpendDrink[], sales: Map<string, DrinkSales>, madeGoods: Map<string, string[]> = new Map()): SpendTotals {
  const rows = new Map<string, SpendRow>();
  const out: SpendTotals = {
    rows: [],
    totalExact: 0,
    givenExact: 0,
    counted: { drinks: 0, serves: 0 },
    leftOut: { unread: { drinks: 0, serves: 0, lines: 0 }, noRecipe: { drinks: 0, serves: 0 }, untrackedLines: 0, unpriced: { lines: 0, serves: 0 } },
  };
  for (const d of drinks) {
    const s = sales.get(d.id);
    if (!s) continue;
    const serves = servesOf(s);
    if (s.unread > 0) {
      out.leftOut.unread.drinks += 1;
      out.leftOut.unread.serves += serves;
      out.leftOut.unread.lines += s.unread;
      continue;
    }
    if (serves <= 0) continue;
    if (!d.lines) {
      out.leftOut.noRecipe.drinks += 1;
      out.leftOut.noRecipe.serves += serves;
      continue;
    }
    out.counted.drinks += 1;
    out.counted.serves += serves;
    const touched = new Set<string>();
    let unpricedHere = 0;
    for (const l of d.lines) {
      if (l.status === "untracked") {
        out.leftOut.untrackedLines += 1;
        continue;
      }
      const { key: base, kind } = keyOf(l);
      const priced = l.status === "priced" && l.exact !== null && Number.isFinite(l.exact);
      const key = priced ? base : `${base}|unpriced`;
      if (!priced) unpricedHere += 1;
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          kind,
          priced,
          inventoryId: l.inventoryId,
          componentId: l.componentId,
          name: l.name,
          spendExact: priced ? 0 : null,
          givenExact: priced ? 0 : null,
          serves: 0,
          givenServes: 0,
          drinks: [],
        };
        if (kind === "made" && l.componentId) row.goods = madeGoods.get(l.componentId) ?? [];
        rows.set(key, row);
      }
      let mine = row.drinks.find((x) => x.cocktailId === d.id);
      if (!touched.has(key)) {
        touched.add(key);
        row.serves += serves;
        row.givenServes += givenOf(s);
        mine = { cocktailId: d.id, name: d.name, serves, given: givenOf(s), spendExact: priced ? 0 : null };
        row.drinks.push(mine);
      }
      if (priced) {
        const spend = serves * (l.exact as number);
        const given = givenOf(s) * (l.exact as number);
        row.spendExact = (row.spendExact as number) + spend;
        row.givenExact = (row.givenExact as number) + given;
        mine!.spendExact = (mine!.spendExact as number) + spend;
        out.totalExact += spend;
        out.givenExact += given;
      }
    }
    // An unknown cost is never 0 in the total: the drink's serves are named once, whatever its count of unpriced lines.
    if (unpricedHere > 0) {
      out.leftOut.unpriced.lines += unpricedHere;
      out.leftOut.unpriced.serves += serves;
    }
  }
  const byName = (a: SpendRow, b: SpendRow) => a.name.localeCompare(b.name);
  const priced = [...rows.values()].filter((r) => r.priced);
  const unpriced = [...rows.values()].filter((r) => !r.priced);
  priced.sort((a, b) => (b.spendExact as number) - (a.spendExact as number) || byName(a, b));
  unpriced.sort((a, b) => b.serves - a.serves || byName(a, b));
  for (const r of [...priced, ...unpriced]) r.drinks.sort((a, b) => (b.spendExact ?? -1) - (a.spendExact ?? -1) || b.serves - a.serves || a.name.localeCompare(b.name));
  out.rows = [...priced, ...unpriced];
  return out;
}

/** A row's share of the priced spend, as a whole percent; null for a 'Not priced' row or no spend. */
export function shareOf(row: SpendRow, totalExact: number): number | null {
  if (!row.priced || row.spendExact === null || !(totalExact > 0)) return null;
  return Math.round((row.spendExact / totalExact) * 100);
}
