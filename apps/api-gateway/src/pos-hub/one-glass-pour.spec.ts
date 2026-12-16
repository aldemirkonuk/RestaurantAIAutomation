import { glassPour, PosHubService } from "./pos-hub.service";
import { PosHistoryImportService } from "./pos-history-import.service";
import { PosMappingReviewService } from "./pos-mapping-review.service";
import { historyItemId } from "./history-pars";
import { ToastService } from "../toast/toast.service";
import { ToastWebhookEventType } from "../toast/dto/toast-webhook.dto";

/**
 * r115 onboarding-r115-3 (c): one glass of a good is ONE number of ml. The
 * button said "A glass, 125 ml" and the par was worked out from 125 (the
 * house's confirmed pour) while each sale drew 150 (the column's DEFAULT, which
 * nobody had confirmed). Here the same rows go through every reader.
 */

const HOUSE = "house-1";
const YES = { pour_size_confirmed_by: "u9", pour_size_confirmed_at: "2026-11-01T00:00:00Z" };
const NO = { pour_size_confirmed_by: null, pour_size_confirmed_at: null };
const house125 = { default_pour_ml: 125, ...YES };
const houseDefault = { default_pour_ml: 150, ...NO };

type Row = Record<string, any>;

function world(good: Row, house: Row, saleUnit: string | null, houseError: string | null = null) {
  const rpc: Array<{ name: string; args: Row }> = [];
  const queued: Row[] = [];
  const base = { item_name: "Rioja glass", inventory_id: "g1", is_wine: true, sale_unit: saleUnit, sale_volume_ml: null };
  const tables: Record<string, Row[]> = {
    restaurant_inventory: [{ id: "g1", wine_name: "Rioja", bottle_size_ml: 750, menu_price_current: 40, threshold_min: 3, uom: "bottle", ...good }],
    pos_item_mappings: [
      { ...base, id: "m-hist", source: "history", external_item_id: historyItemId("rioja glass") },
      { ...base, id: "m-live", source: "generic_webhook", external_item_id: "btn-1" },
    ],
  };
  const from = (table: string) => {
    const answer = () => ({ data: tables[table] ?? [], error: null });
    const q: any = {
      maybeSingle: async () =>
        table === "restaurants"
          ? { data: houseError ? null : house, error: houseError ? { message: houseError } : null }
          : { data: tables[table]?.[0] ?? null, error: null },
      single: async () => ({ data: { id: "x" }, error: null }),
      insert: async (row: Row) => (table === "pos_unresolved_lines" && queued.push(row), { error: null }),
      upsert: async () => ({ error: null }),
      then: (resolve: any) => resolve(answer()),
    };
    for (const m of ["select", "eq", "in", "is", "not", "gte", "lte", "order", "range", "limit", "update"]) q[m] = () => q;
    return q;
  };
  const client = {
    from,
    rpc: async (name: string, args: Row) => {
      rpc.push({ name, args });
      const usage = { days: 30, first_day: "2026-09-01", last_day: "2026-09-30", items: [{ item_norm: "rioja glass", item_name: "Rioja glass", sold: 500, days_sold: 30 }] };
      return { data: name === "history_item_usage" ? usage : "tx-1", error: null };
    },
  };
  const db = { getClient: () => client } as any;
  const hub = new PosHubService(db);
  return {
    queued,
    /** ml one glass sold at the till takes from the shelf; null = nothing moved. */
    draws: async () => {
      await hub.ingest(HOUSE, "generic_webhook", [
        { externalCheckId: "c1", openedAt: "2026-08-25T18:00:00Z", closedAt: "2026-08-25T19:00:00Z", total: 12, items: [{ name: "Rioja glass", externalItemId: "btn-1", qty: 1, price: 12 }] },
      ] as any);
      return rpc.find((c) => c.name === "record_glass_pour")?.args.p_pour_ml ?? null;
    },
    /** The same glass sold at a Toast till; null = the database's own chain (which draws 150). */
    toastDraws: async () => {
      const svc = Object.create(ToastService.prototype) as any;
      Object.assign(svc, { databaseService: { supabase: client }, logger: { warn() {}, error() {}, log() {}, debug() {} } });
      tables.pos_item_mappings = [{ ...base, source: "toast", external_item_id: "btn-1" }];
      await svc.applyOrderSaleEffects(HOUSE, {
        eventType: ToastWebhookEventType.ORDER_CLOSED, restaurantGuid: "t",
        order: { guid: "o1", items: [{ guid: "btn-1", name: "Rioja glass", quantity: 1, unitPrice: 12 }] },
      });
      const call = rpc.find((c) => c.name === "record_glass_pour");
      expect(call).toBeDefined();
      return call!.args.p_pour_ml;
    },
    pars: () => new PosHistoryImportService(db, { assertCanManageRestaurant: async () => undefined } as any).parProposals("u1", HOUSE),
    review: async () => (await new PosMappingReviewService(db, hub).listNeedingSaleUnit(HOUSE, { includeAnswered: true } as any)).items,
  };
}

