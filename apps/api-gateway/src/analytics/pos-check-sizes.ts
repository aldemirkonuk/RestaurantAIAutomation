/**
 * "How big the checks run" (reports-r115-g3): the till window's priced
 * checks banded by size, built on the server so no check-level figure leaves
 * it (the 365-day window holds ~25K checks).
 *
 * Every figure is in INTEGER CENTS. A dollar float summed band by band drifts
 * from the window's total by fractions of a cent per check; cents do not.
 *
 * THE BANDS
 *  - `zero`: checks with a recorded total of $0 (a comp). Not a sale band.
 *  - `refunds`: checks whose total is below $0, counted and summed apart, so
 *    a refund never lands in the lowest sale band and never hides a sale.
 *  - `bands`: the sales (total > $0). The step is the smallest of 1, 2, 5 x
 *    10^k dollars with ceil(p95 / step) <= 12, so a typical window gets 6 to
 *    12 bands with round edges ($5, $10, $20 ...), never $17.43. Closed bands
 *    run [0, step), [step, 2 step) ... up to the p95 edge; the last band is
 *    open, "edge and above", and holds the long tail (a 40-top's check) that
 *    would otherwise stretch the axis into a dozen empty bands.
 *
 * INVARIANTS (pinned in pos-revenue-sizes.spec.ts)
 *  - sum(bands.checks) + zero.checks + refunds.checks = priced checks;
 *  - sum(bands.revenueCents) + refunds.revenueCents = the priced takings,
 *    each check rounded to its cent;
 *  - an unpriced check (no total) is never here: the caller passes totals the
 *    till stated, and the reader counts the unpriced ones in words.
 *
 * `medianCents` and `p90Cents` read the SALES alone (total > $0): a comp or a
 * refund is not a check a guest paid, and with comps in, a comp-heavy night
 * drags "the usual check" down to a number nobody paid. Median is the mean of
 * the two middle sales on an even count, rounded to the cent; p90 is the
 * nearest rank (the smallest sale with at least 90% of sales at or below it).
 */

export interface PosSizeBand {
  /** Inclusive lower edge, cents. */
  fromCents: number;
  /** Exclusive upper edge, cents; null on the open top band. */
  toCents: number | null;
  checks: number;
  revenueCents: number;
}

export interface PosCheckSizes {
  /** Band width in cents; null when the window holds no sale. */
  stepCents: number | null;
  /** Sale bands in edge order (never ranked); the last is open when present. */
  bands: PosSizeBand[];
  zero: { checks: number };
  refunds: { checks: number; revenueCents: number };
  /** Sales only (total > $0). */
  paidChecks: number;
  medianCents: number | null;
  p90Cents: number | null;
}

/** Closed bands are at most this many, below the p95 edge. */
export const SIZE_BANDS_MAX = 12;

const LADDER = [1, 2, 5];

/** The smallest 1/2/5 x 10^k dollar step (in cents) with ceil(p95 / step) <= 12. */
export function sizeStepCents(p95Cents: number): number {
  for (let k = 2; ; k++) {
    for (const m of LADDER) {
      const step = m * 10 ** k;
      if (Math.ceil(p95Cents / step) <= SIZE_BANDS_MAX) return step;
    }
  }
}

/** Nearest rank: the smallest value with at least `q` of the values at or below it. */
function nearestRank(sorted: number[], q: number): number {
  const i = Math.max(0, Math.ceil(q * sorted.length) - 1);
  return sorted[Math.min(i, sorted.length - 1)];
}

/**
 * Band the totals the till stated (dollars, finite). Anything not finite is
 * the caller's bug, not a $0 check, so it throws.
 */
export function checkSizes(totals: number[]): PosCheckSizes {
  const sales: number[] = [];
  let zero = 0;
  let refundChecks = 0;
  let refundCents = 0;
  for (const t of totals) {
    if (!Number.isFinite(t)) throw new Error("checkSizes: a total that is not a number");
    const cents = Math.round(t * 100);
    if (cents > 0) sales.push(cents);
    else if (cents === 0) zero++;
    else {
      refundChecks++;
      refundCents += cents;
    }
  }
  const base = {
    zero: { checks: zero },
    refunds: { checks: refundChecks, revenueCents: refundCents },
    paidChecks: sales.length,
  };
  if (sales.length === 0)
    return { ...base, stepCents: null, bands: [], medianCents: null, p90Cents: null };

  sales.sort((a, b) => a - b);
  const n = sales.length;
  const medianCents =
    n % 2 === 1 ? sales[(n - 1) / 2] : Math.round((sales[n / 2 - 1] + sales[n / 2]) / 2);
  const p90Cents = nearestRank(sales, 0.9);
  const p95 = nearestRank(sales, 0.95);
  const step = sizeStepCents(p95);
  const closed = Math.max(1, Math.ceil(p95 / step));
  const edge = closed * step;

  const bands: PosSizeBand[] = [];
  for (let i = 0; i < closed; i++)
    bands.push({ fromCents: i * step, toCents: (i + 1) * step, checks: 0, revenueCents: 0 });
  const top: PosSizeBand = { fromCents: edge, toCents: null, checks: 0, revenueCents: 0 };
  for (const c of sales) {
    const band = c >= edge ? top : bands[Math.floor(c / step)];
    band.checks++;
    band.revenueCents += c;
  }
  if (top.checks > 0) bands.push(top);
  return { ...base, stepCents: step, bands, medianCents, p90Cents };
}
