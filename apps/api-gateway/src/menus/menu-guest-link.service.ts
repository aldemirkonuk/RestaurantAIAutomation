import { randomBytes } from "crypto";
import { Injectable, InternalServerErrorException, Logger, NotFoundException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { MenusService, keepNameAlt } from "./menus.service";
import { soldOutLive } from "./menu-sold-out";
import { entryKey, newKeys } from "./menu-diff";

/**
 * The house's guest link for its current menu (r111 menu-g1, ADR 0403).
 *
 * This is the first read of house data that needs no sign-in outside the
 * landing and invite pages, so the public half is built as an allow-list:
 * the house's display name, its money, and the current menu's sections and
 * lines with the guest fields only. The house comes ONLY from the link row
 * the token names; no request field can name another house.
 */

/** Said for every token that does not open a menu: unknown, turned off, or no current menu. */
export const NOT_AVAILABLE = "This menu is not available right now.";

/** 32 random bytes in base64url: 43 characters, no padding. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function newGuestToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface GuestLink {
  token: string;
  createdAt: string | null;
  revokedAt: string | null;
}

export interface GuestPrice {
  /** "Glass", "Bottle", a printed size's own label, or null for a single price. */
  label: string | null;
  amount: number;
}

export interface GuestLine {
  name: string;
  /** The same line's name in a second printed language (r111 menu-g3), or null. */
  nameAlt: string | null;
  description: string | null;
  marks: string[];
  /** Absent while the menu is updating: a guest is never shown a price the till may not hold. */
  prices?: GuestPrice[];
  /** r112 menu-g1: true while the line is sold out today; then no prices are sent. Absent otherwise. */
  soldOut?: true;
  /** r115 menu-r115-g5: true for 14 x 24 h after the menu was made current when this line was not on the menu before. Absent otherwise. */
  isNew?: true;
}

export interface GuestMenu {
  state: "ready" | "updating";
  house: { name: string | null };
  currency: string | null;
  sections: Array<{ heading: string | null; lines: GuestLine[] }>;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function amount(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * The prices a line prints, by #2636's rule (MenuPrint printedPrices): the
 * till's glass and bottle prices, always; the line's other printed sizes only
 * when every till price appears among them unchanged.
 */
export function guestPrices(line: Record<string, unknown>): GuestPrice[] {
  const glass = amount(line.by_glass_price);
  const bottle = amount(line.bottle_price);
  const till = [glass, bottle].filter((p): p is number => p !== null);
  const sizes = (Array.isArray(line.printed_sizes) ? line.printed_sizes : [])
    .map((s: any) => ({ label: text(s?.label), amount: amount(s?.price) }))
    .filter((s): s is { label: string; amount: number } => s.label !== null && s.amount !== null);
  const agree = till.length > 0 && till.every((t) => sizes.some((s) => Math.abs(s.amount - t) < 0.005));
  if (sizes.length >= 2 && agree) return sizes;
  const out: GuestPrice[] = [];
  if (glass !== null) out.push({ label: "Glass", amount: glass });
  if (bottle !== null) out.push({ label: glass !== null ? "Bottle" : null, amount: bottle });
  return out;
}

function marksOf(v: unknown): string[] {
  return Array.isArray(v) ? v.map((m) => text(m)).filter((m): m is string => m !== null) : [];
}

/**
 * Lines in printed order (line_no when the gateway keeps it, else the read's
 * order), grouped under each section in the order it is first printed.
 */
export function guestSections(
  rows: Array<Record<string, unknown>>,
  withPrices: boolean,
  now: Date = new Date(),
  fresh?: Set<string>,
): GuestMenu["sections"] {
  const placed = rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => {
      const pa = typeof a.row.line_no === "number" ? a.row.line_no : null;
      const pb = typeof b.row.line_no === "number" ? b.row.line_no : null;
      if (pa !== null && pb !== null && pa !== pb) return pa - pb;
      if (pa !== null && pb === null) return -1;
      if (pa === null && pb !== null) return 1;
      return a.at - b.at;
    });
  const out: GuestMenu["sections"] = [];
  const index = new Map<string, GuestMenu["sections"][number]>();
  for (const { row } of placed) {
    const name = text(row.name);
    if (!name) continue;
    const heading = text(row.category);
    const key = heading?.toLocaleLowerCase("tr") ?? "";
    let section = index.get(key);
    if (!section) {
      section = { heading, lines: [] };
      index.set(key, section);
      out.push(section);
    }
    // Built field by field: nothing on the row reaches a guest unless named here.
    const line: GuestLine = { name, nameAlt: keepNameAlt(name, row.printed_name_alt), description: text(row.description), marks: marksOf(row.printed_marks) };
    // r112 menu-g1: a sold-out line stays on the menu, saying so where its prices go.
    if (soldOutLive(row.sold_out_until, now)) line.soldOut = true;
    else if (withPrices) line.prices = guestPrices(row);
    if (fresh?.has(entryKey(name, row.category))) line.isNew = true;
    section.lines.push(line);
  }
  return out;
}

/**
 * How long a house's carry check is kept. Only the plan is kept: the link row
 * is read on every request, so a turned-off link still stops at once (the
 * reply itself is `no-store`).
 */
const CARRY_MEMO_MS = 60_000;

/** How long a line the menu added is called new (r115 menu-r115-g5): elapsed hours since the menu was made current, not house days (the tag is not money). */
export const NEW_TAG_MS = 14 * 24 * 60 * 60 * 1000;

/** What the plan says about a house's current menu, for a guest: still to carry, and the prices a lock holds. */
interface CarryCheck {
  updating: boolean;
  /** menu line id -> the locked (till) price of a kind whose lock holds a price the menu does not carry. */
  held: Map<string, { bottle?: number; glass?: number }>;
}

/**
 * The lines with the till's price where a lock holds one the menu does not
 * carry (plan result `held_by_lock`): a guest never sees a price the till may
 * not hold (ADR 0403 item 5). The line's other printed sizes then disagree with
 * the till and drop off by guestPrices' own rule.
 */
export function withHeldPrices(
  rows: Array<Record<string, unknown>>,
  held: Map<string, { bottle?: number; glass?: number }>,
): Array<Record<string, unknown>> {
  if (held.size === 0) return rows;
  return rows.map((row) => {
    const h = held.get(String(row.id));
    if (!h) return row;
    return {
      ...row,
      ...(h.bottle !== undefined ? { bottle_price: h.bottle } : {}),
      ...(h.glass !== undefined ? { by_glass_price: h.glass } : {}),
    };
  });
}

@Injectable()
export class MenuGuestLinkService {
  private readonly logger = new Logger(MenuGuestLinkService.name);
  /**
   * The carry check reads every inventory row, lock and price version of a
   * house, and this route has no sign-in: it is kept for 60 s per current menu,
   * so a flood of scans (whatever address they claim) costs one plan a minute.
   */
  private readonly carryMemo = new Map<string, { at: number; check: CarryCheck }>();
  private readonly freshMemo = new Map<string, { at: number; keys: Set<string> }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly menus: MenusService,
  ) {}

