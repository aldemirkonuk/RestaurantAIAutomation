/**
 * r115: cards change places in one painted frame, and the held one stays on screen. jsdom does not paint, so the
 * two seams that decide it are pinned here; `e2e/reports-arrange.spec.ts` measures the painted frames themselves.
 */
import { useLayoutEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Cutting from './Cutting';
import { Grip } from './Placing';
import Sheet from './Sheet';
import { ANALYSIS_IDS } from './rp-sheet';
import type { ArrangeApi } from './rp-arrange';

const arrange = (over: Partial<ArrangeApi> = {}) =>
  ({
    picked: null, origin: null, message: '', cols: 12, pickUp: vi.fn(), place: vi.fn(), cancel: vi.fn(),
    nudge: vi.fn(), resize: vi.fn(), keyDown: () => () => {}, ...over,
  }) as unknown as ArrangeApi;

const spied: Array<{ mockRestore: () => void }> = [];
afterEach(() => {
  cleanup();
  // Not restoreAllMocks: that empties the suite's own ResizeObserver stand-in.
  spied.splice(0).forEach((s) => s.mockRestore());
  vi.unstubAllGlobals();
});

describe('a card that takes another square', () => {
  it('[REVERT-FAILS] has told the sheet its new controls height by the time the observer returns, so no frame is drawn with the old one', () => {
    const observers: Array<{ cb: () => void; on: Element[] }> = [];
    vi.stubGlobal('ResizeObserver', class {
      me: { cb: () => void; on: Element[] };
      constructor(cb: () => void) { this.me = { cb, on: [] }; observers.push(this.me); }
      observe(el: Element) { this.me.on.push(el); }
      unobserve() {}
      disconnect() { this.me.on = []; }
    });
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(122);
    spied.push(height);
    function Page() {
      const [px, setPx] = useState<number | null>(null);
      return (
        <MemoryRouter>
          <output>{px}</output>
          <Cutting
            id="week" graph="bars" register={{ data: undefined, loading: true, failure: null, refetch: () => {} } as never} ctx={{ days: 30 }} arranging
            swapOptions={ANALYSIS_IDS.map((id) => ({ id, taken: false }))} arrange={arrange()}
            onGraph={() => {}} onSwap={() => {}} onRemove={() => {}} onDays={() => {}}
            onControls={(_, h) => setPx(h)}
          />
        </MemoryRouter>
      );
    }
    render(<Page />);
    expect(screen.getByText('122')).toBeInTheDocument();
    height.mockReturnValue(168);
    // Not inside act(): what is asked is whether the page itself renders before the browser would paint.
    observers.filter((o) => o.on.some((el) => el.classList.contains('rp-cut__controls'))).forEach((o) => o.cb());
    expect(screen.getByText('168')).toBeInTheDocument();
  });
});

describe('the grid’s squares', () => {
  it('[REVERT-FAILS] are written before the paint when a cutting moves, and a change of subject keeps its square', () => {
    spied.push(vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200));
    const at = (id: 'till' | 'week' | 'ledger' | 'seats', x: number, y: number, w: number) => ({ id, slot: { x, y, w, h: 8 }, body: <p>{id}</p> });
    // The box each commit left before the paint, read ahead of react-grid-layout's own passive effect.
    const seen: string[][] = [];
    const width = (text: string) => screen.queryByText(text)?.closest<HTMLElement>('.react-grid-item')?.style.width ?? '';
    function Probe() {
      useLayoutEffect(() => { seen.push([width('till'), width('week')]); });
      return null;
    }
    const sheet = (cs: ReturnType<typeof at>[]) => <><Sheet cuttings={cs} arranging onMove={() => {}} /><Probe /></>;
    const { container, rerender } = render(sheet([at('till', 0, 0, 8), at('week', 8, 0, 4)]));
    const [wide, narrow] = [width('till'), width('week')];
    expect(wide).not.toBe(narrow);
    seen.length = 0;
    rerender(sheet([at('week', 0, 0, 8), at('till', 8, 0, 4)]));
    expect(seen[0]).toEqual([narrow, wide]);
    const kept = screen.getByText('till').closest('.react-grid-item');
    rerender(sheet([at('week', 0, 0, 8), at('seats', 8, 0, 4)]));
    expect(kept).toContainElement(screen.getByText('seats'));
    expect(container.querySelectorAll('.react-grid-item')).toHaveLength(2);
  });
});

describe('a cutting moved from the keyboard', () => {
  it('[REVERT-FAILS] is brought into view at once, never smoothly', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<Grip id="till" title="Through the till" arrange={arrange({ picked: 'till', message: 'now at row 12' })} />);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    // @ts-expect-error jsdom has no scrollIntoView; put it back as it was.
    delete Element.prototype.scrollIntoView;
  });
});
