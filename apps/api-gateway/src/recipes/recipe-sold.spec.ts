import { NotFoundException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { BUTTONS_UNREAD, SOLD_DAYS, SOLD_SOURCE, addDays, houseDate, readRecipeSold } from "./recipe-sold";
import { HOUSE_A, HOUSE_B, fakeDb, twoHouses, type Row } from "./dishes.testing";

/**
 * r112 inventory g2: a drink's 'Sold (30 days)' reads recipe_sales_by_day
 * (the SQL is proven in supabase/tests 20290405100000) for the house's 30
 * days ending today in the house's zone.
 */

const SOUR = "c0000000-0000-4000-8000-0000000000a2";
const SPRITZ = "c0000000-0000-4000-8000-0000000000a3";
const B_DRINK = "c0000000-0000-4000-8000-0000000000b1";
// 2026-06-30 22:30 UTC: already 07-01 in Istanbul (UTC+3), still 06-30 in New York.
const NOW = new Date("2026-06-30T22:30:00Z");

function rows(zone: string | null = "Europe/Istanbul"): Record<string, Row[]> {
  const r = twoHouses();
  r.restaurants = [
    { id: HOUSE_A, timezone: zone },
    { id: HOUSE_B, timezone: "UTC" },
  ];
  r.cocktails = [
    { id: SOUR, restaurant_id: HOUSE_A, name: "Gin Sour", deleted_at: null },
    { id: SPRITZ, restaurant_id: HOUSE_A, name: "Spritz", deleted_at: null },
    { id: B_DRINK, restaurant_id: HOUSE_B, name: "B sour", deleted_at: null },
  ];
  return r;
}

const sales = {
  [SOUR]: { "2026-07-01": [2, 1, 0], "2026-06-15": [0.5, 0, 0], "2026-06-10": [-1, 0, 1], "2026-06-02": [4, 0, 0], "2026-06-01": [99, 0, 0] },
  [SPRITZ]: { "2026-06-20": [7, 0, 0] },
};

function run(r = rows(), answer: { data?: unknown; error?: unknown } = { data: sales }) {
  const fake = fakeDb(r, { rpc: () => answer });
  return { client: fake.db.getClient() as any, rpcCalls: fake.rpcCalls };
}

describe("a drink's sales over 30 house days (r112 inventory g2)", () => {
  it("asks the database for the house's own 30 days, ending today in the house's zone", async () => {
    const { client, rpcCalls } = run();
    const out = await readRecipeSold(client, HOUSE_A, SOUR, NOW);
    expect(rpcCalls).toEqual([
      { name: "recipe_sales_by_day", args: { p_restaurant: HOUSE_A, p_zone: "Europe/Istanbul", p_from: "2026-06-02", p_to: "2026-07-01" } },
    ]);
    if (!out.readable) throw new Error(out.reason);
    expect(out.days).toHaveLength(SOLD_DAYS);
    expect([out.days[0].day, out.days[29].day]).toEqual(["2026-06-02", "2026-07-01"]);
    expect(out.source).toBe(SOLD_SOURCE);
  });

  it("New York's today is a day behind Istanbul's at the same instant", async () => {
    const { client, rpcCalls } = run(rows("America/New_York"));
    await readRecipeSold(client, HOUSE_A, SOUR, NOW);
    expect(rpcCalls[0].args).toMatchObject({ p_zone: "America/New_York", p_from: "2026-06-01", p_to: "2026-06-30" });
  });

  it("every day is present, a negative day nets, fractions are kept, and nothing outside the window is summed", async () => {
    const out = await readRecipeSold(run().client, HOUSE_A, SOUR, NOW);
    if (!out.readable) throw new Error(out.reason);
    const by = new Map(out.days.map((d) => [d.day, d]));
    expect(by.get("2026-06-10")).toEqual({ day: "2026-06-10", sold: -1, given: 0, unread: 1 });
    expect(by.get("2026-06-03")).toEqual({ day: "2026-06-03", sold: 0, given: 0, unread: 0 });
    // 2 + 0.5 - 1 + 4; the 06-01 cell (outside the window) is never added.
    expect(out.totals).toEqual({ sold: 5.5, given: 1, unread: 1 });
  });

  it("another house's drink is not found; the house filter is the route's house", async () => {
    await expect(readRecipeSold(run().client, HOUSE_A, B_DRINK, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a house with no zone, or an unknown one, is unread, never drawn in UTC", async () => {
    for (const zone of [null, "", "Mars/Olympus"]) {
      const { client, rpcCalls } = run(rows(zone));
      const out = await readRecipeSold(client, HOUSE_A, SOUR, NOW);
      expect(out).toEqual({ readable: false, reason: expect.stringMatching(/time zone/) });
      expect(rpcCalls).toEqual([]);
    }
  });

  it("a failed or misshapen read is unread with its reason, never zero", async () => {
    const failed = await readRecipeSold(run(rows(), { data: null, error: { message: "boom" } }).client, HOUSE_A, SOUR, NOW);
    expect(failed).toEqual({ readable: false, reason: "The till's sales could not be read (boom)." });
    const odd = await readRecipeSold(run(rows(), { data: [1, 2] }).client, HOUSE_A, SOUR, NOW);
    expect(odd.readable).toBe(false);
  });

  it("a drink with no sale reads 30 zero days, because the till was read", async () => {
    const out = await readRecipeSold(run(rows(), { data: {} }).client, HOUSE_A, SOUR, NOW);
    expect(out.readable && out.totals).toEqual({ sold: 0, given: 0, unread: 0 });
  });

  it("dates are calendar dates: month ends and DST change nothing", () => {
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(houseDate(new Date("2026-11-02T04:30:00Z"), "America/New_York")).toBe("2026-11-01");
  });

  it("is served by the dishes service with no role check: quantities only", async () => {
    const fake = fakeDb(rows(), { rpc: () => ({ data: sales }) });
    const out = await new DishesService(fake.db, new RecipesService(fake.db)).drinkSold(HOUSE_A, SPRITZ);
    expect(out.readable).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/price|cost|revenue/i);
  });
  describe("the till buttons that name the drink (r114 drinks g5)", () => {
    const withButtons = () => {
      const r = rows();
      r.pos_item_mappings = [
        { id: "m1", restaurant_id: HOUSE_A, cocktail_id: SOUR, item_name: "Gin Sour" },
        { id: "m2", restaurant_id: HOUSE_A, cocktail_id: SOUR, item_name: "Gin Sour (large)" },
        { id: "m3", restaurant_id: HOUSE_A, cocktail_id: SPRITZ, item_name: "Spritz" },
        { id: "m4", restaurant_id: HOUSE_A, cocktail_id: null, inventory_id: "i1", item_name: "Gin" },
        // Another house's button naming this id is never this house's count.
        { id: "m5", restaurant_id: HOUSE_B, cocktail_id: SOUR, item_name: "Gin Sour" },
      ];
      return r;
    };

    it("no button and no sale is buttons 0, with the days still read", async () => {
      const out = await readRecipeSold(run(rows(), { data: {} }).client, HOUSE_A, SOUR, NOW);
      if (!out.readable) throw new Error(out.reason);
      expect(out.buttons).toBe(0);
      expect(out.totals).toEqual({ sold: 0, given: 0, unread: 0 });
    });

    it("counts only this house's buttons for this drink", async () => {
      const out = await readRecipeSold(run(withButtons()).client, HOUSE_A, SOUR, NOW);
      expect(out.readable && out.buttons).toBe(2);
      const spritz = await readRecipeSold(run(withButtons()).client, HOUSE_A, SPRITZ, NOW);
      expect(spritz.readable && spritz.buttons).toBe(1);
    });

    it("a failed count is unread with its reason, never 0 buttons", async () => {
      const { client } = run();
      const broken = {
        ...client,
        from: (t: string) =>
          t === "pos_item_mappings"
            ? { select: () => ({ eq: () => ({ eq: async () => ({ count: null, error: { message: "denied" } }) }) }) }
            : client.from(t),
      };
      const out = await readRecipeSold(broken, HOUSE_A, SOUR, NOW);
      expect(out).toEqual({ readable: false, reason: `${BUTTONS_UNREAD} (denied).` });
      const noCount = {
        ...client,
        from: (t: string) =>
          t === "pos_item_mappings" ? { select: () => ({ eq: () => ({ eq: async () => ({ count: null, error: null }) }) }) } : client.from(t),
      };
      const out2 = await readRecipeSold(noCount, HOUSE_A, SOUR, NOW);
      expect(out2.readable).toBe(false);
    });
  });
});
