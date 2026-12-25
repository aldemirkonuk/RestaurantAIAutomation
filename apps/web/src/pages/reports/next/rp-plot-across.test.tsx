/**
 * r112 g1: ranked bars draw across, so every name reads. A ranking of 30 rows
 * or fewer draws every name on its own line (interval 0), rank 1 at the top;
 * the number axis always takes in 0, so a bar runs from zero and a negative one
 * runs left from it; 31 rows and every time series stay upright; the keyboard
 * walks the rows (recharts' own layer walks only an upright chart); the motion
 * is listed and is none under reduced motion.
 */
import { cloneElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 375, height: 240 } as never),
  };
});

import { ACROSS_MAX, CatPlot, acrossLabelWidth, fitLabel } from './rp-plot';
import type { CatSeries } from './rp-view';

// jsdom measures every string as 0 x 0, so recharts would fit any number of ticks. Give text a real size.
let rect: { mockRestore: () => void };
beforeAll(() => {
  rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const n = (this.textContent ?? '').length;
    return { width: n * 7, height: 14, x: 0, y: 0, top: 0, left: 0, right: n * 7, bottom: 14, toJSON: () => ({}) } as DOMRect;
  });
});
afterAll(() => rect.mockRestore());
afterEach(cleanup);

const money = (v: number) => `€${v}`;
const ranked = (values: number[]): CatSeries => ({
  data: values.map((v, i) => ({ label: `T${i + 1}`, full: `Table ${i + 1}`, value: v })),
  xLabel: 'table',
  yLabel: 'taken',
  unit: 'taken',
  format: money,
  rank: { cap: 14, noun: 'tables', by: 'takings', ends: true },
});
const desc = (n: number) => Array.from({ length: n }, (_, i) => 1400 - i * 90);

const yTicks = (c: HTMLElement) => c.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick').length;
const across = (c: HTMLElement) =>
  [...c.querySelectorAll('.recharts-bar-rectangle > path')].filter((p) => p.classList.contains('rp-bar--x'));
const num = (el: Element, a: string) => Number(el.getAttribute(a));

describe('ranked bars draw across', () => {
  it('[REVERT-FAILS] 14 tables render 14 name ticks, rank 1 at the top', () => {
    const { container } = render(<CatPlot series={ranked(desc(14))} kind="bars" />);
    expect(yTicks(container)).toBe(14);
    const bars = across(container);
    expect(bars).toHaveLength(14);
    // Rank 1 is the top row and the longest bar.
    expect(num(bars[0], 'y')).toBeLessThan(num(bars[1], 'y'));
    expect(num(bars[0], 'width')).toBeGreaterThan(num(bars[13], 'width'));
  });

  it('[REVERT-FAILS] the room\'s ten table names are all written at a 375 sheet width (r113-1)', () => {
    const names = Array.from({ length: 10 }, (_, i) => `Table ${i + 1}`);
    const series: CatSeries = {
      ...ranked(desc(10)),
      data: names.map((n, i) => ({ label: n, full: n, value: 1400 - i * 90 })),
    };
    const { container } = render(<CatPlot series={series} kind="bars" />);
    const shown = [...container.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick')].map(
      (t) => t.textContent,
    );
    expect(shown).toEqual(names);
  });

  it('[REVERT-FAILS] a negative bar starts at the zero x and runs left from it', () => {
    const { container } = render(<CatPlot series={ranked([100, 40, -50])} kind="bars" />);
    const bars = across(container);
    const neg = bars.find((b) => b.classList.contains('rp-bar--neg'));
    expect(neg).toBeTruthy();
    expect(num(neg!, 'width')).toBeLessThan(0);
    // Every bar's x is the zero line.
    expect(num(neg!, 'x')).toBeCloseTo(num(bars[0], 'x'), 5);
    expect(num(neg!, 'width') / num(bars[0], 'width')).toBeCloseTo(-0.5, 2);
  });

  it('[REVERT-FAILS] a negative bar\'s figure stays inside the plot, never over the names on the axis', () => {
    const { container } = render(<CatPlot series={ranked([100, 40, -50])} kind="bars" />);
    const neg = across(container).find((b) => b.classList.contains('rp-bar--neg'))!;
    const tip = num(neg, 'x') + num(neg, 'width');
    const plotLeft = num(container.querySelector('.recharts-cartesian-grid-vertical line')!, 'x');
    const figure = [...container.querySelectorAll('text.rp-bar-value, .rp-bar-value text')].find(
      (t) => t.textContent === '€-50',
    )!;
    expect(figure).toBeTruthy();
    // The figure is anchored 'end' at the tip and runs left by its own width (a glyph is TICK_PX * 0.62).
    const written = num(figure, 'x') - '€-50'.length * 11 * 0.62;
    expect(tip).toBeGreaterThanOrEqual(plotLeft);
    expect(written, 'the figure starts left of the plot, over the axis names').toBeGreaterThanOrEqual(plotLeft);
  });

  it('[REVERT-FAILS] an all-positive ranking still runs from zero, never from its lowest row', () => {
    const { container } = render(<CatPlot series={ranked([90, 60, 40])} kind="bars" />);
    const bars = across(container);
    expect(num(bars[2], 'x')).toBeCloseTo(num(bars[0], 'x'), 5);
    expect(num(bars[2], 'width') / num(bars[0], 'width')).toBeCloseTo(40 / 90, 2);
  });

  it('[REVERT-FAILS] 31 rows stay upright', () => {
    const { container } = render(<CatPlot series={ranked(desc(ACROSS_MAX + 1))} kind="bars" />);
    expect(across(container)).toHaveLength(0);
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(ACROSS_MAX + 1);
  });

  it('[REVERT-FAILS] the till never draws across: a time series has no rank', () => {
    const till: CatSeries = { ...ranked(desc(14)), rank: undefined, xLabel: 'day' };
    const { container } = render(<CatPlot series={till} kind="bars" />);
    expect(across(container)).toHaveLength(0);
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(14);
  });

  it('prints a figure at each bar end only when the band is 16 px or more', () => {
    // 240 px high: 14 rows get about 14 px each, 5 rows about 40.
    const many = render(<CatPlot series={ranked(desc(14))} kind="bars" />);
    expect(many.container.querySelectorAll('.rp-bar-value').length).toBe(0);
    cleanup();
    const few = render(<CatPlot series={ranked(desc(5))} kind="bars" />);
    expect(few.container.querySelectorAll('.rp-bar-value').length).toBeGreaterThan(0);
  });

  it('[REVERT-FAILS] the keyboard walks the rows: focus reads rank 1, Down the next, Up back', () => {
    const { container } = render(<CatPlot series={ranked(desc(4))} kind="bars" />);
    const surface = container.querySelector('.recharts-surface') as SVGElement;
    const live = () => screen.getByTestId('rp-plot-live').textContent;
    fireEvent.focus(surface);
    expect(live()).toBe('Table 1. €1400 taken');
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    expect(live()).toBe('Table 2. €1310 taken');
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    expect(live()).toBe('Table 3. €1220 taken');
    fireEvent.keyDown(surface, { key: 'ArrowUp' });
    expect(live()).toBe('Table 2. €1310 taken');
  });
});

