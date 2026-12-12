/**
 * The menu-class card (DD-r114-52, DD-r115-37): each drink the till sells,
 * classed Star, Plowhorse, Puzzle or Dog by the Kasavana-Smith rule on the
 * house's own 30 days. Owners and managers only; staff get no card.
 *
 *   population N  live drinks (not deleted) with at least one till button
 *                 (pos_item_mappings.cocktail_id), whether or not they sold
 *   sold          the 30-house-day net from `readSalesByDay`, the SAME read and
 *                 the same days as the drink's own 'Sold (30 days)' card, so the
 *                 two can never give a drink two counts. Voids are netted there,
 *                 in SQL (voided checks left out, a negative line netted on its
 *                 own day). Comped serves are not sales and do not count.
 *   popular       sold / S >= 0.70 x 1/N   (S = the population's sold)
 *   margin        price before tax less the complete cost a serve; the price
 *                 before tax is DrinkCards' own rule (`priceForShare`, ported)
 *   margin line   the sales-weighted margin of the drinks whose margin is known
 *   class         popular & margin >= line Star; popular & below Plowhorse;
 *                 not popular & >= line Puzzle; not popular & below Dog
 *
 * Every unknown is a refusal, never a class: a drink with no complete cost or no
 * price counts in N and S but reads 'Not classed' with the reason; a drink whose
 * voids outran its sales reads 'Not classed' and adds nothing to S; fewer than 5
 * drinks, no sales, a failed read or a tax-inclusive list with no rate refuse
 * the whole card in words.
 */

export const MENU_CLASS_DAYS = 30;
export const MENU_CLASS_MIN_DRINKS = 5;
/** The popularity line is 70% of an equal share (Kasavana and Smith, 1982). */
export const POPULAR_SHARE = 0.7;
export const MENU_CLASS_UNREAD = "Your drinks' classes could not be read just now. Try again in a moment.";
export const MENU_CLASS_SOURCE =
  "From the till's last 30 days, closed checks only, voids netted and comped serves left out (the same count as each drink's Sold card), and each drink's cost a serve at today's prices.";

export type MenuClass = "star" | "plowhorse" | "puzzle" | "dog";

/** Whether the house's list prices hold tax: the gateway's twin of the web's `ListTax`. */
export type ListTax =
  | { basis: "unset" | "prices_exclude_tax" | "not_vat_charging" }
  | { basis: "prices_include_tax"; ratePct: number | null }
  | { basis: "unread" };

/** The price a margin is taken against, or why there is none (web listTax.ts priceForShare, same rule). */
export function priceForShare(price: number, tax: ListTax): { price: number } | { missing: string } {
  if (tax.basis !== "prices_include_tax") return { price };
  const r = tax.ratePct;
  if (r == null || !Number.isFinite(r) || r < 0) {
    return { missing: "your list prices include tax and no tax rate for them is recorded" };
  }
  return { price: price / (1 + r / 100) };
}

/** Which price the margins are of, in the house's words. */
export function taxSaid(tax: ListTax): string {
  switch (tax.basis) {
    case "unset":
      return "Margins are of the price as your list has it; whether that price includes tax is not recorded.";
    case "unread":
      return "Whether your list prices include tax could not be read.";
    case "prices_exclude_tax":
      return "Margins are of the price as your list has it, which holds no tax.";
    case "not_vat_charging":
      return "Margins are of the price as your list has it; your house charges no VAT.";
    case "prices_include_tax":
      return tax.ratePct == null
        ? "Your list prices include tax and no rate for it is recorded."
        : `Margins are of the price without tax: ${tax.ratePct}% taken out of your list price.`;
  }
}

export interface MenuDrink {
  cocktailId: string;
  name: string;
  /** The list price; null when none is set. */
  price: number | null;
  /** The cost a serve when every line is priced; null when any line is not. */
  costExact: number | null;
  /** At least one till button sells it. */
  atTill: boolean;
}

export interface MenuClassRow {
  cocktailId: string;
  name: string;
  sold: number;
  /** sold / S, to 4 places; 0 for a drink that adds nothing to S. */
  share: number;
  popular: boolean;
  /** Price before tax less the cost a serve, to the cent; null when not known. */
  margin: number | null;
  cls: MenuClass | null;
  /** Why a drink is not classed; null when it is. */
  notClassed: string | null;
}

export type MenuClassReadout =
  | {
      readable: true;
      from: string;
      to: string;
      zone: string;
      drinks: number;
      sold: number;
      /** The popularity line as a share of S (0.70 / N), to 4 places. */
      popularAt: number;
      /** The sales-weighted margin line, to the cent. */
      marginAt: number;
      taxSaid: string;
      /** Till lines stamped with one of these drinks that could not be read; not counted. */
      unreadLines: number;
      rows: MenuClassRow[];
      source: string;
    }
  | { readable: false; reason: string };

