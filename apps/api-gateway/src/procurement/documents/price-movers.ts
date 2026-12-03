/**
 * r111 invoices-r111-g4: what each price change cost the house over a window,
 * in money (MarginEdge "Impact $"): impact = sum over a good's lines of
 * (p_i - p_first) x bottles_i, where p_first is the good's first price in the
 * window. The first line in the window therefore contributes 0.
 *
 * Exact maths: money is integer cents and quantities integer thousandths of a
 * bottle. A line that carries its own money (`totalCents`) is never worked
 * from its rounded per-bottle price: impact = sum(C_i) - C_first x sum(B_i) /
 * B_first, one exact BigInt fraction, rounded once at the end (100.00 over 12
 * bottles is 8.33 to show, never to multiply by 12). A line without it falls
 * back to the shown price x bottles. Impacts are carried in cent-thousandths
 * ("milli-cents"); a total is the sum of the goods' impacts, rounded once.
 *
 * Compared only within one currency and one stated tax basis: a good's lines
 * are grouped by (good, currency, basis) and totals are kept per
 * (currency, basis). A line with no currency, no basis, no price or a price
 * that is not per bottle (a bare case, #2370) is not compared, with its cause.
 * A credited line is priced at its credited cost.
 */

export type TaxBasis = "inclusive" | "exclusive";

export interface MoverLine {
  lineId: string;
  goodId: string;
  goodName: string;
  /** When the paper was verified; orders a good's lines. */
  at: string;
  currency: string | null;
  taxBasis: TaxBasis | null;
  /** Landed per-bottle price in cents, or why there is none. */
  priceCents: bigint | "no_price" | "unit_differs";
  /** The credited per-bottle cost in cents, when a credit was claimed. */
  creditedPriceCents?: bigint | null;
  /** The line's own money in cents, for the exact impact (not per bottle). */
  totalCents?: bigint;
  /** The line's money in cents after the credit, with `creditedPriceCents`. */
  creditedTotalCents?: bigint;
  milliBottles: bigint;
}

export type NotComparedCause = "no_currency" | "no_tax_basis" | "no_price" | "unit_differs";

export interface Mover {
  goodId: string;
  goodName: string;
  currency: string;
  taxBasis: TaxBasis;
  firstCents: bigint;
  lastCents: bigint;
  /** The price in the window farthest from the first (the last, unless it spiked). */
  farthestCents: bigint;
  impactMilliCents: bigint;
  impactCents: bigint;
  lines: number;
}

export interface MoversResult {
  increases: Mover[];
  decreases: Mover[];
  /** Every compared group, shown or not, largest absolute impact first. */
  all: Mover[];
  hiddenUnderThreshold: number;
  totals: { currency: string; taxBasis: TaxBasis; impactMilliCents: bigint; impactCents: bigint }[];
  notCompared: { lineId: string; goodName: string; cause: NotComparedCause }[];
}

/** A good whose price stayed within a cent or 0.1% of its first, or whose impact is under a cent, is hidden. */
export const HIDE_UNDER_CENTS = 1n;
export const HIDE_UNDER_PER_MILLE = 1n;
export const TOP_N = 5;

/** Round milli-cents to cents, half away from zero. */
export function milliToCents(m: bigint): bigint {
  const neg = m < 0n;
  const a = neg ? -m : m;
  const c = (a + 500n) / 1000n;
  return neg ? -c : c;
}

export function lineImpactMilliCents(priceCents: bigint, firstCents: bigint, milliBottles: bigint): bigint {
  return (priceCents - firstCents) * milliBottles;
}

