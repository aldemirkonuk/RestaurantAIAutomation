import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { OrganizationsService } from "../organizations/organizations.service";
import { readHistoryCsv } from "./history-import";
import {
  proposePars,
  type HistoryUsage,
  type ParProposalsAnswer,
  type UsageGood,
  type UsageMapping,
} from "./history-pars";
import { glassPour } from "./pos-hub.service";
import {
  confirmedPourFrom,
  readHouseTargetMargin,
} from "../pricing/target-margin.service";

/** PostgREST answers at most this many rows a read; reads past it are paged. */
const PAGE = 1000;
/** Ids per `in` filter, so a read's URL stays short. */
const ID_CHUNK = 200;
/** The most pars one "Keep these" may write. */
export const KEEP_PARS_MAX = 500;

export interface KeepParsAnswer {
  kept: number;
  failed: Array<{ inventoryId: string; why: string }>;
}

/** Writes go in chunks of whole days, so no request carries more than this many rows (a day over it goes alone). */
export const HISTORY_CHUNK = 500;

/**
 * Cuts the sales into chunks that never split a day: the import replaces a
 * day whole, so a day sent in two calls would have its first part deleted by
 * the second.
 */
export function chunksByDay<T extends { saleDate: string }>(sales: T[], size: number): T[][] {
  const byDay = new Map<string, T[]>();
  for (const s of sales) {
    const day = byDay.get(s.saleDate);
    if (day) day.push(s);
    else byDay.set(s.saleDate, [s]);
  }
  const chunks: T[][] = [];
  let cur: T[] = [];
  for (const day of [...byDay.keys()].sort()) {
    const rows = byDay.get(day) as T[];
    if (cur.length > 0 && cur.length + rows.length > size) {
      chunks.push(cur);
      cur = [];
    }
    cur = cur.concat(rows);
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

export interface HistoryImportAnswer {
  /** Days of sales the file carried that were saved. */
  daysRead: number;
  /** Item-days saved (one per day and item). */
  salesSaved: number;
  rowsRead: number;
  /** The first 50 rows not taken, each with why. */
  refused: string[];
  refusedCount: number;
  /** Net sales were in the file but the house's money is not set. */
  netDropped: boolean;
  /** Rows whose net was written in another currency than the house's: the net was left out, the quantity kept. */
  netForeign: string[];
  netForeignCount: number;
  /**
   * Days the till itself already reported (a check on that house-day), so
   * their history was not brought in: the house's own checks are that day's
   * record, and history beside them would count its takings twice
   * (DD-r109-22 (2), DD-r110-19). Sorted, at most 50.
   */
  daysHeldByChecks: string[];
  daysHeldByChecksCount: number;
  /** Those days in words, or null when there were none. */
  daysHeldByChecksSaid: string | null;
  /** Always false: history is not a sale the shelf saw (ADR 0281, amended 2026-11-27). */
  stockMoved: false;
  /** A refusal of the whole file, in words, or null. */
  fileRefused: string | null;
  errors: string[];
}

/** The house's day today, in its own zone, or null when the zone is unset or unknown. */
export function houseDay(timeZone: string | null | undefined, now: Date): string | null {
  if (!timeZone) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return null;
  }
}

/**
 * A till's last 90 days of item sales, brought in on day one (r109 onboarding
 * g3). Owner or manager only. The sales go to `pos_sales_history` through
 * `import_pos_sales_history`, which refuses a day the till already holds
 * (DD-r110-19); never to
 * `pos_checks`: an item-day is not a check, and the till's Checks and
 * Average, the recorded days and the record-day bell all count check rows.
 * Nothing here reaches `apply_stock_movement`, `record_glass_pour` or the
 * consumption mirror, because nothing here is in the ingest path at all.
 */
@Injectable()
export class PosHistoryImportService {
  private readonly logger = new Logger(PosHistoryImportService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  async importHistory(
    userId: string,
    restaurantId: string,
    csv: unknown,
    now: Date = new Date(),
  ): Promise<HistoryImportAnswer> {
    await this.organizations.assertCanManageRestaurant(
      userId,
      restaurantId,
      "bring the till's past sales into this house",
    );
    if (typeof csv !== "string" || csv.trim() === "") {
      throw new BadRequestException("Send the till's export as text, under csv.");
    }
    const client = this.dbService.getClient();
    const { data: house, error } = await client
      .from("restaurants")
      .select("timezone, currency")
      .eq("id", restaurantId)
      .maybeSingle();
    if (error || !house) {
      throw new ServiceUnavailableException("The house could not be read just now, so nothing was read.");
    }
    const base = {
      daysRead: 0,
      salesSaved: 0,
      rowsRead: 0,
      refused: [] as string[],
      refusedCount: 0,
      netDropped: false,
      netForeign: [] as string[],
      netForeignCount: 0,
      daysHeldByChecks: [] as string[],
      daysHeldByChecksCount: 0,
      daysHeldByChecksSaid: null as string | null,
      stockMoved: false as const,
      errors: [] as string[],
    };
    const today = houseDay(house.timezone, now);
    if (!today) {
      return { ...base, fileRefused: "The house's clock is not set, so its days cannot be read. Set it in Settings first." };
    }
    const currency = typeof house.currency === "string" && house.currency ? house.currency : null;
    const reading = readHistoryCsv(csv, { todayDay: today, moneySet: currency !== null, currency });
    const answer: HistoryImportAnswer = {
      ...base,
      rowsRead: reading.rowsRead,
      refused: reading.refused,
      refusedCount: reading.refusedCount,
      netDropped: reading.netDropped,
      netForeign: reading.netForeign,
      netForeignCount: reading.netForeignCount,
      fileRefused: reading.fileRefused,
    };
    if (reading.fileRefused || reading.sales.length === 0) return answer;

    const savedDays = new Set<string>();
    const failedDays = new Set<string>();
    const heldDays = new Set<string>();
    for (const chunk of chunksByDay(reading.sales, HISTORY_CHUNK)) {
      const rows = chunk.map((s) => ({
        sale_date: s.saleDate,
        item_key: s.itemKey,
        item_name: s.itemName,
        qty: s.qty,
        net: s.net,
        currency: s.net === null ? null : currency,
        imported_by: userId,
        imported_at: now.toISOString(),
      }));
      // One transaction per chunk: each day takes the day lock a check takes,
      // and a day that already holds a check is refused, not saved.
      const { data: saved, error: writeError } = await client.rpc("import_pos_sales_history", {
        p_restaurant_id: restaurantId,
        p_rows: rows,
      });
      if (writeError) {
        this.logger.warn(`history import r=${restaurantId}: a chunk of ${rows.length} was refused: ${writeError.message}`);
        for (const s of chunk) failedDays.add(s.saleDate);
        answer.errors.push(`${rows.length} item-days were not saved just now. Send the file again; saved days are not doubled.`);
        continue;
      }
      const refusedHere = new Set<string>(Array.isArray(saved?.refused_days) ? saved.refused_days : []);
      answer.salesSaved += typeof saved?.saved === "number" ? saved.saved : 0;
      for (const s of chunk) (refusedHere.has(s.saleDate) ? heldDays : savedDays).add(s.saleDate);
    }
    // A day held by checks in any chunk keeps no history: a check's trigger
    // deleted what an earlier chunk of it saved, in the check's transaction.
    const held = [...heldDays].sort();
    answer.daysHeldByChecks = held.slice(0, 50);
    answer.daysHeldByChecksCount = held.length;
    if (held.length > 0) {
      answer.daysHeldByChecksSaid = (
        `${held.length === 1 ? "1 day already holds" : `${held.length} days already hold`} the till's own checks, so ${held.length === 1 ? "its" : "their"} history was not brought in and the checks stand: ${held.slice(0, 5).join(", ")}${held.length > 5 ? ` and ${held.length - 5} more` : ""}.`
      );
    }
    // A day with any item in a failed chunk is not whole, so it is not counted as read.
    answer.daysRead = [...savedDays].filter((d) => !failedDays.has(d) && !heldDays.has(d)).length;
    if (failedDays.size > 0) {
      const days = [...failedDays].sort();
      answer.errors.push(
        `Not every item was saved for ${days.length === 1 ? "this day" : "these days"}: ${days.slice(0, 5).join(", ")}${days.length > 5 ? ` and ${days.length - 5} more` : ""}.`,
      );
    }
    return answer;
  }

  /** The same owner-or-manager rule the import keeps, for the routes beside it. */
  async assertCanUseHistory(userId: string, restaurantId: string, action: string): Promise<void> {
    await this.organizations.assertCanManageRestaurant(userId, restaurantId, action);
  }

  /**
   * r112 onboarding g1: a week of what the house sold, per good, as a proposed
   * par. Reads only sums (history_item_usage), never raw history rows, and
   * proposes nothing it would have to guess (history-pars.ts).
   */
  async parProposals(userId: string, restaurantId: string): Promise<ParProposalsAnswer> {
    await this.assertCanUseHistory(userId, restaurantId, "read pars from the till's past sales");
    const client = this.dbService.getClient();
    const { data: usage, error } = await client.rpc("history_item_usage", { p_restaurant_id: restaurantId });
    if (error || !usage) {
      throw new ServiceUnavailableException("The till's sales could not be read just now, so no par is proposed.");
    }
    const mappings: UsageMapping[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error: mapError } = await client
        .from("pos_item_mappings")
        .select("id, source, external_item_id, item_name, inventory_id, sale_unit, sale_volume_ml")
        .eq("restaurant_id", restaurantId)
        .not("inventory_id", "is", null)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (mapError) {
        throw new ServiceUnavailableException("The till's links to your goods could not be read just now, so no par is proposed.");
      }
      mappings.push(...((data ?? []) as UsageMapping[]));
      if (!data || data.length < PAGE) break;
    }
    const ids = [...new Set(mappings.map((m) => m.inventory_id).filter((id): id is string => !!id))];
    // The pour a live sale draws (glassPour), and only when somebody stated it: the column
    // DEFAULTs to 150 (ADR 0193 F7).
    const house = await readHouseTargetMargin(client, restaurantId);
    if (house.error !== null) {
      throw new ServiceUnavailableException("The house's confirmed pour could not be read just now, so no par is proposed.");
    }
    const housePour = confirmedPourFrom(house.row);
    const goods = new Map<string, UsageGood>();
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error: goodsError } = await client
        .from("restaurant_inventory")
        .select("id, wine_name, bottle_size_ml, pour_size_ml, pour_size_confirmed_by, pour_size_confirmed_at, threshold_min, uom")
        .eq("restaurant_id", restaurantId)
        .in("id", ids.slice(i, i + ID_CHUNK));
      if (goodsError) {
        throw new ServiceUnavailableException("Your goods could not be read just now, so no par is proposed.");
      }
      for (const g of data ?? []) {
        const pour = glassPour(g, housePour);
        goods.set(g.id, {
          id: g.id,
          name: g.wine_name ?? "",
          bottle_size_ml: g.bottle_size_ml ?? null,
          pour_size_ml: pour.stated ? pour.ml : null,
          threshold_min: g.threshold_min ?? null,
          uom: g.uom ?? null,
        });
      }
    }
    return proposePars(usage as HistoryUsage, mappings, goods);
  }

  /**
   * "Keep these": the ticked pars become the goods' pars, stamped as stated by
   * the house (par_stated_at), so the first orders read them as chosen even at
   * 3 or 6. Only this house's goods are written; each good is reported.
   */
  async keepPars(
    userId: string,
    restaurantId: string,
    items: unknown,
    now: Date = new Date(),
  ): Promise<KeepParsAnswer> {
    await this.assertCanUseHistory(userId, restaurantId, "set pars from the till's past sales");
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException("Tick at least one good to keep its par.");
    }
    if (items.length > KEEP_PARS_MAX) {
      throw new BadRequestException(`Keep at most ${KEEP_PARS_MAX} pars at a time.`);
    }
    const rows = items.map((raw) => {
      const r = (raw ?? {}) as { inventoryId?: unknown; par?: unknown };
      if (typeof r.inventoryId !== "string" || !Number.isInteger(r.par) || (r.par as number) < 1 || (r.par as number) > 9999) {
        throw new BadRequestException("Each par is a good and a whole number of at least 1.");
      }
      return { inventoryId: r.inventoryId, par: r.par as number };
    });
    const client = this.dbService.getClient();
    const answer: KeepParsAnswer = { kept: 0, failed: [] };
    for (const row of rows) {
      const { data, error } = await client
        .from("restaurant_inventory")
        .update({ threshold_min: row.par, par_stated_at: now.toISOString() })
        .eq("id", row.inventoryId)
        .eq("restaurant_id", restaurantId)
        .select("id");
      if (error) {
        answer.failed.push({ inventoryId: row.inventoryId, why: "It was not saved just now. Try again." });
      } else if (!data || data.length === 0) {
        answer.failed.push({ inventoryId: row.inventoryId, why: "That good is not in this house." });
      } else {
        answer.kept += 1;
      }
    }
    return answer;
  }
}
