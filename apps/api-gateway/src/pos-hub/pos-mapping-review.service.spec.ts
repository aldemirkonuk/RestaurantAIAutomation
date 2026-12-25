import { PosMappingReviewService } from "./pos-mapping-review.service";
import { PosHubService } from "./pos-hub.service";
import { SaleUnitAnswerDto } from "./dto/pos-mapping-review.dto";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { DatabaseService } from "../database/database.service";

/**
 * Sale-unit review surface.
 *
 * Locks in the two things that make this surface safe to point at 92 live
 * mappings: the read never derives a unit (it returns the observed line price
 * and the bottle price as separate raw numbers, and says so explicitly when
 * there is no evidence at all), and the write changes `sale_unit` and nothing
 * else — the inventory link that makes a mapping worth anything must survive
 * an answer.
 */

type Row = Record<string, any>;

function makeDb(opts: {
  mappings?: Row[];
  inventory?: Row[];
  checks?: Row[];
  mappingError?: string;
}) {
  const calls = { upserts: [] as Row[], inQueries: [] as any[] };

  const client: any = {
    from(table: string) {
      if (table === "pos_item_mappings") {
        const q: any = {
          _eqs: {} as Row,
          select: () => q,
          eq: (col: string, val: any) => {
            q._eqs[col] = val;
            return q;
          },
          order: () => q,
          // PostgREST's own cap: never more than 1,000 rows per request.
          range: async (from: number, to: number) =>
            opts.mappingError
              ? { data: null, error: { message: opts.mappingError } }
              : {
                  data: (opts.mappings ?? []).slice(from, Math.min(to + 1, from + 1000)),
                  error: null,
                },
          maybeSingle: async () => {
            const row = (opts.mappings ?? []).find(
              (m) =>
                m.id === q._eqs.id && m.restaurant_id === q._eqs.restaurant_id,
            );
            return { data: row ?? null, error: null };
          },
          upsert: (row: Row) => {
            calls.upserts.push(row);
            return {
              select: () => ({
                single: async () => ({ data: { ...row }, error: null }),
              }),
            };
          },
        };
        return q;
      }

      if (table === "restaurant_inventory") {
        const q: any = {
          _eqs: {} as Row,
          select: () => q,
          eq: (col: string, val: any) => {
            q._eqs[col] = val;
            return q;
          },
          // ADR 0141, second correction: upsertItemMapping proves a named item
          // belongs to the house before it writes, with a scoped maybeSingle.
          // Honours both filters, so a row of another restaurant is not found.
          maybeSingle: async () => ({
            data:
              (opts.inventory ?? []).find(
                (i) =>
                  i.id === q._eqs.id &&
                  i.restaurant_id === q._eqs.restaurant_id,
              ) ?? null,
            error: null,
          }),
          in: async (_col: string, ids: string[]) => {
            calls.inQueries.push(ids);
            return {
              data: (opts.inventory ?? []).filter((i) => ids.includes(i.id)),
              error: null,
            };
          },
        };
        return q;
      }

      if (table === "pos_checks") {
        const q: any = {
          select: () => q,
          eq: () => q,
          not: () => q,
          order: () => q,
          // PostgREST's own cap: never more than 1,000 rows per request.
          range: async (from: number, to: number) => ({
            data: (opts.checks ?? []).slice(from, Math.min(to + 1, from + 1000)),
            error: null,
          }),
        };
        return q;
      }

      throw new Error(`unexpected table ${table}`);
    },
  };

  return {
    db: { getClient: () => client } as unknown as DatabaseService,
    calls,
  };
}

function makeService(opts: Parameters<typeof makeDb>[0] = {}) {
  const { db, calls } = makeDb(opts);
  // The real PosHubService is used, not a stub: the merge-before-write
  // contract this spec is protecting is a contract with *that* method's
  // rebuild-from-scratch behaviour, and a stub would assert nothing.
  const service = new PosMappingReviewService(db, new PosHubService(db));
  return { service, calls };
}

const RESTAURANT = "rest-1";

const mapping = (overrides: Row = {}): Row => ({
  id: "map-1",
  restaurant_id: RESTAURANT,
  source: "generic_webhook",
  external_item_id: "ext-1",
  item_name: "BORDEAUX BLEND",
  category: "wine",
  is_wine: true,
  master_wine_id: "mw-1",
  inventory_id: "inv-1",
  sale_unit: null,
  updated_at: "2026-08-11T18:39:11Z",
  ...overrides,
});