const cases: Array<[string, Row, Row, number | null, boolean]> = [
  // good's pour, house's pour, ml a glass draws, did anybody say it
  ["nobody set the good's, the house confirmed 125", { pour_size_ml: 150, ...NO }, house125, 125, true],
  ["the good confirmed its own 150 in a 125 house", { pour_size_ml: 150, ...YES }, house125, 150, true],
  ["the good was given 175, not confirmed, in a 125 house", { pour_size_ml: 175, ...NO }, house125, 175, true],
  ["the good has none, the house confirmed 125", { pour_size_ml: null, ...NO }, house125, 125, true],
  ["nobody said anything: the default is drawn and never quoted", { pour_size_ml: 150, ...NO }, houseDefault, 150, false],
  ["no pour anywhere", { pour_size_ml: null, ...NO }, houseDefault, null, false],
];

describe("one glass pour: the sale, the par, the button and the review read the same ml", () => {
  it.each(cases)("[REVERT-FAILS] %s", async (_name, good, house, ml, stated) => {
    const glass = world(good, house, "glass");
    expect(await glass.draws()).toBe(ml);
    expect(glass.queued).toHaveLength(ml === null ? 1 : 0);

    expect(await world(good, house, "glass").toastDraws()).toBe(stated ? ml : null);

    const { proposals, noFigure } = await glass.pars();
    // 500 glasses over 30 days, a week of them, in 750 ml bottles.
    if (stated) expect(proposals[0].proposedPar).toBe(Math.ceil((500 * ml! * 7) / 750 / 30));
    else {
      expect(proposals).toEqual([]);
      expect(noFigure[0].why).toContain("pour is not confirmed");
    }

    const live = (await glass.review()).find((m: any) => m.external_item_id === "btn-1")!;
    expect(live.next_sale).toMatchObject(ml === null ? { kind: "depletes_nothing" } : { kind: "volume", ml });

    const unanswered = await world(good, house, null).pars();
    expect(unanswered.noFigure[0].pourMl).toBe(stated ? ml : null);
  });

  it("the house's pour cannot be read: a glass that needs it queues, one with its own pour still draws", async () => {
    const needs = world({ pour_size_ml: 150, ...NO }, house125, "glass", "timeout");
    expect(await needs.draws()).toBeNull();
    expect(needs.queued).toHaveLength(1);
    expect(await world({ pour_size_ml: 175, ...NO }, house125, "glass", "timeout").draws()).toBe(175);
  });

  it("a size that is not a size is no pour", () => {
    for (const bad of [0, -5, "x", undefined]) expect(glassPour({ pour_size_ml: bad as any }, 125)).toEqual({ ml: 125, stated: true });
    expect(glassPour({ pour_size_ml: "150" }, 125)).toEqual({ ml: 125, stated: true });
  });
});
