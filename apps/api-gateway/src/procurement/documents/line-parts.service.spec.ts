import { HttpException } from "@nestjs/common";
import { LinePartsController } from "./line-parts.controller";
import { LinePartsService, refusalFor } from "./line-parts.service";

/**
 * The split's door (r111 invoices-r111-g5): who may split, what reaches the
 * database, and how the database's refusals reach the review card.
 * The composite keys themselves are proven on PGlite by
 * supabase/tests/20270303120500_a_mixed_case_line_splits_into_its_goods_test.sql (T2).
 */

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const LINE = "11111111-0000-4000-8000-000000000001";
const MALBEC_OL = "11111111-1111-4111-8111-111111111111";
const CHARD_OL = "22222222-2222-4222-8222-222222222222";
const OTHER_HOUSE_OL = "33333333-3333-4333-8333-333333333333";

type Res = { data: unknown; error: { code?: string; message: string } | null };

function fakeDb(answer: (table: string, filters: Record<string, unknown>) => Res, rpcAnswer: () => Res) {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  const rpcs: { fn: string; args: any }[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const b: any = {
        select: () => b,
        eq: (k: string, v: unknown) => ((filters[k] = v), b),
        neq: (k: string, v: unknown) => ((filters[`not.${k}`] = v), b),
        in: (k: string, v: unknown) => ((filters[`in.${k}`] = v), b),
        order: () => b,
        range: (a: number, z: number) => ((filters.range = [a, z]), b),
        maybeSingle: () => {
          calls.push({ table, filters });
          return Promise.resolve(answer(table, filters));
        },
        then: (ok: (r: Res) => unknown, bad?: (e: unknown) => unknown) => {
          calls.push({ table, filters });
          return Promise.resolve(answer(table, filters)).then(ok, bad);
        },
      };
      return b;
    },
    rpc(fn: string, args: unknown) {
      rpcs.push({ fn, args });
      return Promise.resolve(rpcAnswer());
    },
  };
  return { db: { getClient: () => client } as any, calls, rpcs };
}

const mixedLine = {
  id: LINE,
  line_no: 3,
  qty_bottles: "12.000",
  line_total: "180.00",
  allowance: "10.00",
  deposit: null,
  uom: "case",
};

function setup(opts: { line?: unknown; others?: unknown[]; rpc?: Res } = {}) {
  const f = fakeDb(
    (table, filters) => {
      if (table === "procurement_document_lines" && filters.id) return { data: opts.line === undefined ? mixedLine : opts.line, error: null };
      if (table === "procurement_document_lines") return { data: opts.others ?? [], error: null };
      return { data: [], error: null };
    },
    () => opts.rpc ?? { data: 2, error: null },
  );
  const controller = new LinePartsController(new LinePartsService(f.db));
  return { ...f, controller };
}

const owner = { userId: "u1", restaurantId: HOUSE, role: "owner" };

async function status(p: Promise<unknown>): Promise<[number, string]> {
  try {
    await p;
    return [200, ""];
  } catch (e) {
    const h = e as HttpException;
    return [h.getStatus(), String(h.getResponse())];
  }
}

