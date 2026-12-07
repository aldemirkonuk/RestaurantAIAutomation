import { restoreArrivalEntry } from "../arrival/restore-entry";
import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { readCurrentMenuLines } from "../menus/current-menu-lines";
import {
  applyAnswers,
  inferRegisters,
  isRegisterId,
  placeMenuLine,
  registerForKind,
  registersForBeverageType,
  registersForLabel,
  tallyMenuLines,
  unplacedMenuLines,
  type CurrentMenuLineTally,
  type DecidedBy,
  type InferenceInput,
  type RegisterId,
  type RegisterReadout,
  type StoredAnswer,
} from "./cellar-registers";
import type { SetCellarRegistersDto } from "./dto/cellar-registers.dto";

/** The `beverage_kind` values that map to a register; the database counts each. */
const LIBRARY_KINDS = ["wine", "beer", "spirit", "cocktail", "non_alcoholic"] as const;
/** Under PostgREST's max_rows (supabase/config.toml), so a page is never clipped. */
const BEVERAGE_PAGE = 1000;

/**
 * Which registers a house carries — read, inferred, and written.
 *
 * THE ONE RULE THIS SERVICE EXISTS TO ENFORCE. Four different sentences look
 * identical if you flatten them, and this whole file is the refusal to flatten
 * them:
 *
 *   1. "The house confirmed it does not carry beer."   → confirmed.
 *   2. "The house switched beer on itself."            → manual.
 *   3. "We read the books; there is no beer in them."  → inferred.
 *   4. "There are no books to read."                   → unknown.
 *
 * A four-register cellar drawn for every tenant collapses all four into "here
 * is your empty beer register". The readout below keeps them apart and hands
 * the difference to the page, which renders four different sentences for them.
 *
 * THE SHAPE THE FOUNDER CHOSE (2026-09-03): **infer, then confirm at
 * onboarding**, with a manual switch afterwards for a category the books cannot
 * yet see. So inference always runs — even over a house that confirmed months
 * ago — because a stale answer still has to be checkable against the shelves,
 * and because the "switched on with no rows behind it" prompt is only
 * computable by reading the books at the same moment as the answer.
 */

/** The answers table does not exist on every database yet — see `readAnswers`. */
const MISSING_RELATION_CODES = new Set(["42P01", "PGRST205", "PGRST202"]);

export interface SourceStatus {
  readable: boolean;
  /** Why not, verbatim from the driver. Null when readable. */
  reason: string | null;
  /** Rows the source returned. Null when unreadable — never 0. */
  rows: number | null;
}

export interface CellarRegistersReadout {
  restaurantId: string;
  registers: RegisterReadout[];
  /**
   * The reading count, per LINE rather than per register — the one figure a
   * register-by-register readout cannot express (see `MenuLineTally`).
   *
   * `null` when the menu could not be read at all, which is not the same
   * sentence as "no lines". `currentMenus: 0` is a house with no current
   * menu (ADR 0193), which is not the same sentence as an empty one either.
   */
  menuLines: CurrentMenuLineTally | null;
  /** Every register the house is known to carry, in vocabulary order. */
  carried: RegisterId[];
  /**
   * The page's one-line answer to "how was this decided?". `mixed` when some
   * registers are the house's own answer and others are still inferred.
   */
  decidedBy: DecidedBy | "mixed";
  sources: {
    /** The house's own recorded answers. Unreadable is not the same as none. */
    answers: SourceStatus;
    inventory: SourceStatus;
    menu: SourceStatus;
    cocktails: SourceStatus;
    /**
     * The SHARED reference catalogues, counted per register. Never evidence of
     * what this house carries — see `RegisterEvidence.catalogueRows`.
     */
    catalogue: SourceStatus;
  };
  /**
   * True while NO register has ever been confirmed by a human — the condition
   * the onboarding confirm step should appear under.
   *
   * `null` when the answers table could not be read: whether this house has
   * confirmed is then genuinely unknown, and answering `false` would suppress
   * the onboarding step for every house on a database where the migration has
   * not landed, while answering `true` would re-ask a house that already
   * confirmed. Neither is a fact, so neither is returned.
   */
  awaitingConfirmation: boolean | null;
  /** Registers that are on with nothing in the books behind them. */
  needsEvidence: RegisterId[];
  /**
   * Registers that are OFF while this house's books still hold items of the
   * kind — the seasonal-menu case. The cellar keeps showing those items under
   * a "not on the list" band rather than losing them.
   */
  stranded: RegisterId[];
  /**
   * Kinds the library's classifier emitted that none of the seven registers can
   * hold (`sake`, `cider`, `unknown`). Reported rather than dropped: a house
   * with 40 sakes and no register for them is a fact the founder should see.
   */
  unmappedKinds: Record<string, number>;
  /**
   * `beverages.beverage_type` values this build has no register for. Reported
   * rather than folded into a neighbour: the column has no CHECK constraint,
   * so an unseen value is a real possibility and silently absorbing it would
   * inflate whichever register it landed in.
   */
  unmappedCatalogueTypes: Record<string, number>;
}

