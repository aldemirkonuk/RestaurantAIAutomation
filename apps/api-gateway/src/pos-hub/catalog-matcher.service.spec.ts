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
        tables[table] = (tables[table] || []).map((r) =>
          matches(r) ? { ...r, ...pendingUpdate } : r,
        );
        return (tables[table] || []).filter(matches);
      }
      return (tables[table] || []).filter(matches);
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
  return { service, upsertItemMapping, tables };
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
      [inv({ pos_sku: "ext-1", uom: "each" })],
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
      const byId = inv({ id: "inv-a", wine_name: "Cellar Pick", master_wine_library: { producer: null, vintage: null }, uom: "each", ...ids });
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

  it("still maps a button whose row names neither an item nor a recipe", async () => {
    const { service, upsertItemMapping } = makeService(
      [inv({ pos_sku: "ext-1", uom: "each" })],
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

  // r115 onboarding-r115-3 (a): an auto-map has nobody to ask for the unit.
  it.each([
    ["bottle", { pos_sku: "ext-1" }, "external_id"],
    [null, { sku: "ext-1" }, "sku"],
    [" Bottle ", { pos_sku: "ext-1" }, "external_id"],
  ])(
    "[REVERT-FAILS] a certain match to a good counted in bottles (uom %p) waits for its sale unit, in words",
    async (uom, ids, method) => {
      const { service, upsertItemMapping, tables } = makeService([inv({ ...ids, uom })], [posItem()]);
      const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");

      expect(upsertItemMapping).not.toHaveBeenCalled();
      expect(summary.autoMapped).toEqual([]);
      expect(summary.proposed).toEqual([
        expect.objectContaining({
          externalItemId: "ext-1",
          method,
          why: expect.stringMatching(/^Opus One is not linked yet: say whether it sells by the bottle or by the glass/),
        }),
      ]);
      // The good it matched waits with it, so the answer is all that is left to give.
      expect(tables.pos_catalog_match_proposals).toEqual([
        expect.objectContaining({ external_item_id: "ext-1", candidate_inventory_id: "inv-1", match_method: method }),
      ]);
    },
  );

  it("a proposal that is only a guess at the good does not ask for its unit yet", async () => {
    const { service } = makeService([inv({ uom: "bottle" })], [posItem()]);
    const { proposed } = await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(proposed).toHaveLength(1);
    expect(proposed[0].why).toBeUndefined();
  });

  it("[REVERT-FAILS] a second pull leaves the house's answer alone: the link is stored as generic_webhook", async () => {
    const { service, upsertItemMapping } = makeService([inv({ pos_sku: "ext-1", uom: "each" })], [posItem()], {
      pos_item_mappings: [
        { restaurant_id: RESTAURANT_ID, source: "generic_webhook", external_item_id: "ext-1", inventory_id: "inv-1", sale_unit: "glass" },
      ],
    });
    const summary = await service.pullAndMatch(RESTAURANT_ID, "simpos");
    expect(summary.alreadyMapped).toBe(1);
    expect(upsertItemMapping).not.toHaveBeenCalled();
  });

  it("a link another till wrote under its own source does not count as this one's", async () => {
    const { service } = makeService([inv({ pos_sku: "ext-1", uom: "each" })], [posItem()], {
      pos_item_mappings: [{ restaurant_id: RESTAURANT_ID, source: "toast", external_item_id: "ext-1", inventory_id: "inv-1" }],
    });
    expect((await service.pullAndMatch(RESTAURANT_ID, "simpos")).autoMapped).toHaveLength(1);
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

  // r115 onboarding-r115-3 (b): a label with no amount, and an amount the bottle cannot hold.
  it.each([
    [{ sale_unit: "carafe" }, /"carafe" does not say how much one sale pours\. Give its size in ml/],
    [{ sale_unit: " Taster " }, /"Taster" does not say how much one sale pours/],
    [{ sale_unit: "carafe", sale_volume_ml: 0 }, /a sale of 0 ml cannot come out of a 750 ml bottle/],
    [{ sale_unit: "bottle", sale_volume_ml: 1500 }, /a sale of 1500 ml cannot come out of a 750 ml bottle/],
  ])("[REVERT-FAILS] refuses %p on a bottle-counted good, in words, and leaves it waiting", async (answer, words) => {
    const { service, upsertItemMapping, tables } = makeService([], [], {
      pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
      restaurant_inventory: [{ ...good("bottle"), bottle_size_ml: 750 }],
    });
    await expect(service.approveProposal(RESTAURANT_ID, "prop-u2", answer)).rejects.toThrow(words);
    expect(upsertItemMapping).not.toHaveBeenCalled();
    expect(tables.pos_catalog_match_proposals[0].status).toBe("pending");
  });

  it("a carafe with its size links, and a carafe of a good counted in litres is not asked", async () => {
    for (const [uom, answer] of [["bottle", { sale_unit: "carafe", sale_volume_ml: 500 }], ["l", { sale_unit: "carafe" }]] as const) {
      const { service, upsertItemMapping } = makeService([], [], {
        pos_catalog_match_proposals: [pending("prop-u2", "ext-u2", "Opus One")],
        restaurant_inventory: [{ ...good(uom), bottle_size_ml: 750 }],
      });
      await service.approveProposal(RESTAURANT_ID, "prop-u2", answer);
      expect(upsertItemMapping.mock.calls[0][1]).toMatchObject({ sale_unit: "carafe" });
    }
  });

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
