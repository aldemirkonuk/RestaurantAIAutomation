import { centsToMoney, partRows, shareCredit, StoredPart, toCents } from "./line-parts";

/**
 * Property spec: a credit on a split line, and the split line as its goods'
 * lines (r112 invoices-r112-8). For random splits at 2 decimals with odd cents:
 *   Σ credit shares = the credit, to the cent, each within a cent of its quota by value;
 *   Σ part line_total / allowance / deposit / credit = the line's, to the cent.
 * Seeded (mulberry32), so a failure names a seed that reproduces it.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cents = (v: unknown) => toCents(v as string | number | null) ?? 0n;

describe("shareCredit + partRows (r112 invoices-r112-8)", () => {
  it("2000 random splits: every share adds back to the line to the cent", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const r = mulberry32(seed);
      const k = 2 + Math.floor(r() * 4);
      const parts: StoredPart[] = Array.from({ length: k }, (_, i) => ({
        partNo: i + 1,
        inventoryId: `g${i}`,
        orderLineId: null,
        qtyBottles: 1 + Math.floor(r() * 12),
        amount: centsToMoney(BigInt(1 + Math.floor(r() * 50000))),
      }));
      const totalC = parts.reduce((s, p) => s + cents(p.amount), 0n);
      const creditC = BigInt(Math.floor(r() * Number(totalC)));
      const allowanceC = BigInt(Math.floor(r() * 997));
      const depositC = BigInt(Math.floor(r() * 331));
      const shares = shareCredit(creditC, parts);
      expect([seed, shares.reduce((s, c) => s + c, 0n)]).toEqual([seed, creditC]);
      shares.forEach((c, i) => {
        const quota = (Number(creditC) * Number(cents(parts[i].amount))) / Number(totalC);
        expect([seed, Math.abs(Number(c) - quota) < 1]).toEqual([seed, true]);
      });
      const bottles = parts.reduce((s, p) => s + p.qtyBottles, 0);
      const laid = partRows(
        {
          document_id: "d",
          line_no: 1,
          inventory_id: "g0",
          qty_bottles: bottles,
          unit_price: 1,
          line_total: centsToMoney(totalC),
          allowance: centsToMoney(allowanceC),
          deposit: centsToMoney(depositC),
          credit: Number(centsToMoney(creditC)),
        },
        parts,
      );
      if (!laid.ok) throw new Error(`seed ${seed}: ${laid.reason}`);
      const sum = (f: "line_total" | "allowance" | "deposit" | "credit") => laid.rows.reduce((s, x) => s + cents(x[f]), 0n);
      expect([seed, sum("line_total"), sum("allowance"), sum("deposit"), sum("credit")]).toEqual([seed, totalC, allowanceC, depositC, creditC]);
      expect(laid.rows.map((x) => x.inventory_id)).toEqual(parts.map((p) => p.inventoryId));
      expect(laid.rows.every((x) => { const r = x as Record<string, unknown>; return r.part_no != null && r.uom === "bottle" && r.free_goods_qty == null; })).toBe(true);
    }
  });

  const two: StoredPart[] = [
    { partNo: 1, inventoryId: "malbec", orderLineId: null, qtyBottles: 6, amount: "102.00" },
    { partNo: 2, inventoryId: "chard", orderLineId: null, qtyBottles: 6, amount: "78.00" },
  ];
  const line = { document_id: "d", line_no: 3, inventory_id: "malbec", qty_bottles: 12, unit_price: 180, line_total: "180.00" };

  it("shares a credit by what each part was billed, not by bottles", () => {
    expect(shareCredit(1800n, two)).toEqual([1020n, 780n]);
  });

  it("shares by bottles when a part's amount is unknown", () => {
    expect(shareCredit(1001n, two.map((p) => ({ ...p, amount: null })))).toEqual([501n, 500n]);
  });

  it("refuses a line with free bottles: the split does not say whose they are", () => {
    const r = partRows({ ...line, free_goods_qty: 1 }, two);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^line 3 is split into its goods and also lists 1 free/) });
  });

  it("refuses a line whose total changed after the split", () => {
    const r = partRows({ ...line, line_total: "190.00" }, two);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^line 3 now totals 190\.00 but its split does not add up to it/) });
  });

  it("refuses a line whose bottles changed after the split", () => {
    const r = partRows({ ...line, qty_bottles: 13 }, two);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^line 3 now lists 13 bottles but its split covers 12/) });
  });

  it("a line with no credit lays parts with no credit (null is not 0)", () => {
    const r = partRows(line, two);
    expect(r.ok && r.rows.map((x) => [x.line_total, x.unit_price, (x as Record<string, unknown>).credit])).toEqual([
      ["102.00", 17, null],
      ["78.00", 13, null],
    ]);
  });
});