const cents = (n: number) => Math.round(n * 100) / 100;
const four = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Classes the drinks. Pure: the reads are the caller's. `sold` maps a drink to
 * its 30-day [sold, given, unread] totals from `readSalesByDay`.
 */
export function classifyMenu(input: {
  drinks: MenuDrink[];
  sold: Map<string, { sold: number; unread: number }>;
  tax: ListTax;
  window: { from: string; to: string; zone: string };
}): MenuClassReadout {
  const { tax } = input;
  if (tax.basis === "unread") {
    return { readable: false, reason: "Whether your list prices include tax could not be read, so no drink's margin is known. Try again in a moment." };
  }
  const probe = priceForShare(1, tax);
  if ("missing" in probe) {
    return { readable: false, reason: `No drink can be classed: ${probe.missing}, so no margin before tax is known. Record the rate in Settings.` };
  }
  const pop = input.drinks.filter((d) => d.atTill);
  const N = pop.length;
  if (N < MENU_CLASS_MIN_DRINKS) {
    return {
      readable: false,
      reason: `Only ${N} ${N === 1 ? "drink is" : "drinks are"} sold through the till; a class needs at least ${MENU_CLASS_MIN_DRINKS} to compare.`,
    };
  }
  let unreadLines = 0;
  const net = new Map<string, number>();
  for (const d of pop) {
    const s = input.sold.get(d.cocktailId);
    net.set(d.cocktailId, s?.sold ?? 0);
    unreadLines += s?.unread ?? 0;
  }
  // A drink whose voids outran its sales adds nothing to S (it is not classed below).
  const S = pop.reduce((t, d) => t + Math.max(0, net.get(d.cocktailId)!), 0);
  if (!(S > 0)) {
    return { readable: false, reason: `None of your ${N} till drinks sold in the last ${MENU_CLASS_DAYS} days, so there is nothing to class.` };
  }

  const marginOf = (d: MenuDrink): { margin: number } | { missing: string } => {
    if (d.costExact == null) return { missing: "its cost is not complete" };
    if (d.price == null) return { missing: "your list has no price for it" };
    if (!(d.price > 0)) return { missing: "the price on your list is 0" };
    const p = priceForShare(d.price, tax);
    if ("missing" in p) return p;
    return { margin: p.price - d.costExact };
  };

  let wSold = 0;
  let wMargin = 0;
  for (const d of pop) {
    const s = net.get(d.cocktailId)!;
    const m = marginOf(d);
    if (s > 0 && "margin" in m) {
      wSold += s;
      wMargin += m.margin * s;
    }
  }
  if (!(wSold > 0)) {
    return {
      readable: false,
      reason: `No drink that sold in the last ${MENU_CLASS_DAYS} days has both a complete cost and a price, so there is no margin to class against.`,
    };
  }
  const line = wMargin / wSold;

  const rows: MenuClassRow[] = pop.map((d) => {
    const s = net.get(d.cocktailId)!;
    const m = marginOf(d);
    const margin = "margin" in m ? cents(m.margin) : null;
    // sold / S >= 0.70 / N, kept in whole numbers so 0.7 never rounds a drink across the line.
    const popular = s > 0 && s * N * 10 >= POPULAR_SHARE * 10 * S;
    const base = { cocktailId: d.cocktailId, name: d.name, sold: s, share: s > 0 ? four(s / S) : 0, popular, margin };
    if (s < 0) return { ...base, cls: null, notClassed: `More were voided than sold in the last ${MENU_CLASS_DAYS} days.` };
    if (!("margin" in m)) return { ...base, cls: null, notClassed: `Not classed: ${m.missing}.` };
    const high = m.margin >= line;
    const cls: MenuClass = popular ? (high ? "star" : "plowhorse") : high ? "puzzle" : "dog";
    return { ...base, cls, notClassed: null };
  });
  rows.sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name));

  return {
    readable: true,
    ...input.window,
    drinks: N,
    sold: Math.round(S * 1000) / 1000,
    popularAt: four(POPULAR_SHARE / N),
    marginAt: cents(line),
    taxSaid: taxSaid(tax),
    unreadLines,
    rows,
    source: MENU_CLASS_SOURCE,
  };
}

/** The house's answer about tax in its list prices; no rate is recorded for any house yet. */
export function listTaxOf(row: { tax_basis?: unknown } | null, failed: boolean): ListTax {
  if (failed) return { basis: "unread" };
  const b = row?.tax_basis;
  if (b === "prices_include_tax") return { basis: "prices_include_tax", ratePct: null };
  if (b === "prices_exclude_tax" || b === "not_vat_charging") return { basis: b };
  return { basis: "unset" };
}