interface InventoryKindRow {
  wine_name: string | null;
  master_wine_library:
    | { beverage_kind: string | null; name: string | null; primary_type: string | null }
    | { beverage_kind: string | null; name: string | null; primary_type: string | null }[]
    | null;
}

interface MenuItemRow {
  id: string;
  category: string | null;
  name: string | null;
}

/** One menu line the register reader could not place (OD-140). */
export interface UnplacedMenuLine {
  /** `menu_items.id` — the line a correction would be written against. */
  id: string;
  category: string | null;
  name: string | null;
}

/**
 * `GET /cellar/:restaurantId/registers/unplaced` — the rows behind
 * `menuLines.notPlaced`.
 *
 * `read` is the same denominator the readout prints, from the same query, so
 * the page can say "17 of the 240 lines read" without a second request. There
 * is no `null` form: a menu that could not be read is an error response, never
 * an empty list. An empty list means the reader placed every line on the
 * current menu, or, with `currentMenus: 0`, that no menu is current and there
 * was nothing to place.
 */
export interface UnplacedMenuLinesReadout {
  restaurantId: string;
  /** Menus current at this read (ADR 0193 `status = 'active'`). */
  currentMenus: number;
  read: number;
  lines: UnplacedMenuLine[];
}

interface AnswerRow {
  register: string;
  carried: boolean;
  source: string;
  confirmed_at: string | null;
}

@Injectable()
export class CellarRegistersService {
  /** Guarded seven-day restore, with expected values loaded from the sealed receipt. */
  restoreArrival(restaurantId: string, actorId: string, batchId: string, rowId: string) {
    return restoreArrivalEntry(this.dbService, "cellar", restaurantId, actorId, batchId, rowId);
  }

  private readonly logger = new Logger(CellarRegistersService.name);

  constructor(private readonly dbService: DatabaseService) {}

