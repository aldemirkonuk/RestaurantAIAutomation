/**
 * The room's running share (r111 g1): the ranked takings bars get a Pareto
 * line on its own % axis, over every table that took a check, at Highest only,
 * and refused in words when the whole cannot be said.
 */
import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 1200, height: 360 } as never),
  };
});

import { Drawing } from './Cutting';
import { CATALOGUE } from './rp-catalogue';
import { planCombo } from './rp-combo';
import { ranked } from './rp-rank';

afterEach(cleanup);

const ctx = { days: 90, currency: 'USD' } as const;
type Row = { revenue: number | null; unpricedChecks?: number };
const room = (rows: Row[]) => {
  const spec = CATALOGUE.seats;
  return spec.view(
    spec.select({
      sinceDays: 90,
      checksInWindow: 400,
      dataStatus: 'live',
      tables: rows.map((r, i) => ({
        tableId: `t${i}`,
        label: `T${String(i).padStart(2, '0')}`,
        seats: 4,
        checks: 10,
        avgCheck: r.revenue == null ? null : r.revenue / 10,
        unpricedChecks: r.unpricedChecks ?? 0,
        revenue: r.revenue,
      })),
    }),
    ctx,
  );
};
// 20 tables, 2000 down to 1050: a whole of 30,500.
const twenty = () => room(Array.from({ length: 20 }, (_, i) => ({ revenue: 2000 - i * 50 })));
const surface = (c: HTMLElement) => c.querySelector('.recharts-surface') as SVGElement;
const live = () => screen.getByTestId('rp-plot-live').textContent ?? '';
const lineOptions = () =>
  within(screen.getByRole('combobox', { name: 'Line shows' }))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('the room’s running share (r111 g1)', () => {
  beforeAll(async () => {
    const { container } = render(<Drawing view={twenty()} graph="combo" windowLine="" />);
    await waitFor(() => expect(container.querySelector('.recharts-surface')).not.toBeNull());
    cleanup();
  });

  it('[REVERT-FAILS] the 14th drawn bar reads its share of ALL 20 tables, not 100%', () => {
    const r = ranked(twenty().cats!, 'high', 14, 60);
    const plan = planCombo(r.series, { bars: 'value', line: 'share' })!;
    expect(plan.line.key).toBe('share');
    expect(plan.split).toBe(true);
    expect(plan.rows).toHaveLength(14);
    expect(plan.rows[0].line).toBeCloseTo(2000 / 30500, 12);
    // 2000 + 1950 + … + 1350 = 23,450 of 30,500.
    expect(plan.rows[13].line).toBeCloseTo(23450 / 30500, 12);
    expect(plan.line.domain).toEqual([0, 1]);
  });

  it('[REVERT-FAILS] runs from the largest table down, whatever order the rows arrive in', () => {
    const v = room([{ revenue: 100 }, { revenue: 300 }, { revenue: 600 }]);
    const share = v.cats!.measures!.find((m) => m.key === 'share')!;
    expect(share.values).toEqual([1, 0.9, 0.6]);
  });

  it('[REVERT-FAILS] is offered at Highest and not at Lowest; the tip names what it covers', () => {
    const { container } = render(<Drawing view={twenty()} graph="combo" windowLine="" />);
    expect(lineOptions()).toContain('Running share');
    fireEvent.change(screen.getByRole('combobox', { name: 'Line shows' }), { target: { value: 'share' } });
    fireEvent.focus(surface(container));
    expect(live()).toContain(
      'Running share: 7% of takings at a table (this table and every one above it; only takings the till put at a shown table)',
    );
    expect(screen.getByText(/over the takings of all 20 tables that took a check, drawn or not/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lowest' }));
    expect(lineOptions()).not.toContain('Running share');
  });

  it('[REVERT-FAILS] the share has its own axis, fixed at 0 to 100, even when the drawn bars stop short of the whole', () => {
    const { container } = render(<Drawing view={twenty()} graph="combo" windowLine="" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Line shows' }), { target: { value: 'share' } });
    const axes = container.querySelectorAll('.recharts-yAxis');
    expect(axes).toHaveLength(2);
    const right = Array.from(axes[1].querySelectorAll('.recharts-cartesian-axis-tick-value')).map((t) => t.textContent);
    // The 14 drawn tables reach 77% of the whole; the axis still runs to 100.
    expect(right[0]).toBe('0');
    expect(right[right.length - 1]).toBe('100');
  });

    it('the line takes no rise: it is not animated and carries no stagger', () => {
    const { container } = render(<Drawing view={twenty()} graph="combo" windowLine="" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Line shows' }), { target: { value: 'share' } });
    const line = container.querySelector('.recharts-line') as SVGElement;
    expect(line).not.toBeNull();
    for (const el of [line, ...Array.from(line.querySelectorAll('*'))]) {
      expect(el.getAttribute('style') ?? '').not.toMatch(/--rp-i|animation|transition/);
    }
  });

  it('[REVERT-FAILS] a table that took less than nothing refuses the share and says why', () => {
    const v = room([{ revenue: 500 }, { revenue: -40 }, { revenue: 200 }]);
    expect(v.cats!.measures!.map((m) => m.key)).toEqual(['checks', 'avg']);
    expect(v.notes).toContain(
      'No running share: 1 table took less than nothing (refunds over sales), so a running share would pass 100%.',
    );
  });

  it('a table with no known takings refuses the share; a room that took nothing has no whole', () => {
    const unknown = room([{ revenue: 500 }, { revenue: null, unpricedChecks: 10 }]);
    expect(unknown.cats!.measures!.some((m) => m.key === 'share')).toBe(false);
    expect(unknown.notes).toContain(
      'No running share: 1 table whose takings are not fully known, so there is no whole to share.',
    );
    const zero = room([{ revenue: 0 }, { revenue: 0 }]);
    expect(zero.cats!.measures!.some((m) => m.key === 'share')).toBe(false);
    expect(zero.notes).toContain('No running share: the tables that took a check took nothing, so there is no whole to share.');
  });

  it('[REVERT-FAILS] a table with one unpriced check refuses the share; so does a gateway that does not say', () => {
    const partly = room([{ revenue: 1000 }, { revenue: 100, unpricedChecks: 9 }]);
    expect(partly.cats!.measures!.some((m) => m.key === 'share')).toBe(false);
    expect(partly.notes).toContain(
      'No running share: 1 table whose takings are not fully known, so there is no whole to share.',
    );
    const one = room([{ revenue: 1000 }, { revenue: 900, unpricedChecks: 1 }]);
    expect(one.cats!.measures!.some((m) => m.key === 'share')).toBe(false);
    const spec = CATALOGUE.seats;
    const older = spec.view(
      spec.select({ sinceDays: 90, checksInWindow: 20, dataStatus: 'live', tables: [
        { tableId: 'a', label: 'A', seats: 4, checks: 10, avgCheck: 100, revenue: 1000 },
        { tableId: 'b', label: 'B', seats: 4, checks: 10, avgCheck: 100, revenue: 1000 },
      ] }),
      ctx,
    );
    expect(older.cats!.measures!.some((m) => m.key === 'share')).toBe(false);
    expect(room([{ revenue: 1000 }, { revenue: 900 }]).cats!.measures!.some((m) => m.key === 'share')).toBe(true);
  });

  it('no 80% rule is drawn', () => {
    expect(twenty().cats!.refs ?? []).toEqual([]);
  });
});
