/**
 * r111 invoices-r111-g4: what each price change cost the house over a window,
 * in money (MarginEdge "Impact $"): impact = sum over a good's lines of
 * (p_i - p_first) x bottles_i, where p_first is the good's first price in the
 * window. The first line in the window therefore contributes 0.
 *
 * Exact maths: prices are integer cents per bottle and quantities integer
 * thousandths of a bottle, so every impact is an exact BigInt in
 * cent-thousandths ("milli-cents"). Cents are rounded once, at the edge, from
 * the exact sum; a total is never a sum of rounded parts.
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

/** A change under one cent, or under 0.1% of the first price, is hidden. */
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

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

export function isHidden(firstCents: bigint, lastCents: bigint): boolean {
  const move = abs(lastCents - firstCents);
  if (move < HIDE_UNDER_CENTS) return true;
  // move / first < 0.1%  <=>  move * 1000 < first * 1
  return move * 1000n < abs(firstCents) * HIDE_UNDER_PER_MILLE;
}

export function priceMovers(lines: MoverLine[]): MoversResult {
  const notCompared: MoversResult["notCompared"] = [];
  const groups = new Map<string, { line: MoverLine; price: bigint }[]>();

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
    const key = `${line.goodId}\u0000${line.currency}\u0000${line.taxBasis}`;
    const g = groups.get(key) ?? [];
    g.push({ line, price });
    groups.set(key, g);
  }

  const all: Mover[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => (a.line.at < b.line.at ? -1 : a.line.at > b.line.at ? 1 : a.line.lineId < b.line.lineId ? -1 : 1));
    const firstCents = g[0].price;
    const lastCents = g[g.length - 1].price;
    let impact = 0n;
    for (const { line, price } of g) impact += lineImpactMilliCents(price, firstCents, line.milliBottles);
    const head = g[0].line;
    all.push({
      goodId: head.goodId,
      goodName: head.goodName,
      currency: head.currency as string,
      taxBasis: head.taxBasis as TaxBasis,
      firstCents,
      lastCents,
      impactMilliCents: impact,
      impactCents: milliToCents(impact),
      lines: g.length,
    });
  }
  all.sort((a, b) => {
    const d = abs(b.impactMilliCents) - abs(a.impactMilliCents);
    return d > 0n ? 1 : d < 0n ? -1 : a.goodId < b.goodId ? -1 : 1;
  });

  const shown = all.filter((m) => !isHidden(m.firstCents, m.lastCents));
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