  async read(restaurantId: string): Promise<CellarRegistersReadout> {
    const [answers, inventory, menu, cocktails, catalogue] = await Promise.all([
      this.readAnswers(restaurantId),
      this.readInventoryKinds(restaurantId),
      this.readMenuLabels(restaurantId),
      this.countCocktails(restaurantId),
      this.readCatalogueCounts(),
    ]);

    // "Is there anything to look at?" — the question that separates "no beer"
    // from "no books". A source that FAILED does not count as evidence of
    // absence, so only readable-and-non-empty sources set this.
    const hasAnyEvidence =
      (inventory.status.rows ?? 0) > 0 ||
      (menu.status.rows ?? 0) > 0 ||
      (cocktails.status.rows ?? 0) > 0;

    const input: InferenceInput = {
      kindCounts: inventory.kindCounts,
      inventoryNameCounts: inventory.nameCounts,
      menuCounts: menu.counts,
      cocktailRows: cocktails.status.rows,
      unmappedKinds: inventory.unmappedKinds,
      catalogueCounts: catalogue.counts,
      hasAnyEvidence,
    };

    const registers = applyAnswers(inferRegisters(input), answers.map);

    const decidedKinds = new Set(registers.map((r) => r.decidedBy));
    const decidedBy: DecidedBy | "mixed" =
      decidedKinds.size === 1
        ? [...decidedKinds][0]
        : decidedKinds.has("confirmed") || decidedKinds.has("manual")
          ? "mixed"
          : decidedKinds.has("inferred")
            ? "inferred"
            : "unknown";

    return {
      restaurantId,
      registers,
      menuLines: menu.lines,
      carried: registers.filter((r) => r.carried === true).map((r) => r.id),
      decidedBy,
      awaitingConfirmation: answers.status.readable
        ? !registers.some(
            (r) => r.decidedBy === "confirmed" || r.decidedBy === "manual",
          )
        : null,
      needsEvidence: registers.filter((r) => r.needsEvidence).map((r) => r.id),
      stranded: registers
        .filter((r) => r.carried === false && (r.strandedItems ?? 0) > 0)
        .map((r) => r.id),
      sources: {
        answers: answers.status,
        inventory: inventory.status,
        menu: menu.status,
        cocktails: cocktails.status,
        catalogue: catalogue.status,
      },
      unmappedKinds: inventory.unmappedKinds,
      unmappedCatalogueTypes: catalogue.unmapped,
    };
  }

  /**
   * Write the house's answer.
   *
   * `evidence` is snapshotted from the LIVE inference at this instant, never
   * taken from the caller: a client that reports what it believed the inference
   * said is a second home for one fact, and the question that matters later
   * ("was the machine right, and did the human overrule it?") is only
   * answerable if the machine's answer was recorded by the machine.
   *
   * `confirmed_at` is set for `confirmed` and `manual` and left null for
   * `inferred`, matching the CHECK constraint in the migration. A proposal
   * written here is still a proposal.
   */
  async write(
    restaurantId: string,
    dto: SetCellarRegistersDto,
    userId: string | null,
  ): Promise<CellarRegistersReadout> {
    const before = await this.read(restaurantId);
    const byId = new Map(before.registers.map((r) => [r.id, r]));
    const now = new Date().toISOString();

    const confirmed = dto.source === "confirmed" || dto.source === "manual";

    const rows = dto.registers.map((r) => {
      const live = byId.get(r.id as RegisterId);
      return {
        restaurant_id: restaurantId,
        register: r.id,
        carried: r.carried,
        source: dto.source,
        confirmed_at: confirmed ? now : null,
        confirmed_by: confirmed ? userId : null,
        evidence: live
          ? {
              carried: live.carried,
              confidence: live.confidence,
              inventoryRows: live.evidence.inventoryRows,
              menuRows: live.evidence.menuRows,
              ...(live.evidence.listRows !== undefined ? { listRows: live.evidence.listRows } : {}),
              at: now,
            }
          : null,
        updated_at: now,
      };
    });

    const { error } = await this.dbService
      .getClient()
      .from("restaurant_cellar_registers")
      .upsert(rows, { onConflict: "restaurant_id,register" });

    if (error) {
      // Never swallowed into a success. A write that did not happen must not
      // return the readout as though it had — that is the exact shape the
      // legacy "Reorder" button had on this very page.
      this.logger.error(
        `Failed to record cellar registers for ${restaurantId}: ${error.message}`,
      );
      throw Object.assign(
        new Error(
          `The house's answer was not recorded: ${error.message}${
            MISSING_RELATION_CODES.has(String((error as { code?: string }).code))
              ? " (the restaurant_cellar_registers table is not on this database yet — the migration has not been applied)"
              : ""
          }`,
        ),
        { code: (error as { code?: string }).code },
      );
    }

    return this.read(restaurantId);
  }

  /* ── sources ─────────────────────────────────────────────────────────── */

