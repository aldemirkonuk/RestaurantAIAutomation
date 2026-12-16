/**
 * r114 inventory-6 (WALK-inventory r113 finding 6): days of cover is the LOTS'
 * on hand over the pace (inventory_analytics.on_hand = inventory_lot_rollup
 * .live_qty), so a good with stock_live 5 and no live lot read "0 days" beside
 * "On hand 5 bottles" at 1.4 a day. It now says the good is not counted yet.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ItemCards from './ItemCards';
import { dryTomorrow, needsYouFirst, statusWord, toRow, type InvRow } from './useInventoryNextData';

// The walk's row as the gateway sends it: stock_live 5, 1.4 a day, cover 0 from no lots.
const api = { id: 'w1', wineId: null, stockLive: 5, velocityPerDay: 1.4, daysOfCover: 0, usageSource: 'sales', rollupReadable: true };

const figures = { status: 'reading' } as never;
function cover(row: InvRow) {
  cleanup();
  render(
    <ItemCards row={row} uom="bottle" kind="wine" canManage={false} currency={{ code: 'USD' } as never} figures={figures} inside={{ status: 'reading' }} open={null} onOpen={() => {}} />,
  );
  return screen.getByTestId('ivd-card-cover').textContent ?? '';
}
afterEach(cleanup);

describe('days of cover when no lot holds the stock (r114 inventory-6)', () => {
  it('stock on hand with no live lot: no runway, and the card says not counted yet, never 0 days', () => {
    const r = toRow(api as never, null);
    expect([r.stock, r.velocity, r.runway, r.coverUncounted]).toEqual([5, 1.4, 5 / 1.4, true]);
    const text = cover(r);
    expect(text).toContain('Not counted yet');
    expect(text).toContain('once its stock has been counted or received at the door');
    expect(text).not.toMatch(/\b0 days\b/);
  });

  it('a lot rollup holding nothing (live_qty 0) is the same: not counted yet', () => {
    expect(toRow({ ...api, lotLiveQty: 0 } as never, null)).toMatchObject({ runway: 5 / 1.4, coverUncounted: true });
  });

  it('lots that hold the stock keep the view\'s cover', () => {
    const r = toRow({ ...api, lotLiveQty: 5, daysOfCover: 4 } as never, null);
    expect([r.runway, r.coverUncounted]).toEqual([4, undefined]);
    expect(cover(r)).toContain('4 days');
  });

  it('only on a rollup the gateway said it read: absent or failed is no evidence, and nothing on hand is not this case', () => {
    expect(toRow({ ...api, rollupReadable: undefined } as never, null)).toMatchObject({ runway: 0 });
    expect(toRow({ ...api, rollupReadable: false } as never, null)).toMatchObject({ runway: 0 });
    expect(toRow({ ...api, stockLive: 0 } as never, null)).toMatchObject({ runway: 0 });
    expect(toRow({ ...api, rollupReadable: false } as never, null).coverUncounted).toBeUndefined();
  });

  it('a cover-uncounted good that sells fast still sorts first and is flagged dry (stock_live basis)', () => {
    const gin = toRow({ id: 'gin', wineId: null, wineName: 'Gin', stockLive: 1, velocityPerDay: 3, daysOfCover: 0, usageSource: 'sales', rollupReadable: true } as never, null);
    const slow = toRow({ id: 'slow', wineId: null, wineName: 'Slow', stockLive: 60, velocityPerDay: 0.1, daysOfCover: 600, lotLiveQty: 60, usageSource: 'sales', rollupReadable: true } as never, null);
    expect(gin.coverUncounted).toBe(true);
    expect(dryTomorrow(gin)).toBe(true);
    expect(statusWord(gin)).toBe('Dry tomorrow');
    expect([slow, gin].sort(needsYouFirst).map((r) => r.id)).toEqual(['gin', 'slow']);
  });

  it('no pace read: the cover-uncounted runway stays unread, never a made-up number', () => {
    expect(toRow({ ...api, velocityPerDay: 0 } as never, null).runway).toBeNull();
    expect(toRow({ ...api, analyticsReadable: false } as never, null).runway).toBeNull();
  });
});
