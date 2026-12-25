import { CatalogMatcherService } from "./catalog-matcher.service";
import { DatabaseService } from "../database/database.service";
import { PosHubService } from "./pos-hub.service";
import { PosHubController } from "./pos-hub.controller";
import { HttpException } from "@nestjs/common";

/**
 * Catalog matcher (SimPOS testbed plan, decisions D32-39).
 *
 * Locks in: external id / SKU tiers beat trigram, a vintage/size mismatch
 * caps confidence below the auto threshold (substitution, never silently
 * merged), a tie at the top score never auto-maps even if it clears 0.9,
 * and anything short of a confident unambiguous match lands in the review
 * queue rather than getting silently written or dropped.
 */

type Row = Record<string, any>;

const RESTAURANT_ID = "sim-rest-1";

function makeFakeSupabase(initial: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = JSON.parse(JSON.stringify(initial));

  function from(table: string) {
    const filters: Array<[string, any]> = [];
    const inFilters: Array<[string, any[]]> = [];
    const notNullFilters: string[] = [];
    let pendingInsert: Row | null = null;
    let pendingUpdate: Row | null = null;
    let page: [number, number] | null = null;

    const matches = (row: Row) =>
      filters.every(([c, v]) => row[c] === v) &&
      inFilters.every(([c, vals]) => vals.includes(row[c])) &&
      notNullFilters.every((c) => row[c] != null);

    // Insert/update are deferred until a terminal call (then/maybeSingle/
    // single), because eq() filters chained *after* .update(...) must be
    // in place before the mutation is applied — mirroring real query builders.
    const apply = (): Row[] => {
      if (pendingInsert) {
        tables[table] = [...(tables[table] || []), pendingInsert];
        return [pendingInsert];
      }
      if (pendingUpdate) {
        const changed: Row[] = [];
        tables[table] = (tables[table] || []).map((r) => {
          if (!matches(r)) return r;
          const next = { ...r, ...pendingUpdate };
          changed.push(next);
          return next;
        });
        return changed;
      }
      const found = (tables[table] || []).filter(matches);
      return page ? found.slice(page[0], page[1] + 1) : found;
    };

    const api: any = {
      select() {
        return api;
      },
      eq(col: string, val: any) {
        filters.push([col, val]);
        return api;
      },
      in(col: string, vals: any[]) {
        inFilters.push([col, vals]);
        return api;
      },
      not(col: string, op: string, _val: any) {
        if (op === "is") notNullFilters.push(col);
        return api;
      },
      order() {
        return api;
      },
      range(from: number, to: number) {
        page = [from, to];
        return api;
      },
      insert(payload: Row) {
        pendingInsert = payload;
        return api;
      },
      update(payload: Row) {
        pendingUpdate = payload;
        return api;
      },
      maybeSingle: async () => {
        const rows = apply();
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
        const rows = apply();
        return rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { message: "not found" } };
      },
      then(resolve: any) {
        resolve({ data: apply(), error: null });
      },
    };
    return api;
  }

  return { client: { from } as any, tables };
}

function makeService(
  candidates: Row[],
  posCatalog: Row[],
  extraTables: Record<string, Row[]> = {},
) {
  const { client, tables } = makeFakeSupabase({
    simpos_catalog: posCatalog,
    pos_item_mappings: [],
    pos_catalog_match_proposals: [],
    ...extraTables,
  });
  const dbService = {
    getClient: () => client,
    getRestaurantInventory: async () => candidates,
  } as unknown as DatabaseService;

  const upsertItemMapping = jest.fn(
    async (_restaurantId: string, mapping: any) => mapping,
  );
  const posHub = { upsertItemMapping } as unknown as PosHubService;

  const service = new CatalogMatcherService(dbService, posHub);
  return { service, upsertItemMapping, tables, client };
}

