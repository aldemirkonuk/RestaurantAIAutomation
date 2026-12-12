import { ForbiddenException, HttpException, UnprocessableEntityException } from "@nestjs/common";
import { checkIdOf, underCost, type PosCheckRow } from "./under-cost";
import { PosHubController } from "./pos-hub.controller";
import { NoHouseZone, PosHubService } from "./pos-hub.service";

const HOUSE = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

const line = (checkId: string | null, wine: string, revenue: number | null, cost: number | null, extra: Record<string, unknown> = {}) => ({
  checkId,
  wine_name: wine,
  quantity: 1,
  volume_ml: 750,
  total_revenue: revenue,
  cost_at_sale: cost,
  cost_source_order_id: "o1",
  ...extra,
});
const check = (id: string, subtotal: number | null, items: Array<{ qty: number; price: number; comped?: boolean }>, voided = false): [string, PosCheckRow[]] => [
  id,
  [{ external_check_id: id, subtotal, items, voided }],
];

describe("rung under cost: one line at a time", () => {
  it("a check's discount pushes a line under its cost", () => {
    // Rung 40 against a cost of 35; the check's 25 % discount makes it 30.
    const r = underCost(
      [line("c1", "Malbec", 40, 35)],
      new Map([check("c1", 30, [{ qty: 1, price: 40 }])]),
      null,
    );
    expect(r.buttons).toEqual([{ button: "Malbec", lines: 1, underCents: 500, worst: { checkId: "c1", underCents: 500 } }]);
    // Without the check's facts it would read at the price rung, above cost.
    expect(underCost([line("c9", "Malbec", 40, 35)], new Map(), null).linesUnder).toBe(0);
  });

  it("a check whose discount is not stated is counted apart, never dropped", () => {
    const wine = line("c1", "Malbec", 40, 35);
    const items = [{ qty: 1, price: 40 }];
    // subtotal not sent
    const noSubtotal = underCost([wine], new Map([check("c1", null, items)]), null);
    expect(noSubtotal.linesUnder).toBe(0);
    expect(noSubtotal.apart.discountNotStated).toBe(1);
    // two till rows share the check id
    const twoRows = underCost([wine], new Map([["c1", [check("c1", 30, items)[1][0], check("c1", 30, items)[1][0]]]]), null);
    expect(twoRows.apart.discountNotStated).toBe(1);
    // wine above the check's lines
    const above = underCost([wine], new Map([check("c1", 30, [{ qty: 1, price: 20 }])]), null);
    expect(above.apart.discountNotStated).toBe(1);
    // rung already below cost: listed, even with the discount unknown
    const under = underCost([line("c1", "Malbec", 30, 35)], new Map([check("c1", null, [{ qty: 1, price: 30 }])]), null);
    expect(under.linesUnder).toBe(1);
    expect(under.apart.discountNotStated).toBe(0);
    // stated discount: unchanged, listed 5.00 under
    expect(underCost([wine], new Map([check("c1", 30, items)]), null).underCents).toBe(500);
  });

  it("equal is not under; one cent below is", () => {
    const r = underCost(
      [line("c1", "Rosé", 20, 20), line("c1", "Rosé", 19.99, 20)],
      new Map([check("c1", 39.99, [{ qty: 1, price: 20 }, { qty: 1, price: 19.99 }])]),
      null,
    );
    expect(r.buttons).toEqual([{ button: "Rosé", lines: 1, underCents: 1, worst: { checkId: "c1", underCents: 1 } }]);
  });

  it("a comp is given, a figure of its own, never under cost", () => {
    const r = underCost(
      [line("c1", "Champagne", 0, 30)],
      new Map([check("c1", 0, [{ qty: 1, price: 90, comped: true }])]),
      null,
    );
    expect(r.linesUnder).toBe(0);
    expect(r.given).toEqual({ lines: 1, costCents: 3000 });
  });

  it("a voided line and a voided check are left out", () => {
    const r = underCost(
      [line("c1", "Merlot", 0, 12, { quantity: 0, volume_ml: 0 }), line("c2", "Merlot", 5, 12)],
      new Map([check("c1", 0, []), check("c2", 5, [{ qty: 1, price: 5 }], true)]),
      null,
    );
    expect(r.linesUnder).toBe(0);
    expect(r.apart.voided).toBe(2);
  });

  it("tax inside the price not known: counted apart, never listed", () => {
    const r = underCost(
      [line("c1", "Raki", 10, 11)],
      new Map([check("c1", 10, [{ qty: 1, price: 10 }])]),
      "prices_include_tax",
    );
    expect(r.linesUnder).toBe(0);
    expect(r.apart.taxWithheld).toBe(1);
  });

  it("a line with no kept cost, no kept price, or no check read is counted apart", () => {
    const r = underCost(
      [line("c1", "A", 5, null), line("c1", "B", null, 9), line(null, "C", 1, 9)],
      new Map([check("c1", 5, [{ qty: 1, price: 5 }])]),
      null,
    );
    expect(r.linesUnder).toBe(0);
    expect(r.apart).toMatchObject({ costNotKept: 1, priceNotKept: 1, notOnACheck: 1 });
  });

  it("buttons are summed across checks, worst check named, biggest loss first", () => {
    const r = underCost(
      [line("c1", "Malbec", 10, 12), line("c2", "Malbec", 10, 15), line("c2", "Gin", 1, 9)],
      new Map([check("c1", 10, [{ qty: 1, price: 10 }]), check("c2", 11, [{ qty: 1, price: 10 }, { qty: 1, price: 1 }])]),
      null,
    );
    expect(r.buttons.map((b) => [b.button, b.lines, b.underCents, b.worst.checkId])).toEqual([
      ["Gin", 1, 800, "c2"],
      ["Malbec", 2, 700, "c2"],
    ]);
    expect(r.underCents).toBe(1500);
  });

  it("a check id with colons is read as the longest id this read holds", () => {
    const known = new Set(["day:2026-11-02", "chk:7", "chk"]);
    expect(checkIdOf("pos:square:chk:7:a|1:#0", known)).toBe("chk:7");
    expect(checkIdOf("pos:square:nope:a|1", known)).toBeNull();
    expect(checkIdOf("manual:x", known)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The read, through a fake PostgREST that records every filter.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, timezone: string | null = "Europe/Istanbul") {
  const calls: Array<{ table: string; eq: Array<[string, unknown]>; pages: number }> = [];
  const client = {
    from(table: string) {
      const st = { eq: [] as Array<[string, unknown]>, or: "", at: "", rules: [] as Array<(x: Row) => boolean>, rec: { table, eq: [] as Array<[string, unknown]>, pages: 0 } };
      st.rec.eq = st.eq;
      calls.push(st.rec);
      const rows = () => {
        if (table === "restaurants") return [{ timezone, country: null, tax_basis: null, currency: "TRY" }];
        let r = (tables[table] ?? []).filter((x) => st.eq.every(([k, v]) => x[k] === v) && st.rules.every((f) => f(x)));
        if (st.at) {
          r = r.slice().sort((a, b) => String(a[st.at]).localeCompare(String(b[st.at])) || String(a.id).localeCompare(String(b.id)));
          const k = new RegExp(`${st.at}\\.gt\\."([^"]+)",and\\(${st.at}\\.eq\\."[^"]+",id\\.gt\\."([^"]+)"\\)`).exec(st.or);
          if (k) r = r.filter((x) => String(x[st.at]) > k[1] || (x[st.at] === k[1] && String(x.id) > k[2]));
        }
        return r;
      };
      const q: any = {
        select: () => q,
        eq: (k: string, v: unknown) => (st.eq.push([k, v]), q),
        in: (k: string, vs: unknown[]) => (st.rules.push((x) => vs.includes(x[k])), q),
        gte: (k: string, v: string) => (st.rules.push((x) => Date.parse(String(x[k])) >= Date.parse(v)), q),
        lt: (k: string, v: string) => (st.rules.push((x) => Date.parse(String(x[k])) < Date.parse(v)), q),
        order: (k: string) => ((st.at = st.at || k), q),
        or: (s: string) => ((st.or = s), q),
        limit: (n: number) => (st.rec.pages++, Promise.resolve({ data: rows().slice(0, n), error: null })),
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then: (res: any, rej: any) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
      };
      return q;
    },
  };
  return { svc: new PosHubService({ getClient: () => client } as never), calls };
}

const NOW = new Date("2026-11-20T12:00:00Z");

function busyHouse(n: number, house = HOUSE) {
  const checks: Row[] = [];
  const log: Row[] = [];
  for (let i = 0; i < n; i++) {
    const id = `k${String(i).padStart(5, "0")}`;
    const at = `2026-11-19T18:${String(i % 60).padStart(2, "0")}:00+00:00`;
    checks.push({ id: `pc${i}`, restaurant_id: house, external_check_id: id, subtotal: 8, items: [{ qty: 1, price: 8 }], voided: false, closed_at: at });
    log.push({ id: `wl${i}`, restaurant_id: house, source: "pos", wine_name: "House red", quantity: 1, volume_ml: 150, total_revenue: 8, cost_at_sale: 9, cost_source_order_id: "o", notes: `pos:square:${id}:a|1:#0`, created_at: at });
  }
  return { pos_checks: checks, wine_consumption_log: log };
}

describe("rung under cost: the read", () => {
  it("1001 checks and lines, read past the 1000-row page with no read per check, every hop on this house", async () => {
    const { svc, calls } = fakeDb(busyHouse(1001));
    const r = await svc.getUnderCost(HOUSE, 7, NOW);
    expect(r.buttons).toEqual([{ button: "House red", lines: 1001, underCents: 1001 * 100, worst: expect.any(Object) }]);
    expect([r.from, r.to, r.currency, r.checks]).toEqual(["2026-11-14", "2026-11-20", "TRY", 1001]);
    // One read per page of 1000, then the checks' facts per 100 ids (r115-6), never one per check.
    expect(calls.filter((c) => c.table === "pos_checks")).toHaveLength(2 + 11);
    expect(calls.filter((c) => c.table === "wine_consumption_log")).toHaveLength(2);
    for (const c of calls.filter((x) => x.table !== "restaurants")) expect(c.eq).toContainEqual(["restaurant_id", HOUSE]);
  });

  it("another house's till lines never reach this house's list", async () => {
    const { svc } = fakeDb(busyHouse(3, OTHER));
    const r = await svc.getUnderCost(HOUSE, 30, NOW);
    expect([r.linesUnder, r.checks]).toEqual([0, 0]);
  });

  it("a check id two tills share is read from every row, as its margin reads it, not only the one closed in the window (r115-6)", async () => {
    const at = "2026-11-19T18:00:00+00:00";
    const { svc } = fakeDb({
      pos_checks: [
        // 20% off: alone, this row would make the line 8.00 against a 9.00 cost.
        { id: "pc1", restaurant_id: HOUSE, source: "square", external_check_id: "k1", subtotal: 8, items: [{ qty: 1, price: 10 }], voided: false, closed_at: at },
        { id: "pc2", restaurant_id: HOUSE, source: "toast", external_check_id: "k1", subtotal: 10, items: [{ qty: 1, price: 10 }], voided: false, closed_at: "2026-10-01T18:00:00+00:00" },
      ],
      wine_consumption_log: [
        { id: "wl1", restaurant_id: HOUSE, source: "pos", wine_name: "House red", quantity: 1, volume_ml: 150, total_revenue: 10, cost_at_sale: 9, cost_source_order_id: "o", notes: "pos:square:k1:a|1:#0", created_at: at },
      ],
    });
    const r = await svc.getUnderCost(HOUSE, 7, NOW);
    expect(r.buttons).toEqual([]);
    expect(r.apart.discountNotStated).toBe(1);
  });

  it("a house with no time zone is refused before any line is read", async () => {
    const { svc, calls } = fakeDb(busyHouse(2), null);
    await expect(svc.getUnderCost(HOUSE, 7, NOW)).rejects.toBeInstanceOf(NoHouseZone);
    expect(calls.map((c) => c.table)).toEqual(["restaurants"]);
  });
});

describe("rung under cost: the route", () => {
  const build = (impl: () => Promise<unknown>) => {
    const getUnderCost = jest.fn(impl);
    const c = new PosHubController({ getUnderCost } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { c, getUnderCost };
  };

  it("staff get a 403 in words and nothing is read", async () => {
    const { c, getUnderCost } = build(async () => ({}));
    const e = await c.underCost(HOUSE, "30", { role: "staff" }).catch((x) => x);
    expect(e).toBeInstanceOf(ForbiddenException);
    expect((e as HttpException).message).toContain("an owner or a manager reads it");
    expect(getUnderCost).not.toHaveBeenCalled();
  });

  it("no time zone is a 422 in words", async () => {
    const { c } = build(async () => {
      throw new NoHouseZone();
    });
    const e = await c.underCost(HOUSE, "7", { role: "owner" }).catch((x) => x);
    expect(e).toBeInstanceOf(UnprocessableEntityException);
    expect((e as HttpException).message).toContain("time zone isn't set");
  });

  it("only 7 or 30 days; none asked is 30", async () => {
    const { c, getUnderCost } = build(async () => ({ ok: 1 }));
    await expect(c.underCost(HOUSE, "14", { role: "manager" })).rejects.toThrow("days=7 or days=30");
    await c.underCost(HOUSE, undefined, { role: "manager" });
    expect(getUnderCost).toHaveBeenCalledWith(HOUSE, 30);
  });
});
