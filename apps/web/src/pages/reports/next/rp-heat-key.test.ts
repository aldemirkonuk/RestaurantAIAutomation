/**
 * The heat map's ramp and key (r113 g3). The key promises "Less to More" from
 * format(0) to format(max); every cell must be shaded by that same rule.
 */
import { describe, expect, it } from 'vitest';
import { KEY_STOPS, heatCellWords, heatKey, heatMax, heatNetNegative, heatOpacity, heatStep, heatT } from './rp-heat-key';

const money = (n: number) => `$${n}`;

describe('the ramp', () => {
  it('[-50, 0, 100] gives t of 0, 0 and 1, and only the -50 day is marked', () => {
    const values = [-50, 0, 100];
    const max = heatMax(values);
    expect(max).toBe(100);
    expect(values.map((v) => heatT(v, max))).toEqual([0, 0, 1]);
    expect(values.map(heatNetNegative)).toEqual([true, false, false]);
  });

  it('a refund day is never fainter than an empty-handed 0', () => {
    expect(heatOpacity(heatT(-50, 100))).toBe(heatOpacity(heatT(0, 100)));
    expect(heatOpacity(heatT(-50, 100))).toBeGreaterThan(0);
  });

  it('unknown is 0 and not marked; no top means every cell is 0', () => {
    expect(heatT(null, 100)).toBe(0);
    expect(heatNetNegative(null)).toBe(false);
    expect(heatT(40, 0)).toBe(0);
    expect(heatT(40, -10)).toBe(0);
  });

  it('a figure above the top is held at 1', () => {
    expect(heatT(150, 100)).toBe(1);
  });
});

describe('the key', () => {
  it('runs Less to More over five stops, from format(0) to format(max)', () => {
    expect(heatKey([-50, null, 0, 100], money, 'taken')).toEqual({
      shown: true,
      low: '$0',
      high: '$100',
      stops: [0, 0.25, 0.5, 0.75, 1],
    });
    expect(KEY_STOPS.map(heatOpacity)).toEqual([0.1, 0.325, 0.55, 0.775, 1]);
  });

  it('is withheld, with a sentence, when no known day is above 0', () => {
    const none = heatKey([0, -20, null], money, 'taken');
    expect(none).toEqual({
      shown: false,
      why: 'No key: no recorded day came to more than $0 taken, so every recorded day is drawn at the palest shade.',
    });
    expect(heatKey([null, null], money, 'taken')).toEqual({
      shown: false,
      why: 'No key: nothing was recorded in this window, so there is nothing to shade.',
    });
  });
});

describe("a cell's words", () => {
  it('says the figure, a refund day says so, and a blank says nothing recorded', () => {
    expect(heatCellWords('Aug 3', 120, money, 'taken')).toBe('Aug 3, $120 taken');
    expect(heatCellWords('Aug 4', -50, money, 'taken')).toBe('Aug 4, $-50 taken, net refunds');
    expect(heatCellWords('Aug 5', null, money, 'taken')).toBe('Aug 5, nothing recorded');
  });
});

describe('the walk', () => {
  it('arrows move one cell, Home and End go to the row ends, and an edge moves nothing', () => {
    expect(heatStep({ r: 1, c: 1 }, 'ArrowLeft', 7, 5)).toEqual({ r: 1, c: 0 });
    expect(heatStep({ r: 1, c: 1 }, 'ArrowRight', 7, 5)).toEqual({ r: 1, c: 2 });
    expect(heatStep({ r: 1, c: 1 }, 'ArrowUp', 7, 5)).toEqual({ r: 0, c: 1 });
    expect(heatStep({ r: 1, c: 1 }, 'ArrowDown', 7, 5)).toEqual({ r: 2, c: 1 });
    expect(heatStep({ r: 3, c: 2 }, 'Home', 7, 5)).toEqual({ r: 3, c: 0 });
    expect(heatStep({ r: 3, c: 2 }, 'End', 7, 5)).toEqual({ r: 3, c: 4 });
    expect(heatStep({ r: 0, c: 0 }, 'ArrowLeft', 7, 5)).toBeNull();
    expect(heatStep({ r: 0, c: 4 }, 'ArrowRight', 7, 5)).toBeNull();
    expect(heatStep({ r: 0, c: 0 }, 'ArrowUp', 7, 5)).toBeNull();
    expect(heatStep({ r: 6, c: 0 }, 'ArrowDown', 7, 5)).toBeNull();
    expect(heatStep({ r: 0, c: 0 }, 'x', 7, 5)).toBeNull();
  });
});