describe("PUT /procurement/documents/:id/lines/:lineId/parts", () => {
  it("writes the 6+6 split of a 180.00 line: 90.00 each, each part on its own order line, read in this house", async () => {
    const { controller, rpcs, calls } = setup();
    const out = await controller.setParts(
      DOC,
      LINE,
      { parts: [
        { orderLineId: MALBEC_OL, qtyBottles: 6 },
        { orderLineId: CHARD_OL, qtyBottles: 6 },
      ] },
      owner,
    );
    expect(calls[0]).toEqual({ table: "procurement_document_lines", filters: { id: LINE, document_id: DOC, restaurant_id: HOUSE } });
    expect(rpcs).toEqual([
      {
        fn: "set_procurement_line_parts",
        args: {
          p_restaurant_id: HOUSE,
          p_document_id: DOC,
          p_line_no: 3,
          p_parts: [
            { part_no: 1, inventory_id: null, order_line_id: MALBEC_OL, qty_bottles: 6, amount: "90.00", amount_source: "shared" },
            { part_no: 2, inventory_id: null, order_line_id: CHARD_OL, qty_bottles: 6, amount: "90.00", amount_source: "shared" },
          ],
          p_user_id: "u1",
        },
      },
    ]);
    expect(out.parts.map((p) => [p.amount, p.allowance])).toEqual([
      ["90.00", "5.00"],
      ["90.00", "5.00"],
    ]);
  });

  it("another house's order line is 404 in words (its composite key refuses it)", async () => {
    const { controller } = setup({
      rpc: { data: null, error: { code: "23503", message: 'insert or update on table "procurement_line_parts" violates foreign key constraint "procurement_line_parts_order_line_house_fkey"' } },
    });
    expect(
      await status(controller.setParts(DOC, LINE, { parts: [
        { orderLineId: OTHER_HOUSE_OL, qtyBottles: 6 },
        { orderLineId: CHARD_OL, qtyBottles: 6 },
      ] }, owner)),
    ).toEqual([404, "This restaurant has no order line with that id, so the line was not split."]);
  });

  it("staff are refused before anything is read", async () => {
    const { controller, calls, rpcs } = setup();
    const [code] = await status(controller.setParts(DOC, LINE, { parts: [] }, { ...owner, role: "staff" }));
    expect(code).toBe(403);
    expect(calls).toEqual([]);
    expect(rpcs).toEqual([]);
  });

  it("printed prices that miss the total are refused in words, and nothing is written", async () => {
    const { controller, rpcs } = setup();
    expect(
      await status(controller.setParts(DOC, LINE, { parts: [
        { orderLineId: MALBEC_OL, qtyBottles: 6, printedAmount: "100.00" },
        { orderLineId: CHARD_OL, qtyBottles: 6, printedAmount: "79.99" },
      ] }, owner)),
    ).toEqual([400, "The printed prices add up to 179.99 and the line's total is 180.00. They must agree to the cent, so nothing was split."]);
    expect(rpcs).toEqual([]);
  });

  it("an order line another line of the paper already meets is 409, and nothing is written", async () => {
    const { controller, rpcs, calls } = setup({ others: [{ line_no: 1, order_line_id: CHARD_OL }] });
    expect(
      await status(controller.setParts(DOC, LINE, { parts: [
        { orderLineId: MALBEC_OL, qtyBottles: 6 },
        { orderLineId: CHARD_OL, qtyBottles: 6 },
      ] }, owner)),
    ).toEqual([409, "Line 1 of this paper already meets that order line, so a part of line 3 cannot meet it too."]);
    expect(calls[1].filters).toEqual({ document_id: DOC, restaurant_id: HOUSE, "in.order_line_id": [MALBEC_OL, CHARD_OL], "not.id": LINE });
    expect(rpcs).toEqual([]);
  });

  it("a line not of this house is 404; a malformed id is 400 before any read", async () => {
    expect((await status(setup({ line: null }).controller.setParts(DOC, LINE, { parts: [] }, owner)))[0]).toBe(404);
    const s = setup();
    expect(
      (await status(s.controller.setParts(DOC, LINE, { parts: [{ orderLineId: "nope", qtyBottles: 6 }, { qtyBottles: 6 }] as any }, owner)))[0],
    ).toBe(400);
    expect(s.calls).toEqual([]);
  });

  it("an empty list clears the split through the same function", async () => {
    const { controller, rpcs } = setup({ rpc: { data: 0, error: null } });
    await controller.setParts(DOC, LINE, { parts: [] }, owner);
    expect(rpcs[0].args.p_parts).toEqual([]);
  });
});

describe("the database's refusals, in words", () => {
  it("maps each refusal to its answer", () => {
    const at = (code: string, message = "") => {
      const e = refusalFor({ code, message });
      return [e.getStatus(), String(e.getResponse())];
    };
    expect(at("23503", "procurement_line_parts_inventory_house_fkey")).toEqual([404, "That good does not belong to this restaurant, so the line was not split."]);
    expect(at("P0002")[0]).toBe(404);
    expect(at("23505")[0]).toBe(409);
    expect(at("55000")[1]).toMatch(/already checked/);
    expect(at("23514", "The parts hold 11 bottles and the line holds 12")).toEqual([400, "The parts hold 11 bottles and the line holds 12. Nothing was split."]);
    expect(at("XX000", "boom")[0]).toBe(500);
  });
});