/** n / d, half away from zero, once (d > 0). */
function divRound(n: bigint, d: bigint): bigint {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const q = (2n * a + d) / (2n * d);
  return neg ? -q : q;
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

/**
 * Hidden only when nothing worth a row happened: the price never strayed from
 * its first by a cent or by 0.1%, or the money it cost is under a cent. The
 * comparison is against the price FARTHEST from the first, not the last: a
 * spike that came back down (10.00, then 20.00 on 100 bottles, then 10.00)
 * ends where it began and still cost the house 1000.00.
 */
export function isHidden(firstCents: bigint, farthestCents: bigint, impactMilliCents?: bigint): boolean {
  if (impactMilliCents !== undefined && abs(impactMilliCents) < 500n) return true;
  const move = abs(farthestCents - firstCents);
  if (move < HIDE_UNDER_CENTS) return true;
  // move / first < 0.1%  <=>  move * 1000 < first * 1
  return move * 1000n < abs(firstCents) * HIDE_UNDER_PER_MILLE;
}

export function priceMovers(lines: MoverLine[]): MoversResult {
  const notCompared: MoversResult["notCompared"] = [];
  const groups = new Map<string, { line: MoverLine; price: bigint; money: bigint | undefined }[]>();

  for (const line of lines) {
    const cause: NotComparedCause | null = !line.currency
      ? "no_currency"
      : !line.taxBasis
        ? "no_tax_basis"
        : line.priceCents === "no_price"
          ? "no_price"
          : line.priceCents === "unit_differs"
            ? "unit_differs"
            : null;
    if (cause) {
      notCompared.push({ lineId: line.lineId, goodName: line.goodName, cause });
      continue;
    }
    const price = line.creditedPriceCents ?? (line.priceCents as bigint);
    const money = line.creditedPriceCents != null ? line.creditedTotalCents : line.totalCents;
    const key = `${line.goodId}\u0000${line.currency}\u0000${line.taxBasis}`;
    const g = groups.get(key) ?? [];
    g.push({ line, price, money });
    groups.set(key, g);
  }

  const all: Mover[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => (a.line.at < b.line.at ? -1 : a.line.at > b.line.at ? 1 : a.line.lineId < b.line.lineId ? -1 : 1));
    const firstCents = g[0].price;
    const lastCents = g[g.length - 1].price;
    let impact = 0n;
    let impactCents: bigint | null = null;
    let farthest = firstCents;
    for (const { line, price } of g) {
      impact += lineImpactMilliCents(price, firstCents, line.milliBottles);
      if (abs(price - firstCents) > abs(farthest - firstCents)) farthest = price;
    }
    // Exact when every line states its money: N / B_first, rounded once.
    const bFirst = g[0].line.milliBottles;
    if (bFirst > 0n && g.every((e) => e.money !== undefined)) {
      let sumC = 0n;
      let sumB = 0n;
      for (const e of g) {
        sumC += e.money as bigint;
        sumB += e.line.milliBottles;
      }
      const n = bFirst * sumC - (g[0].money as bigint) * sumB;
      impact = divRound(n * 1000n, bFirst);
      impactCents = divRound(n, bFirst);
    }
    const head = g[0].line;
    all.push({
      goodId: head.goodId,
      goodName: head.goodName,
      currency: head.currency as string,
      taxBasis: head.taxBasis as TaxBasis,
      firstCents,
      lastCents,
      farthestCents: farthest,
      impactMilliCents: impact,
      impactCents: impactCents ?? milliToCents(impact),
      lines: g.length,
    });
  }
  all.sort((a, b) => {
    const d = abs(b.impactMilliCents) - abs(a.impactMilliCents);
    return d > 0n ? 1 : d < 0n ? -1 : a.goodId < b.goodId ? -1 : 1;
  });

  const shown = all.filter((m) => !isHidden(m.firstCents, m.farthestCents, m.impactMilliCents));
  const byImpact = (sign: 1n | -1n) =>
    shown
      .filter((m) => m.impactMilliCents * sign > 0n)
      .sort((a, b) => {
        const d = (b.impactMilliCents - a.impactMilliCents) * sign;
        return d > 0n ? 1 : d < 0n ? -1 : a.goodId < b.goodId ? -1 : 1;
      })
      .slice(0, TOP_N);

  const totalsMap = new Map<string, MoversResult["totals"][number]>();
  for (const m of all) {
    const key = `${m.currency}\u0000${m.taxBasis}`;
    const t = totalsMap.get(key) ?? { currency: m.currency, taxBasis: m.taxBasis, impactMilliCents: 0n, impactCents: 0n };
    t.impactMilliCents += m.impactMilliCents;
    totalsMap.set(key, t);
  }
  const totals = [...totalsMap.values()].map((t) => ({ ...t, impactCents: milliToCents(t.impactMilliCents) }));

  return {
    increases: byImpact(1n),
    decreases: byImpact(-1n),
    all,
    hiddenUnderThreshold: all.length - shown.length,
    totals,
    notCompared,
  };
}
