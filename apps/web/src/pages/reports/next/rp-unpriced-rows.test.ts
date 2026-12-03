/**
 * r111 g5 (web half): a table or server whose checks carry no total is not $0.
 *
 * The gateway now sends `revenue: null` for a row with checks and none priced
 * (#2787), and `unpricedChecks` per row. The web used to read `num(revenue) ?? 0`,
 * so such a row drew a $0 bar, was ranked among real takings, and could be
 * named the busiest table. Now it draws no bar, its tip says how many checks
 * carry no total, the table cell reads a dash, and it is never the busiest.
 */
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from './rp-catalogue';
import { rankSlice } from './rp-rank';
import { unpricedNote } from './rp-registers-house';

const ctx = { days: 90, currency: 'USD' } as const;
const win = { sinceDays: 90, checksInWindow: 9, dataStatus: 'live' };

const roomView = () => {
  const spec = CATALOGUE.seats;
  return spec.view(
    spec.select({
      ...win,
      tables: [
        // The gateway sorts a null revenue last; the web must not re-zero it.
        { tableId: 'a', label: 'T1', seats: 4, checks: 3, revenue: 150, unpricedChecks: 1, avgCheck: 75 },
        { tableId: 'b', label: 'T2', seats: 2, checks: 1, revenue: 0, unpricedChecks: 0, avgCheck: 0 },
        { tableId: 'c', label: 'T3', seats: 2, checks: 2, revenue: null, unpricedChecks: 2, avgCheck: null },
      ],
    }),
    ctx,
  );
};

describe('a row whose checks carry no total (r111 g5)', () => {
  it('[REVERT-FAILS] the room draws no bar for an unpriced table and its tip says why', () => {
    const v = roomView();
    const t3 = v.cats!.data.find((c) => c.label === 'T3')!;
    expect(t3.value).toBeNull();
    expect(t3.note).toBe('2 checks carry no total, so nothing is drawn.');
    // A comped $0 table is a priced zero: it keeps its bar at 0, with no note.
    const t2 = v.cats!.data.find((c) => c.label === 'T2')!;
    expect(t2.value).toBe(0);
    expect(t2.note).toBeUndefined();
    const t1 = v.cats!.data.find((c) => c.label === 'T1')!;
    expect(t1.note).toBe('1 check carries no total; the takings and average are over the other 2 checks.');
  });

  it('[REVERT-FAILS] an unpriced table ranks after a $0 one from either end, and its table cell is a dash', () => {
    const v = roomView();
    const hi = rankSlice(v.cats!.data, v.cats!.measures, 14, 'high');
    expect(hi.data.map((c) => c.label)).toEqual(['T1', 'T2', 'T3']);
    const lo = rankSlice(v.cats!.data, v.cats!.measures, 14, 'low');
    expect(lo.data.map((c) => c.label)).toEqual(['T2', 'T1', 'T3']);
    const row = v.table!.rows.find((r) => r.key === 'c')!;
    expect(row.cells[2]).toBe('—');
  });

  it('[REVERT-FAILS] a table with no known takings is never the busiest', () => {
    const spec = CATALOGUE.seats;
    const v = spec.view(
      spec.select({
        ...win,
        tables: [
          { tableId: 'c', label: 'T3', seats: 2, checks: 2, revenue: null, unpricedChecks: 2 },
          { tableId: 'a', label: 'T1', seats: 4, checks: 1, revenue: 40, unpricedChecks: 0 },
        ],
      }),
      ctx,
    );
    expect(v.figures.find((f) => f.label === 'Busiest by takings')!.value).toBe('T1');
  });

  it('[REVERT-FAILS] a server with no priced check draws no bar and says so', () => {
    const spec = CATALOGUE.service;
    const v = spec.view(
      spec.select({
        ...win,
        adjusted: null,
        waiters: [
          { name: 'Maya', checks: 3, revenue: 150, unpricedChecks: 1, avgCheck: 75 },
          { name: 'Ali', checks: 2, revenue: null, unpricedChecks: 2, avgCheck: null },
        ],
      }),
      ctx,
    );
    const ali = v.cats!.data[1];
    expect(ali.value).toBeNull();
    expect(ali.note).toBe('2 checks carry no total, so nothing is drawn.');
  });

  it('an older gateway that sends no unpriced count adds no sentence to a priced row', () => {
    expect(unpricedNote(3, null, 90)).toEqual({});
    expect(unpricedNote(0, null, null)).toEqual({});
  });
});
