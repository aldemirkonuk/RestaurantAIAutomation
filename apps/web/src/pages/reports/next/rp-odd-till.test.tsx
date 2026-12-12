/**
 * Days out of the ordinary on the till (r115 reports-g2): the till's day
 * series carries `odd` and the tip's sentence, CatPlot rings those days on
 * bars, line and area, the legend can hide the rings, and the caption counts
 * them. Only by day: a week or month bar is not judged.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cloneElement, type ReactElement } from 'react';
import { till, daysBetween, type TillWindow } from './rp-registers-trade';
import { CatPlot, thinCats } from './rp-plot';
import { weekdayIndex } from './rp-format';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 640, height: 320 } as never),
  };
});

// 90 house days to Fri 2026-11-27.
const span = daysBetween('2026-08-30', '2026-11-27');
const BIG_TUE = span.find((d) => weekdayIndex(d) === 1 && d > '2026-10-20')!;
const raw = (days = 90, dates = span, extra: object = {}) => ({
  posConnected: true,
  from: dates[0],
  to: dates[dates.length - 1],
  days,
  timezone: 'America/Detroit',
  zoneUnset: false,
  revenue: 1,
  checkCount: 1,
  pricedCheckCount: 1,
  dailySeries: dates.map((date, i) => ({
    date,
    revenue: date === BIG_TUE ? 3100 : 1000 + ((i * 37) % 10) * 10,
    checks: 10,
    pricedChecks: 10,
  })),
  ...extra,
});
const read = (r: unknown) => till.select(r) as TillWindow;

describe('the till marks days out of the ordinary', () => {
  it('[REVERT-FAILS] by day at 90 days, the big Tuesday carries odd and the tip says against what', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'USD' });
    const odd = view.cats!.data.filter((d) => d.odd);
    expect(odd).toHaveLength(1);
    expect(odd[0]).toMatchObject({ value: 3100, odd: { dir: 'high', n: 12 } });
    expect(odd[0].note).toMatch(/^Tue Oct \d+ took \$3\.1K; a usual Tuesday here is \$1(\.\d)?K \(12 Tuesdays\)\.$/);
  });

  it('[REVERT-FAILS] a week or month bar is never judged', () => {
    for (const grain of ['week', 'month'] as const) {
      const view = till.view(read(raw()), { days: 90, currency: 'USD', grain });
      expect(view.cats!.data.some((d) => d.odd)).toBe(false);
    }
  });

  it('a 30-day window judges nothing: no weekday has six others', () => {
    const thirty = span.slice(-30);
    const view = till.view(read(raw(30, thirty)), { days: 30, currency: 'USD' });
    expect(view.cats!.data.some((d) => d.odd)).toBe(false);
  });

  it.each(['bars', 'line', 'area'] as const)('[REVERT-FAILS] %s ring the day, and the caption counts it', (kind) => {
    const view = till.view(read(raw()), { days: 90, currency: 'USD' });
    const { container } = render(<CatPlot series={view.cats!} kind={kind} />);
    const rings = Array.from(container.querySelectorAll('circle.rp-odd'));
    expect(rings).toHaveLength(1);
    expect(rings[0].getAttribute('data-odd')).toBe('high');
    expect(rings[0].getAttribute('stroke-width')).toBe('2');
    expect(container.textContent).toContain('1 day out of the ordinary, ringed');
  });

  it('[REVERT-FAILS] the legend hides the rings and stops counting them', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'USD' });
    const { container } = render(<CatPlot series={view.cats!} kind="bars" />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide days out of the ordinary' }));
    expect(container.querySelectorAll('circle.rp-odd')).toHaveLength(0);
    expect(container.textContent).not.toContain('out of the ordinary, ringed');
    expect(screen.getByRole('button', { name: 'Show days out of the ordinary' })).toBeTruthy();
  });

  it('[REVERT-FAILS] a thinned drawing keeps a low odd day that is no stretch\'s highest', () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ label: `d${i}`, value: 1000 + (i % 7) }));
    rows[150] = { ...rows[150], value: 5, odd: { dir: 'low' } } as never;
    expect(thinCats(rows as never[], [], 40).some((r: { label: string }) => r.label === 'd150')).toBe(true);
  });

  it('[REVERT-FAILS] the ring waits for the bars on a rising drawing, and no rule names a settled or still one', () => {
    const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
    expect(css).toMatch(/\.rp-plot\[data-draw='drawn'\] \.rp-odd \{\s*animation: rp-value-in 160ms ease-out 360ms both;/);
    expect(css).toMatch(/\.rp-plot\[data-draw='pending'\] \.rp-odd \{\s*opacity: 0;/);
    expect(css).not.toMatch(/data-draw='(settled|still)'\] \.rp-odd/);
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n/.exec(css)?.[0] ?? '';
    expect(reduced).toMatch(/\.rp-plot \.rp-odd,/);
  });
});
