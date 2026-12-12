/**
 * r113 inventory g2: the Days of cover card says when to order, from the
 * gateway's orderBy sentence (the vendor's stated terms, cut in the house's
 * zone). It is the card's source sentence, with no motion of its own; an
 * older gateway without it changes nothing; an unsold good says nothing new.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ItemCards, { COVER_WITHHELD } from './ItemCards';
import type { InvRow } from './useInventoryNextData';
import type { ItemOrderBy } from '../../../services/api/inventory';

const row = (over: Partial<InvRow> = {}) =>
  ({ id: 'i1', kind: 'food', stock: 8, wac: 4, value: 32, analyticsReadable: true, velocity: 2, runway: 4, usageSource: null, openMl: null, costProvenance: 'invoice', ...over }) as InvRow;
const base = {
  waste: { readable: true, qty30d: 0, given30d: 0, value30d: null, source: 'x' },
  countGap: { readable: true, last: [], source: 'x' },
  costTrend: { readable: true, points: null, changePct: null, source: 'x' },
  onOrder: { readable: true, source: 'x', sent: [], unsent: [], arrivingInBookUnit: 0 },
};
const SAID = 'It runs out about Fri 11 Dec. To have it before then, order from Metro by Wed 9 Dec 14:00 for the Thu 10 Dec delivery.';
const plan: ItemOrderBy = { readable: true, vendorName: 'Metro', runOutDate: '2026-12-11', orderBy: '2026-12-09T11:00:00.000Z', deliveryDate: '2026-12-10', basis: 'weekdays', said: SAID };

function draw(orderBy: ItemOrderBy | undefined, over: Partial<InvRow> = {}) {
  cleanup();
  render(
    <ItemCards
      row={row(over)}
      uom="kg"
      kind="food"
      canManage={false}
      currency={{ code: 'USD' } as never}
      figures={{ status: 'ready', data: { ...base, orderBy } } as never}
      inside={{ status: 'reading' } as const}
      open={null}
      onOpen={() => {}}
    />,
  );
}
const cover = () => screen.getByTestId('ivd-card-cover');
afterEach(cleanup);

describe('Days of cover says when to order (r113 g2)', () => {
  it('appends the order-by sentence to the cover card, for staff too (canManage false)', () => {
    draw(plan);
    expect(cover().textContent).toContain('4 days');
    expect(cover().textContent).toContain(SAID);
  });

  it('says what is not stated, never a default lead time', () => {
    draw({ ...plan, basis: 'none', orderBy: null, deliveryDate: null, said: "When to order is not said: Metro's delivery days and lead time are not recorded." });
    expect(cover().textContent).toContain("When to order is not said: Metro's delivery days and lead time are not recorded.");
    expect(cover().textContent).not.toMatch(/7 days/);
  });

  it('an unworkable order-by says so; an older gateway and a null sentence add nothing', () => {
    draw({ readable: false, said: 'When to order could not be worked out: the house has no time zone set.' });
    expect(cover().textContent).toContain('When to order could not be worked out');
    draw(undefined);
    expect(cover().textContent).not.toMatch(/order/i);
    draw({ ...plan, said: null });
    expect(cover().textContent).not.toMatch(/order/i);
  });

  it('an unsold good says nothing about ordering', () => {
    draw(plan, { velocity: null, runway: null, analyticsReadable: true, usageSource: null, stock: 8, kind: 'food' });
    // A food with no measured use reads 'Not known': no sentence built on a runway the card does not show.
    expect(cover().textContent).toContain('Not known');
    expect(cover().textContent).not.toContain(SAID);
  });

  it('has no motion: the sentence is plain text in the source, not a new animated element', () => {
    draw(plan);
    const animated = cover().querySelectorAll('[class*="anim"], [style*="animation"], [style*="transition"]');
    expect(animated.length).toBe(0);
  });
});

describe('a cover not counted yet gives no date and no order day (WALK-inventory-r114 finding 4, DD-r115-39)', () => {
  const walkSaid = "It runs out about Sun 13 Dec. It runs out before Walk Spirits Co's next delivery (Mon 14 Dec).";
  const arriving = { ...base.onOrder, arrivingInBookUnit: 6 };
  function drawUncounted(coverUncounted: boolean) {
    cleanup();
    render(
      <ItemCards
        row={row({ coverUncounted, stock: 5, velocity: 1.4, runway: 5 / 1.4 })}
        uom="bottle"
        kind="food"
        canManage
        currency={{ code: 'USD' } as never}
        figures={{ status: 'ready', data: { ...base, onOrder: arriving, orderBy: { ...plan, runOutDate: '2026-12-13', basis: 'weekdays', said: walkSaid } } } as never}
        inside={{ status: 'reading' } as const}
        open={null}
        onOpen={() => {}}
      />,
    );
    return cover().textContent ?? '';
  }

  it('withholds the run-out date, the delivery comparison and the arriving cover, and says so', () => {
    const text = drawUncounted(true);
    expect(text).toContain('Not counted yet');
    expect(text).toContain(COVER_WITHHELD);
    expect(text).not.toContain('Sun 13 Dec');
    expect(text).not.toContain('next delivery');
    expect(text).not.toContain('With what is on its way');
  });

  it('the same good once counted says all three again', () => {
    const text = drawUncounted(false);
    expect(text).toContain(walkSaid);
    expect(text).toContain('With what is on its way');
    expect(text).not.toContain(COVER_WITHHELD);
  });
});
