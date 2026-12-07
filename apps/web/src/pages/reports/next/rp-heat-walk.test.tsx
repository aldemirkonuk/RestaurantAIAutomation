/**
 * The heat map in the hand (r113 g3): one tab stop, arrows walk the cells,
 * the house tip says what the cell's accessible name says, and inside full
 * screen the arrows walk the grid rather than stepping to the next cutting.
 */
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import CuttingFlat from './CuttingFlat';
import { HeatGrid } from './rp-plot-chrome';
import type { MatrixSeries } from './rp-view';

afterEach(cleanup);

const series = (values: Record<string, number | null>): MatrixSeries => ({
  rows: ['Mon', 'Tue'],
  cols: ['Aug 3', 'Aug 10', 'Aug 17'],
  cells: Object.entries(values).map(([k, value]) => {
    const [row, col] = k.split('|');
    return { row, col, value, title: `${row} ${col}` };
  }),
  xLabel: 'week beginning',
  yLabel: 'weekday',
  unit: 'taken',
  format: (v) => `$${v}`,
});
const SERIES = series({ 'Mon|Aug 3': -50, 'Mon|Aug 10': 0, 'Mon|Aug 17': 100, 'Tue|Aug 3': null });

const cells = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('td.rp-heat__cell'));
const tip = (c: HTMLElement) => c.querySelector('.rp-heat-tip');

describe('the heat grid', () => {
  it('has one tab stop, and arrows, Home and End move it', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    expect(screen.getByRole('grid')).toBeInTheDocument();
    const all = cells(container);
    expect(all.filter((td) => td.tabIndex === 0)).toHaveLength(1);
    all[0].focus();
    fireEvent.keyDown(all[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(all[1]);
    fireEvent.keyDown(all[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(all[4]);
    fireEvent.keyDown(all[4], { key: 'End' });
    expect(document.activeElement).toBe(all[5]);
    fireEvent.keyDown(all[5], { key: 'Home' });
    expect(document.activeElement).toBe(all[3]);
    expect(cells(container).filter((td) => td.tabIndex === 0)).toEqual([all[3]]);
  });

  it('a blank cell is reachable and says nothing recorded, with or without a row behind it', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    const all = cells(container);
    expect(all[3]).toHaveAttribute('aria-label', 'Tue Aug 3, nothing recorded');
    expect(all[4]).toHaveAttribute('aria-label', 'Tue, week beginning Aug 10, nothing recorded');
    fireEvent.focus(all[4]);
    expect(tip(container)?.textContent).toBe('Tue, week beginning Aug 10, nothing recorded');
  });

  it("the tip is the house .rp-tip and its text is the cell's accessible name, on focus, tap and a mouse hover", () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    const all = cells(container);
    expect(tip(container)).toBeNull();
    fireEvent.focus(all[0]);
    expect(tip(container)).toHaveClass('rp-tip');
    expect(tip(container)?.textContent).toBe(all[0].getAttribute('aria-label'));
    expect(tip(container)?.textContent).toBe('Mon Aug 3, $-50 taken, net refunds');
    fireEvent.click(all[2]);
    expect(tip(container)?.textContent).toBe(all[2].getAttribute('aria-label'));
    fireEvent.pointerOver(all[1], { pointerType: 'mouse' });
    expect(tip(container)?.textContent).toBe(all[1].getAttribute('aria-label'));
  });

  it('a touch passing over a cell does not raise the tip; only the tap does', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    fireEvent.pointerOver(cells(container)[1], { pointerType: 'touch' });
    expect(tip(container)).toBeNull();
  });

  it('Escape hides the tip and is kept; with no tip it is left for full screen', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    const first = cells(container)[0];
    fireEvent.focus(first);
    expect(fireEvent.keyDown(first, { key: 'Escape' })).toBe(false); // default prevented
    expect(tip(container)).toBeNull();
    expect(fireEvent.keyDown(first, { key: 'Escape' })).toBe(true);
  });

  it('marks the refund day with a dashed edge and shades it as a 0, not as nothing', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    const [refund, zero, top] = cells(container);
    expect(refund).toHaveAttribute('data-net-negative', 'true');
    expect(zero).not.toHaveAttribute('data-net-negative');
    const ink = (td: HTMLElement) => (td.firstElementChild as HTMLElement).style.opacity;
    expect(ink(refund)).toBe('0.1');
    expect(ink(zero)).toBe('0.1');
    expect(ink(top)).toBe('1');
    const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
    expect(css).toMatch(/\.rp-heat__cell\[data-net-negative='true'\] \{\s*border: 1px dashed var\(--seal\);/);
  });

  it('draws the key Less to More with its end figures and a Nothing recorded swatch', () => {
    const { container } = render(<HeatGrid series={SERIES} />);
    const key = container.querySelector('.rp-heat-key__row') as HTMLElement;
    expect(key.textContent).toBe('Less$0$100MoreNothing recorded');
    expect(key.querySelectorAll('.rp-heat-key__sw[data-t]')).toHaveLength(5);
    expect(key.querySelector('.rp-heat-key__sw[data-blank="true"]')).not.toBeNull();
    expect(screen.getByRole('grid')).toHaveAccessibleDescription(
      'Shading runs from $0 taken, palest, to $100 taken, darkest. A dashed square is a day with nothing recorded.',
    );
  });

  it('withholds the key and says why when nothing is above 0', () => {
    const { container } = render(<HeatGrid series={series({ 'Mon|Aug 3': 0, 'Mon|Aug 10': -5 })} />);
    expect(container.querySelector('.rp-heat-key__row')).toBeNull();
    expect(screen.getByText(/^No key: no recorded day came to more than \$0 taken/)).toBeInTheDocument();
  });
});

describe('inside full screen', () => {
  function flat() {
    const go = vi.fn();
    const anchor = createRef<HTMLElement>();
    const utils = render(
      <MemoryRouter initialEntries={['/reports?flat=till']}>
        <CuttingFlat
          title="Till"
          windowLine="last 30 days"
          graphs={['heatmap']}
          initialGraph="heatmap"
          renderBody={() => <HeatGrid series={SERIES} />}
          anchorRef={anchor}
          onClose={vi.fn()}
          step={{ position: 2, total: 3, prevTitle: 'Week', nextTitle: 'Seats', go }}
        />
      </MemoryRouter>,
    );
    return { ...utils, go };
  }

  it('Left and Right in the grid walk it and never step the view, even at the row ends', () => {
    const { go } = flat();
    const dialog = screen.getByRole('dialog');
    const all = Array.from(within(dialog).getByRole('grid').querySelectorAll<HTMLElement>('td'));
    all[0].focus();
    fireEvent.keyDown(all[0], { key: 'ArrowLeft' }); // the row's left end: nothing to move to
    fireEvent.keyDown(all[0], { key: 'ArrowRight' });
    fireEvent.keyDown(all[1], { key: 'ArrowRight' });
    fireEvent.keyDown(all[2], { key: 'ArrowRight' }); // the right end
    expect(document.activeElement).toBe(all[2]);
    expect(go).not.toHaveBeenCalled();
    // The view still steps from outside the grid.
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(go).toHaveBeenCalledWith('next');
  });
});
