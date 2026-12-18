/**
 * r114 inventory-8: a recipe sale books whole units; the rest waits in
 * recipe_draw_carry, so On hand stays put until a whole unit is drawn. The On
 * hand card says what waits: the gateway's sentence, plain text, for every
 * role, no motion. An older gateway or nothing waiting changes nothing.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ItemCards from './ItemCards';
import type { InvRow } from './useInventoryNextData';
import type { ItemCarry } from '../../../services/api/inventory';

const row = (over: Partial<InvRow> = {}) =>
  ({ id: 'i1', kind: 'food', stock: 5, wac: 4, value: 20, analyticsReadable: true, velocity: 1, runway: 5, usageSource: null, openMl: null, costProvenance: 'invoice', ...over }) as InvRow;
const base = {
  waste: { readable: true, qty30d: 0, given30d: 0, value30d: null, source: 'x' },
  countGap: { readable: true, last: [], source: 'x' },
  costTrend: { readable: true, points: null, changePct: null, source: 'x' },
  onOrder: { readable: true, source: 'x', sent: [], unsent: [], arrivingInBookUnit: 0 },
};
const SAID = 'Recipe sales drew 230 g more than On hand shows. It comes off a whole kg at a time.';
const waiting: ItemCarry = { readable: true, waiting: { amount: 230, unit: 'g' }, said: SAID };
const LEDGER = 'Counted and received stock on the shelf, from the stock ledger.';

function draw(carry: ItemCarry | undefined, over: Partial<InvRow> = {}, canManage = false) {
  cleanup();
  render(
    <ItemCards
      row={row(over)}
      uom="kg"
      kind="food"
      canManage={canManage}
      currency={{ code: 'USD' } as never}
      figures={{ status: 'ready', data: { ...base, carry } } as never}
      inside={{ status: 'reading' } as const}
      open={null}
      onOpen={() => {}}
    />,
  );
}
const onHand = () => screen.getByTestId('ivd-card-onhand');
afterEach(cleanup);

describe('On hand says what recipe sales drew below a whole unit (r114 inventory-8)', () => {
  it('appends the waiting sentence after the ledger sentence, for staff (canManage false)', () => {
    draw(waiting);
    expect(onHand().textContent).toContain('5');
    expect(onHand().textContent).toContain(`${LEDGER} ${SAID}`);
  });

  it('for an owner too', () => {
    draw(waiting, {}, true);
    expect(onHand().textContent).toContain(SAID);
  });

  it('an unreadable carry says so in its own words', () => {
    draw({ readable: false, said: 'What recipe sales drew below a whole unit could not be read.' });
    expect(onHand().textContent).toContain('What recipe sales drew below a whole unit could not be read.');
  });

  it('nothing waiting, or an older gateway, leaves the ledger sentence alone', () => {
    draw({ readable: true, waiting: null, said: null });
    expect(onHand().textContent).not.toMatch(/recipe/i);
    draw(undefined);
    expect(onHand().textContent).not.toMatch(/recipe/i);
    expect(onHand().textContent).toContain(LEDGER);
  });

  it('an unread On hand adds no sentence on a figure it does not show', () => {
    draw(waiting, { stock: null });
    expect(onHand().textContent).not.toContain(SAID);
  });

  it('has no motion: plain text in the source', () => {
    draw(waiting);
    const animated = onHand().querySelectorAll('[class*="anim"], [style*="animation"], [style*="transition"]');
    expect(animated.length).toBe(0);
  });
});
