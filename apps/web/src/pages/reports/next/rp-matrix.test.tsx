/**
 * The wine matrix names its corners (r111 g3).
 *
 * Before: `velocityPerDay: num(i.velocityPerDay) ?? 0` plotted a wine whose
 * movement the server could not measure at 0 bottles a day, filed visually
 * as a Dog, though the server files it under no quadrant; and every point was
 * the same dot in the same colour, with no corner named.
 */
import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 900, height: 420 } as never),
  };
});

import { Drawing } from './Cutting';
import { CATALOGUE } from './rp-catalogue';
import { NAMED_POINTS_MAX, placeNames } from './rp-plot';

afterEach(cleanup);

const ctx = { days: 90, currency: 'USD' } as const;
const ACTION = {
  star: 'Protect: keep in stock, feature prominently, never discount.',
  puzzle: 'Great margin, slow mover: feature by-the-glass, staff picks, pairing prompts.',
  plowhorse: 'High volume, thin margin: nudge price up or renegotiate cost — small moves scale.',
  dog: 'Low volume, low margin: candidate to delist, flight off, or replace.',
} as const;
type Q = keyof typeof ACTION;
const wine = (id: string, v: number | null, m: number | null, quadrant: Q | null) => ({
  id,
  name: `Wine ${id}`,
  velocityPerDay: v,
  marginPerBottle: m,
  marginPct: null,
  quadrant,
  action: quadrant ? ACTION[quadrant] : null,
});
const matrix = (items: ReturnType<typeof wine>[], medians = { velocityPerDay: 1, marginPerBottle: 20 }) => {
  const spec = CATALOGUE.quadrants;
  return spec.view(spec.select({ medians, counts: { unclassified: 0 }, items }), ctx);
};
const four = () =>
  matrix([
    wine('s', 2, 30, 'star'),
    // The server files this one a Puzzle although it sits right of the
    // velocity rule: the mark follows the server, never the medians.
    wine('p', 1.5, 25, 'puzzle'),
    wine('h', 2, 10, 'plowhorse'),
    wine('d', 0.5, 10, 'dog'),
    wine('u', null, 40, null),
  ]);
const shapes = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.rp-point')).map((g) => g.getAttribute('data-shape'));
const corners = (c: HTMLElement) => Array.from(c.querySelectorAll('.rp-corner')).map((t) => t.textContent);

describe('the wine matrix (r111 g3)', () => {
  beforeAll(async () => {
    const { container } = render(<Drawing view={four()} graph="scatter" windowLine="" />);
    await waitFor(() => expect(container.querySelector('.recharts-surface')).not.toBeNull());
    cleanup();
  });

  it('[REVERT-FAILS] an unmeasured wine is not plotted at 0; a line counts it and the table shows the dash', () => {
    const v = four();
    expect(v.points!.data.map((p) => p.name)).not.toContain('Wine u');
    expect(v.points!.data.some((p) => p.x === 0)).toBe(false);
    expect(v.notes).toContain(
      '1 costed wine is off the plot because a sale carried no bottle figure, so its movement is unmeasured, not 0. The table shows a dash.',
    );
    const row = v.table!.rows.find((r) => r.key === 'u')!;
    expect(row.cells[1]).toBe('—');
  });

  it('[REVERT-FAILS] each mark comes from the server’s quadrant, never re-derived from the medians', () => {
    const v = four();
    const by = Object.fromEntries(v.points!.data.map((p) => [p.name, p]));
    expect(by['Wine s'].shape).toBe('star');
    expect(by['Wine p'].shape).toBe('diamond');
    expect(by['Wine h'].shape).toBe('square');
    expect(by['Wine d'].shape).toBe('circle');
    const { container } = render(<Drawing view={v} graph="scatter" windowLine="" />);
    expect(shapes(container).sort()).toEqual(['circle', 'diamond', 'square', 'star']);
  });

  it('[REVERT-FAILS] the tip names the quadrant and the server’s action', () => {
    const p = four().points!.data.find((d) => d.name === 'Wine p')!;
    expect(p.kind).toBe('Puzzle');
    expect(p.note).toBe(ACTION.puzzle);
  });

  it('[REVERT-FAILS] names the four corners when both medians are the engine’s, and none when one is missing', () => {
    const { container } = render(<Drawing view={four()} graph="scatter" windowLine="" />);
    expect(corners(container)).toEqual(['Puzzles', 'Stars', 'Dogs', 'Plowhorses']);
    for (const t of Array.from(container.querySelectorAll('.rp-corner')))
      expect(t.getAttribute('font-size')).toBe('11');
    cleanup();
    const noMedian = matrix([wine('s', 2, 30, 'star'), wine('d', 0.5, 10, 'dog')], {
      velocityPerDay: null as never,
      marginPerBottle: 20,
    });
    expect(noMedian.points!.corners).toBeUndefined();
    const again = render(<Drawing view={noMedian} graph="scatter" windowLine="" />);
    expect(corners(again.container)).toEqual([]);
  });

  it('names each point beside it in full screen only, and not past 40 points', () => {
    const card = render(<Drawing view={four()} graph="scatter" windowLine="" />);
    expect(card.container.querySelectorAll('.rp-point-name')).toHaveLength(0);
    cleanup();
    const flat = render(<Drawing view={four()} graph="scatter" windowLine="" flat />);
    const names = Array.from(flat.container.querySelectorAll('.rp-point-name')).map((t) => t.textContent);
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => /^Wine [sphd]$/.test(n ?? ''))).toBe(true);
    cleanup();
    const many = matrix(
      Array.from({ length: NAMED_POINTS_MAX + 1 }, (_, i) => wine(`${i}`, 1 + i / 10, 10 + i, 'star')),
    );
    const crowd = render(<Drawing view={many} graph="scatter" windowLine="" flat />);
    expect(crowd.container.querySelectorAll('.rp-point-name')).toHaveLength(0);
  });

  it('a name that would cover another is skipped; one past the right edge goes on the left', () => {
    const area = { left: 0, top: 0, width: 200, height: 100 };
    const spots = placeNames(
      [
        { name: 'Alpha', px: 50, py: 50 },
        { name: 'Bravo', px: 52, py: 52 }, // right overlaps Alpha; left fits
        { name: 'Charlie', px: 51, py: 51 }, // both sides taken: skipped
        { name: 'Delta', px: 195, py: 20 }, // no room on the right
      ],
      area,
    );
    expect(spots.map((s) => [s.i, s.anchor])).toEqual([
      [0, 'start'],
      [1, 'end'],
      [3, 'end'],
    ]);
  });

  it('nothing on the matrix moves: the marks and the words carry no animation', () => {
    const { container } = render(<Drawing view={four()} graph="scatter" windowLine="" flat />);
    for (const el of Array.from(container.querySelectorAll('.rp-point, .rp-point *, .rp-corner, .rp-point-name')))
      expect(el.getAttribute('style') ?? '').not.toMatch(/animation|transition|--rp-i/);
  });
});
