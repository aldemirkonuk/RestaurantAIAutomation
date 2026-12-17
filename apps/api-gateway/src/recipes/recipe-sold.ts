import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { resolveZone } from "../calendar/zoned-time";

/**
 * A drink's till sales over the last 30 house days (r112 inventory g2), for
 * the 'Sold (30 days)' card on its sheet.
 *
 * The figures are the database's: `recipe_sales_by_day` (migration
 * a_drinks_sales_are_read_by_house_day) sums pos_checks.items by the
 * cocktail_id stamped at ingest, closed and unvoided checks of this house
 * only, comped lines as given, a negative qty netted on its own day. It
 * returns ONE jsonb value for every drink, so no read here is cut at 1,000
 * rows. Quantities only: every role that reads the sheet may read this.
 *
 * The days are the HOUSE's (restaurants.timezone, the rule #2756 uses for a
 * good's Usage days). A house with no known zone is unread, never drawn in
 * UTC. A failed read is `{ readable: false, reason }`, never zero.
 *
 * `buttons` (r114 drinks g5) is how many of this house's till buttons name
 * the drink (pos_item_mappings.cocktail_id). Ingest stamps a line's
 * cocktail_id only through such a button, so with none the till cannot
 * count the drink at all: the sheet then says 'Not counted', never 0. A
 * failed count is unread, never 0 buttons.
 */

export const SOLD_DAYS = 30;
export const SOLD_SOURCE =
  "Counted from the till as each sale was rung: closed checks only, voided checks left out, comped serves counted as given.";
export const DRINK_NOT_THIS_HOUSE = "That drink is not one of this house's.";
export const SOLD_UNREAD = "This drink could not be read just now. Try again in a moment.";
export const BUTTONS_UNREAD = "The till buttons that name this drink could not be read";

type Client = { from: (t: string) => any; rpc: (name: string, args: Record<string, unknown>) => any };

/**
 * [sold, given, unread lines, lines from a button that is not 1 serve a sale] for one house day.
 * The database sends the fourth only above 0 (r115 drinks-r115-2), so absent is 0.
 */
export type DayCell = [number, number, number, number?];
/** cocktail_id -> yyyy-mm-dd -> cell, as the database returns it. */
export type SalesByDay = Map<string, Map<string, DayCell>>;

export interface SoldDay {
  day: string;
  sold: number;
  given: number;
  unread: number;
}

export type RecipeSold =
  | {
      readable: true;
      zone: string;
      from: string;
      to: string;
      days: SoldDay[];
      totals: { sold: number; given: number; unread: number };
      /** This house's till buttons that name the drink; 0 means the till cannot count it. */
      buttons: number;
      source: string;
    }
  | { readable: false; reason: string };

