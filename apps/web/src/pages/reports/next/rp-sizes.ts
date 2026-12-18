/**
 * "How big the checks run" (r115 reports-g3): the till window's check sizes,
 * as the gateway banded them (`pos-check-sizes.ts`, `sizes` on the till
 * window). Pure: decoding and words; the server owns every count and edge.
 *
 * - Figures arrive in integer cents and are divided once, where they are
 *   written, so no sum is made on floats.
 * - A band with no check is a true 0 (the till stated every total in the
 *   window), never a gap; a check with NO total is in no band and is said.
 * - Bands stay in edge order. A histogram ranked by height is not one.
 */
import { arr, obj } from './rp-spec';
import { figure, num } from './rp-format';

export interface SizeBand {
  fromCents: number;
  /** Null on the open top band. */
  toCents: number | null;
  checks: number;
  revenueCents: number;
}

export interface CheckSizes {
  bands: SizeBand[];
  zeroChecks: number;
  refundChecks: number;
  refundCents: number;
  /** Checks above $0: what the bands hold, and what the median and p90 are read over. */
  paidChecks: number;
  medianCents: number | null;
  p90Cents: number | null;
}

/** The `sizes` the gateway sent, or null when it sent none or one part of it cannot be read. */
export function decodeSizes(raw: unknown): CheckSizes | null {
  if (raw == null || typeof raw !== 'object') return null;
  const d = obj(raw);
  const zeroChecks = num(obj(d.zero).checks);
  const refundChecks = num(obj(d.refunds).checks);
  const refundCents = num(obj(d.refunds).revenueCents);
  const paidChecks = num(d.paidChecks);
  if (!Array.isArray(d.bands) || zeroChecks == null || refundChecks == null || refundCents == null || paidChecks == null)
    return null;
  const bands: SizeBand[] = [];
  for (const b of arr(d.bands)) {
    const fromCents = num(b.fromCents);
    const checks = num(b.checks);
    const revenueCents = num(b.revenueCents);
    // A band that cannot be read would leave a hole the drawing shows as nothing sold: refuse the whole answer.
    if (fromCents == null || checks == null || revenueCents == null) return null;
    bands.push({ fromCents, toCents: num(b.toCents), checks, revenueCents });
  }
  return { bands, zeroChecks, refundChecks, refundCents, paidChecks, medianCents: num(d.medianCents), p90Cents: num(d.p90Cents) };
}

type Money = (v: unknown, mode?: 'compact' | 'full' | 'table') => string;

/** The axis word: "$20-40", and "$240+" for the open band. */
export function bandLabel(b: SizeBand, money: Money): string {
  const from = money(b.fromCents / 100, 'compact');
  return b.toCents == null ? `${from}+` : `${from}-${figure(b.toCents / 100, 'compact')}`;
}

/** The band in full: "Under $20", "$20 to under $40", "$240 and over". The lower edge is in the band, the upper is not. */
export function bandWords(b: SizeBand, money: Money): string {
  if (b.toCents == null) return `${money(b.fromCents / 100, 'compact')} and over`;
  const to = money(b.toCents / 100, 'compact');
  return b.fromCents === 0 ? `Under ${to}` : `${money(b.fromCents / 100, 'compact')} to under ${to}`;
}

/** "12%" of the priced checks; never "0%" for a band that holds one, nor "100%" for one that does not hold them all. */
export function shareWords(checks: number, of: number): string {
  if (of <= 0) return '0%';
  const pct = (checks / of) * 100;
  if (checks > 0 && pct < 1) return 'under 1%';
  if (checks < of && pct > 99) return 'over 99%';
  return `${Math.round(pct)}%`;
}