  private fail(what: string, message: string): never {
    throw new InternalServerErrorException(`The guest link could not be ${what} just now. Nothing was changed. Try again (${message}).`);
  }

  private shape(row: Record<string, any> | null): GuestLink | null {
    if (!row) return null;
    return { token: String(row.token), createdAt: row.created_at ?? null, revokedAt: row.revoked_at ?? null };
  }

  /** The house's link, on or off; null when it never had one. */
  async get(restaurantId: string): Promise<GuestLink | null> {
    const { data, error } = await this.db.supabase
      .from("menu_guest_links")
      .select("token, created_at, revoked_at")
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) this.fail("read", error.message);
    return this.shape(data as Record<string, any> | null);
  }

  /** Make the house's link, or replace it: the old token stops opening the menu at once. */
  async renew(restaurantId: string, userId: string): Promise<GuestLink> {
    const { data, error } = await this.db.supabase
      .from("menu_guest_links")
      .upsert(
        { restaurant_id: restaurantId, token: newGuestToken(), created_by: userId, created_at: new Date().toISOString(), revoked_at: null },
        { onConflict: "restaurant_id" },
      )
      .select("token, created_at, revoked_at")
      .single();
    if (error || !data) this.fail("made", error?.message ?? "no row came back");
    return this.shape(data as Record<string, any>) as GuestLink;
  }

  /** Turn the house's link off. Turning off a link that is already off changes nothing. */
  async revoke(restaurantId: string): Promise<GuestLink | null> {
    const { error } = await this.db.supabase
      .from("menu_guest_links")
      .update({ revoked_at: new Date().toISOString() })
      .eq("restaurant_id", restaurantId)
      .is("revoked_at", null);
    if (error) this.fail("turned off", error.message);
    return this.get(restaurantId);
  }

  /**
   * What a guest holding `token` sees. Any token that does not open a menu
   * answers the same 404 sentence, so a guess learns nothing about which
   * houses exist.
   */
  async readForGuest(token: string): Promise<GuestMenu> {
    if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) throw new NotFoundException(NOT_AVAILABLE);
    const { data: link, error } = await this.db.supabase
      .from("menu_guest_links")
      .select("restaurant_id, revoked_at")
      .eq("token", token)
      .maybeSingle();
    if (error) {
      this.logger.warn(`guest link read failed: ${error.message}`);
      throw new NotFoundException(NOT_AVAILABLE);
    }
    const row = link as { restaurant_id?: string; revoked_at?: string | null } | null;
    if (!row?.restaurant_id || row.revoked_at) throw new NotFoundException(NOT_AVAILABLE);
    const house = row.restaurant_id;

    // A house can hold more than one active menu (readCurrentMenus says so), and
    // getMenu then throws a 500 carrying the database's own message. A guest is
    // told the contract's one sentence; the cause goes to the log.
    let menu: Awaited<ReturnType<MenusService["getMenu"]>>;
    try {
      menu = await this.menus.getMenu(house, { rawLine: false });
    } catch (e) {
      this.logger.warn(`guest menu read failed: ${(e as Error)?.message}`);
      throw new NotFoundException(NOT_AVAILABLE);
    }
    if (!menu.menuId || menu.items.length === 0) throw new NotFoundException(NOT_AVAILABLE);

    const { updating, held } = await this.carryCheck(house, menu.menuId);

    const { data: r, error: houseErr } = await this.db.supabase.from("restaurants").select("name, currency").eq("id", house).maybeSingle();
    // Without the house's currency a price cannot be said honestly, so an
    // unread house is the contract's one sentence, like every other failure here.
    if (houseErr) {
      this.logger.warn(`guest menu house read failed: ${houseErr.message}`);
      throw new NotFoundException(NOT_AVAILABLE);
    }
    const restaurant = (r ?? {}) as { name?: unknown; currency?: unknown };
    return {
      state: updating ? "updating" : "ready",
      house: { name: text(restaurant.name) },
      currency: text(restaurant.currency),
      sections: guestSections(withHeldPrices(menu.items, held), !updating, new Date(), await this.freshKeys(house, menu.menuId, menu.items)),
    };
  }

  /**
   * The lines to tag New (r115 menu-r115-g5): those the current menu added over the one it replaced, while
   * it was made current less than 14 x 24 h ago. A first menu tags nothing. A read that fails is logged and
   * tags nothing: the menu is still served. The house is the link's own, so no other house's history is read.
   * Kept like the carry check, so a table of QR scans does not read the history on every request.
   */
  private async freshKeys(house: string, menuId: string, rows: Array<Record<string, unknown>>): Promise<Set<string>> {
    const key = `${house}:${menuId}`;
    const now = Date.now();
    const kept = this.freshMemo.get(key);
    if (kept && now - kept.at < CARRY_MEMO_MS) return kept.keys;
    let keys = new Set<string>();
    try {
      const { since, diff } = await this.menus.changesFor(house, menuId);
      const at = since ? Date.parse(since) : NaN;
      if (diff && Number.isFinite(at) && now - at < NEW_TAG_MS) keys = newKeys(diff.added, rows as Array<{ name?: unknown; category?: unknown }>);
    } catch (e) {
      this.logger.warn(`guest menu new-line check failed: ${(e as Error)?.message}`);
    }
    for (const [k, v] of this.freshMemo) if (now - v.at >= CARRY_MEMO_MS) this.freshMemo.delete(k);
    this.freshMemo.set(key, { at: now, keys });
    return keys;
  }

  /**
   * #2636's rule: while a price is still to carry to the house, the menu's
   * price may not be the till's, so no price is shown. A check that could not
   * be made is treated the same way, never as "all carried". A price a lock
   * holds is the till's, not the menu's, so the lock's is what a guest sees.
   */
  private async carryCheck(house: string, menuId: string): Promise<CarryCheck> {
    const key = `${house}:${menuId}`;
    const now = Date.now();
    const kept = this.carryMemo.get(key);
    if (kept && now - kept.at < CARRY_MEMO_MS) return kept.check;
    let check: CarryCheck = { updating: true, held: new Map() };
    try {
      const plan = await this.menus.planFor(house, menuId);
      const held = new Map<string, { bottle?: number; glass?: number }>();
      for (const l of plan.lines ?? []) {
        for (const kind of ["bottle", "glass"] as const) {
          const k = l[kind];
          if (k?.result !== "held_by_lock" || !k.lock || k.menuPrice === null) continue;
          if (Math.abs(k.lock.lockedPrice - k.menuPrice) < 0.005) continue;
          held.set(String(l.menuItemId), { ...held.get(String(l.menuItemId)), [kind]: k.lock.lockedPrice });
        }
      }
      check = { updating: (plan.counts.change ?? 0) + (plan.counts.new_wine ?? 0) > 0, held };
    } catch (e) {
      this.logger.warn(`guest menu carry check failed: ${(e as Error)?.message}`);
    }
    for (const [k, v] of this.carryMemo) if (now - v.at >= CARRY_MEMO_MS) this.carryMemo.delete(k);
    this.carryMemo.set(key, { at: now, check });
    return check;
  }
}