const inv = (overrides: Row = {}): Row => ({
  id: "inv-1",
  master_wine_id: "mw-1",
  wine_name: "Opus One",
  master_wine_library: { producer: "Opus One Winery", vintage: 2018 },
  bottle_size_ml: 750,
  pos_sku: null,
  sku: null,
  internal_sku: null,
  sku_aliases: null,
  ...overrides,
});

const posItem = (overrides: Row = {}): Row => ({
  restaurant_id: RESTAURANT_ID,
  external_item_id: "ext-1",
  wine_name: "Opus One",
  producer: "Opus One Winery",
  vintage: 2018,
  size_ml: 750,
  is_active: true,
  ...overrides,
});

describe("CatalogMatcherService.pullAndMatch", () => {
  it("throws for a source with no wired pull implementation", async () => {
    const { service } = makeService([], []);
    await expect(service.pullAndMatch(RESTAURANT_ID, "toast")).rejects.toThrow(
      /not implemented/,
    );
  });

  it("auto-maps an exact pos_sku match at high confidence", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem({ wine_name: "Totally Different Name Text" })],
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.autoMapped).toHaveLength(1);
    expect(summary.autoMapped[0].inventoryId).toBe("inv-1");
    expect(upsertItemMapping).toHaveBeenCalledWith(
      RESTAURANT_ID,
      expect.objectContaining({
        inventory_id: "inv-1",
        master_wine_id: "mw-1",
      }),
    );
  });

  it("queues a strong trigram match as a proposal — text alone never auto-applies", async () => {
    // Mirrors line-matcher.ts's own rule: trigram is capped below the auto
    // threshold even on an exact name match, because a wrong link is worse
    // than no link and two different wines from the same producer can share
    // almost all their words.
    const { service, upsertItemMapping } = makeService([inv()], [posItem()]);
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.autoMapped).toHaveLength(0);
    expect(summary.proposed).toHaveLength(1);
    expect(summary.proposed[0].method).toBe("trigram");
    // r113: an exact normalised name is a full match; it is still only a proposal.
    expect(summary.proposed[0].confidence).toBe(0.89);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("an exact name beats a near-name sibling, in either row order (r113 walk F3)", async () => {
    const sibling = inv({ id: "m1", wine_name: "Walk Rioja Reserva", master_wine_library: { producer: null, vintage: null } });
    const exact = inv({ id: "m3", wine_name: "Walk Rioja", master_wine_library: { producer: null, vintage: null } });
    for (const rows of [[sibling, exact], [exact, sibling]]) {
      const { service, upsertItemMapping } = makeService(
        rows,
        [posItem({ wine_name: "Walk Rioja", producer: null, vintage: null })],
      );
      const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
      expect(summary.proposed).toHaveLength(1);
      expect(summary.proposed[0].confidence).toBe(0.89);
      expect(upsertItemMapping).not.toHaveBeenCalled();
      expect(summary.autoMapped).toHaveLength(0);
    }
  });

  it.each([
    ["pos_sku", { pos_sku: "ext-1" }, "external_id"],
    ["vendor sku", { sku: "ext-1" }, "sku"],
  ])(
    "the till's own %s beats a good named exactly like the item (decision 33 tier order)",
    async (_label, ids, _tier) => {
      const byId = inv({ id: "inv-a", wine_name: "Cellar Pick", master_wine_library: { producer: null, vintage: null }, ...ids });
      const byName = inv({ id: "inv-b", wine_name: "Walk Rioja", master_wine_library: { producer: null, vintage: null } });
      for (const rows of [[byId, byName], [byName, byId]]) {
        const { service, upsertItemMapping } = makeService(
          rows,
          [posItem({ wine_name: "Walk Rioja", producer: null, vintage: null })],
        );
        const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
        expect(summary.proposed).toHaveLength(0);
        expect(summary.autoMapped).toHaveLength(1);
        expect(summary.autoMapped[0].inventoryId).toBe("inv-a");
        expect(upsertItemMapping).toHaveBeenCalledWith(
          RESTAURANT_ID,
          expect.objectContaining({ inventory_id: "inv-a" }),
        );
      }
    },
  );

  it("an exact name of a different vintage is a substitution, not 100", async () => {
    const { service } = makeService(
      [inv({ master_wine_library: { producer: "Opus One Winery", vintage: 2015 } })],
      [posItem({ vintage: 2018 })],
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(summary.proposed[0].confidence).toBeLessThan(0.9);
  });

  it("never auto-maps a vintage substitution — queues it as a proposal instead", async () => {
    const { service, upsertItemMapping } = makeService(
      [
        inv({
          master_wine_library: { producer: "Opus One Winery", vintage: 2015 },
        }),
      ],
      [posItem({ vintage: 2018 })],
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.autoMapped).toHaveLength(0);
    expect(summary.proposed).toHaveLength(1);
    expect(summary.proposed[0].method).toBe("trigram");
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("a tie at the top score is ambiguous and never auto-maps even above 0.9", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ id: "inv-1" }), inv({ id: "inv-2" })],
      [posItem()],
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.autoMapped).toHaveLength(0);
    expect(summary.proposed).toHaveLength(1);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("queues a proposal with a null candidate when nothing scores above the suggest threshold", async () => {
    const { service } = makeService(
      [
        inv({
          wine_name: "Screaming Eagle",
          master_wine_library: {
            producer: "Screaming Eagle Winery",
            vintage: 2010,
          },
        }),
      ],
      [posItem({ wine_name: "Coca Cola Zero", producer: null, vintage: null })],
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.autoMapped).toHaveLength(0);
    expect(summary.proposed).toHaveLength(1);
    expect(summary.proposed[0].confidence).toBeNull();
  });

  it("skips items already mapped to an inventory row", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      {
        pos_item_mappings: [
          {
            restaurant_id: RESTAURANT_ID,
            source: "simpos",
            external_item_id: "ext-1",
            inventory_id: "inv-1",
          },
        ],
      },
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.alreadyMapped).toBe(1);
    expect(summary.autoMapped).toHaveLength(0);
    expect(summary.proposed).toHaveLength(0);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("skips a button mapped to a drink recipe: auto-map never overwrites it with a shelf item (inventory r28 gap 1)", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      {
        pos_item_mappings: [
          {
            restaurant_id: RESTAURANT_ID,
            source: "simpos",
            external_item_id: "ext-1",
            inventory_id: null,
            cocktail_id: "c0c0c0c0-0000-4000-8000-000000000001",
          },
        ],
      },
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.alreadyMapped).toBe(1);
    expect(summary.autoMapped).toHaveLength(0);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("skips a button mapped to a dish: auto-map never overwrites it with a shelf item (ADR 0412)", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      {
        pos_item_mappings: [
          {
            restaurant_id: RESTAURANT_ID,
            source: "simpos",
            external_item_id: "ext-1",
            inventory_id: null,
            cocktail_id: null,
            dish_id: "d0d0d0d0-0000-4000-8000-000000000001",
          },
        ],
      },
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

    expect(summary.alreadyMapped).toBe(1);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("still maps a button whose row names neither an item nor a recipe", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      {
        pos_item_mappings: [
          { restaurant_id: RESTAURANT_ID, source: "simpos", external_item_id: "ext-1", inventory_id: null, cocktail_id: null },
        ],
      },
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(summary.alreadyMapped).toBe(0);
    expect(upsertItemMapping).toHaveBeenCalledTimes(1);
  });
});