  private async readAnswers(restaurantId: string): Promise<{
    status: SourceStatus;
    map: Map<RegisterId, StoredAnswer>;
  }> {
    const map = new Map<RegisterId, StoredAnswer>();
    const { data, error } = await this.dbService
      .getClient()
      .from("restaurant_cellar_registers")
      .select("register, carried, source, confirmed_at")
      .eq("restaurant_id", restaurantId);

    if (error) {
      // A missing table is reported as UNREADABLE, not as "nobody answered".
      // The difference matters more here than anywhere else on this page: an
      // unreadable answers table that reported "nobody has answered" would
      // silently hand every house the inference and call it the house's word —
      // and the onboarding confirm step would re-ask a house that had already
      // answered, overwriting a real decision with a guess.
      return {
        status: {
          readable: false,
          reason: MISSING_RELATION_CODES.has(
            String((error as { code?: string }).code),
          )
            ? "restaurant_cellar_registers is not on this database yet (the migration has not been applied here)"
            : error.message,
          rows: null,
        },
        map,
      };
    }

    for (const row of (data ?? []) as AnswerRow[]) {
      if (!isRegisterId(row.register)) continue;
      if (
        row.source !== "inferred" &&
        row.source !== "confirmed" &&
        row.source !== "manual"
      ) {
        // A source this build does not know is not silently treated as an
        // answer. Skipping it makes the register fall back to the live
        // inference, which is at least a claim this code can stand behind.
        continue;
      }
      map.set(row.register, {
        carried: row.carried,
        source: row.source,
        confirmedAt: row.confirmed_at ?? null,
      });
    }
    return {
      status: { readable: true, reason: null, rows: map.size },
      map,
    };
  }

  private async readInventoryKinds(restaurantId: string): Promise<{
    status: SourceStatus;
    kindCounts: Map<string, number> | null;
    nameCounts: Map<RegisterId, number> | null;
    unmappedKinds: Record<string, number>;
  }> {
    const { data, error } = await this.dbService
      .getClient()
      .from("restaurant_inventory")
      .select(
        "wine_name, master_wine_library(beverage_kind, name, primary_type)",
      )
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .is("deleted_at", null);

    if (error) {
      return {
        status: { readable: false, reason: error.message, rows: null },
        kindCounts: null,
        nameCounts: null,
        unmappedKinds: {},
      };
    }

    const kindCounts = new Map<string, number>();
    const nameCounts = new Map<RegisterId, number>();
    const unmappedKinds: Record<string, number> = {};

    for (const row of (data ?? []) as InventoryKindRow[]) {
      // PostgREST returns an embedded to-one either as an object or, on some
      // relationship shapes, as a one-element array. Both are handled rather
      // than assumed, because assuming produces a silent zero.
      const lib = Array.isArray(row.master_wine_library)
        ? (row.master_wine_library[0] ?? null)
        : row.master_wine_library;
      const kind = lib?.beverage_kind ?? null;
      const classified = kind ? registerForKind(kind) : null;
      if (kind) {
        kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
        if (kind === "sake" || kind === "cider" || kind === "unknown") {
          unmappedKinds[kind] = (unmappedKinds[kind] ?? 0) + 1;
        }
      }
      const label = [row.wine_name, lib?.name, lib?.primary_type]
        .filter(Boolean)
        .join(" ");
      for (const id of registersForLabel(label)) {
        // ONE ROW COUNTS ONCE PER REGISTER. Caught live 2026-09-03 against the
        // dev gateway: a cellar of 50 rows reported `inventoryRows: 100` for
        // Wines, because a bottle classified `wine` whose name also says "Red"
        // was credited by the classifier AND by the name. The figure printed
        // beside a register has to be a count of bottles; two signals about one
        // bottle are not two bottles.
        if (id === classified) continue;
        nameCounts.set(id, (nameCounts.get(id) ?? 0) + 1);
      }
    }

    return {
      status: { readable: true, reason: null, rows: (data ?? []).length },
      kindCounts,
      nameCounts,
      unmappedKinds,
    };
  }

