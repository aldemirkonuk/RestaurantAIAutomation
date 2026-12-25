import { StorageLocationsService } from "./storage-locations.service";
import { FakeDb } from "../notifications/producers/testing/fake-db";

/**
 * `master_wine_library` has no `wine_name` column. The read named it, failed
 * every time, and the dropped error left every wine in a zone showing its id.
 */
const HOUSE = "11111111-1111-4111-8111-111111111111";
const ZONE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WINE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function build() {
  const db = new FakeDb();
  db.tables.storage_locations = [{ id: ZONE, restaurant_id: HOUSE, name: "Cellar" }];
  db.tables.wine_location_mappings = [
    { id: "m1", restaurant_id: HOUSE, wine_id: WINE, location_id: ZONE, quantity: 6 },
    { id: "m2", restaurant_id: HOUSE, wine_id: "old-text-id", location_id: ZONE, quantity: 1 },
  ];
  db.tables.master_wine_library = [{ id: WINE, name: "Barolo", producer: "Vietti", vintage: 2019 }];
  const selects: string[] = [];
  const from = db.from.bind(db);
  (db as any).from = (table: string) => {
    const q = from(table);
    if (table === "master_wine_library") {
      const select = q.select.bind(q);
      (q as any).select = (cols: string) => (selects.push(cols), select(cols));
    }
    return q;
  };
  const service = new StorageLocationsService({ supabase: db, getClient: () => db } as any);
  (service as any).logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn() };
  return { db, service, selects };
}

describe("the wines in a zone", () => {
  it("carry their names, from columns the library has", async () => {
    const t = build();
    const wines = await t.service.getWinesAtLocation(HOUSE, ZONE);
    expect(wines[0]).toMatchObject({ wineName: "Barolo", producer: "Vietti", vintage: "2019", quantity: 6 });
    expect(wines[1].wineName).toBe("old-text-id");
    expect(t.selects).toEqual(["id, name, producer, vintage"]);
  });

  it("a failed read of the names is an error, not a list of ids", async () => {
    const t = build();
    t.db.failures.master_wine_library = "timeout";
    await expect(t.service.getWinesAtLocation(HOUSE, ZONE)).rejects.toMatchObject({ status: 500 });
  });
});
