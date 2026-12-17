import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { photoUrlsOf } from "./drink-photo.service";
import { randomUUID } from "crypto";
import { DatabaseService } from "../database/database.service";
import { seesHouseAmounts } from "../dashboard/amounts-for-role";
import { BASE_UNIT_WORDS, BaseUnit, CostItem, recipeCost, type TriedCost } from "./recipe-cost";
import { servesFromStock, type StockItem } from "./serves-from-stock";
import { itemShareOfServe, type PricedLine } from "./item-share-of-serve";
import { serveNutrition, type Allergen, type AllergenStatus, type MadeComponent, type UnstatedGood } from "./recipe-nutrition";
import { madeLineNutrition, toInput } from "./made-line-nutrition";
import { CreateDishDto, SetYieldDto, UpdateDishDto } from "./dto/recipes.dto";
import { DISH_NOT_THIS_HOUSE, MAX_LINE_QTY, RecipesService } from "./recipes.service";
import { foldName } from "./name-fold";
import { readCurrentMenuLines } from "../menus/current-menu-lines";
import { DRAWN_BY_DEPTH, DRAWN_BY_UNREAD, drawnByOf, drawnMeanwhile, drawnRefusal, drawnSkipped, type Drawer, type DrawnGraph, type DrawnLine } from "./component-drawn-by";
import { THROUGH_DEPTH, THROUGH_UNREAD, throughOf, type GraphLine, type ThroughComponent, type ThroughGraph } from "./used-in-through-a-component";
import { menuIndex, menuPriceFor, type MenuLine } from "./menu-price-match";
import { readSoldThrough } from "./recipe-sold-through";
import { SOLD_DAYS, addDays, houseDate, readHouseZone, readRecipeSold, readSalesByDay } from "./recipe-sold";
import { MENU_CLASS_DAYS, MENU_CLASS_UNREAD, classifyMenu, listTaxOf, type MenuClassReadout } from "./menu-class";
import { NO_TILL_BUTTON_ANY, SPEND_SOURCE, SPEND_UNREAD, spendByGood, type DrinkSales, type SpendDrink, type SpendLine, type SpendTotals } from "./spend-by-good";
import { menuDishesNotListed, type MenuDish } from "./menu-dishes";
import { menuDrinksNotListed, type MenuDrink } from "./menu-drinks";

export const DISHES_UNREAD = "Your dishes could not be read just now. Nothing is shown rather than a wrong list.";
export const DISH_USE_UNREAD = "Which dishes use this item could not be read just now.";
export const DRINK_USE_UNREAD = "Which drinks use this item could not be read just now.";
export const MENU_PRICES_UNREAD = "Your menu's prices could not be read just now, so none is shown beside your list.";
export const DRINK_CARDS_UNREAD = "The recipe cards could not be read just now, so no book is shown rather than a shorter one.";
export const MENU_DISHES_UNREAD = "Your menu's dishes could not be read just now, so none is offered.";
export const MENU_DRINKS_UNREAD = "Your menu's cocktails could not be read just now, so none is offered.";
/**
 * Menu dishes written in one insert (r36 recipes audit, gap 14): one awaited
 * insert per dish made a 500-dish menu 500 round trips in one request. 100
 * rows is a small body, and a 500-dish menu is five inserts.
 */
export const MENU_DISH_BATCH = 100;
export const MENU_DRINKS_NOT_ADDED = "The menu's cocktails could not be saved just now. None was added; try again.";
export const DRINK_FIGURES_UNREAD = "Your drinks' costs could not be read just now, so none is shown.";
export const DISH_FIGURES_UNREAD = "Your dishes' costs and allergens could not be read just now, so none is shown.";

/** Whose recipe: a dish (recipe_current_dish) or a house drink (recipe_current). */
export type RecipeOwner = "dish" | "cocktail";
export const SHELF_MATCH_UNREAD = "The shelf could not be read just now, so no line is linked for you.";
export const ITEM_NOT_THIS_HOUSE = "This item is not on this house's shelf.";
export const TRY_COST_REFUSED = "A cost to try is a number above zero, in the good's own unit. Nothing was priced.";
export const TRY_COST_MONEY = "Trying a cost is for an owner or a manager: it shows what each recipe costs.";
export const TRY_COST_UNREAD = "The recipes this good is in could not be priced just now, so no cost is tried.";
export const TAKE_PRICES_UNREAD = "The menu or the dishes could not be read just now. No price was changed.";
export const TAKE_OFF_UNREAD = "The menu or the dishes could not be read just now. No dish was taken off.";
export const DISH_NAME_NEEDED = "A dish needs a name.";
export const DISH_NOT_SAVED = "The dish could not be saved. Nothing was changed.";
export const DISH_NOT_REMOVED = "The dish could not be taken off your list. Nothing was changed.";
export const YIELD_NEEDS_AMOUNT = "A batch makes an amount above zero.";
export const YIELD_UNKNOWN_UNIT = "That unit is not one we know. Use ml, cl, l, oz, tsp, tbsp, dash, barspoon, g, kg or each.";
export const YIELD_TOO_SMALL = "That is too small an amount to measure.";
export const YIELD_UNREAD = "The dish or the recipes that draw it could not be read just now. Nothing was changed.";
export const yieldTooBig = (unit: string) => `A batch makes at most ${MAX_LINE_QTY.toLocaleString("en-US")} ${unit}.`;
export const yieldUnitInUse = (made: string) =>
  `This is made in ${made}, and a recipe in use draws it in ${made}. Take it out of those recipes before changing what kind of unit it is made in. Nothing was changed.`;
export const dishNameTaken = (name: string) => `A dish named "${name}" is already on your list.`;

/** PostgREST answers at most this many rows a request; every read here pages past it. */
export const PAGE = 1000;
/** Ids sent in one `in()` filter, so the URL stays short. 20 versions x 40 lines < PAGE. */
export const ID_CHUNK = 20;

/** A name as two people would agree it is "the same name" (Turkish-aware; see name-fold.ts). */
export { foldName };

const chunks = <T>(xs: T[], n = ID_CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/**
 * How many chunk reads run at once (r36 recipes audit, gap 10). /dishes and
 * /cocktails read their figures in chunks of 20 ids; one chunk after another,
 * 120 dishes were 6 pointer waves, then 6 version-and-line waves, then the
 * pricing, before the page showed one cost. Four at a time cuts that to two
 * and two, while one house's list never opens more than a handful of
 * connections at once.
 */
export const WAVE = 4;

/**
 * `read` over every chunk, at most `width` at once, the answers in chunk
 * order. The first failure rejects the whole read, as one failed chunk did
 * before: a list is never shown from part of its chunks.
 */
export async function inWaves<T, R>(xs: T[], read: (x: T) => Promise<R>, width = WAVE): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  const lane = async () => {
    while (next < xs.length) {
      const i = next++;
      out[i] = await read(xs[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, xs.length) }, lane));
  return out;
}

/**
 * Item ids sent in one allergen read. An item states at most 14 allergens, so
 * 50 items are at most 700 rows, under the 1,000-row cap; the read pages anyway.
 */
export const ALLERGEN_CHUNK = 50;
/** Ids sent in one `in()` filter by the spec book; its lines page past the 1,000-row cap. */
export const CARD_CHUNK = 100;

/**
 * What a list row says of its allergens (r36 recipes audit, gap 8), by the
 * sheet's own rule (recipe-nutrition.ts): free only when every line, untracked
 * too, states it free, and the lines that leave any allergen unstated are
 * named. Not money: every role reads it. A failed read says so on the row
 * (readable false) and never reads as allergen-free.
 */
export type RowAllergens =
  | { readable: true; status: Record<Allergen, AllergenStatus>; unstatedBy: string[]; unstatedGoods: UnstatedGood[] }
  | { readable: false };

/** One drink's printable card (GET drinks/cards): no money at any key, for any role. */
export interface DrinkCard {
  cocktailId: string;
  name: string;
  section: string | null;
  glass: string | null;
  method: string | null;
  garnish: string | null;
  yieldServes: number;
  version: number;
  versionDate: string | null;
  /**
   * Each line as the card prints it, plus what a prep plan sums by (r109
   * drinks-g3): the good or component it draws, its base quantity for the
   * recipe's yield, and its usable share. Quantities only, never money.
   */
  lines: Array<{
    label: string;
    qty: number;
    unit: string | null;
    name: string | null;
    role: "stocked" | "untracked" | "made";
    inventoryId: string | null;
    componentId: string | null;
    qtyBase: number | null;
    baseUnit: string | null;
    usablePct: number | null;
  }>;
  allergens: RowAllergens;
  /** The drink's photo, a 10-minute signed URL; null when it has none or the photo read failed (r110 drinks-g3). */
  photoUrl: string | null;
}

/** A house-made component a card's made line draws, with what one batch of it makes (null while unset). */
export interface CardComponent {
  id: string;
  name: string | null;
  yieldQtyBase: number | null;
  yieldBaseUnit: string | null;
}

/** A stored number, or null when it is absent or not a finite number. */
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

type Read = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

/**
 * A good a drink pours: a named line or a linked item, or (with `via` set) a good
 * reached through a made line, one level. No money lives here, so every role reads it.
 * `gone` says the linked item is off the shelf: 'deleted' when it carries a
 * deleted_at, else 'archived' when it is no longer active (the same reading as a
 * version line's itemGone). A drink pouring one cannot be saved until that line is
 * linked again, so /cocktails lists those drinks (r112 drinks-g1).
 */
export type DrinkGoodGone = "archived" | "deleted" | null;
export interface DrinkGood {
  inventoryId: string | null;
  name: string;
  via: string | null;
  gone: DrinkGoodGone;
}

/** A dish's figures at today's prices: its current version, its yield and its cost a plate. */
export interface DishFigures {
  versionId: string;
  yieldServes: number;
  lineCount: number;
  /** Null for a role that does not see money. */
  cost: {
    perServe: number | null;
    perServeExact: number | null;
    priced: number;
    of: number;
    complete: boolean;
    partial: number;
  } | null;
  /** Only when the caller asked for allergens. */
  allergens?: RowAllergens;
  /** Every line's own cost a serve, in recipe order; only when the caller asked for lineCosts (r114 drinks g1). */
  lineCosts?: SpendLine[];
  /** Only when the caller asked for goods. */
  goods?: DrinkGood[];
  /** Each stocked line's exact cost per serve, for a role that sees money only; never sent as is. */
  pricedLines?: PricedLine[];
}

/**
 * Dishes (ADR 0366): the list a house keeps of its plates, the figures each
 * one has at today's prices, which dishes and which house drinks use a shelf
 * item (each with the same figures), and the exact-name shelf lookup a pasted
 * recipe line proposes its link from.
 *
 * Every read is scoped to the house in the path and pages past PostgREST's
 * 1,000-row cap; a failed read is a 503 with a sentence, never an empty list
 * (ADR 0020). A role that does not see money gets no price and no cost.
 */
@Injectable()
export class DishesService {
  private readonly logger = new Logger(DishesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly recipes: RecipesService,
  ) {}

  private failed(what: string, error: unknown, sentence: string): never {
    this.logger.error(`dishes: ${what} failed: ${(error as { message?: string })?.message ?? String(error)}`);
    throw new ServiceUnavailableException(sentence);
  }