describe("CatalogMatcherService review queue", () => {
  it("approveProposal writes the mapping and marks the proposal approved", async () => {
    const { service, upsertItemMapping, tables } = makeService([], [], {
      pos_catalog_match_proposals: [
        {
          id: "prop-1",
          restaurant_id: RESTAURANT_ID,
          source: "simpos",
          external_item_id: "ext-1",
          item_name: "Opus One",
          candidate_inventory_id: "inv-1",
          candidate_master_wine_id: "mw-1",
          status: "pending",
        },
      ],
    });

    const result = await service.approveProposal(RESTAURANT_ID, "prop-1");

    expect(result.approved).toBe(true);
    expect(upsertItemMapping).toHaveBeenCalledWith(
      RESTAURANT_ID,
      expect.objectContaining({ inventory_id: "inv-1" }),
    );
    expect(
      tables.pos_catalog_match_proposals.find((p) => p.id === "prop-1")?.status,
    ).toBe("approved");
  });

  it("approveProposal refuses a proposal with no candidate", async () => {
    const { service } = makeService([], [], {
      pos_catalog_match_proposals: [
        {
          id: "prop-2",
          restaurant_id: RESTAURANT_ID,
          source: "simpos",
          external_item_id: "ext-2",
          item_name: "Mystery Item",
          candidate_inventory_id: null,
          status: "pending",
        },
      ],
    });

    await expect(
      service.approveProposal(RESTAURANT_ID, "prop-2"),
    ).rejects.toThrow(/no candidate/);
  });

  it("rejectProposal marks the proposal rejected without writing a mapping", async () => {
    const { service, upsertItemMapping, tables } = makeService([], [], {
      pos_catalog_match_proposals: [
        {
          id: "prop-3",
          restaurant_id: RESTAURANT_ID,
          source: "simpos",
          external_item_id: "ext-3",
          item_name: "Whatever",
          status: "pending",
        },
      ],
    });

    await service.rejectProposal(RESTAURANT_ID, "prop-3");

    expect(upsertItemMapping).not.toHaveBeenCalled();
    expect(
      tables.pos_catalog_match_proposals.find((p) => p.id === "prop-3")?.status,
    ).toBe("rejected");
  });

  const waiting = (): Row => ({
    id: "prop-4",
    restaurant_id: RESTAURANT_ID,
    source: "simpos",
    external_item_id: "ext-4",
    item_name: "Opus One",
    candidate_inventory_id: "inv-1",
    status: "pending",
  });

  it("approveProposal does not report success when someone else answered meanwhile", async () => {
    const { service, upsertItemMapping, tables } = makeService([], [], {
      pos_catalog_match_proposals: [waiting()],
    });
    upsertItemMapping.mockImplementation(async () => {
      tables.pos_catalog_match_proposals[0].status = "rejected";
    });

    await expect(service.approveProposal(RESTAURANT_ID, "prop-4")).rejects.toThrow(
      /Someone else answered Opus One at the same moment/,
    );
    expect(tables.pos_catalog_match_proposals[0].status).toBe("rejected");
  });

  it("rejectProposal does not report success when someone else answered meanwhile", async () => {
    const { service, tables, client } = makeService([], [], {
      pos_catalog_match_proposals: [waiting()],
    });
    const from = client.from;
    let reads = 0;
    client.from = (table: string) => {
      if (++reads === 2) tables.pos_catalog_match_proposals[0].status = "approved";
      return from(table);
    };

    await expect(service.rejectProposal(RESTAURANT_ID, "prop-4")).rejects.toThrow(/was not rejected/);
    expect(tables.pos_catalog_match_proposals[0].status).toBe("approved");
  });
});

