import { MoverLine, isHidden, milliToCents, priceMovers } from "./price-movers";

// A seeded generator, so a failure names its case and reruns the same.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function line(p: Partial<MoverLine> & Pick<MoverLine, "lineId" | "goodId" | "at">): MoverLine {
  return {
    goodName: p.goodId,
    currency: "TRY",
    taxBasis: "exclusive",
    priceCents: 1000n,
    milliBottles: 1000n,
    ...p,
  };
}

describe("price movers: impact in money (r111 invoices-r111-g4)", () => {
  it("P1: over 400 random windows, the goods' impacts sum to the lines' impacts exactly, and the total rounds once", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const lines: MoverLine[] = [];
      const n = 1 + Math.floor(r() * 30);
      for (let i = 0; i < n; i++) {
        lines.push(
          line({
            lineId: `l${i}`,
            goodId: `g${Math.floor(r() * 5)}`,
            at: `2026-10-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}T0${Math.floor(r() * 9)}:00:00Z`,
            currency: r() < 0.8 ? "TRY" : "EUR",
            priceCents: BigInt(1 + Math.floor(r() * 50000)),
            creditedPriceCents: r() < 0.1 ? BigInt(1 + Math.floor(r() * 50000)) : null,
            milliBottles: BigInt(Math.floor(r() * 24000)),
          }),
        );
      }
      const res = priceMovers(lines);

      // Reference by a different formula: sum p_i b_i - p_first x sum b_i per group.
      const groups = new Map<string, MoverLine[]>();
      for (const l of lines) {
        const k = `${l.goodId}|${l.currency}|${l.taxBasis}`;
        groups.set(k, [...(groups.get(k) ?? []), l]);
      }
      const want = new Map<string, bigint>();
      for (const g of groups.values()) {
        const sorted = [...g].sort((a, b) => (a.at === b.at ? (a.lineId < b.lineId ? -1 : 1) : a.at < b.at ? -1 : 1));
        const price = (l: MoverLine) => l.creditedPriceCents ?? (l.priceCents as bigint);
        const pFirst = price(sorted[0]);
        let paid = 0n;
        let bottles = 0n;
        for (const l of sorted) {
          paid += price(l) * l.milliBottles;
          bottles += l.milliBottles;
        }
        const k = `${sorted[0].currency}|${sorted[0].taxBasis}`;
        want.set(k, (want.get(k) ?? 0n) + paid - pFirst * bottles);
      }
      for (const t of res.totals) {
        const w = want.get(`${t.currency}|${t.taxBasis}`);
        if (w !== t.impactMilliCents) throw new Error(`seed ${seed}: ${t.currency} total ${t.impactMilliCents} != ${w}`);
        expect(t.impactCents).toBe(milliToCents(w));
      }
      expect(res.totals.length).toBe(want.size);
      const sumGoods = res.all.reduce((s, m) => s + m.impactMilliCents, 0n);
      const sumTotals = res.totals.reduce((s, t) => s + t.impactMilliCents, 0n);
      expect(sumGoods).toBe(sumTotals);
    }
  });

  it("P2: the same good bought in two currencies is never compared across them", () => {
    const res = priceMovers([
      line({ lineId: "a", goodId: "g", at: "2026-10-01", currency: "TRY", priceCents: 100000n }),
      line({ lineId: "b", goodId: "g", at: "2026-10-02", currency: "EUR", priceCents: 3000n }),
      line({ lineId: "c", goodId: "g", at: "2026-10-03", currency: "TRY", priceCents: 110000n }),
    ]);
    expect(res.totals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ currency: "TRY", impactCents: 10000n }),
        expect.objectContaining({ currency: "EUR", impactCents: 0n }),
      ]),
    );
    expect(res.totals).toHaveLength(2);
  });

  it("P2b: no currency, no tax basis, no price, or a bare case price goes under not compared with its cause", () => {
    const res = priceMovers([
      line({ lineId: "a", goodId: "g", at: "1", currency: null }),
      line({ lineId: "b", goodId: "g", at: "2", taxBasis: null }),
      line({ lineId: "c", goodId: "g", at: "3", priceCents: "no_price" }),
      line({ lineId: "d", goodId: "g", at: "4", priceCents: "unit_differs" }),
      line({ lineId: "e", goodId: "g", at: "5", taxBasis: "inclusive", priceCents: 900n }),
      line({ lineId: "f", goodId: "g", at: "6", taxBasis: "exclusive", priceCents: 1200n }),
    ]);
    expect(res.notCompared.map((n) => n.cause)).toEqual(["no_currency", "no_tax_basis", "no_price", "unit_differs"]);
    // inclusive 900 and exclusive 1200 are two groups of one line each: no move.
    expect(res.all.every((m) => m.impactMilliCents === 0n)).toBe(true);
  });

  it("P3: the first line in the window contributes 0, and p_first is the earliest line, not the order given", () => {
    const res = priceMovers([
      line({ lineId: "late", goodId: "g", at: "2026-10-20", priceCents: 1300n, milliBottles: 6000n }),
      line({ lineId: "first", goodId: "g", at: "2026-10-01", priceCents: 1000n, milliBottles: 12000n }),
      line({ lineId: "mid", goodId: "g", at: "2026-10-10", priceCents: 1100n, milliBottles: 12000n }),
    ]);
    const m = res.all[0];
    expect(m.firstCents).toBe(1000n);
    expect(m.lastCents).toBe(1300n);
    // (1100-1000) x 12 + (1300-1000) x 6 = 1200 + 1800 = 3000 cents
    expect(m.impactCents).toBe(3000n);
    expect(res.increases.map((x) => x.goodId)).toEqual(["g"]);
  });

  it("P4: a credited line is priced at its credited cost", () => {
    const res = priceMovers([
      line({ lineId: "a", goodId: "g", at: "1", priceCents: 1000n }),
      line({ lineId: "b", goodId: "g", at: "2", priceCents: 1500n, creditedPriceCents: 1000n }),
    ]);
    expect(res.all[0].impactCents).toBe(0n);
    expect(res.hiddenUnderThreshold).toBe(1);
  });

  it("P5: a change under one cent or under 0.1% is hidden from the lists but still in the totals", () => {
    expect(isHidden(100000n, 100000n)).toBe(true);
    expect(isHidden(100000n, 100099n)).toBe(true); // 0.099%
    expect(isHidden(100000n, 100100n)).toBe(false); // 0.1%
    expect(isHidden(50n, 51n)).toBe(false); // 2%
    expect(isHidden(100000n, 99901n)).toBe(true); // a fall is measured the same way
    const res = priceMovers([
      line({ lineId: "a", goodId: "g", at: "1", priceCents: 100000n }),
      line({ lineId: "b", goodId: "g", at: "2", priceCents: 100099n, milliBottles: 10000n }),
    ]);
    expect(res.increases).toHaveLength(0);
    expect(res.hiddenUnderThreshold).toBe(1);
    expect(res.totals[0].impactCents).toBe(990n);
  });

  it("P5b: a spike that came back down is not hidden: the money it cost is a row", () => {
    // 10.00, then 20.00 on 100 bottles, then 10.00: first = last, impact +1000.00.
    const res = priceMovers([
      line({ lineId: "a", goodId: "g", at: "1", priceCents: 1000n, milliBottles: 1000n }),
      line({ lineId: "b", goodId: "g", at: "2", priceCents: 2000n, milliBottles: 100000n }),
      line({ lineId: "c", goodId: "g", at: "3", priceCents: 1000n, milliBottles: 1000n }),
    ]);
    expect(res.increases).toHaveLength(1);
    expect(res.increases[0]).toMatchObject({ firstCents: 1000n, lastCents: 1000n, farthestCents: 2000n, impactCents: 100000n });
    expect(res.hiddenUnderThreshold).toBe(0);
    // A price that held, and a move that cost under a cent, stay hidden.
    expect(isHidden(1000n, 1000n, 0n)).toBe(true);
    expect(isHidden(1000n, 2000n, 400n)).toBe(true);
    expect(isHidden(1000n, 2000n, 100000n)).toBe(false);
  });

  it("P6: five largest increases and five largest decreases, largest first", () => {
    const lines: MoverLine[] = [];
    for (let i = 0; i < 7; i++) {
      lines.push(line({ lineId: `u${i}a`, goodId: `u${i}`, at: "1", priceCents: 1000n }));
      lines.push(line({ lineId: `u${i}b`, goodId: `u${i}`, at: "2", priceCents: BigInt(1100 + i * 100) }));
      lines.push(line({ lineId: `d${i}a`, goodId: `d${i}`, at: "1", priceCents: 5000n }));
      lines.push(line({ lineId: `d${i}b`, goodId: `d${i}`, at: "2", priceCents: BigInt(4900 - i * 100) }));
    }
    const res = priceMovers(lines);
    expect(res.increases.map((m) => m.goodId)).toEqual(["u6", "u5", "u4", "u3", "u2"]);
    expect(res.decreases.map((m) => m.goodId)).toEqual(["d6", "d5", "d4", "d3", "d2"]);
  });

  it("rounds half away from zero, once", () => {
    expect(milliToCents(1500n)).toBe(2n);
    expect(milliToCents(-1500n)).toBe(-2n);
    expect(milliToCents(1499n)).toBe(1n);
  });
});