/** The calendar date `instant` falls on in `zone`, as yyyy-mm-dd. */
export function houseDate(instant: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** yyyy-mm-dd plus `n` calendar days (a date, not an instant: no zone, no DST). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The house's zone, or a sentence saying why its days cannot be cut. */
export async function readHouseZone(client: Client, restaurantId: string): Promise<{ zone: string } | { reason: string }> {
  const { data, error } = await client.from("restaurants").select("timezone").eq("id", restaurantId).maybeSingle();
  if (error) return { reason: `This house's time zone could not be read (${error.message}).` };
  const raw = (data as { timezone?: unknown } | null)?.timezone;
  const zone = resolveZone(typeof raw === "string" ? raw : null);
  if (zone) return { zone };
  return {
    reason:
      typeof raw === "string" && raw.trim()
        ? `"${raw.trim()}" is not a time zone this server knows, so the house's days cannot be cut. Set the house's time zone in Settings.`
        : "This house has no time zone set, so its days are not guessed as UTC. Set the house's time zone in Settings.",
  };
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Every drink's sales by house day between two house dates, inclusive. Throws a sentence on a failed read. */
export async function readSalesByDay(client: Client, restaurantId: string, zone: string, from: string, to: string): Promise<SalesByDay> {
  const { data, error } = await client.rpc("recipe_sales_by_day", { p_restaurant: restaurantId, p_zone: zone, p_from: from, p_to: to });
  if (error) throw new Error(`The till's sales could not be read (${error.message}).`);
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("The till's sales came back in a shape this server does not read.");
  const out: SalesByDay = new Map();
  for (const [drink, days] of Object.entries(data as Record<string, unknown>)) {
    const m = new Map<string, DayCell>();
    for (const [day, cell] of Object.entries((days ?? {}) as Record<string, unknown>)) {
      const c = Array.isArray(cell) ? cell : [];
      m.set(day, [num(c[0]), num(c[1]), num(c[2]), num(c[3] ?? 0)]);
    }
    out.set(drink, m);
  }
  return out;
}

/** How many of this house's till buttons name the drink. Throws a sentence on a failed read, never 0. */
export async function readDrinkButtons(client: Client, restaurantId: string, cocktailId: string): Promise<number> {
  const { count, error } = await client
    .from("pos_item_mappings")
    .select("id", { count: "exact", head: true })
    .eq("restaurant_id", restaurantId)
    .eq("cocktail_id", cocktailId);
  if (error) throw new Error(`${BUTTONS_UNREAD} (${error.message}).`);
  if (typeof count !== "number" || !Number.isFinite(count)) throw new Error(`${BUTTONS_UNREAD}: no count came back.`);
  return count;
}

/** The last 30 house days ending today, every day present (a day with no sale is 0, because it was read). */
export async function readRecipeSold(client: Client, restaurantId: string, cocktailId: string, now: Date = new Date()): Promise<RecipeSold> {
  const own = await client
    .from("cocktails")
    .select("id")
    .eq("id", cocktailId)
    .eq("restaurant_id", restaurantId)
    .is("deleted_at", null)
    .maybeSingle();
  if (own.error) throw new ServiceUnavailableException(SOLD_UNREAD);
  if (!own.data) throw new NotFoundException(DRINK_NOT_THIS_HOUSE);

  const z = await readHouseZone(client, restaurantId);
  if ("reason" in z) return { readable: false, reason: z.reason };
  const to = houseDate(now, z.zone);
  const from = addDays(to, -(SOLD_DAYS - 1));
  let sales: SalesByDay;
  let buttons: number;
  try {
    [sales, buttons] = await Promise.all([readSalesByDay(client, restaurantId, z.zone, from, to), readDrinkButtons(client, restaurantId, cocktailId)]);
  } catch (e) {
    return { readable: false, reason: e instanceof Error ? e.message : String(e) };
  }
  const mine = sales.get(cocktailId) ?? new Map<string, DayCell>();
  const days: SoldDay[] = [];
  const totals = { sold: 0, given: 0, unread: 0 };
  for (let i = 0; i < SOLD_DAYS; i++) {
    const day = addDays(from, i);
    const [sold, given, unread] = mine.get(day) ?? [0, 0, 0];
    days.push({ day, sold, given, unread });
    totals.sold += sold;
    totals.given += given;
    totals.unread += unread;
  }
  // Sums of fractional serves are kept to the thousandth, never drift (0.1 + 0.2).
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    readable: true,
    zone: z.zone,
    from,
    to,
    days,
    totals: { sold: r(totals.sold), given: r(totals.given), unread: totals.unread },
    buttons,
    source: SOLD_SOURCE,
  };
}

/** One drink's 30 house days on the list (r113 drinks-g1). `recent` holds only the days with a sale, a gift or an unread line. */
export interface ListDrinkSold {
  sold: number;
  given: number;
  unreadLines: number;
  /** The house day the drink was added (cocktails.created_at in the house's zone); null when it has none. */
  added: string | null;
  /** [day, sold, given, unread lines], oldest first; a day not here was read and is 0. */
  recent: Array<[string, number, number, number]>;
  /** This house's till buttons that name the drink (r114 drinks g5): 0 means the till cannot count it. */
  buttons: number;
  /** Lines in the window, not comped, rung on a button that is not 1 serve a sale, by the stamp each sale kept (r115 drinks-r115-2). */
  severalServeLines: number;
}

export type ListSold =
  | {
      readable: true;
      zone: string;
      from: string;
      to: string;
      drinks: Record<string, ListDrinkSold>;
      /**
       * Over EVERY drink this house has recorded, retired ones too (their checks are the house's). `sold` counts a
       * drink that nets below zero from refunds as 0, the rule the pour card uses, so the two cards agree.
       */
      totals: { sold: number; given: number; unreadLines: number };
      /** Serves (same rule) of retired drinks: in `totals`, in no entry of `drinks`, left out of the pour cost. */
      retiredSold: number;
      /** This house's till buttons naming a drink on the list; 0 means the till can count none of them (r114 drinks g5). */
      buttons: number;
      source: string;
    }
  | { readable: false; reason: string };

export const LIST_SOLD_UNREAD = "The till's sales for the list could not be read just now. Try again in a moment.";
const LIST_PAGE = 1000;

/**
 * Every drink on the house's list with its last 30 house days (r113 drinks-g1, the list's KPI cards and g3's
 * prep from what sold). The SAME reader as one drink's card (`readHouseZone` + `readSalesByDay`): one
 * `recipe_sales_by_day` call returns every drink as one jsonb, so no sale is cut at 1,000 rows; the list's
 * own drinks are read page by page. `drinks` answers only this house's drinks that are not retired; a retired
 * drink's sales are still the house's, so they are in `totals` and named in `retiredSold`. An id the house does
 * not hold is never counted.
 *
 * No zone is `{ readable: false }`, never UTC. A database read that fails is a 503 with a sentence, never 0.
 */
export async function readListSold(client: Client, restaurantId: string, now: Date = new Date()): Promise<ListSold> {
  const z = await readHouseZone(client, restaurantId);
  if ("reason" in z) return { readable: false, reason: z.reason };
  const to = houseDate(now, z.zone);
  const from = addDays(to, -(SOLD_DAYS - 1));

  const list: Array<{ id: string; created_at: string | null; deleted_at: string | null }> = [];
  for (let at = 0; ; at += LIST_PAGE) {
    const { data, error } = await client
      .from("cocktails")
      .select("id, created_at, deleted_at")
      .eq("restaurant_id", restaurantId)
      .order("id", { ascending: true })
      .range(at, at + LIST_PAGE - 1);
    if (error) throw new ServiceUnavailableException(LIST_SOLD_UNREAD);
    const rows = (data ?? []) as Array<{ id: string; created_at: string | null; deleted_at: string | null }>;
    list.push(...rows);
    if (rows.length < LIST_PAGE) break;
  }

  let sales: SalesByDay;
  try {
    sales = await readSalesByDay(client, restaurantId, z.zone, from, to);
  } catch {
    throw new ServiceUnavailableException(LIST_SOLD_UNREAD);
  }

  // The till buttons that name a drink (r114 drinks g5): ingest stamps a till line with a drink only through one,
  // so a drink no button names can never show a sale. This house's only, paged; a failed read is a 503, never 0.
  const buttonsOf = new Map<string, number>();
  for (let at = 0; ; at += LIST_PAGE) {
    const { data, error } = await client
      .from("pos_item_mappings")
      .select("id, cocktail_id")
      .eq("restaurant_id", restaurantId)
      .not("cocktail_id", "is", null)
      .order("id", { ascending: true })
      .range(at, at + LIST_PAGE - 1);
    if (error || !Array.isArray(data)) throw new ServiceUnavailableException(LIST_SOLD_UNREAD);
    for (const m of data as Array<{ cocktail_id: string | null }>) {
      if (m.cocktail_id) buttonsOf.set(m.cocktail_id, (buttonsOf.get(m.cocktail_id) ?? 0) + 1);
    }
    if (data.length < LIST_PAGE) break;
  }

  const r = (n: number) => Math.round(n * 1000) / 1000;
  const drinks: Record<string, ListDrinkSold> = {};
  const totals = { sold: 0, given: 0, unreadLines: 0 };
  let retiredSold = 0;
  let buttons = 0;
  for (const row of list) {
    const mine = sales.get(row.id) ?? new Map<string, DayCell>();
    const recent: ListDrinkSold["recent"] = [];
    let sold = 0;
    let given = 0;
    let unread = 0;
    let several = 0;
    // Only the window's days: a day the database answered outside it is not this card's.
    for (let i = 0; i < SOLD_DAYS; i++) {
      const day = addDays(from, i);
      const cell = mine.get(day);
      // Counted before the skip: a pitcher sold and refunded the same day nets to 0 serves and was still rung.
      several += cell?.[3] ?? 0;
      if (!cell || (cell[0] === 0 && cell[1] === 0 && cell[2] === 0)) continue;
      recent.push([day, cell[0], cell[1], cell[2]]);
      sold += cell[0];
      given += cell[1];
      unread += cell[2];
    }
    // One rule for a drink that nets below zero from refunds: it counts 0 in the total, as on the pour card.
    const serves = Math.max(sold, 0);
    totals.sold += serves;
    totals.given += given;
    totals.unreadLines += unread;
    if (row.deleted_at) {
      retiredSold += serves;
      continue;
    }
    const created = row.created_at ? new Date(row.created_at) : null;
    drinks[row.id] = {
      sold: r(sold),
      given: r(given),
      unreadLines: unread,
      added: created && Number.isFinite(created.getTime()) ? houseDate(created, z.zone) : null,
      recent,
      buttons: buttonsOf.get(row.id) ?? 0,
      severalServeLines: several,
    };
    // A button naming a retired drink, or any id not on the list, counts nothing here.
    buttons += buttonsOf.get(row.id) ?? 0;
  }
  return {
    readable: true,
    zone: z.zone,
    from,
    to,
    drinks,
    totals: { sold: r(totals.sold), given: r(totals.given), unreadLines: totals.unreadLines },
    retiredSold: r(retiredSold),
    buttons,
    source: SOLD_SOURCE,
  };
}
