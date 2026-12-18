import { ServiceUnavailableException } from "@nestjs/common";
import { RecipesController } from "./recipes.controller";
import { RecipesService } from "./recipes.service";
import { SOLD_DAYS, readListSold } from "./recipe-sold";
import { FAKE_PAGE, HOUSE_A, HOUSE_B, fakeDb, twoHouses, type Row } from "./dishes.testing";

/**
 * r113 drinks-g1: GET recipes/:rid/cocktails/sold, every drink on the house's list with its 30 house days, for the
 * list's KPI cards and g3's prep from what sold. One recipe_sales_by_day call (one jsonb for every drink).
 */

const SOUR = "c0000000-0000-4000-8000-0000000000a2";
const SPRITZ = "c0000000-0000-4000-8000-0000000000a3";
const RETIRED = "c0000000-0000-4000-8000-0000000000a4";
const B_DRINK = "c0000000-0000-4000-8000-0000000000b1";
const STRAY = "c0000000-0000-4000-8000-0000000000ff";
// 2026-06-30 22:30 UTC: already 07-01 in Istanbul (UTC+3).
const NOW = new Date("2026-06-30T22:30:00Z");

function rows(zone: string | null = "Europe/Istanbul"): Record<string, Row[]> {
  const r = twoHouses();
  r.restaurants = [
    { id: HOUSE_A, timezone: zone },
    { id: HOUSE_B, timezone: "UTC" },
  ];
  r.cocktails = [
    // 21:30 UTC on 06-20 is 06-21 in Istanbul: the drink was added on the house's 06-21.
    { id: SOUR, restaurant_id: HOUSE_A, deleted_at: null, created_at: "2026-06-20T21:30:00Z" },
    { id: SPRITZ, restaurant_id: HOUSE_A, deleted_at: null, created_at: null },
    { id: RETIRED, restaurant_id: HOUSE_A, deleted_at: "2026-06-25T00:00:00Z", created_at: "2026-01-01T00:00:00Z" },
    { id: B_DRINK, restaurant_id: HOUSE_B, deleted_at: null, created_at: "2026-01-01T00:00:00Z" },
  ];
  return r;
}

const sales = {
  [SOUR]: { "2026-07-01": [2, 1, 0], "2026-06-10": [-1, 0, 1], "2026-06-01": [99, 0, 0], "2026-06-05": [0, 0, 0] },
  [SPRITZ]: { "2026-06-20": [0.1, 0, 0], "2026-06-21": [0.2, 0, 0] },
  [RETIRED]: { "2026-06-20": [5, 0, 0] },
  [B_DRINK]: { "2026-06-20": [8, 0, 0] },
  [STRAY]: { "2026-06-20": [3, 0, 0] },
};

function run(r = rows(), answer: { data?: unknown; error?: unknown } = { data: sales }) {
  const fake = fakeDb(r, { rpc: () => answer });
  return { client: fake.db.getClient() as any, rpcCalls: fake.rpcCalls, db: fake.db };
}

