/**
 * "How big the checks run" (r115 reports-g3): the gateway's size bands on the
 * page. [REVERT-FAILS] marks the cases a named mutant fails.
 */
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from './rp-catalogue';
import { sizes, type SizesRead } from './rp-registers-sizes';
import { bandLabel, bandWords, decodeSizes, shareWords } from './rp-sizes';
import { moneyIn } from './rp-format';
import { DEFAULT_ON, IDS_ADDED_IN_V3 } from './rp-sheet';
import { decodeSheet, encodeSheet } from './useReportsNextData';

const BANDS = [
  { fromCents: 0, toCents: 2000, checks: 5, revenueCents: 6000 },
  { fromCents: 2000, toCents: 4000, checks: 40, revenueCents: 120050 },
  { fromCents: 4000, toCents: 6000, checks: 0, revenueCents: 0 },
  { fromCents: 6000, toCents: null, checks: 2, revenueCents: 95000 },
];
const SIZES = {
  stepCents: 2000,
  bands: BANDS,
  zero: { checks: 2 },
  refunds: { checks: 1, revenueCents: -4000 },
  paidChecks: 47,
  medianCents: 3050,
  p90Cents: 3900,
};
const raw = (over: object = {}) => ({
  posConnected: true,
  zoneUnset: false,
  from: '2026-11-11',
  to: '2026-12-10',
  days: 30,
  timezone: 'America/Detroit',
  revenue: 2170.5,
  checkCount: 53,
  pricedCheckCount: 50,
  dailySeries: [],
  sizes: SIZES,
  ...over,
});
const CTX = { days: 30, currency: 'EUR' };
const viewOf = (over: object = {}) => sizes.view(sizes.select(raw(over)) as SizesRead, CTX);

describe('the bars and the table', () => {
  it('[REVERT-FAILS] draws the bands in edge order, never ranked, an empty band a true 0', () => {
    const data = viewOf().cats!.data;
    expect(data.map((d) => d.label)).toEqual(['€0-20', '€20-40', '€40-60', '€60+']);
    expect(data.map((d) => d.value)).toEqual([5, 40, 0, 2]);
    expect(data.map((d) => d.full)).toEqual(['Under €20', '€20 to under €40', '€40 to under €60', '€60 and over']);
    expect(data[1].note).toBe('80% of checks, €1,200.50 taken on them');
    expect(viewOf().cats!.rank).toBeUndefined();
  });

  it('[REVERT-FAILS] the table holds every priced check and every priced cent, $0 and refunds apart', () => {
    const t = viewOf().table!;
    expect(t.rows.map((r) => r.cells[0])).toEqual(['Refunds', 'Came to €0', 'Under €20', '€20 to under €40', '€40 to under €60', '€60 and over']);
    const sum = (col: number) => t.rows.reduce((n, r) => n + (r.raw![col] as number), 0);
    expect(sum(1)).toBe(50);
    expect(sum(3)).toBe(217050);
    expect(t.whole).toBe(true);
    // Sorted by size, the refunds and the $0 checks stay under the smallest band.
    expect(t.rows.map((r) => r.raw![0])).toEqual([-2, -1, 0, 2000, 4000, 6000]);
  });

  it('[REVERT-FAILS] a share is read over the same checks in the tip and the table', () => {
    const v = viewOf();
    v.cats!.data.forEach((d, i) => expect(d.note).toContain(`${v.table!.rows[i + 2].cells[2]} of checks`));
  });
});

