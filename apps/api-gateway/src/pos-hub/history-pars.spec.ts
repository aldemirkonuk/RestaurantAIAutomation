import {
  PAR_MIN_HISTORY_DAYS,
  historyItemId,
  normItemName,
  proposePars,
  type HistoryUsage,
  type UsageGood,
  type UsageMapping,
} from "./history-pars";

const good = (id: string, over: Partial<UsageGood> = {}): UsageGood => ({
  id,
  name: id,
  bottle_size_ml: 750,
  pour_size_ml: null,
  threshold_min: 3,
  uom: "bottle",
  ...over,
});
const link = (name: string, inventory_id: string, over: Partial<UsageMapping> = {}): UsageMapping => ({
  source: "generic_webhook",
  external_item_id: `ext-${name}`,
  item_name: name,
  inventory_id,
  sale_unit: "bottle",
  sale_volume_ml: null,
  ...over,
});
const usage = (days: number, items: Array<[string, number]>): HistoryUsage => ({
  days,
  first_day: "2026-09-01",
  last_day: "2026-11-29",
  items: items.map(([name, sold]) => ({ item_norm: name.toLowerCase(), item_name: name, sold, days_sold: 1 })),
});
const goodsOf = (...gs: UsageGood[]) => new Map(gs.map((g) => [g.id, g]));