describe("GET /procurement/documents/:id/parts", () => {
  it("reads this house's splits by line, with each part's share of the allowance", async () => {
    const f = fakeDb(
      (table) =>
        table === "procurement_line_parts"
          ? { data: [
              { line_no: 3, part_no: 1, inventory_id: null, order_line_id: MALBEC_OL, qty_bottles: 7, amount: 105, amount_source: "shared" },
              { line_no: 3, part_no: 2, inventory_id: null, order_line_id: CHARD_OL, qty_bottles: 5, amount: 75, amount_source: "shared" },
            ], error: null }
          : { data: [mixedLine], error: null },
      () => ({ data: null, error: null }),
    );
    const out = await new LinePartsController(new LinePartsService(f.db)).listParts(DOC, owner);
    expect(f.calls.every((c) => c.filters.restaurant_id === HOUSE)).toBe(true);
    expect(out.parts.map((p) => [p.partNo, p.amount, p.allowance])).toEqual([
      [1, "105.00", "5.83"],
      [2, "75.00", "4.17"],
    ]);
  });

  it("reads past the 1000-row cap, page by page, until a short page", async () => {
    const part = (i: number) => ({ line_no: 1 + Math.floor(i / 2), part_no: 1 + (i % 2), inventory_id: null, order_line_id: null, qty_bottles: 1, amount: null, amount_source: null });
    const f = fakeDb(
      (table, filters) => {
        if (table !== "procurement_line_parts") return { data: [], error: null };
        const [a] = filters.range as number[];
        const n = a === 0 ? 1000 : 2;
        return { data: Array.from({ length: n }, (_, i) => part(a + i)), error: null };
      },
      () => ({ data: null, error: null }),
    );
    const out = await new LinePartsController(new LinePartsService(f.db)).listParts(DOC, owner);
    expect(out.parts).toHaveLength(1002);
    expect(f.calls.filter((c) => c.table === "procurement_line_parts").map((c) => c.filters.range)).toEqual([[0, 999], [1000, 1999]]);
  });

  it("a failed read is a 500, never an empty list", async () => {
    const f = fakeDb(() => ({ data: null, error: { message: "down" } }), () => ({ data: null, error: null }));
    const [code] = await status(new LinePartsController(new LinePartsService(f.db)).listParts(DOC, owner));
    expect(code).toBe(500);
  });
});

describe("GET /procurement/documents/:id/split-choices", () => {
  const ORDER_A = "aaaa0000-0000-4000-8000-00000000000a";
  const ORDER_B = "bbbb0000-0000-4000-8000-00000000000b";
  const item = (id: string, name: string) => ({ id, inventory_id: `${id.slice(0, 8)}-inv`, wine_name: name, vintage: 2022, total_bottles: 6 });

  it("names every line of every order linked to the paper, in this house: a mixed case meets two orders", async () => {
    const f = fakeDb(
      (table) =>
        table === "procurement_document_links"
          ? { data: [{ order_id: ORDER_A }, { order_id: ORDER_B }, { order_id: ORDER_A }], error: null }
          : { data: [item(MALBEC_OL, "Malbec"), item(CHARD_OL, "Chardonnay")], error: null },
      () => ({ data: null, error: null }),
    );
    const out = await new LinePartsController(new LinePartsService(f.db)).splitChoices(DOC, owner);
    expect(out.orderLines.map((o) => [o.orderLineId, o.name, o.bottles])).toEqual([
      [MALBEC_OL, "Malbec", 6],
      [CHARD_OL, "Chardonnay", 6],
    ]);
    expect(f.calls.every((c) => c.filters.restaurant_id === HOUSE)).toBe(true);
    const items = f.calls.find((c) => c.table === "procurement_order_items")!;
    expect(items.filters["in.order_id"]).toEqual([ORDER_A, ORDER_B]);
  });

  it("a paper linked to no order reads no order lines, and never reads the items table", async () => {
    const f = fakeDb(() => ({ data: [], error: null }), () => ({ data: null, error: null }));
    const out = await new LinePartsController(new LinePartsService(f.db)).splitChoices(DOC, owner);
    expect(out.orderLines).toEqual([]);
    expect(f.calls.some((c) => c.table === "procurement_order_items")).toBe(false);
  });

  it("reads order lines past the 1000-row cap", async () => {
    const f = fakeDb(
      (table, filters) => {
        if (table === "procurement_document_links") return { data: [{ order_id: ORDER_A }], error: null };
        const [a] = filters.range as number[];
        return { data: Array.from({ length: a === 0 ? 1000 : 1 }, (_, i) => item(`${String(a + i).padStart(8, "0")}-x`, "x")), error: null };
      },
      () => ({ data: null, error: null }),
    );
    const out = await new LinePartsController(new LinePartsService(f.db)).splitChoices(DOC, owner);
    expect(out.orderLines).toHaveLength(1001);
  });

  it("a failed read of the links or the items is a 500, never an empty list", async () => {
    for (const failing of ["procurement_document_links", "procurement_order_items"]) {
      const f = fakeDb(
        (table) =>
          table === failing
            ? { data: null, error: { message: "down" } }
            : { data: table === "procurement_document_links" ? [{ order_id: ORDER_A }] : [], error: null },
        () => ({ data: null, error: null }),
      );
      const [code] = await status(new LinePartsController(new LinePartsService(f.db)).splitChoices(DOC, owner));
      expect(code).toBe(500);
    }
  });

  it("staff are refused before anything is read", async () => {
    const f = fakeDb(() => ({ data: [], error: null }), () => ({ data: null, error: null }));
    const [code] = await status(
      new LinePartsController(new LinePartsService(f.db)).splitChoices(DOC, { ...owner, role: "staff" }),
    );
    expect(code).toBe(403);
    expect(f.calls).toHaveLength(0);
  });
});
