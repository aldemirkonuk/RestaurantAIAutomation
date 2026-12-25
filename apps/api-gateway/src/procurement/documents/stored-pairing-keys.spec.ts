import { LineMappingService, mappingKeyFor } from "../canonical/line-mapping.service";
import { describeGoods } from "./line-matcher";

/**
 * Pairings people confirmed are stored under these keys. The right-hand side is
 * what the key builder has always written, faults and all. A change here means
 * the rows already stored are no longer found.
 */
const STORED: Array<[string, string]> = [
  ["Barolo 2019 750ml", "barolo 750ml|750|2019"],
  ["Magnum 1.5L", "magnum 5l|1500|"],
  ["Kavaklıdere Öküzgözü 75cl", "kavakl dere zg 75cl||"],
  ["Ayran 200 ml", "ayran|200|"],
  ["Barolo Cannubi 2019", "barolo cannubi||2019"],
];

describe("a pairing stored before today", () => {
  it.each(STORED)("%s is still looked up under its stored key", (description, key) => {
    expect(mappingKeyFor({ description })).toMatchObject({ kind: "description", value: key });
  });

  it("is still proposed", async () => {
    const rows = STORED.map(([, key_value], i) => ({
      action: "linked",
      inventory_id: `shelf-${i}`,
      linked_by: null,
      linked_at: "2026-09-04T10:00:00.000Z",
      key_kind: "description",
      key_value,
      key_display: null,
    }));
    let asked: string[] = [];
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: (_c: string, v: string[]) => ((asked = v), chain),
      order: async () => ({ data: rows.filter((r) => asked.includes(r.key_value)), error: null }),
    };
    const memory = new LineMappingService({ getClient: () => ({ from: () => chain }) } as never);
    const got = await memory.proposalsFor({
      restaurantId: "house-1",
      providerId: "vendor-1",
      lines: STORED.map(([description]) => ({ description })),
      nameFor: () => null,
    });
    expect(got.ok && [...got.value.values()].map((p) => p.inventoryId)).toEqual(STORED.map((_, i) => `shelf-${i}`));
  });

  it("does not hold back how two descriptions are compared", () => {
    expect(describeGoods("Kavaklıdere Öküzgözü 75cl")).toMatchObject({ normalized: "kavaklidere okuzgozu", formatMl: 750 });
  });
});
