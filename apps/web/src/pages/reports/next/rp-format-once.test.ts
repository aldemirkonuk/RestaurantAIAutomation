/**
 * r111 reports-3: a 365-day till window click spent most of its view build
 * constructing date and number formatters, one per day per call
 * (`toLocaleDateString` / `new Intl.NumberFormat` with options build a new
 * formatter each time). Each shape is now built once. These pin that the words
 * are unchanged and that a whole year is formatted without a formatter per day.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { figure, money, parseDateStr, shortDay } from './rp-format';
import { till, type TillWindow } from './rp-registers-trade';

const year = (n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2025, 11, 1 + i)).toISOString().slice(0, 10));

afterEach(() => vi.restoreAllMocks());

describe('the formatters say what they said before (r111 reports-3)', () => {
  it('shortDay matches the old per-call wording for every day of three years', () => {
    for (const d of year(366 * 3)) {
      expect(shortDay(d)).toBe(parseDateStr(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    }
    expect(shortDay('not a date')).toBe('not a date');
  });

  it('money matches a per-call formatter in every mode, with and without a currency', () => {
    const modes = ['compact', 'full', 'table'] as const;
    for (const code of ['USD', 'EUR', 'TRY', 'JPY', 'GBP']) {
      for (const mode of modes) {
        for (const v of [0, 0.5, 7.25, 1234.5, -88.1, 1_250_000]) {
          const old = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: code,
            currencyDisplay: 'narrowSymbol',
            ...(mode === 'compact' && Math.abs(v) >= 1 && Math.abs(v) < 1000
              ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } // r115 reports-8: whole units under a thousand
              : mode === 'compact'
              ? { notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }
              : mode === 'table' || !Number.isInteger(v) // full prints cents as two places or none
                ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                : { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
          }).format(v);
          expect(money(v, mode, code)).toBe(old);
        }
      }
    }
    for (const v of [0, 7.25, 1234.5, -88.1, 1234.5678, 1_250_000]) {
      expect(money(v, 'table', null)).toBe(v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      expect(money(v, 'full', null)).toBe(v.toLocaleString('en-US'));
      expect(figure(v)).toBe(v.toLocaleString('en-US'));
    }
  });
});

describe('a 365-day till is formatted without a formatter per day (r111 reports-3)', () => {
  const dates = year(365);
  const answer = till.select({
    posConnected: true,
    revenue: 365_000,
    checkCount: 7300,
    from: dates[0],
    to: dates[364],
    days: 365,
    timezone: 'America/Los_Angeles',
    zoneUnset: false,
    dailySeries: dates.map((date, i) => ({ date, revenue: 900 + (i % 40), checks: 20 })),
  }) as TillWindow;

  it.each([['USD'], [null]])('[REVERT-FAILS] currency %s: the drawing and the table build no formatter per day', (currency) => {
    const dateCalls = vi.spyOn(Date.prototype, 'toLocaleDateString');
    const numberCalls = vi.spyOn(Number.prototype, 'toLocaleString');
    const numberFormats = vi.spyOn(Intl, 'NumberFormat');
    const view = till.view(answer, { days: 365, currency } as never);
    expect(view.cats?.data).toHaveLength(365);
    expect(view.table?.rows).toHaveLength(365);
    expect(dateCalls).not.toHaveBeenCalled();
    // A handful of headline figures may still format on their own; never one per day.
    expect(numberCalls.mock.calls.length).toBeLessThan(20);
    expect(numberFormats.mock.calls.length).toBeLessThan(20);
  });
});
