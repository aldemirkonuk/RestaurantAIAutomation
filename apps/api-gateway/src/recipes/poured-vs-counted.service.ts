import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { CostBasis, resolveUnitCost } from "../analytics/inventory-cost";
import { RecipesService } from "./recipes.service";

export const POURED_UNREAD = "What the drinks poured against what was counted could not be read just now.";

/**
 * Why a good carries no figure (drinks_poured_vs_counted, in the order it
 * checks). by_the_glass withholds only a good poured by the glass that is not
 * kept in whole containers; one kept in bottles or kegs is measured (byTheGlass)
 * when the book opened a container of it between the counts, else no_opens.
 */
export type PouredWithheld = "by_the_glass" | "few_counts" | "found_more" | "on_a_dish" | "till_waiting" | "no_opens";
const WITHHELD = new Set<PouredWithheld>(["by_the_glass", "few_counts", "found_more", "on_a_dish", "till_waiting", "no_opens"]);

/** One good, in its own unit (`uom`). Every figure is null when `withheld` is set. */
export interface PouredGood {
  inventoryId: string;
  name: string;
  uom: string | null;
  withheld: PouredWithheld | null;
  /**
   * Poured by the glass and kept in whole sealed containers (r115
   * drinks-r115-3): every figure is in bottles (or kegs), sealed ones gone
   * against the ones the book opened, priced per container by the one unit cost.
   */
  byTheGlass: boolean;
  /** Live dishes whose current recipe holds the good (on_a_dish). */
  dishes: number;
  /** Till lines still waiting for a drink that pours it (till_waiting). */
  waiting: number;
  since: string | null;
  until: string | null;
  /** First count + arrived - last count. */
  countedUse: number | null;
  sold: number | null;
  voidedBack: number | null;
  wasted: number | null;
  comped: number | null;
  /** sold - voidedBack + wasted + comped. */
  booked: number | null;
  /** countedUse - booked: above 0, gone without the book. */
  gap: number | null;
  /** What one unit costs, the inventory list's one answer; null when unknown. */
  unitCost: number | null;
  costBasis: CostBasis | null;
  /** gap x unitCost, to the cent; null when the gap or the cost is unknown. */
  gapCost: number | null;
  /** What each drink drew of it in the window, in `uom` (a by-the-glass good: the ml poured over the container's size). Context, not a term of the gap. */
  byDrink: Array<{ cocktailId: string | null; name: string | null; qty: number }>;
}

export interface PouredVsCounted {
  goods: PouredGood[];
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));

/**
 * What the drinks poured against what was counted, per good (r114
 * drinks-r114-1, DD-r113-48). The figure is the database's
 * (`drinks_poured_vs_counted`); the gateway only prices the gap, by the
 * inventory list's one unit cost (`readPricing` + `resolveUnitCost`), so no
 * second cost answer exists. A failed or malformed read is a 503, never an
 * empty list read as "nothing missing".
 */
@Injectable()
export class PouredVsCountedService {
  private readonly logger = new Logger(PouredVsCountedService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly recipes: RecipesService,
  ) {}

  private unread(what: string): never {
    this.logger.error(`poured vs counted: ${what}`);
    throw new ServiceUnavailableException(POURED_UNREAD);
  }

  async read(restaurantId: string): Promise<PouredVsCounted> {
    const { data, error } = await this.db.getClient().rpc("drinks_poured_vs_counted", { p_restaurant: restaurantId });
    if (error) this.unread(`read failed: ${error.message}`);
    const rows = (data as { goods?: unknown } | null)?.goods;
    if (!Array.isArray(rows)) this.unread("read returned no goods list");

    const goods: PouredGood[] = (rows as any[]).map((g) => {
      const withheld = g.withheld == null ? null : (g.withheld as PouredWithheld);
      if (withheld && !WITHHELD.has(withheld)) this.unread(`unknown reason ${String(g.withheld)}`);
      const figure = (v: unknown) => (withheld ? null : num(v));
      return {
        inventoryId: String(g.inventory_id),
        name: String(g.name ?? ""),
        uom: g.uom ?? null,
        withheld,
        byTheGlass: g.by_the_glass === true,
        dishes: Number(g.dishes ?? 0),
        waiting: Number(g.waiting ?? 0),
        since: withheld ? null : (g.since ?? null),
        until: withheld ? null : (g.until ?? null),
        countedUse: figure(g.counted_use),
        sold: figure(g.sold),
        voidedBack: figure(g.voided_back),
        wasted: figure(g.wasted),
        comped: figure(g.comped),
        booked: figure(g.booked),
        gap: figure(g.gap),
        unitCost: null,
        costBasis: null,
        gapCost: null,
        byDrink: withheld
          ? []
          : ((g.by_drink ?? []) as any[]).map((d) => ({
              cocktailId: d.cocktail_id ?? null,
              name: d.name ?? null,
              qty: Number(d.qty),
            })),
      };
    });

    // Only a measured gap is priced; a withheld good is never sent to the cost read.
    const priced = goods.filter((g) => g.gap != null);
    if (priced.length) {
      const { items, lots } = await this.recipes.readPricing(restaurantId, priced.map((g) => g.inventoryId), true);
      for (const g of priced) {
        const { unitCost, costBasis } = resolveUnitCost(items.get(g.inventoryId), lots.get(g.inventoryId));
        g.unitCost = unitCost;
        g.costBasis = costBasis;
        g.gapCost = unitCost == null ? null : Math.round((g.gap as number) * unitCost * 100) / 100;
      }
    }
    return { goods };
  }
}
