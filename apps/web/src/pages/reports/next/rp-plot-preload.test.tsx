/**
 * r113 g1: the page asks for the drawing module while the register data is still on its way, and only
 * when its sheet will draw a chart. The mocked rp-plot factory runs once per real import().
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mod = vi.hoisted(() => ({ imports: 0, fail: false, asked: 0 }));
vi.mock('./rp-plot-lazy', async () => {
  const actual = await vi.importActual<typeof import('./rp-plot-lazy')>('./rp-plot-lazy');
  return { ...actual, preloadDrawings: () => void (mod.asked += 1) };
});
const hook = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useReportsNextData', async () => {
  const actual = await vi.importActual<typeof import('./useReportsNextData')>('./useReportsNextData');
  return { ...actual, useReportsNextData: () => hook.current };
});

const pending = { data: undefined, loading: true, failure: null, refetch: vi.fn() };
const desk = { canWrite: true, readOnlyReason: null, busy: null, error: null, clearError: vi.fn(), scenarios: { loading: false, failure: null } };
const exportDesk = { canExport: false, readOnlyReason: null, exports: [], total: 0, loading: false, listFailure: null, refetch: vi.fn() };
const slot = { x: 0, y: 0, w: 6, h: 4 };
function stub(cuttings: { id: string; graph: string }[]) {
  return {
    restaurantId: 'r1',
    goalsDesk: desk,
    exportDesk,
    reading: pending,
    registers: new Proxy({}, { get: () => pending }),
    tillDays: 30,
    setTillDays: vi.fn(),
    sheet: { cuttings: cuttings.map((c) => ({ ...c, slot })) },
    saveSheet: vi.fn(() => Promise.resolve()),
    sheetKnown: true,
    currency: { state: 'stated', code: 'USD' },
    sheetUnread: null,
    sheetStale: null,
    refetchAll: vi.fn(),
  };
}
async function paint(cuttings: { id: string; graph: string }[]) {
  const { default: ReportsNext } = await import('./ReportsNext');
  hook.current = stub(cuttings);
  render(
    <MemoryRouter initialEntries={['/reports?view=sheet']}>
      <ReportsNext />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetModules();
  mod.asked = 0;
  mod.imports = 0;
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the drawing module is asked for once the sheet is known (cold load)', () => {
  const chart = [{ id: 'till', graph: 'line' }];
  const readingOnly = [
    { id: 'till', graph: 'table' },
    { id: 'week', graph: 'figure' },
  ];
  async function cold() {
    const { default: ReportsNext } = await import('./ReportsNext');
    hook.current = { ...stub(chart), sheetKnown: false };
    const view = render(
      <MemoryRouter initialEntries={['/reports?view=sheet']}>
        <ReportsNext />
      </MemoryRouter>,
    );
    return (known: { id: string; graph: string }[]) => {
      hook.current = stub(known);
      view.rerender(
        <MemoryRouter initialEntries={['/reports?view=sheet']}>
          <ReportsNext />
        </MemoryRouter>,
      );
    };
  }

  it('[REVERT-FAILS] a saved table-only sheet that replaces the default fetches nothing', async () => {
    const answer = await cold();
    await new Promise((r) => setTimeout(r, 30));
    expect(mod.asked, 'the default sheet draws charts, but it is not the reader\'s sheet').toBe(0);
    answer(readingOnly);
    await new Promise((r) => setTimeout(r, 30));
    expect(mod.asked).toBe(0);
  });

  it('[REVERT-FAILS] a saved chart sheet asks once, when it becomes known', async () => {
    const answer = await cold();
    answer(chart);
    await vi.waitFor(() => expect(mod.asked).toBe(1));
    answer(chart);
    await new Promise((r) => setTimeout(r, 30));
    expect(mod.asked).toBe(1);
  });
});

describe('the drawing module is fetched with the data, not after it', () => {
  it('[REVERT-FAILS] a sheet with a line cutting asks for the module while every register is still loading', async () => {
    await paint([{ id: 'till', graph: 'line' }]);
    await vi.waitFor(() => expect(mod.asked).toBe(1));
  });

  it.each(['bars', 'combo', 'area', 'scatter'])('[REVERT-FAILS] %s counts as a chart', async (graph) => {
    await paint([{ id: 'week', graph }]);
    await vi.waitFor(() => expect(mod.asked).toBe(1));
  });

  it('[REVERT-FAILS] a sheet of only tables and figures never fetches it', async () => {
    await paint([
      { id: 'till', graph: 'table' },
      { id: 'week', graph: 'figure' },
      { id: 'till', graph: 'heatmap' },
    ]);
    await new Promise((r) => setTimeout(r, 30));
    expect(mod.asked).toBe(0);
  });

  it('[REVERT-FAILS] a failed preload is swallowed, and asking again fetches again', async () => {
    let fail = true;
    vi.doMock('./rp-plot', () => {
      mod.imports += 1;
      if (fail) throw new Error('chunk 404');
      return { CatPlot: () => null };
    });
    const lazy = await vi.importActual<typeof import('./rp-plot-lazy')>('./rp-plot-lazy');
    expect(() => lazy.preloadDrawings()).not.toThrow();
    await vi.waitFor(() => expect(mod.imports).toBe(1));
    fail = false;
    vi.resetModules();
    const again = await vi.importActual<typeof import('./rp-plot-lazy')>('./rp-plot-lazy');
    again.preloadDrawings();
    await vi.waitFor(() => expect(mod.imports).toBe(2));
  });
});