/**
 * Approval must produce a mapping that can actually deplete (POS lens defect 2).
 *
 * Measured on the Sim Meyhouse lens run: approving 107 proposals produced 107
 * mappings with `sale_unit`/`sale_volume_ml` null, so the very next sale of an
 * approved item queued again as `no_sale_volume` (ADR 0011 fails closed). Two
 * invisible queues stood between an approval and one bottle moving. The owner
 * answers "what does one sale remove?" in the same tap that confirms identity.
 */
describe("CatalogMatcherService.approveProposal — the unit travels with the approval", () => {
  const pending = (id: string, ext: string, name: string): Row => ({
    id,
    restaurant_id: RESTAURANT_ID,
    source: "simpos",
    external_item_id: ext,
    item_name: name,
    candidate_inventory_id: "inv-1",
    candidate_master_wine_id: "mw-1",
    status: "pending",
  });

  it("writes the sale unit and volume the approver chose", async () => {
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [
        pending("prop-u1", "ext-u1", "Opus One BTG"),
      ],
    });

    await service.approveProposal(RESTAURANT_ID, "prop-u1", {
      sale_unit: "glass",
      sale_volume_ml: 150,
    });

    expect(upsertItemMapping).toHaveBeenCalledWith(
      RESTAURANT_ID,
      expect.objectContaining({
        inventory_id: "inv-1",
        sale_unit: "glass",
        sale_volume_ml: 150,
      }),
    );
  });

  // r115 (DD-r114-25): a bottle-counted good is never linked without its size.
  const good = (uom: string | null): Row => ({ id: "inv-1", restaurant_id: RESTAURANT_ID, uom });
  const SIZE_WORDS = /Opus One is not linked yet: say whether it sells by the bottle or by the glass\. A bottle draws about five times the stock of a glass/;

  it.each([["bottle"], [null], [" "]])(
    "refuses a link with neither unit nor volume to a good counted in bottles (uom %p), in words",
    async (uom) => {
      const { service, upsertItemMapping, tables } = makeService([], [], {
        pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
        restaurant_inventory: [good(uom)],
      });

      await expect(service.approveProposal(RESTAURANT_ID, "prop-u2")).rejects.toThrow(SIZE_WORDS);
      await expect(
        service.approveProposal(RESTAURANT_ID, "prop-u2", { sale_unit: "  ", sale_volume_ml: null }),
      ).rejects.toThrow(SIZE_WORDS);
      expect(upsertItemMapping).not.toHaveBeenCalled();
      expect(tables.pos_catalog_match_proposals[0].status).toBe("pending");
    },
  );

  it("reads the good in this house only: another house's row with the same id does not decide", async () => {
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [{ id: "inv-1", restaurant_id: "other-house", uom: "kg" }, good("bottle")],
    });
    await expect(service.approveProposal(RESTAURANT_ID, "prop-u2")).rejects.toThrow(SIZE_WORDS);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("links a good counted in another unit with null, not a guess (the bottle-or-glass question does not apply)", async () => {
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [good("kg")],
    });

    await service.approveProposal(RESTAURANT_ID, "prop-u2");

    const mapping = upsertItemMapping.mock.calls[0][1];
    expect(mapping.sale_unit).toBeNull();
    expect(mapping.sale_volume_ml).toBeNull();
  });

  it.each([
    [{ sale_unit: "glass" }],
    [{ sale_unit: "bottle" }],
    [{ sale_volume_ml: 150 }],
  ])("a bottle-counted good links when the answer comes with it (%p)", async (answer) => {
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [good("bottle")],
    });
    await expect(service.approveProposal(RESTAURANT_ID, "prop-u2", answer)).resolves.toEqual({
      approved: true,
      proposalId: "prop-u2",
    });
    expect(upsertItemMapping).toHaveBeenCalledTimes(1);
  });

  it("a batch reports the size-less row in words and links the others", async () => {
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-b1", "ext-b1", "Akakies"), pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [good("bottle")],
    });
    const out = await service.approveProposalsBatch(RESTAURANT_ID, [
      { proposal_id: "prop-b1", sale_unit: "bottle" },
      { proposal_id: "prop-u2" },
    ]);
    expect(out).toMatchObject({ requested: 2, approved: 1, failed: 1 });
    expect(out.results[1].error).toMatch(SIZE_WORDS);
    expect(upsertItemMapping).toHaveBeenCalledTimes(1);
  });

  it("the one-proposal route answers 400 with the same words", async () => {
    const { service } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [good("bottle")],
    });
    const controller = new (PosHubController as any)({}, service, {}, {}, {}, {});
    const err = await controller.approveProposal(RESTAURANT_ID, "prop-u2", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(400);
    expect((err as HttpException).message).toMatch(SIZE_WORDS);
  });

  it("approves many proposals in ONE request, reporting per-entry ok/error", async () => {
    // The lens approved 107 one at a time and 7 POSTs were rejected 429 by the
    // 100-request/60s default limit (rate-limit.guard.ts:28). One request for
    // the whole queue is the structural fix; a lowered threshold is not.
    const { service, upsertItemMapping } = makeService([], [], {
      pos_catalog_match_proposals: [
        pending("prop-b1", "ext-b1", "Akakies"),
        pending("prop-b2", "ext-b2", "Efe Black"),
      ],
    });

    const result = await service.approveProposalsBatch(RESTAURANT_ID, [
      { proposal_id: "prop-b1", sale_unit: "bottle", sale_volume_ml: 750 },
      { proposal_id: "prop-b2", sale_unit: "glass", sale_volume_ml: 150 },
      { proposal_id: "prop-missing" },
    ]);

    expect(upsertItemMapping).toHaveBeenCalledTimes(2);
    expect(result.approved).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.results[2].ok).toBe(false);
    expect(result.results[2].error).toMatch(/not found/i);
  });
});

