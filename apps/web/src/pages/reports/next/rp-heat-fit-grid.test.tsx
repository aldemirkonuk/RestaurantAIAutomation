/**
 * The heat map sizes itself to the full-screen slot and only there (r113 g2). The card, which has no
 * .rp-flat__slot above it, is never measured and keeps its own 17 by 15 cells.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { HeatGrid } from './rp-plot-chrome';
import type { MatrixSeries } from './rp-view';

const cols = Array.from({ length: 53 }, (_, i) => `W${i}`);
const series: MatrixSeries = {
  rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  cols,
  cells: [],
  xLabel: 'week beginning',
  yLabel: 'weekday',
  unit: 'taken',
  format: String,
};

let observed = 0;
beforeEach(() => {
  observed = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        observed += 1;
      }
      disconnect() {}
      unobserve() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1376);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(812);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('HeatGrid in full screen', () => {
  it('[REVERT-FAILS] inside the slot the table carries the fitted cell size and thins its labels', () => {
    const { container } = render(
      <div className="rp-flat__slot">
        <HeatGrid series={series} />
      </div>,
    );
    const table = container.querySelector('table.rp-heat') as HTMLElement;
    expect(table.dataset.fitted).toBe('true');
    expect(table.style.getPropertyValue('--rp-heat-w')).toBe('23px');
    expect(table.style.getPropertyValue('--rp-heat-h')).toBe('46px');
    const thin = container.querySelectorAll('.rp-heat__label[data-thin="true"]');
    expect(thin.length).toBe(26); // every second label of 53 stays drawn; all 53 stay in the table
    expect(container.querySelectorAll('th.rp-heat__col').length).toBe(53);
    expect(observed).toBe(1);
  });

  it('[REVERT-FAILS] on the card nothing is measured, set or thinned', () => {
    const { container } = render(<HeatGrid series={series} />);
    const table = container.querySelector('table.rp-heat') as HTMLElement;
    expect(table.dataset.fitted).toBeUndefined();
    expect(table.getAttribute('style')).toBeNull();
    expect(container.querySelectorAll('[data-thin]').length).toBe(0);
    expect(observed).toBe(0);
  });

  it('[REVERT-FAILS] a mount that is not a discrete input is fitted in the commit that draws it, never at card size first', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false; // outside act: a default-lane render, passive effects after the paint
    const seen: Array<string | undefined> = [];
    const mo = new MutationObserver(() => {
      const t = host.querySelector('table.rp-heat') as HTMLElement | null;
      if (t) seen.push(t.dataset.fitted);
    });
    mo.observe(host, { childList: true, subtree: true });
    const root = createRoot(host);
    root.render(
      <div className="rp-flat__slot">
        <HeatGrid series={series} />
      </div>,
    );
    await new Promise((r) => setTimeout(r, 50));
    mo.disconnect();
    root.unmount();
    host.remove();
    env.IS_REACT_ACT_ENVIRONMENT = was;
    expect(seen[0]).toBe('true');
  });
});