  /**
   * The menu lines the register reader could not place — OD-140, founder
   * 2026-09-25: "Separate list endpoint".
   *
   * THE ANTI-DRIFT RULE. This reads the menu through `readMenuRows`, the one
   * query `readMenuLabels` also uses, and filters with `unplacedMenuLines`, the
   * one filter `tallyMenuLines` counts. So for the same menu, `lines.length`
   * here IS `menuLines.notPlaced` on `GET /cellar/:id/registers` — the spec
   * pins it. A second, hand-written "which lines are unplaced" query is the
   * drift this shape exists to prevent.
   *
   * A failed read THROWS. It is never `{ lines: [] }`, which would say "the
   * reader placed every line" about a menu nobody could open.
   */
  async readUnplaced(restaurantId: string): Promise<UnplacedMenuLinesReadout> {
    const { rows, currentMenus, error } = await this.readMenuRows(restaurantId);
    if (error) {
      throw new Error(`The menu could not be read, so the lines it could not place are unknown: ${error}`);
    }
    return {
      restaurantId,
      currentMenus,
      read: rows.length,
      lines: unplacedMenuLines(rows).map(({ id, category, name }) => ({ id, category, name })),
    };
  }

  /**
   * The one read of this house's menu lines, shared by the readout's tally and
   * the unplaced list so the two can only ever see the same rows.
   *
   * ONLY THE CURRENT MENU. A house keeps every menu it reads (ADR 0193), and
   * each kept version keeps its own `menu_items` lines. This used to read
   * every line of the house, so an archived copy of the current menu counted
   * every line twice: 267 lines read for a 134-line menu, and each register's
   * `menuRows` doubled (A-028, F-148). `readCurrentMenuLines` reads the lines
   * of the `status = 'active'` menus only, without discarded lines, paged
   * whole and in id order, so the list is stable between requests. A failed
   * read is an error here, never a shorter menu.
   *
   * What follows for a house whose only menu is a draft (ADR 0193: a draft is
   * read and kept, never chosen), stated so nobody mistakes it for a defect:
   * it has no current menu, so its unplaced-lines card says so, its ledger
   * rows lose `onMenu`, and a register that only the menu supported (cocktails
   * or non-alcoholic, say, with nothing of the kind counted in the cellar)
   * now infers `carried: false` with the basis "nothing on this menu", where
   * it used to infer `carried: true` from the draft's lines. /vendors and
   * price locks already read the current menu the same way.
   */
  private async readMenuRows(restaurantId: string): Promise<{
    rows: MenuItemRow[];
    currentMenus: number;
    error: string | null;
  }> {
    try {
      const current = await readCurrentMenuLines(
        this.dbService.getClient(),
        restaurantId,
      );
      return {
        rows: current.rows as unknown as MenuItemRow[],
        currentMenus: current.currentMenus,
        error: null,
      };
    } catch (e) {
      return {
        rows: [],
        currentMenus: 0,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  private async readMenuLabels(restaurantId: string): Promise<{
    status: SourceStatus;
    counts: Map<RegisterId, number> | null;
    lines: CurrentMenuLineTally | null;
  }> {
    const { rows, currentMenus, error } = await this.readMenuRows(restaurantId);

    if (error) {
      return {
        status: { readable: false, reason: error, rows: null },
        counts: null,
        // Null, never a row of zeroes. "We could not read the menu" printed as
        // "0 lines read, 0 placed" is the exact absence-reported-as-health
        // failure this file's header refuses everywhere else.
        lines: null,
      };
    }

    const counts = new Map<RegisterId, number>();
    for (const row of rows) {
      for (const id of placeMenuLine(row)) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }

    return {
      status: { readable: true, reason: null, rows: rows.length },
      counts,
      // Same rows, same pass, same placement rule as the counts above. The
      // tally is not a second reading of the menu — it is the first one,
      // counted per line instead of per register. `currentMenus` says
      // whether there was a current menu to read at all (ADR 0193).
      lines: { ...tallyMenuLines(rows), currentMenus },
    };
  }

  /**
   * The two shared reference catalogues, counted per register.
   *
   * `master_wine_library.beverage_kind` has been computed by trigger since
   * August (20260817060000) and was being dropped at the gateway's mapping
   * boundary, so the browser could not count the beers in a library that had
   * already classified them. `public.beverages` had no controller at all.
   * Reading both here means a register card can print a real catalogue figure
   * with ONE request instead of teaching the browser to fan out.
   *
   * Neither read is tenant-scoped, because neither table is: this is the shared
   * catalogue, and the readout labels it as such rather than letting a page
   * print it as the house's stock.
   */
  private async readCatalogueCounts(): Promise<{
    status: SourceStatus;
    counts: Map<RegisterId, number> | null;
    unmapped: Record<string, number>;
  }> {
    const client = this.dbService.getClient();
    // The library is the large one (a global catalogue), so the database counts
    // it: one head count per kind the registers know, plus the total. No row
    // crosses the wire, and PostgREST's max_rows cannot clip a count.
    const kinds = LIBRARY_KINDS;
    const [libraryTotal, ...libraryKinds] = await Promise.all([
      client.from("master_wine_library").select("beverage_kind", { count: "exact", head: true }),
      ...kinds.map((k) =>
        client
          .from("master_wine_library")
          .select("beverage_kind", { count: "exact", head: true })
          .eq("beverage_kind", k),
      ),
    ]);
    // `public.beverages` has no CHECK on its type, so the unmapped ones are
    // reported by name and must be read; the column is one short string and is
    // read in pages so a table past max_rows is never silently clipped.
    const beverageRows: { beverage_type: string | null }[] = [];
    let beverageError: { message: string } | null = null;
    for (let from = 0; ; from += BEVERAGE_PAGE) {
      const page = await client
        .from("beverages")
        .select("beverage_type")
        .is("superseded_by", null)
        .is("deleted_at", null)
        // Offset paging is only sound over a total order: without one,
        // Postgres may hand back a different row order per page (a
        // synchronised scan starts mid-table), and a type is counted twice or
        // not at all. The primary key is that order.
        .order("id", { ascending: true })
        .range(from, from + BEVERAGE_PAGE - 1);
      if (page.error) {
        beverageError = page.error;
        break;
      }
      const got = (page.data ?? []) as { beverage_type: string | null }[];
      beverageRows.push(...got);
      if (got.length < BEVERAGE_PAGE) break;
    }

    const libraryError = [libraryTotal, ...libraryKinds].find((r) => r.error)?.error ?? null;
    if (libraryError || beverageError) {
      return {
        status: {
          readable: false,
          reason:
            libraryError?.message ??
            beverageError?.message ??
            "unknown catalogue read failure",
          rows: null,
        },
        counts: null,
        unmapped: {},
      };
    }

    const counts = new Map<RegisterId, number>();
    const unmapped: Record<string, number> = {};

    kinds.forEach((k, i) => {
      const id = registerForKind(k);
      const n = libraryKinds[i].count ?? 0;
      if (id && n > 0) counts.set(id, (counts.get(id) ?? 0) + n);
    });
    for (const row of beverageRows) {
      const ids = registersForBeverageType(row.beverage_type);
      if (ids.length === 0) {
        const key = row.beverage_type ?? "(null)";
        unmapped[key] = (unmapped[key] ?? 0) + 1;
        continue;
      }
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    }

    return {
      status: {
        readable: true,
        reason: null,
        rows: (libraryTotal.count ?? 0) + beverageRows.length,
      },
      counts,
      unmapped,
    };
  }

  private async countCocktails(restaurantId: string): Promise<{ status: SourceStatus }> {
    const { count, error } = await this.dbService
      .getClient()
      .from("cocktails")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null);

    if (error) {
      return { status: { readable: false, reason: error.message, rows: null } };
    }
    return { status: { readable: true, reason: null, rows: count ?? 0 } };
  }
}