describe("CatalogMatcherService: Turkish names", () => {
  it("proposes the good for a till name typed without Turkish letters", async () => {
    const { service, tables } = makeService(
      [
        inv({ id: "inv-other", wine_name: "Yakut", master_wine_library: { producer: "Kavaklıdere" } }),
        inv({ id: "inv-ok", wine_name: "Öküzgözü Şirince", master_wine_library: { producer: "Doluca" } }),
      ],
      [posItem({ wine_name: "OKUZGOZU SIRINCE DOLUCA 75cl", producer: null, vintage: null, size_ml: null })],
    );
    await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(tables.pos_catalog_match_proposals[0]).toMatchObject({
      candidate_inventory_id: "inv-ok",
      confidence: 0.89,
    });
  });
});

describe("CatalogMatcherService: answers a person already gave", () => {
  const written = (over: Row = {}) => ({
    restaurant_id: RESTAURANT_ID,
    // Where approve and auto-map write a simpos button (salesSourceFor).
    source: "generic_webhook",
    external_item_id: "ext-1",
    inventory_id: "inv-chosen-by-hand",
    ...over,
  });

  it("leaves a button alone when its mapping sits under the source its sales arrive by", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      { pos_item_mappings: [written()] },
    );
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(summary.alreadyMapped).toBe(1);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("finds that mapping past the first thousand", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1" })],
      [posItem()],
      {
        pos_item_mappings: [
          ...Array.from({ length: 1000 }, (_, i) => written({ external_item_id: `older-${i}` })),
          written(),
        ],
      },
    );
    await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  const proposal = (status: string) => ({
    pos_catalog_match_proposals: [
      {
        id: "prop-1",
        restaurant_id: RESTAURANT_ID,
        source: "simpos",
        external_item_id: "ext-1",
        item_name: "Yakut",
        candidate_inventory_id: "inv-1",
        status,
      },
    ],
  });

  it("does not say rejected for a proposal that was approved: its link still stands", async () => {
    const { service, tables } = makeService([], [], proposal("approved"));
    await expect(service.rejectProposal(RESTAURANT_ID, "prop-1")).rejects.toThrow(/already approved/);
    expect(tables.pos_catalog_match_proposals[0].status).toBe("approved");
  });

  it("does not write a link for a proposal that was rejected", async () => {
    const { service, upsertItemMapping } = makeService([], [], proposal("rejected"));
    await expect(
      service.approveProposal(RESTAURANT_ID, "prop-1", { sale_unit: "bottle" }),
    ).rejects.toThrow(/already rejected/);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("does not say rejected for a proposal this house does not have", async () => {
    const { service } = makeService([], [], proposal("pending"));
    await expect(service.rejectProposal("other-house", "prop-1")).rejects.toThrow(/not found/);
  });
});
