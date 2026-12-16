import { HttpException } from "@nestjs/common";
import { makeStubDb } from "../team/testing/supabase-stub";
import { readHouseReadiness } from "./house-readiness";

const H = "house-1";
const good = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  restaurant_id: H,
  is_active: true,
  deleted_at: null,
  threshold_min: 4,
  provider_id: null,
  stock_live: 3,
  ...over,
});
const vendor = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  restaurant_id: H,
  deleted_at: null,
  contact_email: null,
  primary_contact: {},
  ...over,
});

describe("readHouseReadiness (r115 onb-7)", () => {
  it("[REVERT-FAILS] counts goods with no par: unset and 0 or less, never stock, never another house's, never an archived good", async () => {
    const db = makeStubDb({
      restaurant_inventory: [
        good("a", { threshold_min: null }),
        good("b", { threshold_min: 0 }),
        good("c", { threshold_min: -1 }),
        good("d", { threshold_min: 4 }),
        good("e", { threshold_min: null, stock_live: null }), // stock unread: counted by par alone
        good("f", { threshold_min: 4, stock_live: null }), // stock unread but a par: NOT counted here
        good("x", { threshold_min: null, restaurant_id: "other" }),
        good("y", { threshold_min: null, is_active: false }),
        good("z", { threshold_min: null, deleted_at: "2026-12-01" }),
      ],
    });
    const out = await readHouseReadiness(db.supabase, H);
    expect(out.goodsWithoutPar).toBe(4);
  });

  it("[REVERT-FAILS] a vendor with an address anywhere in its book is not listed; one with none is, with the goods behind it", async () => {
    const db = makeStubDb({
      restaurant_inventory: [
        good("g1", { provider_id: "v-contact" }),
        good("g2", { provider_id: "v-primary" }),
        good("g3", { provider_id: "v-book" }),
        good("g4", { provider_id: "v-none" }),
        good("g5", { provider_id: "v-none" }),
        good("g6", { provider_id: "v-blank" }),
        good("g7", { provider_id: "v-other-house" }),
        good("g8", { provider_id: null }),
      ],
      providers: [
        vendor("v-contact", { contact_email: "a@x.co" }),
        vendor("v-primary", { primary_contact: { email: "b@x.co" } }),
        vendor("v-book"),
        vendor("v-none"),
        vendor("v-blank", { contact_email: "  " }),
        vendor("v-other-house", { restaurant_id: "other" }),
        vendor("v-unused"), // no good buys from it: not this line's business
      ],
      provider_contacts: [{ provider_id: "v-book", email: "c@x.co" }, { provider_id: "v-none", email: "" }],
    });
    const out = await readHouseReadiness(db.supabase, H);
    expect(out.vendorsWithoutEmail).toBe(2); // v-none, v-blank
    expect(out.goodsOnThoseVendors).toBe(3); // g4, g5, g6
  });

  it("reads past 1000 rows: a capped list does not hide a vendor", async () => {
    const goods = Array.from({ length: 1200 }, (_, i) => good(`g${String(i).padStart(4, "0")}`, { provider_id: i < 1100 ? "v-ok" : "v-none" }));
    const db = makeStubDb(
      { restaurant_inventory: goods, providers: [vendor("v-ok", { contact_email: "a@x.co" }), vendor("v-none")] },
    );
    db.rowCap = { restaurant_inventory: 1000 };
    const out = await readHouseReadiness(db.supabase, H);
    expect(out).toMatchObject({ vendorsWithoutEmail: 1, goodsOnThoseVendors: 100 });
  });

  it("a failed read is a 503, never 0", async () => {
    for (const key of ["restaurant_inventory:select", "providers:select", "provider_contacts:select"]) {
      const db = makeStubDb(
        {
          restaurant_inventory: [good("g1", { provider_id: "v1" })],
          providers: [vendor("v1")],
          provider_contacts: [],
        },
        { [key]: { message: "down" } },
      );
      await expect(readHouseReadiness(db.supabase, H)).rejects.toMatchObject({ status: 503 });
      await expect(readHouseReadiness(db.supabase, H)).rejects.toBeInstanceOf(HttpException);
    }
  });
});