describe("every drink's sales on the list (r113 drinks-g1)", () => {
  it("asks once, for the house's own 30 days ending today in its zone", async () => {
    const { client, rpcCalls } = run();
    const out = await readListSold(client, HOUSE_A, NOW);
    expect(rpcCalls).toEqual([
      { name: "recipe_sales_by_day", args: { p_restaurant: HOUSE_A, p_zone: "Europe/Istanbul", p_from: "2026-06-02", p_to: "2026-07-01" } },
    ]);
    if (!out.readable) throw new Error(out.reason);
    expect([out.from, out.to]).toEqual(["2026-06-02", "2026-07-01"]);
  });

  it("answers only this house's drinks on the list, but totals every drink the house has: a retired drink's sales are the house's", async () => {
    const out = await readListSold(run().client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    // Another house's drink and a stray id are never counted; the retired drink is not on the list.
    expect(Object.keys(out.drinks).sort()).toEqual([SOUR, SPRITZ]);
    // 2 - 1 (the 06-01 cell is outside the window) + 0.1 + 0.2, plus the retired drink's 5, kept to the thousandth.
    expect(out.totals).toEqual({ sold: 6.3, given: 1, unreadLines: 1 });
    expect(out.retiredSold).toBe(5);
  });

  it("one rule for a drink that nets below zero from refunds: it counts 0 in the total, never a negative", async () => {
    const out = await readListSold(run(rows(), { data: { [SOUR]: { "2026-06-10": [-3, 0, 0] }, [SPRITZ]: { "2026-06-20": [4, 0, 0] } } }).client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(out.drinks[SOUR].sold).toBe(-3);
    expect(out.totals.sold).toBe(4);
    expect(out.retiredSold).toBe(0);
  });

  it("each drink carries its sums, its house day added and only the days with something on them", async () => {
    const out = await readListSold(run().client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(out.drinks[SOUR]).toEqual({
      sold: 1,
      given: 1,
      unreadLines: 1,
      added: "2026-06-21",
      recent: [
        ["2026-06-10", -1, 0, 1],
        ["2026-07-01", 2, 1, 0],
      ],
      buttons: 0,
      severalServeLines: 0,
    });
    expect(out.drinks[SPRITZ]).toMatchObject({ sold: 0.3, added: null });
  });

  it("a drink with no sale is on the answer with 0, because the till was read", async () => {
    const out = await readListSold(run(rows(), { data: {} }).client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(out.drinks[SPRITZ]).toEqual({ sold: 0, given: 0, unreadLines: 0, added: null, recent: [], buttons: 0, severalServeLines: 0 });
  });

  it("says how many lines a button that is not 1 serve a sale rang, in the window only (r115 drinks-r115-2)", async () => {
    // Two pitchers of 4 on 06-20 (8 serves, 1 line), one sold and refunded on 06-21 (0 serves, 2 lines), one before the window.
    const data = { [SOUR]: { "2026-06-20": [8, 0, 0, 1], "2026-06-21": [0, 0, 0, 2], "2026-06-01": [4, 0, 0, 1] }, [SPRITZ]: { "2026-06-20": [3, 0, 0] } };
    const out = await readListSold(run(rows(), { data }).client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(out.drinks[SOUR]).toMatchObject({ sold: 8, severalServeLines: 3, recent: [["2026-06-20", 8, 0, 0]] });
    expect(out.drinks[SPRITZ]).toMatchObject({ sold: 3, severalServeLines: 0 });
  });

  it("a house with no zone, or an unknown one, is unread and the till is never asked in UTC", async () => {
    for (const zone of [null, "", "Mars/Olympus"]) {
      const { client, rpcCalls } = run(rows(zone));
      const out = await readListSold(client, HOUSE_A, NOW);
      expect(out).toEqual({ readable: false, reason: expect.stringMatching(/time zone/) });
      expect(rpcCalls).toEqual([]);
    }
  });

  it("a failed or misshapen sales read is a 503 with a sentence, never zero", async () => {
    await expect(readListSold(run(rows(), { data: null, error: { message: "boom" } }).client, HOUSE_A, NOW)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(readListSold(run(rows(), { data: [1] }).client, HOUSE_A, NOW)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("reads a list longer than one page of 1,000 drinks", async () => {
    const r = rows();
    const many = Array.from({ length: FAKE_PAGE + 5 }, (_, i) => ({
      id: `c1000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      restaurant_id: HOUSE_A,
      deleted_at: null,
      created_at: null,
    }));
    r.cocktails = [...r.cocktails, ...many];
    const last = many[many.length - 1].id;
    const out = await readListSold(run(r, { data: { [last]: { "2026-06-20": [4, 0, 0] } } }).client, HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(Object.keys(out.drinks)).toHaveLength(FAKE_PAGE + 5 + 2);
    expect(out.drinks[last].sold).toBe(4);
  });

  it("is quantities only, served with no role check", async () => {
    const { db } = run();
    const out = await new RecipesService(db).listSold(HOUSE_A);
    expect(out.readable).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/price|cost|revenue|margin/i);
    expect(SOLD_DAYS).toBe(30);
  });

  it("is declared before cocktails/:cocktailId, so 'sold' is never taken for a drink id", () => {
    const names = Object.getOwnPropertyNames(RecipesController.prototype);
    expect(names.indexOf("listSold")).toBeGreaterThan(-1);
    expect(names.indexOf("listSold")).toBeLessThan(names.indexOf("getRecipe"));
  });

  /* r114 drinks g5 part B: the till buttons that name each drink, so a house no button can count is never "0 sold". */
  describe("the till buttons that name the drinks (r114 drinks g5)", () => {
    const withButtons = () => {
      const r = rows();
      r.pos_item_mappings = [
        { id: "m1", restaurant_id: HOUSE_A, cocktail_id: SOUR, item_name: "Sour" },
        { id: "m2", restaurant_id: HOUSE_A, cocktail_id: SOUR, item_name: "Sour large" },
        { id: "m3", restaurant_id: HOUSE_A, cocktail_id: null, item_name: "Chips" },
        { id: "m4", restaurant_id: HOUSE_A, cocktail_id: RETIRED, item_name: "Old one" },
        { id: "m5", restaurant_id: HOUSE_B, cocktail_id: SPRITZ, item_name: "B's button naming A's drink id" },
      ];
      return r;
    };

    it("counts each drink's buttons and the house total: no mapping is 0, another house's mapping is never counted", async () => {
      const out = await readListSold(run(withButtons()).client, HOUSE_A, NOW);
      if (!out.readable) throw new Error(out.reason);
      expect(out.drinks[SOUR].buttons).toBe(2);
      expect(out.drinks[SPRITZ].buttons).toBe(0);
      // The retired drink's button is not on this list; the total is the list's.
      expect(out.buttons).toBe(2);
    });

    it("a house with no button naming any drink has a total of 0", async () => {
      const out = await readListSold(run(rows()).client, HOUSE_A, NOW);
      if (!out.readable) throw new Error(out.reason);
      expect(out.buttons).toBe(0);
    });

    it("a failed button read is a 503 with a sentence, never 0", async () => {
      const { client } = run(withButtons());
      const failing = { ...client, from: (t: string) => (t === "pos_item_mappings" ? { select: () => { const q: any = { eq: () => q, not: () => q, order: () => q, range: () => q, then: (ok: (v: unknown) => unknown) => ok({ data: null, error: { message: "down" } }) }; return q; } } : client.from(t)) };
      await expect(readListSold(failing as any, HOUSE_A, NOW)).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it("reads more than one page of 1,000 buttons, the last one included", async () => {
      const r = rows();
      r.pos_item_mappings = Array.from({ length: FAKE_PAGE + 1 }, (_, i) => ({ id: `m${String(i).padStart(5, "0")}`, restaurant_id: HOUSE_A, cocktail_id: i === FAKE_PAGE ? SPRITZ : SOUR }));
      const out = await readListSold(run(r).client, HOUSE_A, NOW);
      if (!out.readable) throw new Error(out.reason);
      expect(out.drinks[SPRITZ].buttons).toBe(1);
      expect(out.buttons).toBe(FAKE_PAGE + 1);
    });
  });
});