describe('what is said beside them', () => {
  it('[REVERT-FAILS] the median and the p90 are the gateway’s, in money', () => {
    expect(viewOf().figures.map((f) => [f.label, f.value])).toEqual([
      ['Median check', '€30.50'],
      ['9 in 10 at or under', '€39.00'],
      ['Checks in the bars', '47'],
    ]);
  });

  it('[REVERT-FAILS] counts the checks with no total, and the $0 checks and refunds, in words', () => {
    expect(viewOf().notes).toEqual([
      '2 checks came to €0 and 1 check was a refund (-€40.00). They are in the table, not in the bars or the figures above.',
      '3 checks carried no total, so their sizes are not known and they are in no band.',
    ]);
    expect(viewOf({ checkCount: 47, sizes: { ...SIZES, zero: { checks: 0 }, refunds: { checks: 0, revenueCents: 0 } } }).notes).toEqual([]);
  });

  it('[REVERT-FAILS] says it instead of drawing: no till, no zone, no bands sent, no check, no total, nothing above $0', () => {
    expect(viewOf({ posConnected: false }).say).toMatch(/No POS check has ever landed/);
    expect(viewOf({ zoneUnset: true }).say).toBeTruthy();
    expect(viewOf({ sizes: undefined }).say).toMatch(/without its check sizes/);
    const none = { ...SIZES, stepCents: null, bands: [], zero: { checks: 0 }, refunds: { checks: 0, revenueCents: 0 }, paidChecks: 0, medianCents: null, p90Cents: null };
    expect(viewOf({ checkCount: 0, sizes: none }).say).toMatch(/no check fell inside/);
    expect(viewOf({ checkCount: 4, sizes: none }).say).toBe('4 checks rang and none carried a total, so no size is known.');
    expect(viewOf({ checkCount: 2, sizes: { ...none, zero: { checks: 2 } } }).say).toBe('No check in this window came to more than €0: 2 checks came to €0.');
    for (const over of [{ posConnected: false }, { sizes: undefined }]) expect(viewOf(over).cats).toBeUndefined();
  });

  it('[REVERT-FAILS] a till the gateway withheld draws nothing and says who it is written for', () => {
    const v = viewOf({ salesWithheld: true });
    expect(v.withheld).toBe(true);
    expect(v.cats).toBeUndefined();
    expect(v.figures).toEqual([]);
    expect(CATALOGUE.sizes.readers).toEqual(['owner', 'manager']);
  });
});

describe('decoding and words', () => {
  it('[REVERT-FAILS] refuses bands it cannot read whole, never a hole drawn as nothing sold', () => {
    expect(decodeSizes(undefined)).toBeNull();
    expect(decodeSizes({ ...SIZES, bands: [BANDS[0], { fromCents: 2000, toCents: 4000 }] })).toBeNull();
    expect(decodeSizes({ ...SIZES, paidChecks: undefined })).toBeNull();
    expect(decodeSizes(SIZES)!.bands).toHaveLength(4);
  });

  it('writes edges in the house’s money, and plain when no currency was stated', () => {
    const open = { fromCents: 120000, toCents: null, checks: 1, revenueCents: 1 };
    const closed = { fromCents: 100000, toCents: 120000, checks: 1, revenueCents: 1 };
    expect(bandLabel(closed, moneyIn('USD'))).toBe('$1K-1.2K');
    expect(bandLabel(open, moneyIn(null))).toBe('1.2K+');
    expect(bandWords(closed, moneyIn('TRY'))).toBe('₺1K to under ₺1.2K');
  });

  it('never rounds a band that holds a check to 0%, nor one short of them all to 100%', () => {
    expect(shareWords(1, 400)).toBe('under 1%');
    expect(shareWords(399, 400)).toBe('over 99%');
    expect(shareWords(0, 400)).toBe('0%');
    expect(shareWords(400, 400)).toBe('100%');
  });
});

describe('nobody’s sheet moves', () => {
  it('[REVERT-FAILS] is off on a new sheet and on one stored before it existed', () => {
    expect(DEFAULT_ON).not.toContain('sizes');
    expect(IDS_ADDED_IN_V3).not.toContain('sizes');
    const stored = encodeSheet(decodeSheet(undefined));
    const old = { ...stored, blocks: stored.blocks!.filter((b) => b.i !== 'sizes') };
    expect(decodeSheet(old).cuttings.map((c) => c.id)).toEqual(decodeSheet(undefined).cuttings.map((c) => c.id));
  });
});
