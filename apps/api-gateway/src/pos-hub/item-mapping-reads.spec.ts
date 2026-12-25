import { PosHubService } from "./pos-hub.service";
import { DatabaseService } from "../database/database.service";

type Row = Record<string, any>;
const R = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** Answers at most 1,000 rows, as PostgREST does. */
function hub(mappings: Row[]) {
  const from = () => {
    let after = "";
    let max = 1000;
    let ordered = false;
    const q: any = {
      select: () => q,
      eq: () => q,
      in: () => q,
      order: () => ((ordered = true), q),
      gt: (_c: string, v: string) => ((after = v), q),
      limit: (n: number) => ((max = Math.min(n, 1000)), q),
      then: (resolve: any) => {
        const left = (ordered ? [...mappings].sort((a, b) => (a.id < b.id ? -1 : 1)) : mappings).filter(
          (m) => m.id > after,
        );
        resolve({ data: left.slice(0, max), error: null, count: left.length });
      },
    };
    return q;
  };
  return new PosHubService({ getClient: () => ({ from }) } as unknown as DatabaseService);
}

const mapping = (over: Row): Row => ({
  id: "m-0000",
  source: "generic_webhook",
  external_item_id: "",
  item_name: "",
  inventory_id: null,
  cocktail_id: null,
  dish_id: null,
  ...over,
});
const sale = (id: string) => ({
  checks: [{ external_check_id: "c1", closed_at: "2026-09-01T18:00:00Z", items: [{ name: "Adana", external_item_id: id, qty: 1, price: 10 }] }],
});

describe("PosHubService: which mapping a till line is read by", () => {
  it("counts a button linked to a dish as linked", async () => {
    const out = await hub([mapping({ external_item_id: "x", dish_id: "d1" })]).dryRun(R, "generic_webhook", sale("x"));
    expect(out).toMatchObject({ lines: 1, linked: 1, unlinked: 0 });
  });

  it("finds a mapping past the first thousand", async () => {
    const many = Array.from({ length: 1200 }, (_, i) =>
      mapping({ id: `m-${String(i).padStart(4, "0")}`, external_item_id: `x-${i}`, inventory_id: "inv" }),
    );
    const out = await hub(many).dryRun(R, "generic_webhook", sale("x-1199"));
    expect(out).toMatchObject({ linked: 1, errors: [] });
  });

  it("the till's own mapping decides before a '*' one, whatever order they are read in", async () => {
    const rows = await (hub([
      mapping({ id: "m-1", source: "*", external_item_id: "x", inventory_id: "old" }),
      mapping({ id: "m-2", external_item_id: "x", inventory_id: "own" }),
    ]) as any).loadItemMappings(R, "generic_webhook");
    expect(rows.rows.map((r: Row) => r.inventory_id)).toEqual(["own", "old"]);
  });
});