describe('the name column', () => {
  it('is capped at 40% of the plot, and a longer name ends in an ellipsis', () => {
    const long = 'A very long wine name from a far valley';
    const w = acrossLabelWidth([long], 300);
    expect(w).toBe(120);
    const cut = fitLabel(long, w);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThan(long.length);
    expect(fitLabel('T1', w)).toBe('T1');
  });
});

describe('rp-grow-x', () => {
  const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const md = readFileSync(resolve(__dirname, 'MOTIONS.md'), 'utf8');
  const rule = (sel: string) => {
    const i = css.indexOf(`${sel} {`);
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
  };

  it('[REVERT-FAILS] grows along x from zero: the left end, or the right end for a bar below zero', () => {
    expect(css).toMatch(/@keyframes rp-grow-x\s*\{\s*from\s*\{\s*transform:\s*scaleX\(0\)/);
    expect(rule('.rp-plot .recharts-bar-rectangle > path.rp-bar--x')).toContain('transform-origin: 0% 50%');
    expect(rule('.rp-plot .recharts-bar-rectangle > path.rp-bar--x.rp-bar--neg')).toContain('transform-origin: 100% 50%');
    expect(rule(".rp-plot[data-draw='drawn'] .recharts-bar-rectangle > path.rp-bar--x")).toMatch(
      /animation:\s*rp-grow-x var\(--dur-settle\) var\(--ease-house\) both;[\s\S]*animation-delay:\s*calc\(var\(--rp-i, 0\) \* min\(36ms, var\(--dur-hover\)/,
    );
  });

  it('[REVERT-FAILS] the reduced-motion block has animation none for the across bars', () => {
    const at = css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('.rp-standin > *') - 200);
    const block = css.slice(at, css.indexOf('.rp-note', at));
    const sel = block.indexOf('.rp-plot .recharts-bar-rectangle > path.rp-bar--x');
    expect(sel).toBeGreaterThan(0);
    expect(block.slice(sel)).toMatch(/^[^{]*\{\s*animation:\s*none !important;\s*transform:\s*none !important/);
  });

  it('[REVERT-FAILS] MOTIONS lists rp-grow-x, with 320ms and the right-end origin', () => {
    const row = md.split('\n').filter((l) => l.startsWith('| `rp-grow-x`'));
    expect(row).toHaveLength(1);
    expect(row[0]).toContain('320ms');
    expect(row[0]).toContain('100% 50%');
  });
});
