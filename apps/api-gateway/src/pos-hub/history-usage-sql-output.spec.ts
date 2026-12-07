import { PAR_COVER_DAYS, PAR_MIN_HISTORY_DAYS, proposePars, type HistoryUsage, type UsageGood, type UsageMapping } from "./history-pars";

/**
 * onboarding-r113-3: the gateway's maths over what history_item_usage REALLY
 * returns. HOUSE_A is the value the RPC answered, verbatim, when
 * supabase/tests/20290406100500_history_usage_groups_by_name_as_written_test.sql
 * ran on a database built from every migration (PGlite, 2026-12-07): names as
 * written, no item_norm, `sold` a numeric (63.000), 31 trading days.
 */
const HOUSE_A = `{"days": 31, "items": [{"sold": 63.000, "days_sold": 21, "item_name": "EFES BİRA 50cl"}, {"sold": 1.000, "days_sold": 1, "item_name": "Edge"}, {"sold": 60.000, "days_sold": 30, "item_name": "Rioja"}, {"sold": 1.000, "days_sold": 1, "item_name": "efes bira 50cl"}], "last_day": "2026-11-30", "first_day": "2026-09-02"}`;

const good = (id: string): UsageGood => ({
  id,
  name: id,
  bottle_size_ml: 750,
  pour_size_ml: null,
  threshold_min: 3,
  uom: "bottle",
});
const link = (name: string, inventory_id: string): UsageMapping => ({
  source: "history",
  external_item_id: `ext-${name}`,
  item_name: name,
  inventory_id,
  sale_unit: "bottle",
  sale_volume_ml: null,
});
const goods = new Map([good("rioja"), good("efes")].map((g) => [g.id, g]));
const links = [link("Rioja", "rioja"), link("EFES BİRA 50cl", "efes")];
const parOf = (out: ReturnType<typeof proposePars>, id: string) =>
  out.proposals.find((p) => p.inventoryId === id)?.proposedPar;

describe("the par maths over the RPC's real answer", () => {
  const usage = JSON.parse(HOUSE_A) as HistoryUsage;

  it("par = ceil(sold / D x 7), D = the RPC's trading days", () => {
    const out = proposePars(usage, links, goods);
    expect(parOf(out, "rioja")).toBe(Math.ceil((60 / 31) * PAR_COVER_DAYS)); // 14
    expect(parOf(out, "rioja")).toBe(14);
    expect(out.said).toBe("A week of what you sold over 31 days.");
  });

  it("the upper-case 'EFES BİRA 50cl' row meets its link (no SQL-side fold in between)", () => {
    const out = proposePars(usage, links, goods);
    expect(parOf(out, "efes")).toBe(Math.ceil((63 / 31) * PAR_COVER_DAYS)); // 15
    expect(out.unmapped.map((u) => u.itemName)).not.toContain("EFES BİRA 50cl");
  });

  it("a name linked to nothing is listed once, as written", () => {
    const out = proposePars(usage, links, goods);
    expect(out.unmapped.map((u) => u.itemName).sort()).toEqual(["Edge", "efes bira 50cl"]);
  });

  it(`fewer than ${PAR_MIN_HISTORY_DAYS} trading days proposes nothing`, () => {
    const out = proposePars({ ...usage, days: PAR_MIN_HISTORY_DAYS - 1 }, links, goods);
    expect(out.proposals).toEqual([]);
  });
});