const check = (lines: Row[], closedAt: string): Row => ({
  closed_at: closedAt,
  items: lines,
});

describe("PosMappingReviewService.listNeedingSaleUnit — read shape", () => {
  it("returns only rows missing a unit, and counts the rest", async () => {
    const { service } = makeService({
      mappings: [
        mapping(),
        mapping({ id: "map-2", external_item_id: "ext-2", sale_unit: "glass" }),
      ],
      // A 'glass' answer is an answer only when the row it reaches carries a
      // pour size: that is how the import resolves it (ADR 0281).
      inventory: [
        { id: "inv-1", restaurant_id: RESTAURANT, pour_size_ml: 150 },
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items).toHaveLength(1);
    expect(res.items[0].id).toBe("map-1");
    expect(res.summary.total_mappings).toBe(2);
    expect(res.summary.needing_unit).toBe(1);
  });

  it("includes already-answered rows when asked, so an answer can be corrected", async () => {
    const { service } = makeService({
      mappings: [
        mapping(),
        mapping({ id: "map-2", external_item_id: "ext-2", sale_unit: "glass" }),
      ],
      inventory: [
        { id: "inv-1", restaurant_id: RESTAURANT, pour_size_ml: 150 },
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT, {
      includeAnswered: true,
    });

    expect(res.items).toHaveLength(2);
    expect(res.summary.needing_unit).toBe(1);
  });

  it("carries the linked inventory row so a decision needs no second screen", async () => {
    const { service } = makeService({
      mappings: [mapping()],
      inventory: [
        {
          id: "inv-1",
          wine_name: "Château Something 2018",
          bottle_size_ml: 750,
          pour_size_ml: 150,
          menu_price_current: 90,
          menu_price_glass: 18,
        },
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items[0].inventory_link).toBe("ok");
    expect(res.items[0].inventory).toEqual({
      id: "inv-1",
      wine_name: "Château Something 2018",
      bottle_size_ml: 750,
      pour_size_ml: 150,
      menu_price_current: 90,
      menu_price_glass: 18,
    });
  });

  it("reports the observed POS line price from recent closed checks", async () => {
    const { service } = makeService({
      mappings: [mapping()],
      checks: [
        check(
          [
            {
              external_item_id: "ext-1",
              name: "BORDEAUX BLEND",
              qty: 2,
              price: 18,
            },
          ],
          "2026-08-23T23:11:00Z",
        ),
        check(
          [
            {
              external_item_id: "ext-1",
              name: "BORDEAUX BLEND",
              qty: 1,
              price: 22,
            },
          ],
          "2026-08-20T21:00:00Z",
        ),
        check(
          [{ external_item_id: "other", name: "Espresso", qty: 1, price: 5 }],
          "2026-08-19T20:00:00Z",
        ),
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);
    const observed = res.items[0].observed_price;

    expect(observed.matched_by).toBe("external_item_id");
    expect(observed.line_count).toBe(2);
    expect(observed.unit_count).toBe(3);
    expect(observed.min).toBe(18);
    expect(observed.max).toBe(22);
    // Checks arrive newest-first, so `latest` is the most recent sighting.
    expect(observed.latest).toBe(18);
    expect(observed.latest_at).toBe("2026-08-23T23:11:00Z");
    expect(res.checks_scanned).toBe(3);
  });

  it("scans as many checks as asked past 1,000 (readers lane r5)", async () => {
    const many = Array.from({ length: 1800 }, (_, i) =>
      check(
        [{ external_item_id: "ext-1", name: "Raki", qty: 1, price: 20 }],
        new Date(Date.UTC(2026, 7, 1) - i * 60_000).toISOString(),
      ),
    );
    const { service } = makeService({ mappings: [mapping()], checks: many });
    const res = await service.listNeedingSaleUnit(RESTAURANT, { checkLimit: 1500 });
    expect(res.checks_scanned).toBe(1500);
  });

  it("falls back to an exact name match, the way the ingest resolver does", async () => {
    const { service } = makeService({
      mappings: [mapping({ external_item_id: "" })],
      checks: [
        check(
          [
            {
              external_item_id: null,
              name: "bordeaux blend",
              qty: 1,
              price: 19,
            },
          ],
          "2026-08-23T23:11:00Z",
        ),
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items[0].observed_price.matched_by).toBe("item_name");
    expect(res.items[0].observed_price.latest).toBe(19);
  });

  it("keeps observed price and bottle price separate and emits no derived unit", async () => {
    const { service } = makeService({
      mappings: [mapping()],
      inventory: [
        {
          id: "inv-1",
          wine_name: "Château Something 2018",
          bottle_size_ml: 750,
          pour_size_ml: 150,
          menu_price_current: 90,
          menu_price_glass: 18,
        },
      ],
      checks: [
        check(
          [
            {
              external_item_id: "ext-1",
              name: "BORDEAUX BLEND",
              qty: 1,
              price: 18,
            },
          ],
          "2026-08-23T23:11:00Z",
        ),
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);
    // Through `unknown`: SaleUnitReviewRow has no index signature, so the
    // direct cast is a type error once specs are checked (OD-97). The
    // assertion below is about absent keys, which is what this shape is for.
    const row = res.items[0] as unknown as Record<string, unknown>;

    // An $18 line against a $90 bottle is a glass — but that is the human's
    // read, not this service's. B36: no inferred unit reaches the response
    // under any name.
    expect(row.observed_price).toMatchObject({ latest: 18 });
    expect((row.inventory as Row).menu_price_current).toBe(90);
    expect(row.sale_unit).toBeNull();
    expect(row).not.toHaveProperty("suggested_unit");
    expect(row).not.toHaveProperty("inferred_sale_unit");
    expect(row).not.toHaveProperty("confidence");
    // What the import does on the next sale — a statement about
    // applyStockEffects, not a recommendation. With no volume and no unit it
    // moves nothing and queues as `no_sale_volume` (ADR 0011). The old
    // `unit_if_unanswered: "bottle"` and the hard-coded
    // `effect_if_unanswered` are both gone (ADR 0281).
    expect(row).not.toHaveProperty("unit_if_unanswered");
    expect(row).not.toHaveProperty("effect_if_unanswered");
    expect(row.next_sale).toEqual({
      kind: "depletes_nothing",
      reason: expect.any(String),
      queued_as: "no_sale_volume",
    });
  });

  it("says 'dangling' rather than blank when inventory_id resolves to nothing", async () => {
    // The live shape as of 2026-08-25: inventory_id is set on all 92 rows but
    // has no FK, and none of them resolve to a restaurant_inventory row.
    const { service } = makeService({ mappings: [mapping()], inventory: [] });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items[0].inventory_link).toBe("dangling");
    expect(res.items[0].inventory).toBeNull();
    expect(res.summary.dangling_inventory).toBe(1);
    expect(res.summary.with_inventory).toBe(0);
  });

  it("reports absent price evidence as explicit zeros, not missing fields", async () => {
    const { service } = makeService({ mappings: [mapping()], checks: [] });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items[0].observed_price).toEqual({
      matched_by: null,
      line_count: 0,
      unit_count: 0,
      min: null,
      max: null,
      latest: null,
      latest_at: null,
    });
    expect(res.summary.with_observed_price).toBe(0);
  });

  it("flags the rows that will mis-deplete on the next sale", async () => {
    const { service } = makeService({
      mappings: [
        mapping(),
        // Wine, but no inventory link — queues to pos_unresolved_lines
        // instead of reaching the unit branch at all.
        mapping({ id: "map-2", external_item_id: "ext-2", inventory_id: null }),
        // Not wine — applyStockEffects skips it before the unit matters.
        mapping({ id: "map-3", external_item_id: "ext-3", is_wine: false }),
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);
    const byId = new Map(res.items.map((r) => [r.id, r]));

    expect(byId.get("map-1")!.depletes_stock).toBe(true);
    expect(byId.get("map-2")!.depletes_stock).toBe(false);
    expect(byId.get("map-2")!.inventory_link).toBe("unmapped");
    expect(byId.get("map-3")!.depletes_stock).toBe(false);
    // Was `deplete_on_next_sale`, which claimed these rows were about to move
    // stock. They are not: ADR 0011 queues them. Since ADR 0281 the count is
    // what the import queues: map-1 names an item this house does not hold
    // and map-2 names none, so both queue as `unmapped`; map-3 is not a stock
    // line and is never queued.
    expect(res.summary).not.toHaveProperty("deplete_on_next_sale");
    expect(byId.get("map-1")!.next_sale).toMatchObject({
      kind: "depletes_nothing",
      queued_as: "unmapped",
    });
    expect(byId.get("map-2")!.next_sale).toMatchObject({
      queued_as: "unmapped",
    });
    expect(byId.get("map-3")!.next_sale).toMatchObject({ queued_as: null });
    expect(res.summary.queue_on_next_sale).toBe(2);
  });

  it("orders decidable rows first", async () => {
    const { service } = makeService({
      mappings: [
        mapping({
          id: "no-evidence",
          external_item_id: "ext-9",
          item_name: "AAA",
        }),
        mapping({
          id: "has-price",
          external_item_id: "ext-1",
          item_name: "ZZZ",
        }),
      ],
      checks: [
        check(
          [{ external_item_id: "ext-1", name: "ZZZ", qty: 1, price: 18 }],
          "2026-08-23T23:11:00Z",
        ),
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items.map((r) => r.id)).toEqual(["has-price", "no-evidence"]);
  });

  it("scopes the inventory read to the mapping's own restaurant", async () => {
    const { service, calls } = makeService({ mappings: [mapping()] });

    await service.listNeedingSaleUnit(RESTAURANT);

    // inventory_id carries no FK, so a cross-tenant id must read as dangling
    // rather than surfacing another restaurant's bottle price as evidence.
    expect(calls.inQueries).toEqual([["inv-1"]]);
  });

  // ADR 0281 reads every mapping's inventory, so the id list grows with the
  // menu: it is read in bounded chunks, and no row is lost between them.
  it("reads a large menu's inventory in bounded chunks", async () => {
    const n = 320;
    const ids = Array.from({ length: n }, (_, i) => `inv-${i}`);
    const { service, calls } = makeService({
      mappings: ids.map((id, i) =>
        mapping({
          id: `map-${i}`,
          external_item_id: `ext-${i}`,
          inventory_id: id,
        }),
      ),
      inventory: ids.map((id) => ({
        id,
        restaurant_id: RESTAURANT,
        bottle_size_ml: 750,
      })),
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT, {
      includeAnswered: true,
    });

    expect(calls.inQueries.map((q: string[]) => q.length)).toEqual([
      150, 150, 20,
    ]);
    expect(res.summary.dangling_inventory).toBe(0);
    expect(res.items.every((r) => r.inventory_link === "ok")).toBe(true);
  });

  // A-041 (ADR 0281): the review read the mapping without sale_volume_ml and
  // called every unlabelled row unanswered and depleting nothing, while the
  // import reads the volume first and pours it. 57 glass, single and carafe
  // buttons were reported as moving no stock while their sales took it out.
  it("reads a mapping the way the import does: a volume with no label is answered", async () => {
    const { service } = makeService({
      mappings: [
        mapping({ id: "glass-150", sale_volume_ml: 150 }),
        mapping({
          id: "single-50",
          external_item_id: "ext-2",
          sale_volume_ml: 50,
        }),
        mapping({
          id: "bottle-750",
          external_item_id: "ext-3",
          sale_volume_ml: 750,
        }),
        mapping({ id: "nothing", external_item_id: "ext-4" }),
      ],
      inventory: [
        {
          id: "inv-1",
          restaurant_id: RESTAURANT,
          bottle_size_ml: 750,
          pour_size_ml: 150,
        },
      ],
    });

    const all = await service.listNeedingSaleUnit(RESTAURANT, {
      includeAnswered: true,
    });
    const byId = new Map(all.items.map((r) => [r.id, r]));

    expect(byId.get("glass-150")!.sale_volume_ml).toBe(150);
    expect(byId.get("glass-150")!.next_sale).toEqual({
      kind: "volume",
      ml: 150,
    });
    expect(byId.get("single-50")!.next_sale).toEqual({
      kind: "volume",
      ml: 50,
    });
    expect(byId.get("bottle-750")!.next_sale).toEqual({ kind: "whole_bottle" });
    expect(byId.get("nothing")!.next_sale).toMatchObject({
      kind: "depletes_nothing",
      queued_as: "no_sale_volume",
    });
    expect(all.summary.needing_unit).toBe(1);
    expect(all.summary.queue_on_next_sale).toBe(1);

    const open = await service.listNeedingSaleUnit(RESTAURANT);
    expect(open.items.map((r) => r.id)).toEqual(["nothing"]);
  });

  it("a 'glass' label is not an answer while the inventory row has no pour size", async () => {
    const { service } = makeService({
      mappings: [mapping({ sale_unit: "glass" })],
      inventory: [
        { id: "inv-1", restaurant_id: RESTAURANT, bottle_size_ml: 750 },
      ],
    });

    const res = await service.listNeedingSaleUnit(RESTAURANT);

    expect(res.items.map((r) => r.id)).toEqual(["map-1"]);
    expect(res.items[0].next_sale).toMatchObject({
      kind: "depletes_nothing",
      queued_as: "no_sale_volume",
      reason: expect.stringContaining("pour_size_ml"),
    });
  });

  it("surfaces a read failure instead of returning an empty review", async () => {
    const { service } = makeService({ mappingError: "connection reset" });

    await expect(service.listNeedingSaleUnit(RESTAURANT)).rejects.toThrow(
      "connection reset",
    );
  });
});

// ADR 0141, second correction: the item every fixture mapping names is this
// restaurant's own, so the ownership check in upsertItemMapping admits it.
const HOUSE_ITEMS: Row[] = [{ id: "inv-1", restaurant_id: RESTAURANT }];

describe("PosMappingReviewService.setSaleUnit — write validation", () => {
  it("writes the unit the human sent, and only that column", async () => {
    const { service, calls } = makeService({ inventory: HOUSE_ITEMS, mappings: [mapping()] });

    const result = await service.setSaleUnit(RESTAURANT, "map-1", "glass");

    expect(calls.upserts).toHaveLength(1);
    const written = calls.upserts[0];
    expect(written.sale_unit).toBe("glass");
    // The merge that keeps upsertItemMapping's rebuild-from-scratch behaviour
    // from wiping the row: without these, is_wine goes false and the
    // inventory link goes null, and the mapping stops depleting anything.
    expect(written.is_wine).toBe(true);
    expect(written.inventory_id).toBe("inv-1");
    expect(written.master_wine_id).toBe("mw-1");
    expect(written.category).toBe("wine");
    expect(written.source).toBe("generic_webhook");
    expect(written.external_item_id).toBe("ext-1");
    expect(written.item_name).toBe("BORDEAUX BLEND");
    expect(written.restaurant_id).toBe(RESTAURANT);
    expect(result).toMatchObject({
      mapping_id: "map-1",
      ok: true,
      sale_unit: "glass",
      previous_sale_unit: null,
    });
  });

  // Rewritten for ADR 0011, which was decided while this surface was being
  // built. `sale_unit` is no longer the two-value enum this test was written
  // against — it is an open human label (half_bottle, magnum, carafe, taster,
  // flight, …) and `sale_volume_ml` carries the arithmetic. So "bottles" and
  // "Glass " are now ACCEPTED: they are odd labels, not invalid ones, and
  // rejecting a restaurant's own vocabulary was never the point. What is still
  // rejected is input that is malformed rather than merely unusual — a blank
  // label renders as "mapped" in this very UI while meaning nothing.
  it("accepts an open label, and still rejects a malformed one", async () => {
    const { service, calls } = makeService({ inventory: HOUSE_ITEMS, mappings: [mapping()] });

    await expect(
      service.setSaleUnit(RESTAURANT, "map-1", "half_bottle" as any),
    ).resolves.toMatchObject({ ok: true, sale_unit: "half_bottle" });
    expect(calls.upserts).toHaveLength(1);

    for (const malformed of ["", "   ", "x".repeat(33)]) {
      await expect(
        service.setSaleUnit(RESTAURANT, "map-1", malformed as any),
      ).rejects.toThrow(/sale_unit/);
    }
    // Still one — the malformed attempts wrote nothing.
    expect(calls.upserts).toHaveLength(1);
  });

  it("refuses to write a mapping belonging to another restaurant", async () => {
    const { service, calls } = makeService({
      inventory: HOUSE_ITEMS,
      mappings: [mapping({ restaurant_id: "someone-else" })],
    });

    await expect(
      service.setSaleUnit(RESTAURANT, "map-1", "bottle"),
    ).rejects.toThrow(/not found for this restaurant/);
    expect(calls.upserts).toHaveLength(0);
  });

  it("refuses an unknown mapping id instead of creating a row", async () => {
    const { service, calls } = makeService({ inventory: HOUSE_ITEMS, mappings: [mapping()] });

    await expect(
      service.setSaleUnit(RESTAURANT, "map-missing", "bottle"),
    ).rejects.toThrow(/not found for this restaurant/);
    expect(calls.upserts).toHaveLength(0);
  });

  it("keeps the mapping's sale_volume_ml: answering a unit must not wipe the volume the import reads first", async () => {
    const { service, calls } = makeService({
      inventory: HOUSE_ITEMS,
      mappings: [mapping({ sale_volume_ml: 150 })],
    });

    await service.setSaleUnit(RESTAURANT, "map-1", "glass");

    expect(calls.upserts[0].sale_volume_ml).toBe(150);
  });

  it("reports the previous unit when an answer is corrected", async () => {
    const { service } = makeService({
      inventory: HOUSE_ITEMS,
      mappings: [mapping({ sale_unit: "bottle" })],
    });

    const result = await service.setSaleUnit(RESTAURANT, "map-1", "glass");

    expect(result.previous_sale_unit).toBe("bottle");
    expect(result.sale_unit).toBe("glass");
  });
});

describe("PosMappingReviewService.setSaleUnitBatch", () => {
  it("takes a volume, null to clear it, or neither to keep it", async () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    const mappings = [mapping({ id, sale_volume_ml: 750 })];
    const { service, calls } = makeService({ inventory: HOUSE_ITEMS, mappings });
    for (const extra of [{ sale_volume_ml: 180 }, { sale_volume_ml: null }, {}]) {
      const answer = plainToInstance(SaleUnitAnswerDto, { mapping_id: id, sale_unit: "glass", ...extra });
      expect(validateSync(answer, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
      await service.setSaleUnitBatch(RESTAURANT, [answer]);
    }
    expect(calls.upserts.map((u) => u.sale_volume_ml)).toEqual([180, null, 750]);
  });

  it("applies each answer independently and reports per-entry outcomes", async () => {
    const { service, calls } = makeService({
      inventory: HOUSE_ITEMS,
      mappings: [
        mapping(),
        mapping({ id: "map-2", external_item_id: "ext-2" }),
      ],
    });

    const res = await service.setSaleUnitBatch(RESTAURANT, [
      { mapping_id: "map-1", sale_unit: "glass" },
      { mapping_id: "map-missing", sale_unit: "bottle" },
      { mapping_id: "map-2", sale_unit: "bottle" },
    ]);

    // A bad id in the middle must not discard the good answers around it.
    expect(res.updated).toBe(2);
    expect(res.failed).toBe(1);
    expect(calls.upserts.map((u) => u.sale_unit)).toEqual(["glass", "bottle"]);
    expect(res.results[1]).toMatchObject({
      mapping_id: "map-missing",
      ok: false,
    });
    expect(res.results[1].error).toMatch(/not found/);
  });
});

/**
 * The unresolved-line queue, read (POS lens defect 1).
 *
 * `pos_unresolved_lines` has had a writer since B20 and no reader anywhere in
 * the product: the SPA calls exactly two pos-hub routes (`providers`,
 * `status`). Measured on Sim Meyhouse: 39 open rows, 38 of them mezes and
 * coffee filed as "unmapped wine", invisible to the owner. A queue nobody can
 * see is the same as a dropped line — B20's whole point was that it must not be.
 */
describe("PosMappingReviewService.listUnresolvedLines", () => {
  let pages: Array<[number, number]> = [];
  function makeQueueService(rows: Row[], readError?: string, failFrom = 0) {
    pages = [];
    const client: any = {
      from(table: string) {
        if (table !== "pos_unresolved_lines")
          throw new Error(`unexpected table ${table}`);
        const q: any = {
          select: () => q,
          eq: () => q,
          order: () => q,
          range: async (from: number, to: number) => {
            pages.push([from, to]);
            if (readError && from >= failFrom)
              return { data: null, error: { message: readError } };
            // PostgREST's own cap: never more than 1,000 rows per request.
            return { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null };
          },
        };
        return q;
      },
    };
    const db = { getClient: () => client } as unknown as DatabaseService;
    return new PosMappingReviewService(db, new PosHubService(db));
  }

  const line = (o: Row = {}): Row => ({
    id: "u1",
    restaurant_id: RESTAURANT,
    source: "generic_webhook",
    external_check_id: "chk-1",
    external_item_id: "ext-1",
    item_name: "Haydari",
    qty: 1,
    price: 12,
    reason: "unmapped",
    mapped_inventory_id: null,
    resolved: false,
    created_at: "2026-09-03T05:00:00.000Z",
    raw: {},
    ...o,
  });

  it("groups repeat sightings of one button into a single row to answer", async () => {
    const service = makeQueueService([
      line({ id: "u1", external_check_id: "chk-1" }),
      line({ id: "u2", external_check_id: "chk-2", qty: 2 }),
      line({
        id: "u3",
        external_item_id: "ext-2",
        item_name: "Alvear Solera 1927",
        reason: "no_sale_volume",
        mapped_inventory_id: "inv-9",
      }),
    ]);

    const res = await service.listUnresolvedLines(RESTAURANT);

    expect(res.items).toHaveLength(2);
    const haydari = res.items.find((i) => i.item_name === "Haydari")!;
    expect(haydari.occurrences).toBe(2);
    expect(haydari.qty_total).toBe(3);
    expect(haydari.reason).toBe("unmapped");
    expect(res.summary.open_lines).toBe(3);
    expect(res.summary.unmapped).toBe(2);
    expect(res.summary.no_sale_volume).toBe(1);
  });

  // Readers lane r5: one .limit(2000) was cut at PostgREST's 1,000, so
  // `truncated` could never be true and a floor read as a total.
  it("reads past 1,000 open lines, whole, and is not truncated under the cap", async () => {
    const many = Array.from({ length: 1500 }, (_, i) =>
      line({ id: `u${i}`, external_check_id: `chk-${i}` }),
    );
    const res = await makeQueueService(many).listUnresolvedLines(RESTAURANT);
    expect(res.summary.open_lines).toBe(1500);
    expect(res.summary.truncated).toBe(false);
    expect(pages).toEqual([[0, 999], [1000, 1999]]);
  });

  it("says truncated when the queue holds more than it reads", async () => {
    const many = Array.from({ length: 2500 }, (_, i) =>
      line({ id: `u${i}`, external_check_id: `chk-${i}` }),
    );
    const res = await makeQueueService(many).listUnresolvedLines(RESTAURANT);
    expect(res.summary.open_lines).toBe(2000);
    expect(res.summary.truncated).toBe(true);
  });

  it("a second page that fails fails the read, never a part queue", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => line({ id: `u${i}` }));
    await expect(
      makeQueueService(many, "connection reset", 1000).listUnresolvedLines(RESTAURANT),
    ).rejects.toThrow(/connection reset/);
  });

  it("reports a failed read as a failed read, never as an empty queue (ADR 0067)", async () => {
    const service = makeQueueService([], "connection reset");
    await expect(service.listUnresolvedLines(RESTAURANT)).rejects.toThrow(
      /connection reset/,
    );
  });
});

describe("buttons linked to a drink or a dish", () => {
  const dishButton = {
    id: "map-dish",
    restaurant_id: "r-1",
    source: "generic_webhook",
    external_item_id: "ext-dish",
    item_name: "Adana kebap",
    is_wine: false,
    inventory_id: null,
    cocktail_id: null,
    dish_id: "d0d0d0d0-0000-4000-8000-000000000001",
    sale_unit: null,
    sale_volume_ml: null,
  };

  it("are not asked for a sale unit, and say their sale draws the recipe", async () => {
    const { service } = makeService({ mappings: [dishButton] });
    const waiting = await service.listNeedingSaleUnit("r-1");
    expect(waiting.summary.needing_unit).toBe(0);
    expect(waiting.summary.queue_on_next_sale).toBe(0);
    const all = await service.listNeedingSaleUnit("r-1", { includeAnswered: true });
    expect(all.items[0].next_sale).toEqual({ kind: "recipe" });
  });

  it("keep the dish when somebody answers a sale unit on them", async () => {
    const { db, calls } = makeDb({ mappings: [dishButton] });
    const upsertItemMapping = jest.fn(async (_r: string, m: any) => m);
    const service = new PosMappingReviewService(db, { upsertItemMapping } as any);
    await service.setSaleUnit("r-1", "map-dish", "portion" as any);
    expect(calls.upserts).toHaveLength(0);
    expect(upsertItemMapping.mock.calls[0][1].dish_id).toBe(dishButton.dish_id);
  });

  it("are counted past the first thousand mappings", async () => {
    const mappings = Array.from({ length: 1500 }, (_, i) => ({
      ...dishButton,
      id: `map-${i}`,
      external_item_id: `ext-${i}`,
    }));
    const { service } = makeService({ mappings });
    const out = await service.listNeedingSaleUnit("r-1");
    expect(out.summary.total_mappings).toBe(1500);
  });
});