describe("r112 onboarding g1: the till's past sales propose pars", () => {
  it("a bottle item: a week of what sold over D days, rounded up", () => {
    // 60 bottles over 30 trading days = 2 a day = 14 a week.
    const out = proposePars(usage(30, [["Rioja", 60]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([
      expect.objectContaining({ inventoryId: "g1", proposedPar: 14, soldPerWeek: 14, currentPar: 3 }),
    ]);
    expect(out.said).toBe("A week of what you sold over 30 days.");
  });

  it("divides by D, the days holding history, not by 90", () => {
    const out = proposePars(usage(20, [["Rioja", 20]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    // 20 / 20 x 7 = 7; over 90 it would be 2.
    expect(out.proposals[0].proposedPar).toBe(7);
  });

  it("a glass item counts qty x sale_volume_ml / bottle_size_ml", () => {
    // 150 glasses of 150 ml from 750 ml bottles = 30 bottles over 15 days = 14 a week.
    const out = proposePars(
      usage(15, [["Rioja glass", 150]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: 150 })],
      goodsOf(good("g1")),
    );
    expect(out.proposals[0].proposedPar).toBe(14);
  });

  it("a glass with no stated volume and no pour size gives no figure (never 150 ml assumed)", () => {
    const out = proposePars(
      usage(30, [["Rioja glass", 90]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: null })],
      goodsOf(good("g1", { pour_size_ml: null })),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure).toEqual([{ name: "g1", why: expect.stringContaining("Rioja glass") }]);
  });

  it("a glass of a good whose bottle size is unknown gives no figure", () => {
    const out = proposePars(
      usage(30, [["Rioja glass", 90]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: 150 })],
      goodsOf(good("g1", { bottle_size_ml: null })),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure[0].why).toMatch(/bottle size is not set/);
  });

  it("a null sale unit gives no figure, and blocks the good's bottle sales too (no understated par)", () => {
    const out = proposePars(
      usage(30, [["Rioja", 60], ["Rioja carafe", 10]]),
      [link("Rioja", "g1"), link("Rioja carafe", "g1", { sale_unit: null })],
      goodsOf(good("g1")),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure[0].why).toMatch(/sale unit is not set/);
  });

  describe("each reason a good has no figure says what to fix", () => {
    const why = (mapping: Partial<UsageMapping>, g: Partial<UsageGood> = {}) =>
      proposePars(usage(30, [["Item", 60]]), [link("Item", "g1", mapping)], goodsOf(good("g1", g))).noFigure[0].why;

    it("a glass on a good with no confirmed pour: confirm the pour, not 'set the unit'", () => {
      const w = why({ sale_unit: "glass" }, { pour_size_ml: null });
      expect(w).toMatch(/pour is not confirmed/);
      expect(w).not.toMatch(/sale unit is not set/);
    });

    it("a unit like carafe with no volume: set a volume", () => {
      const w = why({ sale_unit: "carafe" });
      expect(w).toMatch(/carafe/);
      expect(w).toMatch(/volume/);
      expect(w).not.toMatch(/sale unit is not set/);
    });

    it("a volume larger than the bottle: says so, with both sizes", () => {
      const w = why({ sale_unit: "glass", sale_volume_ml: 1000 });
      expect(w).toMatch(/1000 ml/);
      expect(w).toMatch(/larger than the bottle \(750 ml\)/);
    });

    it("a volume that is not a usable amount", () => {
      expect(why({ sale_unit: "glass", sale_volume_ml: 0.5 })).toMatch(/not a usable amount/);
    });

    it("a till item with no unit at all still says the unit is not set", () => {
      expect(why({ sale_unit: null })).toMatch(/sale unit is not set/);
    });
  });

  it(`fewer than ${PAR_MIN_HISTORY_DAYS} days proposes nothing`, () => {
    const out = proposePars(usage(13, [["Rioja", 60]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([]);
    expect(out.said).toMatch(/13 days of sales is too few/);
  });

  it("an item with no sales proposes nothing, never a par of 0", () => {
    const out = proposePars(usage(30, [["Rioja", 0]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([]);
  });

  it("an item no good of this house is linked to is listed unmapped, by its name id", () => {
    const out = proposePars(
      usage(30, [["Mystery", 10]]),
      [link("Mystery", "other-house-good")],
      goodsOf(good("g1")),
    );
    expect(out.proposals).toEqual([]);
    expect(out.unmapped).toEqual([{ itemName: "Mystery", externalItemId: historyItemId("mystery") }]);
  });

  it("a history-source link outranks name links that disagree", () => {
    const out = proposePars(
      usage(30, [["Rioja", 30]]),
      [
        link("Rioja", "g1"),
        link("Rioja", "g2"),
        link("Rioja", "g2", { source: "history", external_item_id: historyItemId("rioja") }),
      ],
      goodsOf(good("g1"), good("g2")),
    );
    expect(out.proposals.map((p) => p.inventoryId)).toEqual(["g2"]);
  });
});

describe("r114 onboarding-r114-g5: a missing sale unit can be answered on its line", () => {
  it("[REVERT-FAILS] carries the mapping to answer and the good's sizes", () => {
    const out = proposePars(
      usage(30, [["Rioja carafe", 10]]),
      [link("Rioja carafe", "g1", { id: "m-1", sale_unit: null, external_item_id: historyItemId("rioja carafe") })],
      goodsOf(good("g1", { bottle_size_ml: 750, pour_size_ml: 125 })),
    );
    expect(out.noFigure).toEqual([
      {
        name: "g1",
        why: expect.stringMatching(/^Rioja carafe: .*sale unit is not set/),
        reason: "sale_unit",
        mappingId: "m-1",
        itemName: "Rioja carafe",
        bottleMl: 750,
        pourMl: 125,
      },
    ]);
  });

  it("a good with no size says so (null), never a 750 or 150 stood in for it", () => {
    const out = proposePars(
      usage(30, [["Rioja carafe", 10]]),
      [link("Rioja carafe", "g1", { id: "m-1", sale_unit: null, external_item_id: historyItemId("rioja carafe") })],
      goodsOf(good("g1", { bottle_size_ml: null, pour_size_ml: null })),
    );
    expect(out.noFigure[0]).toMatchObject({ reason: "sale_unit", bottleMl: null, pourMl: null });
  });

  it("[REVERT-FAILS] a LIVE link (webhook, toast) with no unit is never answered on this line", () => {
    // Ingest reads the good's own pour_size_ml (DEFAULT 150), not the house's confirmed 125: an
    // answer here would deplete 150 against a par built on 125.
    for (const source of ["generic_webhook", "toast"]) {
      const out = proposePars(
        usage(30, [["Rioja carafe", 10]]),
        [link("Rioja carafe", "g1", { id: "map-live-1", source, sale_unit: null })],
        goodsOf(good("g1", { bottle_size_ml: 750, pour_size_ml: 125 })),
      );
      expect(out.noFigure).toHaveLength(1);
      expect(out.noFigure[0].why).toMatch(/sale unit is not set/);
      expect(out.noFigure[0].reason).toBeUndefined();
      expect(out.noFigure[0].mappingId).toBeUndefined();
    }
  });

  it("no answer is offered when the unit is not what is missing", () => {
    const glass = proposePars(
      usage(30, [["Rioja glass", 90]]),
      [link("Rioja glass", "g1", { id: "m-1", sale_unit: "glass" })],
      goodsOf(good("g1", { pour_size_ml: null })),
    );
    expect(glass.noFigure[0].reason).toBeUndefined();
    expect(glass.noFigure[0].mappingId).toBeUndefined();
    const cases = proposePars(
      usage(30, [["Beer", 90]]),
      [link("Beer", "g1", { id: "m-1", sale_unit: null })],
      goodsOf(good("g1", { uom: "case" })),
    );
    expect(cases.noFigure[0].reason).toBeUndefined();
    const volume = proposePars(
      usage(30, [["Rioja", 9]]),
      [link("Rioja", "g1", { id: "m-1", sale_unit: null, sale_volume_ml: 0 })],
      goodsOf(good("g1")),
    );
    expect(volume.noFigure[0].reason).toBeUndefined();
  });
});

describe("an item whose name links disagree is a figure that is not known, not an unlinked item", () => {
  it("House Red as both a glass and a bottle: no figure, said in words, and not 'unmapped'", () => {
    const out = proposePars(
      usage(30, [["House Red", 60]]),
      [
        link("House Red", "g1", { external_item_id: "btn-1", sale_unit: "glass", sale_volume_ml: 150 }),
        link("House Red", "g1", { external_item_id: "btn-2", sale_unit: "bottle" }),
      ],
      goodsOf(good("g1", { name: "House red" })),
    );
    expect(out.unmapped).toEqual([]);
    expect(out.proposals).toEqual([]);
    expect(out.noFigure).toEqual([
      { name: "House red", why: expect.stringMatching(/House Red: sold under one name as both a bottle and a glass/) },
    ]);
  });

  it("one name linked to two goods: every good it touches has no figure", () => {
    const out = proposePars(
      usage(30, [["Rioja", 30]]),
      [link("Rioja", "g1"), link("Rioja", "g2")],
      goodsOf(good("g1"), good("g2")),
    );
    expect(out.unmapped).toEqual([]);
    expect(out.proposals).toEqual([]);
    expect(out.noFigure.map((n) => n.name).sort()).toEqual(["g1", "g2"]);
    expect(out.noFigure[0].why).toMatch(/more than one good/);
  });
});

describe("a Turkish name keeps one key between the till's history and its links", () => {
  // Postgres lower('EFES BİRA 50cl') is 'efes bira 50cl'; JavaScript's is 'efes bi̇ra 50cl'.
  // The old RPC keyed rows with the SQL form while links were keyed in JavaScript.
  it("a linked 'EFES BİRA' gets its par even when the history row carries SQL's lower-case key", () => {
    const out = proposePars(
      { days: 30, items: [{ item_norm: "efes bira 50cl", item_name: "EFES BİRA 50cl", sold: 60, days_sold: 30 }] },
      [link("EFES BİRA 50cl", "g1")],
      goodsOf(good("g1")),
    );
    expect(out.unmapped).toEqual([]);
    expect(out.proposals[0]).toEqual(expect.objectContaining({ inventoryId: "g1", proposedPar: 14 }));
  });

  it("rows that differ only in case are one item, summed", () => {
    const out = proposePars(
      {
        days: 30,
        items: [
          { item_name: "Rioja", sold: 30, days_sold: 20 },
          { item_name: "RIOJA", sold: 30, days_sold: 25 },
        ],
      },
      [link("Rioja", "g1")],
      goodsOf(good("g1")),
    );
    expect(out.proposals[0].proposedPar).toBe(14);
    expect(out.proposals[0].tillNames).toHaveLength(1);
  });

  it("the name id of an unlinked item is the folded name, whatever case the till wrote", () => {
    const out = proposePars(
      { days: 30, items: [{ item_name: "BİRA", sold: 10, days_sold: 5 }] },
      [],
      goodsOf(good("g1")),
    );
    expect(out.unmapped).toEqual([{ itemName: "BİRA", externalItemId: historyItemId(normItemName("BİRA")) }]);
  });
});