  /** Every row of a read, page by page. `read(from, to)` must order by a unique key. */
  private async all<T>(what: string, sentence: string, read: (from: number, to: number) => Read): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await read(from, from + PAGE - 1);
      if (error) this.failed(what, error, sentence);
      const rows = (data ?? []) as T[];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  /**
   * The house's dishes by name: one paged read of `dishes`, nothing priced.
   * The figures (cost a plate, allergens) are `dishFigures`, read beside it,
   * so the names show after one database round trip instead of after every
   * line of every dish is priced, and a failed pricing read never takes the
   * names away (r41 recipes audit, gaps 2 and 3; /cocktails already reads
   * its names and its figures apart).
   */
  async listDishes(restaurantId: string, role: string | null | undefined) {
    const money = seesHouseAmounts(role);
    const client = this.db.getClient();
    const dishes = await this.all<any>("dish list read", DISHES_UNREAD, (from, to) =>
      client
        .from("dishes")
        .select("id, name, menu_section, price, yield_qty_base, yield_base_unit")
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    return dishes
      .map((d) => ({
        id: d.id as string,
        name: d.name as string,
        section: (d.menu_section ?? null) as string | null,
        price: money && d.price != null ? Number(d.price) : null,
        // What one batch makes, for a house-made component (a dish with a yield); null for a plate.
        // A quantity, not money: every role reads it, as every role reads the drawn-by list.
        madeBatch:
          d.yield_qty_base != null && Number(d.yield_qty_base) > 0 && d.yield_base_unit
            ? { qtyBase: Number(d.yield_qty_base), baseUnit: d.yield_base_unit as string }
            : null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Every dish on the house's list with its figures at today's prices and its
   * allergens, for the cost, food cost and allergen columns of /dishes. The
   * same `figures` as the drawer's dish cards and the drinks' figures.
   *
   * A failed pricing read does not fail the answer: every row's cost is null,
   * `costsUnread` is true and the page says the costs could not be read,
   * while each dish still says whether it has a recipe and what allergens it
   * states (staff never read prices, so never meet this). Any other failed
   * read is a 503 with a sentence; the names, read apart, still show.
   */
  async dishFigures(restaurantId: string, role: string | null | undefined) {
    const money = seesHouseAmounts(role);
    const client = this.db.getClient();
    const dishes = await this.all<any>("dish figures list read", DISH_FIGURES_UNREAD, (from, to) =>
      client
        .from("dishes")
        .select("id, price")
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    let costsUnread = false;
    const figures = await this.figures(restaurantId, dishes.map((d) => d.id), money, DISH_FIGURES_UNREAD, "dish", {
      allergens: true,
      pricingUnread: () => {
        costsUnread = true;
      },
    });
    return {
      costsUnread,
      dishes: dishes.map((d) => ({
        dishId: d.id as string,
        price: money && d.price != null ? Number(d.price) : null,
        ...this.figureFields(figures.get(d.id)),
        allergens: figures.get(d.id)?.allergens ?? null,
      })),
    };
  }

  private figureFields(f: DishFigures | undefined) {
    return {
      hasRecipe: Boolean(f),
      yieldServes: f?.yieldServes ?? null,
      lineCount: f?.lineCount ?? 0,
      cost: f?.cost ?? null,
    };
  }

  /**
   * The figures of each dish (or drink) that has a current recipe, at today's
   * prices. One read per table (chunked by id), never one read per recipe.
   * A drink is priced exactly as a dish is, so the drawer's drink cards and
   * its dish cards can never price one good two ways.
   */
  async figures(
    restaurantId: string,
    ownerIds: string[],
    money: boolean,
    sentence: string,
    owner: RecipeOwner = "dish",
    opts: {
      allergens?: boolean;
      /** The goods each recipe pours, with no money (find a drink by a good). */
      goods?: boolean;
      /**
       * Given, a failed pricing read is not thrown: it is logged, this is
       * called, and every figure's cost is null. Absent, the read is a 503.
       */
      pricingUnread?: () => void;
      /**
       * Given, a failed goods read is not thrown: it is logged, this is called,
       * and no figure carries goods. Absent, the read is a 503. The goods read
       * is its own read of the shelf, so a failure of it never takes the
       * recipes, the allergens or the costs that were read.
       */
      goodsUnread?: () => void;
      /** Price one good at a cost the owner is trying, at every level (r113 g4); nothing is stored. */
      tried?: TriedCost;
      /** Each line's own exact cost a serve, from the same recipeCost (Where the drinks money goes). */
      lineCosts?: boolean;
    } = {},
  ): Promise<Map<string, DishFigures>> {
    const client = this.db.getClient();
    const out = new Map<string, DishFigures>();
    if (!ownerIds.length) return out;

    // Two literal column lists per table, so the read-columns guard checks each.
    const pointers: Array<{ ownerId: string; versionId: string }> = [];
    const pointerReads = await inWaves(chunks(ownerIds), (ids) =>
      owner === "dish"
        ? this.all<any>("dish pointer read", sentence, (from, to) =>
            client
              .from("recipe_current_dish")
              .select("dish_id, version_id")
              .eq("restaurant_id", restaurantId)
              .in("dish_id", ids)
              .order("dish_id", { ascending: true })
              .range(from, to),
          )
        : this.all<any>("drink pointer read", sentence, (from, to) =>
            client
              .from("recipe_current")
              .select("cocktail_id, version_id")
              .eq("restaurant_id", restaurantId)
              .in("cocktail_id", ids)
              .order("cocktail_id", { ascending: true })
              .range(from, to),
          ),
    );
    for (const rows of pointerReads) {
      for (const r of rows) pointers.push({ ownerId: owner === "dish" ? r.dish_id : r.cocktail_id, versionId: r.version_id });
    }
    const versionIds = pointers.map((p) => p.versionId);
    const versions = new Map<string, { ownerId: string; yieldServes: number }>();
    const lines = new Map<string, any[]>();
    const versionReads = await inWaves(chunks(versionIds), (ids) =>
      Promise.all([
        owner === "dish"
          ? this.all<any>("dish version read", sentence, (from, to) =>
              client
                .from("recipe_versions")
                .select("id, dish_id, yield_serves")
                .eq("restaurant_id", restaurantId)
                .in("id", ids)
                .order("id", { ascending: true })
                .range(from, to),
            )
          : this.all<any>("drink version read", sentence, (from, to) =>
              client
                .from("recipe_versions")
                .select("id, cocktail_id, yield_serves")
                .eq("restaurant_id", restaurantId)
                .in("id", ids)
                .order("id", { ascending: true })
                .range(from, to),
            ),
        this.all<any>("recipe line read", sentence, (from, to) =>
          client
            .from("recipe_lines")
            .select("id, version_id, position, label, role, inventory_id, component_dish_id, qty_base, base_unit, usable_pct")
            .eq("restaurant_id", restaurantId)
            .in("version_id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]),
    );
    for (const [v, l] of versionReads) {
      for (const r of v) {
        versions.set(r.id, { ownerId: owner === "dish" ? r.dish_id : r.cocktail_id, yieldServes: Number(r.yield_serves) });
      }
      for (const r of l) lines.set(r.version_id, [...(lines.get(r.version_id) ?? []), r]);
    }

    const items = new Map<string, any>();
    const lots = new Map<string, any>();
    const itemIds = [...new Set([...lines.values()].flat().map((l) => l.inventory_id).filter(Boolean))] as string[];
    // The allergens are read beside the pricing, never after it; a made line's
    // through its component, by the sheet's own helper (r110 g2). A failed
    // component read leaves only the recipes with a made line unread.
    const allergenRead = opts.allergens ? this.allergensOf(restaurantId, itemIds, sentence) : Promise.resolve(null);
    const madeOfLines = [...new Set([...lines.values()].flat().map((l) => l.component_dish_id).filter(Boolean))] as string[];
    const madeAllergenRead: Promise<Map<string, MadeComponent> | null> =
      opts.allergens && madeOfLines.length
        ? madeLineNutrition(client, restaurantId, madeOfLines, { figures: false }).catch((e) => {
            this.logger.error(`dishes: ${owner} component allergen read failed: ${(e as Error).message}`);
            return null;
          })
        : Promise.resolve(new Map());
    let priced = money;
    if (money) {
      let reads: Array<{ items: Map<string, any>; lots: Map<string, any> }> = [];
      try {
        reads = await inWaves(chunks(itemIds, 100), (ids) => this.recipes.readPricing(restaurantId, ids, true));
      } catch (e) {
        if (!opts.pricingUnread) {
          await allergenRead;
          this.failed(`${owner} pricing read`, e, sentence);
        }
        this.logger.error(`dishes: ${owner} pricing read failed, costs left unread: ${(e as { message?: string })?.message ?? String(e)}`);
        opts.pricingUnread();
        priced = false;
      }
      for (const read of reads) {
        read.items.forEach((v, k) => items.set(k, v));
        read.lots.forEach((v, k) => lots.set(k, v));
      }
    }
    const allergenRows = await allergenRead;
    let goodsOf: Map<string, DrinkGood[]> | null = null;
    if (opts.goods) {
      try {
        goodsOf = await this.goodsOf(restaurantId, lines, sentence);
      } catch (e) {
        if (!opts.goodsUnread) throw e;
        this.logger.error(`dishes: ${owner} goods read failed, goods left unread: ${(e as { message?: string })?.message ?? String(e)}`);
        opts.goodsUnread();
      }
    }
    const madeAllergens = await madeAllergenRead;
    // A made line is priced through its component, by the same read the drawer uses,
    // so the list and the drawer name one cost for one drink.
    const madeIds = [...new Set([...lines.values()].flat().map((l) => l.component_dish_id).filter(Boolean))] as string[];
    let components = new Map<string, { name: string; perBase: number | null }>();
    if (priced && madeIds.length) {
      try {
        components = await this.recipes.componentRates(restaurantId, madeIds, money, 1, { tried: opts.tried });
      } catch (e) {
        if (!opts.pricingUnread) this.failed(`${owner} component read`, e, sentence);
        this.logger.error(`dishes: ${owner} component read failed, costs left unread: ${(e as { message?: string })?.message ?? String(e)}`);
        opts.pricingUnread();
        priced = false;
      }
    }

    for (const p of pointers) {
      const v = versions.get(p.versionId);
      // A pointer whose version is not this house's, or not this owner's, is not read as a recipe.
      if (!v || v.ownerId !== p.ownerId) continue;
      const rows = [...(lines.get(p.versionId) ?? [])].sort((a, b) => a.position - b.position);
      const yieldServes = v.yieldServes;
      let cost: DishFigures["cost"] = null;
      let pricedLines: PricedLine[] | null = null;
      let lineCosts: SpendLine[] | null = null;
      if (priced) {
        const figured = recipeCost(
          rows.map((l) => ({
            role: l.role,
            made: l.component_dish_id ? (components.get(l.component_dish_id) ?? null) : null,
            inventoryId: l.inventory_id,
            qtyBase: Number(l.qty_base),
            baseUnit: l.base_unit as BaseUnit,
            item: (l.inventory_id && (items.get(l.inventory_id) as CostItem)) || null,
            lot: (l.inventory_id && lots.get(l.inventory_id)) || null,
            usablePct: l.usable_pct ?? null,
          })),
          yieldServes,
          opts.tried,
        );
        pricedLines = rows.flatMap((l, i) =>
          figured.lines[i].status === "untracked" ? [] : [{ inventoryId: l.inventory_id ?? null, exact: figured.lines[i].costPerServeExact }],
        );
        if (opts.lineCosts) {
          lineCosts = rows.map((l, i) => {
            const c = figured.lines[i];
            const componentId = (l.component_dish_id as string | null) ?? null;
            return {
              inventoryId: componentId ? null : ((l.inventory_id as string | null) ?? null),
              componentId,
              name: (componentId && components.get(componentId)?.name) || ((l.label as string | null) ?? ""),
              status: c.status === "untracked" ? "untracked" : c.costPerServeExact === null ? "unpriced" : "priced",
              exact: c.status === "untracked" ? null : c.costPerServeExact,
            };
          });
        }
        cost = {
          perServe: figured.perServe,
          perServeExact: figured.perServeExact,
          priced: figured.priced,
          of: figured.of,
          complete: figured.complete,
          partial: figured.partial,
        };
      }
      const figures: DishFigures = { versionId: p.versionId, yieldServes, lineCount: rows.length, cost };
      if (pricedLines) figures.pricedLines = pricedLines;
      if (lineCosts) figures.lineCosts = lineCosts;
      if (opts.allergens) figures.allergens = rowAllergens(rows, yieldServes, allergenRows, madeAllergens);
      if (goodsOf) figures.goods = goodsOf.get(p.versionId) ?? [];
      out.set(p.ownerId, figures);
    }
    return out;
  }

  /**
   * The goods each version pours: its own lines by the item's name (else the
   * line's label), then, for a made line, the goods of the component's current
   * recipe, one level, with `via` the component's name. Names only, never a
   * price; every read is house-scoped, chunked and paged, and a failed one is a
   * 503 with the sentence.
   */
  private async goodsOf(restaurantId: string, lines: Map<string, any[]>, sentence: string): Promise<Map<string, DrinkGood[]>> {
    const client = this.db.getClient();
    const every = [...lines.values()].flat();
    const madeIds = [...new Set(every.map((l) => l.component_dish_id).filter(Boolean))] as string[];
    const componentName = new Map<string, string>();
    const componentLines = new Map<string, any[]>();
    if (madeIds.length) {
      const named = await inWaves(chunks(madeIds), (ids) =>
        this.all<any>("component name read", sentence, (from, to) =>
          client.from("dishes").select("id, name").eq("restaurant_id", restaurantId).in("id", ids).order("id", { ascending: true }).range(from, to),
        ),
      );
      for (const d of named.flat()) componentName.set(d.id, d.name);
      const pointers = (
        await inWaves(chunks(madeIds), (ids) =>
          this.all<any>("component pointer read", sentence, (from, to) =>
            client
              .from("recipe_current_dish")
              .select("dish_id, version_id")
              .eq("restaurant_id", restaurantId)
              .in("dish_id", ids)
              .order("dish_id", { ascending: true })
              .range(from, to),
          ),
        )
      ).flat();
      const dishOf = new Map<string, string>(pointers.map((r) => [r.version_id as string, r.dish_id as string]));
      const read = await inWaves(chunks([...dishOf.keys()]), (ids) =>
        this.all<any>("component line read", sentence, (from, to) =>
          client
            .from("recipe_lines")
            .select("id, version_id, position, label, inventory_id")
            .eq("restaurant_id", restaurantId)
            .in("version_id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      );
      for (const l of read.flat()) componentLines.set(dishOf.get(l.version_id)!, [...(componentLines.get(dishOf.get(l.version_id)!) ?? []), l]);
    }
    const itemIds = [
      ...new Set([...every, ...[...componentLines.values()].flat()].map((l) => l.inventory_id).filter(Boolean)),
    ] as string[];
    const itemName = new Map<string, string>();
    const itemGone = new Map<string, DrinkGoodGone>();
    const itemReads = await inWaves(chunks(itemIds, 100), (ids) =>
      this.all<any>("item name read", sentence, (from, to) =>
        client
          .from("restaurant_inventory")
          .select("id, display_name, is_active, deleted_at")
          .eq("restaurant_id", restaurantId)
          .in("id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    );
    for (const i of itemReads.flat()) {
      itemName.set(i.id, i.display_name);
      itemGone.set(i.id, i.deleted_at ? "deleted" : i.is_active === false ? "archived" : null);
    }
    const goneOf = (l: any): DrinkGoodGone => (l.inventory_id ? itemGone.get(l.inventory_id) ?? null : null);

    const nameOf = (l: any) => (l.inventory_id && itemName.get(l.inventory_id)) || (l.label as string | null) || "";
    const out = new Map<string, DrinkGood[]>();
    for (const [versionId, rows] of lines) {
      const goods: DrinkGood[] = [];
      const seen = new Set<string>();
      const add = (g: DrinkGood) => {
        const key = `${g.inventoryId ?? g.name.toLowerCase()}|${g.via ?? ""}`;
        if (!g.name || seen.has(key)) return;
        seen.add(key);
        goods.push(g);
      };
      for (const l of [...rows].sort((a, b) => a.position - b.position)) {
        add({ inventoryId: l.inventory_id ?? null, name: nameOf(l), via: null, gone: goneOf(l) });
        if (!l.component_dish_id) continue;
        const via = componentName.get(l.component_dish_id) ?? (l.label as string);
        for (const c of [...(componentLines.get(l.component_dish_id) ?? [])].sort((a, b) => a.position - b.position)) {
          add({ inventoryId: c.inventory_id ?? null, name: nameOf(c), via, gone: goneOf(c) });
        }
      }
      out.set(versionId, goods);
    }
    return out;
  }

  /**
   * The allergens each item states, by item id, or null when the read failed
   * (logged; the row then says it could not be read). Chunked, at most WAVE
   * chunks at once, each paged past the 1,000-row cap.
   */
  private async allergensOf(
    restaurantId: string,
    itemIds: string[],
    sentence: string,
  ): Promise<Map<string, Array<{ allergen: string; status: string }>> | null> {
    const client = this.db.getClient();
    try {
      const reads = await inWaves(chunks(itemIds, ALLERGEN_CHUNK), (ids) =>
        this.all<any>("item allergen read", sentence, (from, to) =>
          client
            .from("item_allergens")
            .select("id, inventory_id, allergen, status")
            .eq("restaurant_id", restaurantId)
            .in("inventory_id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      );
      const out = new Map<string, Array<{ allergen: string; status: string }>>();
      for (const rows of reads) {
        for (const a of rows) out.set(a.inventory_id, [...(out.get(a.inventory_id) ?? []), { allergen: a.allergen, status: a.status }]);
      }
      return out;
    } catch {
      return null;
    }
  }

  /**
   * The item's lines in recipes, and which CURRENT recipe each belongs to:
   * the dish (or drink) of every current version that links the item. An
   * earlier version that used the item does not count: the drawer says what
   * the house makes now. Throws 404 for another house's item.
   */
  private async currentUses(restaurantId: string, itemId: string, owner: RecipeOwner, sentence: string) {
    const client = this.db.getClient();
    const item = await client
      .from("restaurant_inventory")
      .select("id, uom, bottle_size_ml, piece_grams, ml_grams, stock_live, last_counted_at")
      .eq("id", itemId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (item.error) this.failed("item read", item.error, sentence);
    if (!item.data) throw new NotFoundException(ITEM_NOT_THIS_HOUSE);
    // A 0 stock means an empty shelf only if it was counted or something was received.
    const lots = await client.from("inventory_lots").select("id").eq("restaurant_id", restaurantId).eq("inventory_id", itemId).limit(1);
    if (lots.error) this.failed("item stock read", lots.error, sentence);

    const used = await this.all<any>("item line read", sentence, (from, to) =>
      client
        .from("recipe_lines")
        .select("id, version_id, position, label, qty_entered, unit_code, qty_base, base_unit, usable_pct")
        .eq("restaurant_id", restaurantId)
        .eq("inventory_id", itemId)
        .order("id", { ascending: true })
        .range(from, to),
    );
    const versionIds = [...new Set(used.map((l) => l.version_id as string))];
    const current = new Map<string, string>(); // version -> owner
    for (const ids of chunks(versionIds)) {
      const rows =
        owner === "dish"
          ? await this.all<any>("dish pointer read", sentence, (from, to) =>
              client
                .from("recipe_current_dish")
                .select("dish_id, version_id")
                .eq("restaurant_id", restaurantId)
                .in("version_id", ids)
                .order("dish_id", { ascending: true })
                .range(from, to),
            )
          : await this.all<any>("drink pointer read", sentence, (from, to) =>
              client
                .from("recipe_current")
                .select("cocktail_id, version_id")
                .eq("restaurant_id", restaurantId)
                .in("version_id", ids)
                .order("cocktail_id", { ascending: true })
                .range(from, to),
            );
      for (const r of rows) current.set(r.version_id, owner === "dish" ? r.dish_id : r.cocktail_id);
    }
    return { item: { ...(item.data as StockItem), last_counted_at: (item.data as StockItem).last_counted_at ?? null, has_lots: (lots.data ?? []).length > 0 }, used, ownerIds: [...new Set(current.values())] };
  }

  /**
   * How many serves the stock on hand makes of one owner's current recipe
   * (r108 g11), from this item's own lines in it. Not money: every role.
   */
  private servesIn(item: StockItem, used: any[], f: DishFigures | undefined) {
    if (!f) return { servesFromStock: null, servesWhy: null };
    const lines = used
      .filter((l) => l.version_id === f.versionId)
      .map((l) => ({ qtyBase: l.qty_base, baseUnit: l.base_unit as BaseUnit, usablePct: l.usable_pct ?? null }));
    return servesFromStock(item, lines, f.yieldServes);
  }

  /** This item's own lines in one owner's current version, in recipe order. */
  private usesIn(used: any[], f: DishFigures | undefined) {
    return used
      .filter((l) => f && l.version_id === f.versionId)
      .sort((a, b) => a.position - b.position)
      .map((l) => ({ label: l.label, qtyEntered: Number(l.qty_entered), unitCode: l.unit_code }));
  }

  /**
   * Try a cost (r113 g4, DD-r112-62): every current drink and dish that uses
   * this good, directly or through a house-made component (up to
   * THROUGH_DEPTH, visited set), priced twice: at the house's own costs and
   * with the good at `unitCost` a unit of its own uom. Nothing is stored. An
   * unknown line on either side makes that side `complete: false` with no
   * cost, never a smaller one. Owner and manager only; the list price is the
   * dish's or drink's own, and the cost share is taken by the page with the
   * house's tax basis (listTax), so no tax rule is ported here.
   */
  async tryCost(restaurantId: string, itemId: string, rawUnitCost: unknown, role: string | null | undefined) {
    if (!seesHouseAmounts(role)) throw new ForbiddenException(TRY_COST_MONEY);
    const text = typeof rawUnitCost === "string" ? rawUnitCost.trim() : "";
    const unitCost = /^\d{1,9}(\.\d{1,6})?$/.test(text) ? Number(text) : Number.NaN;
    if (!(unitCost > 0)) throw new BadRequestException(TRY_COST_REFUSED);
    const S = TRY_COST_UNREAD;
    const [dishUses, drinkUses] = await Promise.all([
      this.currentUses(restaurantId, itemId, "dish", S),
      this.currentUses(restaurantId, itemId, "cocktail", S),
    ]);
    const via = new Map<string, "direct" | "component">();
    const ids = { dish: new Set<string>(dishUses.ownerIds), cocktail: new Set<string>(drinkUses.ownerIds) };
    for (const id of [...ids.dish, ...ids.cocktail]) via.set(id, "direct");
    for (const c of await this.componentUsesOfItem(restaurantId, itemId)) {
      for (const o of c.owners) {
        ids[o.kind].add(o.id);
        if (!via.has(o.id)) via.set(o.id, "component");
      }
    }
    const client = this.db.getClient();
    const named = async (kind: "dish" | "cocktail") => {
      const rows: any[] = [];
      for (const part of chunks([...ids[kind]])) {
        rows.push(
          ...(await this.all<any>(`${kind} name read`, S, (from, to) =>
            client
              .from(kind === "dish" ? "dishes" : "cocktails")
              .select(kind === "dish" ? "id, name, price" : "id, name, display_name, price")
              .eq("restaurant_id", restaurantId)
              .is("deleted_at", null)
              .in("id", part)
              .order("id", { ascending: true })
              .range(from, to),
          )),
        );
      }
      return rows;
    };
    const tried: TriedCost = { inventoryId: itemId, unitCost };
    const side = (f: DishFigures | undefined) =>
      f?.cost
        ? { perServe: f.cost.perServe, perServeExact: f.cost.perServeExact, complete: f.cost.complete, priced: f.cost.priced, of: f.cost.of }
        : { perServe: null, perServeExact: null, complete: false, priced: 0, of: 0 };
    const priced = async (kind: "dish" | "cocktail") => {
      const rows = await named(kind);
      const owners = rows.map((r) => r.id as string);
      const [before, after] = await Promise.all([
        this.figures(restaurantId, owners, true, S, kind),
        this.figures(restaurantId, owners, true, S, kind, { tried }),
      ]);
      return rows
        .filter((r) => before.has(r.id))
        .map((r) => ({
          kind: kind === "dish" ? ("dish" as const) : ("drink" as const),
          id: r.id as string,
          name: ((r.display_name as string | null)?.trim() || r.name) as string,
          price: r.price != null ? Number(r.price) : null,
          via: via.get(r.id) ?? "direct",
          before: side(before.get(r.id)),
          after: side(after.get(r.id)),
        }));
    };
    const [dishes, drinks] = await Promise.all([priced("dish"), priced("cocktail")]);
    return {
      unitCost,
      uom: (dishUses.item as { uom?: string | null }).uom ?? null,
      stored: false as const,
      recipes: [...drinks, ...dishes].sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind)),
    };
  }

  /**
   * Every current recipe that draws this good through a house-made component
   * (r110 inventory g1): the good's lines in a dish's current version, where
   * that dish is drawn by another current version, then up that chain at most
   * THROUGH_DEPTH levels with a visited set. Every read is this house's and
   * paged; the amounts are `throughOf`'s.
   */
  async componentUsesOfItem(restaurantId: string, itemId: string): Promise<ThroughComponent[]> {
    const client = this.db.getClient();
    const S = THROUGH_UNREAD;
    const good = await this.all<GraphLine & { id: string }>("through good line read", S, (from, to) =>
      client
        .from("recipe_lines")
        .select("id, version_id, qty_base, base_unit")
        .eq("restaurant_id", restaurantId)
        .eq("inventory_id", itemId)
        .order("id", { ascending: true })
        .range(from, to),
    );
    const g: ThroughGraph = {
      nodeVersion: new Map(),
      goodLines: new Map(),
      madeLines: new Map(),
      ownerOf: new Map(),
      levelOf: new Map(),
      dishes: new Map(),
      drinks: new Map(),
      serves: new Map(),
    };
    for (const l of good) g.goodLines.set(l.version_id, [...(g.goodLines.get(l.version_id) ?? []), l]);
    // Which of those versions is a dish's current one: the candidates for a component.
    const owners = await this.currentOwners(restaurantId, [...g.goodLines.keys()], S, false);
    for (const [version, o] of owners) if (o.kind === "dish") g.nodeVersion.set(o.id, version);

    let frontier = [...g.nodeVersion.keys()];
    const visited = new Set(frontier);
    for (let level = 1; level <= THROUGH_DEPTH && frontier.length; level++) {
      for (const c of frontier) g.levelOf.set(c, level);
      const drawing = (
        await inWaves(chunks(frontier), (ids) =>
          this.all<GraphLine & { id: string }>("through drawing line read", S, (from, to) =>
            client
              .from("recipe_lines")
              .select("id, version_id, component_dish_id, qty_base, base_unit")
              .eq("restaurant_id", restaurantId)
              .in("component_dish_id", ids)
              .order("id", { ascending: true })
              .range(from, to),
          ),
        )
      ).flat();
      const now = await this.currentOwners(restaurantId, [...new Set(drawing.map((l) => l.version_id))], S, true);
      const next: string[] = [];
      for (const l of drawing) {
        const o = now.get(l.version_id);
        if (!o) continue; // an older version: not what the house makes now
        g.ownerOf.set(l.version_id, o);
        g.madeLines.set(l.version_id, [...(g.madeLines.get(l.version_id) ?? []), l]);
        if (o.kind === "dish" && !visited.has(o.id)) {
          visited.add(o.id);
          next.push(o.id);
          g.nodeVersion.set(o.id, l.version_id);
        }
      }
      frontier = next;
    }
    // Nothing current draws any of them: each is a plain dish, and there is no "through" (throughOf drops them too).
    if (g.ownerOf.size === 0) return [];

    const dishIds = [...new Set([...g.nodeVersion.keys(), ...[...g.ownerOf.values()].filter((o) => o.kind === "dish").map((o) => o.id)])];
    const drinkIds = [...new Set([...g.ownerOf.values()].filter((o) => o.kind === "cocktail").map((o) => o.id))];
    const [dishRows, drinkRows, versionRows] = await Promise.all([
      inWaves(chunks(dishIds), (ids) =>
        this.all<any>("through dish read", S, (from, to) =>
          client
            .from("dishes")
            .select("id, name, yield_qty_base, yield_base_unit")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
      inWaves(chunks(drinkIds), (ids) =>
        this.all<any>("through drink read", S, (from, to) =>
          client
            .from("cocktails")
            .select("id, name, display_name")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
      inWaves(chunks([...g.ownerOf.keys()]), (ids) =>
        this.all<any>("through version read", S, (from, to) =>
          client
            .from("recipe_versions")
            .select("id, yield_serves")
            .eq("restaurant_id", restaurantId)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
    ]);
    for (const d of dishRows.flat()) {
      g.dishes.set(d.id, {
        name: d.name,
        yieldQtyBase: d.yield_qty_base == null ? null : Number(d.yield_qty_base),
        yieldBaseUnit: d.yield_base_unit ?? null,
      });
    }
    for (const d of drinkRows.flat()) g.drinks.set(d.id, (d.display_name as string | null)?.trim() || d.name);
    for (const v of versionRows.flat()) g.serves.set(v.id, v.yield_serves == null ? null : Number(v.yield_serves));
    return throughOf(g);
  }

  /**
   * Drawn by (r111 g2): the live dishes and drinks whose CURRENT recipe draws
   * this component, walked up to DRAWN_BY_DEPTH levels. Every read is this
   * house's, paged and chunked. Quantities only: every role reads it.
   */
  async drawnBy(restaurantId: string, dishId: string): Promise<{ dishId: string; name: string; drawers: Drawer[]; cycle: boolean }> {
    const client = this.db.getClient();
    const S = DRAWN_BY_UNREAD;
    const { data: target, error } = await client
      .from("dishes")
      .select("id, name")
      .eq("id", dishId)
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) this.failed("drawn-by dish read", error, S);
    if (!target) throw new NotFoundException(DISH_NOT_THIS_HOUSE);

    const g: DrawnGraph = { target: dishId, drawing: new Map(), ownerOf: new Map(), dishes: new Map(), drinks: new Map(), serves: new Map() };
    let frontier = [dishId];
    const visited = new Set(frontier);
    for (let level = 1; level <= DRAWN_BY_DEPTH && frontier.length; level++) {
      const lines = (
        await inWaves(chunks(frontier), (ids) =>
          this.all<DrawnLine & { id: string }>("drawn-by line read", S, (from, to) =>
            client
              .from("recipe_lines")
              .select("id, version_id, component_dish_id, qty_base, base_unit")
              .eq("restaurant_id", restaurantId)
              .in("component_dish_id", ids)
              .order("id", { ascending: true })
              .range(from, to),
          ),
        )
      ).flat();
      const now = await this.currentOwners(restaurantId, [...new Set(lines.map((l) => l.version_id))], S, true);
      const next: string[] = [];
      for (const l of lines) {
        const o = now.get(l.version_id);
        if (!o || !l.component_dish_id) continue; // an older version: not what the house makes now
        g.ownerOf.set(l.version_id, o);
        g.drawing.set(l.component_dish_id, [...(g.drawing.get(l.component_dish_id) ?? []), l]);
        if (o.kind === "dish" && !visited.has(o.id)) {
          visited.add(o.id);
          next.push(o.id);
        }
      }
      frontier = next;
    }
    if (g.ownerOf.size === 0) return { dishId, name: target.name, drawers: [], cycle: false };

    const dishIds = [...new Set([dishId, ...[...g.ownerOf.values()].filter((o) => o.kind === "dish").map((o) => o.id)])];
    const drinkIds = [...new Set([...g.ownerOf.values()].filter((o) => o.kind === "cocktail").map((o) => o.id))];
    const [dishRows, drinkRows, versionRows] = await Promise.all([
      inWaves(chunks(dishIds), (ids) =>
        this.all<any>("drawn-by dish read", S, (from, to) =>
          client
            .from("dishes")
            .select("id, name, yield_qty_base, yield_base_unit")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
      inWaves(chunks(drinkIds), (ids) =>
        this.all<any>("drawn-by drink read", S, (from, to) =>
          client
            .from("cocktails")
            .select("id, name, display_name")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
      inWaves(chunks([...g.ownerOf.keys()]), (ids) =>
        this.all<any>("drawn-by version read", S, (from, to) =>
          client
            .from("recipe_versions")
            .select("id, yield_serves")
            .eq("restaurant_id", restaurantId)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
    ]);
    for (const d of dishRows.flat())
      g.dishes.set(d.id, { name: d.name, yieldQtyBase: d.yield_qty_base == null ? null : Number(d.yield_qty_base), yieldBaseUnit: d.yield_base_unit ?? null });
    for (const d of drinkRows.flat()) g.drinks.set(d.id, (d.display_name as string | null)?.trim() || d.name);
    for (const v of versionRows.flat()) g.serves.set(v.id, v.yield_serves == null ? null : Number(v.yield_serves));
    return { dishId, name: target.name, ...drawnByOf(g) };
  }

  /** Who owns each version now: a dish (recipe_current_dish), and with `drinks` a house drink (recipe_current). */
  private async currentOwners(restaurantId: string, versionIds: string[], sentence: string, drinks: boolean) {
    const client = this.db.getClient();
    const out = new Map<string, { kind: "dish" | "cocktail"; id: string }>();
    await inWaves(chunks(versionIds), async (ids) => {
      const [dishPtrs, drinkPtrs] = await Promise.all([
        this.all<any>("through dish pointer read", sentence, (from, to) =>
          client
            .from("recipe_current_dish")
            .select("dish_id, version_id")
            .eq("restaurant_id", restaurantId)
            .in("version_id", ids)
            .order("dish_id", { ascending: true })
            .range(from, to),
        ),
        drinks
          ? this.all<any>("through drink pointer read", sentence, (from, to) =>
              client
                .from("recipe_current")
                .select("cocktail_id, version_id")
                .eq("restaurant_id", restaurantId)
                .in("version_id", ids)
                .order("cocktail_id", { ascending: true })
                .range(from, to),
            )
          : Promise.resolve([] as any[]),
      ]);
      for (const r of dishPtrs) out.set(r.version_id, { kind: "dish", id: r.dish_id });
      for (const r of drinkPtrs) out.set(r.version_id, { kind: "cocktail", id: r.cocktail_id });
    });
    return out;
  }

  /**
   * The dishes whose CURRENT recipe links this item (ADR 0366 item 5), each
   * with its figures and the item's own lines in it.
   */
  async dishesUsingItem(restaurantId: string, itemId: string, role: string | null | undefined) {
    const money = seesHouseAmounts(role);
    const client = this.db.getClient();
    const { item, used, ownerIds } = await this.currentUses(restaurantId, itemId, "dish", DISH_USE_UNREAD);
    if (!ownerIds.length) return { dishes: [] };

    const dishes: any[] = [];
    for (const ids of chunks(ownerIds)) {
      dishes.push(
        ...(await this.all<any>("dish read", DISH_USE_UNREAD, (from, to) =>
          client
            .from("dishes")
            .select("id, name, menu_section, price")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        )),
      );
    }
    // The recipes that draw it through a component it is in (r110 g1): a failed read is null, said, never "none".
    const [figures, through] = await Promise.all([
      this.figures(restaurantId, dishes.map((d) => d.id), money, DISH_USE_UNREAD),
      this.componentUsesOfItem(restaurantId, itemId).catch((e) => {
        if (e instanceof ServiceUnavailableException) return null;
        throw e;
      }),
    ]);
    return {
      through,
      dishes: dishes
        .map((d) => {
          const f = figures.get(d.id);
          return {
            dishId: d.id,
            name: d.name,
            section: d.menu_section ?? null,
            price: money && d.price != null ? Number(d.price) : null,
            ...this.figureFields(f),
            uses: this.usesIn(used, f),
            ...this.servesIn(item, used, f),
            // Money: owner and manager only (the figures carry no lines for staff).
            goodShare: money && f?.pricedLines ? itemShareOfServe(f.pricedLines, itemId) : null,
          };
        })
        // A pointer that moved since the lines were read leaves a dish with no line of this item: not listed.
        .filter((d) => d.uses.length > 0)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * The house's drinks whose CURRENT recipe links this item, each with the
   * same figures a dish has (cost a serve, price) and the item's own lines in
   * it, so the drawer gives a drink the cards it gives a dish. A catalogue
   * cocktail (no restaurant_id) or a deleted one is not this house's drink.
   */
  /**
   * The dishes and drinks whose CURRENT recipe uses this good, and the recipes
   * that draw it through a made component (r113 inventory g3, menu reach):
   * names only, no figures and no money. Each group is read on its own; a
   * group that could not be read is null, never [] (ADR 0067). An item not of
   * this house is a 404 from the first read.
   */
  async ownersOfItem(restaurantId: string, itemId: string) {
    const client = this.db.getClient();
    const named = async (owner: RecipeOwner, sentence: string) => {
      const { ownerIds } = await this.currentUses(restaurantId, itemId, owner, sentence);
      const out: Array<{ id: string; names: string[] }> = [];
      for (const ids of chunks(ownerIds)) {
        const rows = await this.all<any>(`${owner} name read`, sentence, (from, to) =>
          // Each table and its columns named as literals, so the schema guards read both.
          (owner === "dish"
            ? client.from("dishes").select("id, name")
            : client.from("cocktails").select("id, name, display_name"))
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        );
        for (const r of rows) out.push({ id: r.id, names: [r.display_name, r.name].filter((n): n is string => typeof n === "string" && !!n.trim()) });
      }
      return out;
    };
    const unread = (e: unknown) => {
      if (e instanceof NotFoundException) throw e;
      return null;
    };
    const [dishes, drinks, through] = await Promise.all([
      named("dish", DISH_USE_UNREAD).catch(unread),
      named("cocktail", DRINK_USE_UNREAD).catch(unread),
      this.componentUsesOfItem(restaurantId, itemId).catch(unread),
    ]);
    return { dishes, drinks, through };
  }

  async drinksUsingItem(restaurantId: string, itemId: string, role: string | null | undefined) {
    const money = seesHouseAmounts(role);
    const client = this.db.getClient();
    const { item, used, ownerIds } = await this.currentUses(restaurantId, itemId, "cocktail", DRINK_USE_UNREAD);
    if (!ownerIds.length) return { drinks: [] };

    const drinks: any[] = [];
    for (const ids of chunks(ownerIds)) {
      drinks.push(
        ...(await this.all<any>("drink read", DRINK_USE_UNREAD, (from, to) =>
          client
            .from("cocktails")
            .select("id, name, display_name, menu_section, price")
            .eq("restaurant_id", restaurantId)
            .is("deleted_at", null)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        )),
      );
    }
    const figures = await this.figures(restaurantId, drinks.map((d) => d.id), money, DRINK_USE_UNREAD, "cocktail");
    return {
      drinks: drinks
        .map((d) => {
          const f = figures.get(d.id);
          return {
            cocktailId: d.id,
            name: (d.display_name as string | null)?.trim() || d.name,
            section: d.menu_section ?? null,
            price: money && d.price != null ? Number(d.price) : null,
            ...this.figureFields(f),
            uses: this.usesIn(used, f),
            ...this.servesIn(item, used, f),
            // Money: owner and manager only (the figures carry no lines for staff).
            goodShare: money && f?.pricedLines ? itemShareOfServe(f.pricedLines, itemId) : null,
          };
        })
        .filter((d) => d.uses.length > 0)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * Every drink on the house's list with its figures at today's prices, for
   * the cost and pour cost columns of /cocktails (r28 recipes audit, gap 9).
   * The same `figures` as the drawer's drink cards, so a drink is never priced
   * two ways. One read of the list (paged), then one per table, never one per
   * drink. A role that does not see money gets no price and no cost.
   *
   * As for the dishes, a failed pricing read does not fail the answer: every
   * cost is null, `costsUnread` is true and the page says so, while each drink
   * still says whether it has a recipe and what allergens it states. The same
   * holds for the goods: a failed read of their names leaves `goodsUnread`
   * true and every drink's goods empty, while the recipes, allergens and costs
   * stay (staff, who never meet a cost, can meet this). Any other failed read
   * is a 503 with a sentence.
   */
  async drinkFigures(restaurantId: string, role: string | null | undefined) {
    const money = seesHouseAmounts(role);
    const client = this.db.getClient();
    const drinks = await this.all<any>("drink list read", DRINK_FIGURES_UNREAD, (from, to) =>
      client
        .from("cocktails")
        .select("id, price")
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    let costsUnread = false;
    let goodsUnread = false;
    const figures = await this.figures(restaurantId, drinks.map((d) => d.id), money, DRINK_FIGURES_UNREAD, "cocktail", {
      allergens: true,
      goods: true,
      pricingUnread: () => {
        costsUnread = true;
      },
      goodsUnread: () => {
        goodsUnread = true;
      },
    });
    return {
      costsUnread,
      goodsUnread,
      drinks: drinks.map((d) => ({
        cocktailId: d.id,
        price: money && d.price != null ? Number(d.price) : null,
        ...this.figureFields(figures.get(d.id)),
        allergens: figures.get(d.id)?.allergens ?? null,
        goods: figures.get(d.id)?.goods ?? [],
      })),
    };
  }

  /** Where one drink or dish is sold: current menus, till buttons, drawn by (recipe-sold-through.ts). */
  soldThrough(restaurantId: string, kind: "drink" | "dish", id: string, role: string | null | undefined) {
    return readSoldThrough(this.db.getClient(), restaurantId, kind, id, role);
  }

  /**
   * Every drink with a current recipe, as one printable card each (the spec book,
   * r108 drinks-g7): name, section, glass, method, garnish, serves, the version and
   * its date, the lines (label, amount, unit, the shelf good or made component each
   * names) and the allergens by the sheet's own rule (rowAllergens). NO MONEY for any
   * role: a book is handed round, so it carries no price, no cost and no margin, the
   * owner's too, and the answer is one for every role. Ids go in chunks of 100 and
   * every read pages past the 1,000-row cap, scoped to the house. A failed read is a
   * 503 with a sentence, never a shorter book (ADR 0020); a failed allergen read says
   * so on the card and never reads as allergen-free.
   */
  async drinkCards(restaurantId: string): Promise<{ drinks: DrinkCard[]; components: CardComponent[] }> {
    const client = this.db.getClient();
    const drinks = await this.all<any>("card drink read", DRINK_CARDS_UNREAD, (from, to) =>
      client
        .from("cocktails")
        .select("id, name, display_name, menu_section, glass, garnish, method")
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    const pointers = (
      await inWaves(chunks(drinks.map((d) => d.id), CARD_CHUNK), (ids) =>
        this.all<any>("card pointer read", DRINK_CARDS_UNREAD, (from, to) =>
          client
            .from("recipe_current")
            .select("cocktail_id, version_id")
            .eq("restaurant_id", restaurantId)
            .in("cocktail_id", ids)
            .order("cocktail_id", { ascending: true })
            .range(from, to),
        ),
      )
    ).flat();
    const versionIds = [...new Set(pointers.map((p) => p.version_id as string))];
    const versions = new Map<string, any>();
    const linesOf = new Map<string, any[]>();
    for (const [v, l] of await inWaves(chunks(versionIds, CARD_CHUNK), (ids) =>
      Promise.all([
        this.all<any>("card version read", DRINK_CARDS_UNREAD, (from, to) =>
          client
            .from("recipe_versions")
            .select("id, cocktail_id, version, yield_serves, method, glass, garnish, created_at")
            .eq("restaurant_id", restaurantId)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        this.all<any>("card line read", DRINK_CARDS_UNREAD, (from, to) =>
          client
            .from("recipe_lines")
            .select("id, version_id, position, label, role, inventory_id, component_dish_id, qty_entered, unit_code, qty_base, base_unit, usable_pct")
            .eq("restaurant_id", restaurantId)
            .in("version_id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]),
    )) {
      for (const r of v) versions.set(r.id, r);
      for (const r of l) linesOf.set(r.version_id, [...(linesOf.get(r.version_id) ?? []), r]);
    }
    const allLines = [...linesOf.values()].flat();
    const itemIds = [...new Set(allLines.map((l) => l.inventory_id).filter(Boolean))] as string[];
    const madeIds = [...new Set(allLines.map((l) => l.component_dish_id).filter(Boolean))] as string[];
    const [stated, itemNames, madeNames] = await Promise.all([
      this.allergensOf(restaurantId, itemIds, DRINK_CARDS_UNREAD),
      inWaves(chunks(itemIds, CARD_CHUNK), (ids) =>
        this.all<any>("card good read", DRINK_CARDS_UNREAD, (from, to) =>
          client
            .from("restaurant_inventory")
            .select("id, display_name")
            .eq("restaurant_id", restaurantId)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
      inWaves(chunks(madeIds, CARD_CHUNK), (ids) =>
        this.all<any>("card component read", DRINK_CARDS_UNREAD, (from, to) =>
          client
            .from("dishes")
            .select("id, name, yield_qty_base, yield_base_unit")
            .eq("restaurant_id", restaurantId)
            .in("id", ids)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ),
    ]);
    const goodName = new Map(itemNames.flat().map((r) => [r.id as string, r.display_name as string | null]));
    const madeName = new Map(madeNames.flat().map((r) => [r.id as string, r.name as string | null]));
    const versionOf = new Map(pointers.map((p) => [p.cocktail_id as string, p.version_id as string]));
    const cards: DrinkCard[] = [];
    for (const d of drinks) {
      const v = versions.get(versionOf.get(d.id) ?? "");
      // A pointer whose version is not this house's or not this drink's is not read as a recipe.
      if (!v || v.cocktail_id !== d.id) continue;
      const rows = [...(linesOf.get(v.id) ?? [])].sort((a, b) => a.position - b.position);
      const yieldServes = Number(v.yield_serves);
      cards.push({
        cocktailId: d.id as string,
        name: (d.display_name || d.name) as string,
        section: (d.menu_section ?? null) as string | null,
        glass: (v.glass ?? d.glass ?? null) as string | null,
        method: (v.method ?? d.method ?? null) as string | null,
        garnish: (v.garnish ?? d.garnish ?? null) as string | null,
        yieldServes,
        version: Number(v.version),
        versionDate: (v.created_at ?? null) as string | null,
        lines: rows.map((l) => ({
          label: (l.label ?? "") as string,
          qty: Number(l.qty_entered),
          unit: (l.unit_code ?? null) as string | null,
          name: ((l.inventory_id && goodName.get(l.inventory_id)) || (l.component_dish_id && madeName.get(l.component_dish_id)) || null) as string | null,
          role: l.role,
          inventoryId: (l.inventory_id ?? null) as string | null,
          componentId: (l.component_dish_id ?? null) as string | null,
          qtyBase: num(l.qty_base),
          baseUnit: (l.base_unit ?? null) as string | null,
          usablePct: l.role === "stocked" ? num(l.usable_pct) : null,
        })),
        allergens: rowAllergens(rows, yieldServes, stated),
        photoUrl: null,
      });
    }
    // Only components this house's lines draw, read from this house's dishes (a made line naming another house's dish finds none).
    const components: CardComponent[] = madeNames.flat().map((r) => ({
      id: r.id as string,
      name: (r.name ?? null) as string | null,
      yieldQtyBase: num(r.yield_qty_base),
      yieldBaseUnit: (r.yield_base_unit ?? null) as string | null,
    }));

    // The photos last, in one signed batch per 100 drinks; a failed photo read prints the book without them.
    const photos = await photoUrlsOf(client, restaurantId, cards.map((c) => c.cocktailId));
    for (const c of cards) c.photoUrl = photos.get(c.cocktailId) ?? null;
    return { drinks: cards, components };
  }

  /** A drink's till sales over the last 30 house days, quantities only (recipe-sold.ts). */
  drinkSold(restaurantId: string, cocktailId: string) {
    return readRecipeSold(this.db.getClient() as any, restaurantId, cocktailId);
  }

  /**
   * The menu-class card (menu-class.ts): every live drink with a till button,
   * its 30-day sales from the Sold card's own read, its cost a serve from the
   * drink figures (one cost rule) and the price before tax by the house's
   * answer. Owners and managers only (the route's guard). Every read is this
   * house's and pages past the 1,000-row cap; a failed read refuses the card
   * in words, never classes on what was read.
   */
  async drinkMenuClass(restaurantId: string, now: Date = new Date()): Promise<MenuClassReadout> {
    const client = this.db.getClient();
    const [drinks, buttons, house] = await Promise.all([
      this.all<any>("menu-class drink read", MENU_CLASS_UNREAD, (from, to) =>
        client
          .from("cocktails")
          .select("id, name, display_name, price")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      this.all<any>("menu-class till read", MENU_CLASS_UNREAD, (from, to) =>
        client
          .from("pos_item_mappings")
          .select("id, cocktail_id")
          .eq("restaurant_id", restaurantId)
          .not("cocktail_id", "is", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      client.from("restaurants").select("tax_basis").eq("id", restaurantId).maybeSingle(),
    ]);
    const z = await readHouseZone(client as any, restaurantId);
    if ("reason" in z) return { readable: false, reason: z.reason };
    const to = houseDate(now, z.zone);
    const from = addDays(to, -(MENU_CLASS_DAYS - 1));
    let sales: Awaited<ReturnType<typeof readSalesByDay>>;
    try {
      sales = await readSalesByDay(client as any, restaurantId, z.zone, from, to);
    } catch (e) {
      return { readable: false, reason: e instanceof Error ? e.message : String(e) };
    }
    let costsUnread = false;
    const figures = await this.figures(restaurantId, drinks.map((d) => d.id), true, MENU_CLASS_UNREAD, "cocktail", {
      pricingUnread: () => {
        costsUnread = true;
      },
    });
    if (costsUnread) return { readable: false, reason: "Your drinks' costs could not be read just now, so no drink is classed." };
    const atTill = new Set(buttons.map((b) => b.cocktail_id as string));
    const sold = new Map<string, { sold: number; unread: number }>();
    for (const [id, days] of sales) {
      let s = 0;
      let u = 0;
      for (const [day, cell] of days) {
        if (day < from || day > to) continue;
        s += cell[0];
        u += cell[2];
      }
      sold.set(id, { sold: Math.round(s * 1000) / 1000, unread: u });
    }
    return classifyMenu({
      drinks: drinks.map((d) => {
        const c = figures.get(d.id)?.cost;
        return {
          cocktailId: d.id,
          name: String(d.display_name || d.name || ""),
          price: d.price != null && Number.isFinite(Number(d.price)) ? Number(d.price) : null,
          costExact: c?.complete ? (c.perServeExact ?? c.perServe) : null,
          atTill: atTill.has(d.id),
        };
      }),
      sold,
      tax: listTaxOf(house.data as { tax_basis?: unknown } | null, Boolean(house.error)),
      window: { from, to, zone: z.zone },
    });
  }

  /**
   * Where the drinks money goes (r114 drinks g1): the house's goods ranked by
   * what they cost through the drinks that poured them over the last 30 house
   * days (spend-by-good.ts holds the rule and its invariant). Owners and
   * managers only: it is money. The drinks are paged; their lines are priced
   * by the SAME `figures` path as the list (one cost source, DD-r106-28); the
   * sales are recipe_sales_by_day over the house's own 30 days, the window
   * of a drink's 'Sold (30 days)'. A house with no zone is unread; a failed
   * read is a 503; a house no till button can count for any drink says so.
   */
  async drinkSpendByGood(
    restaurantId: string,
    role: string | null | undefined,
    now: Date = new Date(),
  ): Promise<({ readable: true; zone: string; from: string; to: string; days: number; source: string } & SpendTotals) | { readable: false; reason: string }> {
    if (!seesHouseAmounts(role)) throw new ForbiddenException("Where the drinks money goes is for the house's owners and managers.");
    const client = this.db.getClient();
    const drinks = await this.all<any>("spend drink read", SPEND_UNREAD, (from, to) =>
      client.from("cocktails").select("id, name").eq("restaurant_id", restaurantId).is("deleted_at", null).order("id", { ascending: true }).range(from, to),
    );
    const z = await readHouseZone(client as any, restaurantId);
    if ("reason" in z) return { readable: false, reason: z.reason };
    const to = houseDate(now, z.zone);
    const from = addDays(to, -(SOLD_DAYS - 1));
    let byDay: Awaited<ReturnType<typeof readSalesByDay>>;
    let buttons: number;
    try {
      const listed = new Set(drinks.map((d) => d.id as string));
      const [s, maps] = await Promise.all([
        readSalesByDay(client as any, restaurantId, z.zone, from, to),
        // Paged: only a button naming a drink on this list can count a serve; one naming a retired drink counts nothing (as the list's KPI).
        this.all<any>("spend button read", SPEND_UNREAD, (a, b) =>
          client.from("pos_item_mappings").select("id, cocktail_id").eq("restaurant_id", restaurantId).not("cocktail_id", "is", null).order("id", { ascending: true }).range(a, b),
        ),
      ]);
      byDay = s;
      buttons = maps.filter((m) => listed.has(m.cocktail_id as string)).length;
    } catch (e) {
      this.failed("spend sales read", e, SPEND_UNREAD);
    }

    const sales = new Map<string, DrinkSales>();
    for (const [id, days] of byDay) {
      const t = { sold: 0, given: 0, unread: 0 };
      for (const [day, [sold, given, unread]] of days) {
        if (day < from || day > to) continue;
        t.sold += sold;
        t.given += given;
        t.unread += unread;
      }
      sales.set(id, t);
    }
    // Only drinks that poured something are priced: one read per table, chunked and paged.
    const poured = drinks.filter((d) => sales.has(d.id) && (sales.get(d.id)!.unread > 0 || sales.get(d.id)!.sold > 0 || sales.get(d.id)!.given > 0));
    // No button names a listed drink and nothing on the list poured: the till could not have counted, so never an empty "nothing poured".
    if (buttons === 0 && poured.length === 0) return { readable: false, reason: NO_TILL_BUTTON_ANY };
    // A drink with an unreadable till line is left out whole, so it is never priced.
    const priceable = poured.filter((d) => sales.get(d.id)!.unread === 0).map((d) => d.id);
    const figures = await this.figures(restaurantId, priceable, true, SPEND_UNREAD, "cocktail", { goods: true, lineCosts: true });
    const madeGoods = new Map<string, string[]>();
    const input: SpendDrink[] = poured.map((d) => {
      const f = figures.get(d.id);
      const lines = f?.lineCosts ?? null;
      for (const l of lines ?? []) {
        if (!l.componentId || madeGoods.has(l.componentId)) continue;
        madeGoods.set(l.componentId, [...new Set((f?.goods ?? []).filter((g) => g.via === l.name).map((g) => g.name))]);
      }
      return { id: d.id, name: (d.name as string) ?? "", lines: f ? (lines ?? []) : null };
    });
    return { readable: true, zone: z.zone, from, to, days: SOLD_DAYS, source: SPEND_SOURCE, ...spendByGood(input, sales, madeGoods) };
  }

  /**
   * The price the house's current menu gives each dish and each drink of the
   * same name, beside the row's own price (r28 recipes audit, gap 2, slice 1;
   * the rule is in menu-price-match.ts). Reads only; nothing is linked. The
   * lists and the menu are read at once, each paged past the 1,000-row cap.
   * A role that does not see money reads nothing and is told so. A failed
   * read is a 503 with a sentence, never an empty answer.
   */
  async menuPrices(restaurantId: string, role: string | null | undefined) {
    if (!seesHouseAmounts(role)) return { amountsWithheld: true, currentMenus: null, dishes: [], drinks: [] };
    const client = this.db.getClient();
    const [dishes, drinks, menu] = await Promise.all([
      this.all<any>("dish list read", MENU_PRICES_UNREAD, (from, to) =>
        client
          .from("dishes")
          .select("id, name, price")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      this.all<any>("drink list read", MENU_PRICES_UNREAD, (from, to) =>
        client
          .from("cocktails")
          .select("id, name, display_name, price")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      readCurrentMenuLines(client, restaurantId).catch((e: unknown) => this.failed("current menu read", e, MENU_PRICES_UNREAD)),
    ]);
    if (menu.currentMenus === 0) return { amountsWithheld: false, currentMenus: 0, dishes: [], drinks: [] };
    const index = menuIndex(menu.rows as unknown as MenuLine[]);
    return {
      amountsWithheld: false,
      currentMenus: menu.currentMenus,
      dishes: dishes.map((d) => ({ dishId: d.id, menu: menuPriceFor([d.name], "dish", d.price, index) })),
      drinks: drinks.map((d) => ({ cocktailId: d.id, menu: menuPriceFor([d.display_name, d.name], "drink", d.price, index) })),
    };
  }

  /**
   * Set each named dish's price to the one price the house's current menu
   * gives its name, after the manager confirmed the list (g1 menu gap: a
   * re-uploaded menu never moved a price, and each dish needed its own confirm).
   *
   * The menu is read again here, by the same match the Menu column uses, so a
   * stale page can never write a price the menu no longer states. Only a dish
   * with ONE line and ONE price that differs from its own is written; every
   * other dish is left, with the reason in words. Every id must be a live dish
   * of this house, or nothing is written at all (404). Drinks are not touched.
   */
  async takeMenuPrices(restaurantId: string, ids: string[]) {
    const wanted = [...new Set(ids)];
    const client = this.db.getClient();
    const found = (
      await inWaves(chunks(wanted, ID_CHUNK), async (part) => {
        const { data, error } = await client
          .from("dishes")
          .select("id, name, price")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .in("id", part);
        if (error) this.failed("dish read", error, TAKE_PRICES_UNREAD);
        return (data ?? []) as any[];
      })
    ).flat();
    const byId = new Map(found.map((d) => [d.id as string, d]));
    if (wanted.some((id) => !byId.has(id))) throw new NotFoundException(DISH_NOT_THIS_HOUSE);
    const menu = await readCurrentMenuLines(client, restaurantId).catch((e: unknown) => this.failed("current menu read", e, TAKE_PRICES_UNREAD));
    const index = menuIndex(menu.rows as unknown as MenuLine[]);
    const changed: Array<{ id: string; name: string; from: number | null; to: number }> = [];
    const skipped: Array<{ id: string; name: string; why: string }> = [];
    const toWrite: Array<{ id: string; name: string; from: number | null; to: number }> = [];
    for (const id of wanted) {
      const d = byId.get(id)!;
      const own = d.price == null ? null : Number(d.price);
      const m = menu.currentMenus === 0 ? null : menuPriceFor([d.name], "dish", own, index);
      const left = (why: string) => skipped.push({ id, name: d.name, why });
      if (!m) left("The house has no current menu.");
      else if (m.found === "none") left("No line of that name is on the current menu.");
      else if (m.found === "several") left("Lines of that name on the current menu state different prices.");
      else if (m.prices.length === 0) left("The menu line of that name states no price.");
      else if (m.prices.length > 1) left("The menu line of that name states more than one price; open the dish to choose one.");
      else if (own !== null && Math.abs(own - m.prices[0]) < 0.005) left("Its price is already the menu's.");
      else toWrite.push({ id, name: d.name, from: own, to: m.prices[0] });
    }
    const now = new Date().toISOString();
    await inWaves(toWrite, async (w) => {
      const { data, error } = await client
        .from("dishes")
        .update({ price: w.to, updated_at: now })
        .eq("id", w.id)
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .select("id")
        .maybeSingle();
      if (error) {
        this.logger.error(`dishes: take menu price failed: ${error.message}`);
        skipped.push({ id: w.id, name: w.name, why: "It could not be saved just now. Nothing was changed on it." });
      } else if (!data) {
        skipped.push({ id: w.id, name: w.name, why: "It was taken off your list while this ran." });
      } else {
        changed.push(w);
      }
    });
    const order = (x: { id: string }) => wanted.indexOf(x.id);
    return { changed: changed.sort((a, b) => order(a) - order(b)), skipped: skipped.sort((a, b) => order(a) - order(b)) };
  }

  /**
   * Take the named dishes off the list when the house's current menu prints
   * no line of their name (g2 menu gap: a re-uploaded menu left every dish it
   * dropped live on /dishes, with nothing saying so).
   *
   * The menu is read again here, by the same match the Menu column uses, so a
   * stale page can never take off a dish the menu now prints; a dish with any
   * line of its name (even lines that disagree on the price) stays, and every
   * dish left says why. A house with no current menu takes nothing off. The
   * take-off is the one-dish take-off's own: soft, recipe versions kept. Every
   * id must be a live dish of this house, or nothing is touched at all (404).
   */
  async takeOffMenu(restaurantId: string, ids: string[]) {
    const wanted = [...new Set(ids)];
    const client = this.db.getClient();
    const found = (
      await inWaves(chunks(wanted, ID_CHUNK), async (part) => {
        const { data, error } = await client
          .from("dishes")
          .select("id, name, price")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .in("id", part);
        if (error) this.failed("dish read", error, TAKE_OFF_UNREAD);
        return (data ?? []) as any[];
      })
    ).flat();
    const byId = new Map(found.map((d) => [d.id as string, d]));
    if (wanted.some((id) => !byId.has(id))) throw new NotFoundException(DISH_NOT_THIS_HOUSE);
    const menu = await readCurrentMenuLines(client, restaurantId).catch((e: unknown) => this.failed("current menu read", e, TAKE_OFF_UNREAD));
    const index = menuIndex(menu.rows as unknown as MenuLine[]);
    const removed: Array<{ id: string; name: string }> = [];
    const skipped: Array<{ id: string; name: string; why: string }> = [];
    const toRemove: Array<{ id: string; name: string }> = [];
    for (const id of wanted) {
      const d = byId.get(id)!;
      const own = d.price == null ? null : Number(d.price);
      if (menu.currentMenus === 0) skipped.push({ id, name: d.name, why: "The house has no current menu." });
      else if (menuPriceFor([d.name], "dish", own, index).found !== "none") skipped.push({ id, name: d.name, why: "A line of that name is on the current menu." });
      else toRemove.push({ id, name: d.name });
    }
    // Each goes through remove_dish_if_undrawn, as the one-dish take-off does: a
    // component a current recipe draws is never offered by the menu check alone
    // (it is on no menu), so the drawn check and the row lock must run here too
    // (r112 inventory-7).
    await inWaves(toRemove, async (w) => {
      const { data, error } = await client.rpc("remove_dish_if_undrawn", { p_restaurant: restaurantId, p_dish: w.id });
      if (error) {
        this.logger.error(`dishes: take off menu failed: ${error.message}`);
        skipped.push({ ...w, why: "It could not be taken off just now. It is still on your list." });
        return;
      }
      const row = (Array.isArray(data) ? data[0] : data) as { outcome?: string } | null;
      if (row?.outcome === "removed") {
        removed.push(w);
      } else if (row?.outcome === "drawn") {
        const now = await this.drawnBy(restaurantId, w.id).catch(() => null);
        skipped.push({ ...w, why: drawnSkipped((now?.drawers ?? []).filter((d) => d.level === 1).map((d) => d.name)) });
      } else {
        skipped.push({ ...w, why: "It was already off your list." });
      }
    });
    const order = (x: { id: string }) => wanted.indexOf(x.id);
    return { removed: removed.sort((a, b) => order(a) - order(b)), skipped: skipped.sort((a, b) => order(a) - order(b)) };
  }

  /**
   * The current menu's dishes that have no dish of their name on the list
   * yet (r28 onboarding audit, gap 1, slice 3; the rule is in
   * menu-dishes.ts). The list and the menu are read at once, each paged past
   * the 1,000-row cap. `currentMenus` 0 is "no current menu", and then
   * nothing is offered. A failed read is a 503 with a sentence, never an
   * empty offer.
   */
  async menuDishes(restaurantId: string): Promise<{ currentMenus: number; dishes: MenuDish[] }> {
    const client = this.db.getClient();
    const [listed, menu] = await Promise.all([
      this.all<any>("dish list read", MENU_DISHES_UNREAD, (from, to) =>
        client
          .from("dishes")
          .select("id, name")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      readCurrentMenuLines(client, restaurantId).catch((e: unknown) => this.failed("current menu read", e, MENU_DISHES_UNREAD)),
    ]);
    if (menu.currentMenus === 0) return { currentMenus: 0, dishes: [] };
    return {
      currentMenus: menu.currentMenus,
      dishes: menuDishesNotListed(menu.rows as unknown as MenuLine[], listed.map((d) => d.name)),
    };
  }

  /**
   * Puts the named menu dishes on the list, each as `createDish` would, with
   * the menu's name, section and price. `names` are the ones the person was
   * shown; the offer is read again here, so only a name still offered is
   * made (one listed since, or gone from the menu, is `notOffered`). A name
   * the database already holds (another tab, a double click) is `already`,
   * not an error. The first other failure stops the run: what was made
   * stays made and is said, and the rest are `notAdded`, never half-said.
   *
   * MENU_DISH_BATCH dishes an insert, not one insert a dish (r36 gap 14).
   * An insert is all or nothing, so each batch is made whole, or none of it
   * is. A batch refused for a name already listed (23505: listed since the
   * offer was read) is put on one dish at a time, so that name is `already`
   * and the others are made, exactly as before. Every name asked and offered
   * ends in one of added, already or notAdded.
   */
  async addMenuDishes(restaurantId: string, names: string[]) {
    const { dishes } = await this.menuDishes(restaurantId);
    const asked = new Set(names.map(foldName));
    const offered = new Set(dishes.map((d) => foldName(d.name)));
    const take = dishes.filter((d) => asked.has(foldName(d.name)));
    const added: Array<{ id: string; name: string }> = [];
    const already: string[] = [];
    let notAdded: string[] = [];
    const client = this.db.getClient();
    const stop = (at: number, d: { name: string }, why: unknown) => {
      this.logger.error(`dishes: menu dish "${d.name}" was not added: ${(why as { message?: string })?.message ?? String(why)}`);
      notAdded = take.slice(at).map((x) => x.name);
    };
    batches: for (let c = 0; c < take.length; c += MENU_DISH_BATCH) {
      const batch = take.slice(c, c + MENU_DISH_BATCH);
      const { data, error } = await client
        .from("dishes")
        .insert(batch.map((d) => this.dishRow(restaurantId, { name: d.name, section: d.section, price: d.price })))
        .select("id, name");
      if (!error) {
        for (const r of (data ?? []) as Array<{ id: string; name: string }>) added.push({ id: r.id, name: r.name });
        continue;
      }
      if (error.code !== "23505") {
        stop(c, batch[0], error);
        break;
      }
      for (let i = c; i < c + batch.length; i++) {
        const d = take[i];
        try {
          const made = await this.createDish(restaurantId, { name: d.name, section: d.section, price: d.price });
          added.push({ id: made.id, name: made.name });
        } catch (e) {
          if (e instanceof ConflictException) {
            already.push(d.name);
            continue;
          }
          stop(i, d, e);
          break batches;
        }
      }
    }
    return {
      added,
      already,
      notAdded,
      notOffered: names.filter((n) => !offered.has(foldName(n))),
    };
  }

  /**
   * The current menu's cocktails that are not on the cocktail list yet, by
   * name or shown name (r36 recipes audit, gap 3; the rule is in
   * menu-drinks.ts). Read the way `menuDishes` reads: the list and the menu
   * at once, each paged past the 1,000-row cap; no current menu offers
   * nothing; a failed read is a 503 with a sentence, never an empty offer.
   */
  async menuDrinks(restaurantId: string): Promise<{ currentMenus: number; drinks: MenuDrink[] }> {
    const client = this.db.getClient();
    const [listed, menu] = await Promise.all([
      this.all<any>("cocktail list read", MENU_DRINKS_UNREAD, (from, to) =>
        client
          .from("cocktails")
          .select("id, name, display_name")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      readCurrentMenuLines(client, restaurantId).catch((e: unknown) => this.failed("current menu read", e, MENU_DRINKS_UNREAD)),
    ]);
    if (menu.currentMenus === 0) return { currentMenus: 0, drinks: [] };
    return {
      currentMenus: menu.currentMenus,
      drinks: menuDrinksNotListed(
        menu.rows as unknown as MenuLine[],
        listed.flatMap((c) => [c.name, c.display_name]),
      ),
    };
  }

  /**
   * Puts the named menu cocktails on the list, with the menu's name, section
   * and price and no recipe. The offer is read again here, so only a name
   * still offered is made; the rest are `notOffered`.
   *
   * ONE INSERT, not one per drink (r36 audit gap 14 was the dishes' 500
   * awaited inserts): a menu's drinks land together or not at all, so a
   * failure is "none was added", never a half-made list. `cocktails` keeps no
   * unique name, so there is no per-row conflict to sort out; a second run
   * finds the drinks listed and offers nothing. `source` is 'menu', so a
   * drink that came from the menu is never taken for one typed by hand.
   */
  async addMenuDrinks(restaurantId: string, names: string[]) {
    const { drinks } = await this.menuDrinks(restaurantId);
    const asked = new Set(names.map(foldName));
    const offered = new Set(drinks.map((d) => foldName(d.name)));
    const take = drinks.filter((d) => asked.has(foldName(d.name)));
    const notOffered = names.filter((n) => !offered.has(foldName(n)));
    if (take.length === 0) return { added: [], already: [], notAdded: [], notOffered };
    const { data, error } = await this.db
      .getClient()
      .from("cocktails")
      .insert(
        take.map((d) => ({
          // `cocktails.id` has no database default (20260817090000_cocktails.sql
          // keeps the ids its reference rows came with), so each row names its
          // own id, as BeveragesService's add does; without it every add was
          // refused as a null id (r39 walk).
          id: randomUUID(),
          // The house comes from the guarded path, never the body.
          restaurant_id: restaurantId,
          name: d.name,
          menu_section: d.section,
          price: d.price,
          source: "menu",
        })),
      )
      .select("id, name");
    if (error) {
      this.logger.error(`cocktails: the menu's ${take.length} cocktails were not added: ${error.message}`);
      throw new ServiceUnavailableException(MENU_DRINKS_NOT_ADDED);
    }
    const added = ((data ?? []) as Array<{ id: string; name: string }>).map((r) => ({ id: r.id, name: r.name }));
    return { added, already: [] as string[], notAdded: [] as string[], notOffered };
  }

  /**
   * Each pasted label's shelf item, when exactly one live item of this house
   * has the same folded name (ADR 0366 item 7). Two or more is no match, and
   * says how many: guessing between them would cost the recipe wrong.
   */
  async matchShelf(restaurantId: string, labels: string[]) {
    const client = this.db.getClient();
    const shelf = await this.all<any>("shelf read", SHELF_MATCH_UNREAD, (from, to) =>
      client
        .from("restaurant_inventory")
        .select("id, display_name, kind, uom, bottle_size_ml")
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .is("deleted_at", null)
        // A cocktail good is never an ingredient, as in the picker (r36 gap 3):
        // a pasted "Negroni" line must not link to the menu's own Negroni.
        .neq("kind", "cocktail")
        .order("id", { ascending: true })
        .range(from, to),
    );
    const byName = new Map<string, any[]>();
    for (const r of shelf) {
      if (typeof r.display_name !== "string" || !r.display_name.trim()) continue;
      const k = foldName(r.display_name);
      byName.set(k, [...(byName.get(k) ?? []), r]);
    }
    return labels.map((label) => {
      const hits = byName.get(foldName(label)) ?? [];
      const r = hits.length === 1 ? hits[0] : null;
      return {
        label,
        item: r
          ? {
              id: r.id,
              name: r.display_name,
              kind: r.kind,
              uom: r.uom,
              bottleSizeMl: r.bottle_size_ml == null ? null : Number(r.bottle_size_ml),
            }
          : null,
        sameName: hits.length,
      };
    });
  }

  private dishOut(r: any) {
    return {
      id: r.id,
      name: r.name,
      section: r.menu_section ?? null,
      price: r.price == null ? null : Number(r.price),
      description: r.description ?? null,
    };
  }

  private writeFailed(error: { code?: string; message: string }, name: string | undefined): never {
    if (error.code === "23505") throw new ConflictException(dishNameTaken(name ?? ""));
    if (error.code === "23514") throw new BadRequestException(DISH_NOT_SAVED);
    this.logger.error(`dishes: write failed: ${error.message}`);
    throw new InternalServerErrorException(DISH_NOT_SAVED);
  }

  private static text(v: string | null | undefined): string | null {
    if (v === undefined || v === null) return null;
    const t = v.trim();
    return t ? t : null;
  }

  /** The row a new dish is written as, by `createDish` and by the menu's batch alike. */
  private dishRow(restaurantId: string, dto: CreateDishDto) {
    const name = (dto.name ?? "").trim().replace(/\s+/g, " ");
    if (!name) throw new BadRequestException(DISH_NAME_NEEDED);
    return {
      restaurant_id: restaurantId,
      name,
      menu_section: DishesService.text(dto.section),
      price: dto.price ?? null,
      description: DishesService.text(dto.description),
    };
  }

  async createDish(restaurantId: string, dto: CreateDishDto) {
    const row = this.dishRow(restaurantId, dto);
    const name = row.name;
    const { data, error } = await this.db
      .getClient()
      .from("dishes")
      .insert(row)
      .select("id, name, menu_section, price, description")
      .single();
    if (error) this.writeFailed(error, name);
    return this.dishOut(data);
  }

  async updateDish(restaurantId: string, dishId: string, dto: UpdateDishDto) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    let name: string | undefined;
    if (dto.name !== undefined) {
      name = (dto.name ?? "").trim().replace(/\s+/g, " ");
      if (!name) throw new BadRequestException(DISH_NAME_NEEDED);
      patch.name = name;
    }
    if (dto.section !== undefined) patch.menu_section = DishesService.text(dto.section);
    if (dto.price !== undefined) patch.price = dto.price;
    if (dto.description !== undefined) patch.description = DishesService.text(dto.description);
    const { data, error } = await this.db
      .getClient()
      .from("dishes")
      .update(patch)
      .eq("id", dishId)
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null)
      .select("id, name, menu_section, price, description")
      .maybeSingle();
    if (error) this.writeFailed(error, name);
    if (!data) throw new NotFoundException(DISH_NOT_THIS_HOUSE);
    return this.dishOut(data);
  }

  /**
   * Say what one batch of a house-made component makes (ADR 0397), stored in the
   * unit's base (700 ml is 7000 ml10). Every price that draws the component is
   * read from this figure at the moment it is asked for, so the change prices
   * every parent again with nothing else to write. It touches no recipe line, so
   * the chain a component may sit in (no cycle, at most three deep) is exactly
   * as it was. The kind of unit is not changed silently: a component some
   * current recipe draws in millilitres is never turned into grams (the
   * database refuses that line), so that change is refused while it is drawn.
   */
  async setYield(restaurantId: string, dishId: string, dto: SetYieldDto) {
    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException(YIELD_NEEDS_AMOUNT);
    if (amount > MAX_LINE_QTY) throw new BadRequestException(yieldTooBig(dto.unit));
    const client = this.db.getClient();

    const dish = await client
      .from("dishes")
      .select("id, name, yield_base_unit")
      .eq("id", dishId)
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null)
      .maybeSingle();
    if (dish.error) this.failed("yield dish read", dish.error, YIELD_UNREAD);
    if (!dish.data) throw new NotFoundException(DISH_NOT_THIS_HOUSE);

    const conv = await client.rpc("recipe_qty_base", { p_qty: amount, p_unit: dto.unit });
    if (conv.error) this.failed("yield conversion", conv.error, YIELD_UNREAD);
    const row = (Array.isArray(conv.data) ? conv.data[0] : conv.data) as { qty_base?: unknown; base_unit?: unknown } | null;
    if (!row || row.qty_base == null || row.base_unit == null) throw new BadRequestException(YIELD_UNKNOWN_UNIT);
    const qtyBase = Number(row.qty_base);
    const baseUnit = row.base_unit as BaseUnit;
    if (!(qtyBase >= 1)) throw new BadRequestException(YIELD_TOO_SMALL);

    const was = (dish.data as { yield_base_unit: BaseUnit | null }).yield_base_unit;
    if (was && was !== baseUnit && (await this.isDrawn(restaurantId, dishId))) {
      throw new BadRequestException(yieldUnitInUse(BASE_UNIT_WORDS[was]));
    }

    const { data, error } = await client
      .from("dishes")
      .update({ yield_qty_base: qtyBase, yield_base_unit: baseUnit, updated_at: new Date().toISOString() })
      .eq("id", dishId)
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null)
      .select("id, name, yield_qty_base, yield_base_unit")
      .maybeSingle();
    // The database refuses the change too, with the lock held (a save that
    // committed a line between the read above and this write): the same sentence.
    if (error && (error as { hint?: string }).hint === "component_unit_in_use" && was) {
      throw new BadRequestException(yieldUnitInUse(BASE_UNIT_WORDS[was]));
    }
    if (error) this.writeFailed(error, undefined);
    if (!data) throw new NotFoundException(DISH_NOT_THIS_HOUSE);
    return {
      id: data.id,
      name: data.name,
      yield: { amount, unit: dto.unit, qtyBase: Number(data.yield_qty_base), baseUnit: data.yield_base_unit as BaseUnit },
    };
  }

  /**
   * Does a current recipe (a drink's or a dish's) draw this component? Old
   * versions do not count, and neither does the recipe of a drink or dish the
   * house has taken off its list: its pointer stays (a soft delete), but it can
   * no longer be opened to take the line out, so it must not hold the unit.
   */
  private async isDrawn(restaurantId: string, dishId: string): Promise<boolean> {
    const lines = await this.all<{ version_id: string }>("yield drawn read", YIELD_UNREAD, (from, to) =>
      this.db
        .getClient()
        .from("recipe_lines")
        .select("id, version_id")
        .eq("restaurant_id", restaurantId)
        .eq("component_dish_id", dishId)
        .order("id")
        .range(from, to),
    );
    const versions = [...new Set(lines.map((l) => l.version_id))];
    const client = this.db.getClient();
    const owners = [
      { pointer: "recipe_current_dish", key: "dish_id", table: "dishes" },
      { pointer: "recipe_current", key: "cocktail_id", table: "cocktails" },
    ];
    for (const part of chunks(versions)) {
      for (const o of owners) {
        const { data, error } = await client.from(o.pointer).select(`version_id, ${o.key}`).eq("restaurant_id", restaurantId).in("version_id", part);
        if (error) this.failed("yield drawn read", error, YIELD_UNREAD);
        const ids = [...new Set(((data ?? []) as unknown as Array<Record<string, string>>).map((p) => p[o.key]))];
        if (!ids.length) continue;
        const live = await client.from(o.table).select("id").eq("restaurant_id", restaurantId).is("deleted_at", null).in("id", ids);
        if (live.error) this.failed("yield drawn read", live.error, YIELD_UNREAD);
        if ((live.data ?? []).length) return true;
      }
    }
    return false;
  }

  /**
   * Take a dish off the house's list. A soft delete, like a cocktail's: its
   * recipe versions stay (they are append-only, ADR 0360) and the drawer and
   * the list stop reading it, since both filter `deleted_at`. The name is free
   * again, because the unique index covers live dishes only.
   */
  async removeDish(restaurantId: string, dishId: string) {
    // A component a current recipe draws is not taken off the list (r111 g2).
    // This read names the drawers; the remove itself runs in
    // remove_dish_if_undrawn, which locks the dish row and reads the drawing
    // lines again after the lock (r112 inventory-7), so a save that lands in
    // between is seen and wins.
    const direct = (await this.drawnBy(restaurantId, dishId)).drawers.filter((d) => d.level === 1);
    if (direct.length > 0) throw new ConflictException(drawnRefusal(direct.map((d) => d.name)));
    const { data, error } = await this.db.getClient().rpc("remove_dish_if_undrawn", { p_restaurant: restaurantId, p_dish: dishId });
    if (error) {
      this.logger.error(`dishes: remove failed: ${error.message}`);
      throw new InternalServerErrorException(DISH_NOT_REMOVED);
    }
    const row = (Array.isArray(data) ? data[0] : data) as { outcome?: string; name?: string | null } | null;
    if (row?.outcome === "drawn") {
      const now = await this.drawnBy(restaurantId, dishId).catch(() => null);
      const names = (now?.drawers ?? []).filter((d) => d.level === 1).map((d) => d.name);
      throw new ConflictException(drawnMeanwhile(names));
    }
    if (row?.outcome !== "removed") throw new NotFoundException(DISH_NOT_THIS_HOUSE);
    return { id: dishId, name: row.name ?? "", removed: true };
  }
}

/**
 * A recipe's allergens by the sheet's rule, from its lines (in recipe order)
 * and what each linked item states. Null rows: the read failed, so nothing is
 * said rather than something false.
 */
export function rowAllergens(
  rows: any[],
  yieldServes: number,
  stated: Map<string, Array<{ allergen: string; status: string }>> | null,
  made: Map<string, MadeComponent> | null = new Map(),
): RowAllergens {
  if (!stated) return { readable: false };
  // A made line's allergens are its component's: unread components leave the row unread, never free.
  if (!made && rows.some((l) => l.role === "made")) return { readable: false };
  const none = new Map();
  const sum = serveNutrition(
    rows.map((l) => toInput(l, none, none, stated, (id) => made?.get(id) ?? null)),
    yieldServes,
  );
  return { readable: true, status: sum.allergens, unstatedBy: sum.allergensUnstatedBy, unstatedGoods: sum.allergensUnstatedGoods };
}
