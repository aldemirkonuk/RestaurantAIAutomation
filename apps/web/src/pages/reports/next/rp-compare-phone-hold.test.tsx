/**
 * r107 g5: the compare answer stays on the phone card, and the prior line draws once.
 * jsdom has no layout, so the seams are pinned: the sheet adds the answer row's 66 px to the
 * till's stack slot (settling over 160 ms, none when reduced), the prior's line carries the
 * class the stylesheet draws with a clip-path over 360 ms, and a re-read keeps that line's node.
 */
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 640, height: 320 } as never),
  };
});
const grid = vi.hoisted(() => ({ layouts: null as Record<string, { i: string; h: number }[]> | null }));
vi.mock('react-grid-layout/legacy', () => ({
  Responsive: (props: Record<string, unknown>) => {
    grid.layouts = props.layouts as typeof grid.layouts;
    return <div>{props.children as ReactNode}</div>;
  },
}));

import Sheet from './Sheet';
import Cutting from './Cutting';
import { CATALOGUE } from './rp-catalogue';
import { ANALYSIS_IDS } from './rp-sheet';
import type { ArrangeApi } from './rp-arrange';
import { CatPlot, STRETCH_HINT, THINNED_HINT, THINNED_SAID } from './rp-plot';
import { COMPARE_ANSWER_PX, COMPARE_GRID_ROWS } from './rp-fit';
import { slotHeightPx } from './rp-sheet';
import { daysBetween, tillAnswersCompare, till } from './rp-registers-trade';
import type { AnalysisId } from './rp-sheet';
import type { CatSeries } from './rp-view';

const css = readFileSync(join(__dirname, 'reports-next.css'), 'utf8');

const innerWidth = window.innerWidth;
let spy: { mockRestore: () => void } | null = null;
afterEach(() => {
  cleanup();
  spy?.mockRestore();
  Object.defineProperty(window, 'innerWidth', { value: innerWidth, configurable: true });
});
function phone() {
  Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
  spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
}

const SLOT = { x: 0, y: 0, w: 12, h: 6 };
const sheet = (holdPx: number | undefined, holdRows?: number) =>
  render(
    <Sheet
      arranging={false}
      onMove={() => {}}
      cuttings={[{ id: 'till' as AnalysisId, slot: SLOT, holdPx, holdRows, body: <div data-cut="till" /> }] as never}
    />,
  );
const item = (c: HTMLElement) => c.querySelector<HTMLElement>('.rp-stack__item')!;

describe('the phone till card holds the compare answer', () => {
  it('[REVERT-FAILS] the stack slot is the slot plus the answer row while compare is drawn, and the slot alone after', () => {
    phone();
    const on = sheet(COMPARE_ANSWER_PX);
    expect(COMPARE_ANSWER_PX).toBe(66);
    expect(item(on.container).style.height).toBe(`${slotHeightPx(SLOT.h) + 66}px`);
    expect(item(on.container).hasAttribute('data-holds')).toBe(true);
    cleanup();
    const off = sheet(0);
    expect(item(off.container).style.height).toBe(`${slotHeightPx(SLOT.h)}px`);
    expect(item(off.container).hasAttribute('data-holds')).toBe(true);
    cleanup();
    const other = sheet(undefined);
    expect(item(other.container).hasAttribute('data-holds')).toBe(false);
  });

  it('[REVERT-FAILS] settles over 160 ms on the house curve, and not at all when motion is reduced', () => {
    expect(css).toMatch(/\.rp-stack__item\[data-holds\]\s*\{[^}]*transition:\s*height 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    const reduced = css.split('@media (prefers-reduced-motion: reduce)').slice(1).join('\n');
    // the reduced rule must be as specific as the rule it switches off ([data-holds]), or it never wins (walk r107)
    expect(reduced).toMatch(/\.rp-stack__item\[data-holds\]\s*\{\s*transition:\s*none/);
  });

  it('answers compare only when the read draws the prior and its change', () => {
    const series = (from: string, to: string, r: number) => daysBetween(from, to).map((date) => ({ date, revenue: r }));
    const raw = (over: Record<string, unknown> = {}) => ({
      posConnected: true, revenue: 1, checkCount: 1, from: '2026-08-03', to: '2026-10-01', days: 60,
      dailySeries: [...series('2026-08-03', '2026-09-01', 100), ...series('2026-09-02', '2026-10-01', 130)], ...over,
    });
    const ctx = { days: 30, compare: true };
    expect(tillAnswersCompare(till.select(raw()), ctx)).toBe(true);
    expect(tillAnswersCompare(till.select(raw()), { days: 30, compare: false })).toBe(false);
    expect(tillAnswersCompare(undefined, ctx)).toBe(false);
    expect(tillAnswersCompare(till.select(raw({ salesWithheld: true, revenue: null, dailySeries: null })), ctx)).toBe(false);
    expect(tillAnswersCompare(till.select(raw({ from: '2026-09-02', dailySeries: series('2026-09-02', '2026-10-01', 130) })), ctx)).toBe(false);
  });
});

describe('the phone till card grows to the content its body would clip (r108 walk P1)', () => {
  /** The till's body reports 259 of content in 235 of room, as the 375 walk measured it with compare off. */
  function bodyOverflow(scroll: number, client: number) {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = ['scrollHeight', 'clientHeight'].map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);
    const mock = (k: string, v: number) =>
      Object.defineProperty(proto, k, {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains('rp-cut__body') ? v : 0;
        },
      });
    mock('scrollHeight', scroll);
    mock('clientHeight', client);
    return () => saved.forEach(([k, d]) => (d ? Object.defineProperty(proto, k, d) : delete proto[k]));
  }
  const withBody = (holdPx: number) =>
    render(
      <Sheet
        arranging={false}
        onMove={() => {}}
        cuttings={[
          { id: 'till' as AnalysisId, slot: SLOT, holdPx, body: <div data-cut="till"><div className="rp-cut__body" /></div> },
        ] as never}
      />,
    );

  it('[REVERT-FAILS] with compare off the card stands taller by what its body overflows, and not before', () => {
    phone();
    const restore = bodyOverflow(259, 235);
    try {
      const { container } = withBody(0);
      expect(item(container).style.height).toBe(`${slotHeightPx(SLOT.h) + 24}px`);
    } finally {
      restore();
    }
  });

  it('[REVERT-FAILS] the same growth sits on top of the compare answer when compare is drawn', () => {
    phone();
    const restore = bodyOverflow(259, 235);
    try {
      const { container } = withBody(COMPARE_ANSWER_PX);
      expect(item(container).style.height).toBe(`${slotHeightPx(SLOT.h) + COMPARE_ANSWER_PX + 24}px`);
    } finally {
      restore();
    }
  });

  it('a body that fits leaves the card exactly at its held height', () => {
    phone();
    const restore = bodyOverflow(235, 235);
    try {
      const { container } = withBody(0);
      expect(item(container).style.height).toBe(`${slotHeightPx(SLOT.h)}px`);
    } finally {
      restore();
    }
  });
});

describe('the 1440 till card holds the compare answer in rows', () => {
  const wide = () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  };
  const tillRows = (holdRows: number | undefined, arranging = false) => {
    grid.layouts = null;
    render(
      <Sheet
        arranging={arranging}
        onMove={() => {}}
        cuttings={[{ id: 'till' as AnalysisId, slot: SLOT, holdRows, body: <div data-cut="till" /> }] as never}
      />,
    );
    return (Object.values(grid.layouts ?? {}) as { i: string; h: number }[][]).flat().find((l) => l.i === 'till')?.h;
  };

  it('[REVERT-FAILS] covers the 5 px the card ran over with whole rows, while compare is drawn and the sheet is read', () => {
    wide();
    expect(COMPARE_GRID_ROWS).toBe(1);
    expect(tillRows(COMPARE_GRID_ROWS)).toBe(SLOT.h + COMPARE_GRID_ROWS);
    expect(tillRows(0)).toBe(SLOT.h);
    expect(tillRows(undefined)).toBe(SLOT.h);
  });

  it('[REVERT-FAILS] never draws the held row while arranging (the stored slot is what moves) nor on the phone column', () => {
    wide();
    expect(tillRows(COMPARE_GRID_ROWS, true)).toBe(SLOT.h);
    cleanup();
    phone();
    const on = sheet(COMPARE_ANSWER_PX, COMPARE_GRID_ROWS);
    expect(item(on.container).style.height).toBe(`${slotHeightPx(SLOT.h) + 66}px`);
  });

  it('adds no transition: the stylesheet has no rule on the grid item that names the hold', () => {
    expect(css).not.toMatch(/\.rp-grid-item\[data-hold/);
  });
});

describe('a thinned 365-day caption stays one line (r109)', () => {
  const days365 = (): CatSeries => ({
    data: Array.from({ length: 365 }, (_, i) => ({ label: `d${i + 1}`, value: 100 + ((i * 37) % 91) })),
    xLabel: 'day', yLabel: 'taken', unit: 'taken', format: String,
  });

  it('[REVERT-FAILS] the caption is the count and nothing more; the sentence rides the title and the label', () => {
    const { container } = render(<MemoryRouter><CatPlot series={days365()} kind="bars" /></MemoryRouter>);
    const capEl = container.querySelector('.rp-plot-cap') as HTMLElement;
    const cap = capEl.textContent ?? '';
    expect(cap).toMatch(/ · \d+ of 365 days drawn$/);
    // three lines at 343 px grew the card after the read; one line holds 44 characters of 11 px type
    expect(cap.length).toBeLessThanOrEqual(44);
    expect(cap).not.toMatch(/the table has every one|highest/);
    expect(capEl.querySelector('[title]')?.getAttribute('title')).toBe(THINNED_SAID);
    // The plot is a keyboard-read chart since r108 g2, so its label rides `.rp-plot`, not a role="img".
    expect(container.querySelector('.rp-plot')?.getAttribute('aria-label') ?? '').toContain(THINNED_SAID);
  });

  it('an unthinned drawing says no count', () => {
    const short: CatSeries = { ...days365(), data: days365().data.slice(0, 30) };
    const { container } = render(<MemoryRouter><CatPlot series={short} kind="bars" /></MemoryRouter>);
    expect(container.querySelector('.rp-plot-cap')?.textContent).toBe('Taken · by day');
    expect(container.querySelector('.rp-plot-cap [title]')).toBeNull();
  });
});

describe('the reserved stretch line carries the thinning at 365 (r111-8)', () => {
  const offered = (n: number): CatSeries => ({
    data: Array.from({ length: n }, (_, i) => ({ label: `d${i + 1}`, value: 100 + ((i * 37) % 91) })),
    xLabel: 'day', yLabel: 'taken', unit: 'taken', format: String,
    stretch: () => 'a stretch', stretchFrom: () => 'a first day',
  });
  const line = (n: number) => {
    const { container } = render(<MemoryRouter><CatPlot series={offered(n)} kind="bars" /></MemoryRouter>);
    return container.querySelector('.rp-stretch') as HTMLElement;
  };

  it('[REVERT-FAILS] a thinned drawing says what it left out on the 20 px line it already reserves', () => {
    const el = line(365);
    expect(el.textContent).toBe(THINNED_HINT);
    expect(el.textContent).toContain(THINNED_SAID);
    expect(el.textContent).toContain(STRETCH_HINT);
    expect(el.getAttribute('title')).toBe(THINNED_HINT);
    expect(el.getAttribute('data-state')).toBe('hint');
  });

  it('an unthinned drawing keeps the plain hint, and both sit in the same reserved slot', () => {
    const short = line(30);
    expect(short.textContent).toBe(STRETCH_HINT);
    expect(short.className).toBe(line(365).className);
    const css = readFileSync(join(__dirname, 'reports-next.css'), 'utf8');
    // One fixed height at every window, so the card is the same height at 30 and 365 and the read moves nothing.
    expect(css).toMatch(/\.rp-stretch \{\s*flex: 0 0 20px;\s*height: 20px;[^}]*white-space: nowrap;/);
  });
});

describe('the prior line draws once', () => {
  const series = (k: number): CatSeries => ({
    data: [1, 2, 3, 4].map((i) => ({ label: `d${i}`, value: i * 10 * k, prior: i * 8 * k })),
    xLabel: 'day', yLabel: 'taken', unit: 'taken', format: String, priorLabel: 'the prior 30 days',
  });
  const plot = (k: number, kind: 'line' | 'area' | 'bars') => (
    <MemoryRouter><CatPlot series={series(k)} kind={kind} /></MemoryRouter>
  );

  it('[REVERT-FAILS] the line and area drawings mark the prior for the clip-path draw; bars do not', () => {
    for (const kind of ['line', 'area'] as const) {
      const { container, unmount } = render(plot(1, kind));
      expect(container.querySelectorAll('.rp-prior')).toHaveLength(1);
      unmount();
    }
    expect(render(plot(1, 'bars')).container.querySelectorAll('.rp-prior')).toHaveLength(0);
  });

  it('[REVERT-FAILS] draws left to right over 360 ms by clip-path, and shows at once when motion is reduced', () => {
    expect(css).toMatch(/\.rp-prior\s*\{[^}]*animation:\s*rp-prior-draw 360ms cubic-bezier\(0\.16, 1, 0\.3, 1\) both/);
    expect(css).toMatch(/@keyframes rp-prior-draw\s*\{\s*from\s*\{\s*clip-path:\s*inset\(0 100% 0 0\);\s*\}\s*to\s*\{\s*clip-path:\s*inset\(0\);/);
    const reduced = css.split('@media (prefers-reduced-motion: reduce)').slice(1).join('\n');
    expect(reduced).toMatch(/\.rp-prior\s*\{\s*animation:\s*none/);
  });

  it('a re-read of the same window keeps the line in place, so nothing replays', () => {
    const { container, rerender } = render(plot(1, 'line'));
    const before = container.querySelector('.rp-prior');
    rerender(plot(2, 'line'));
    expect(container.querySelector('.rp-prior')).toBe(before);
  });
});

describe('the phone till card with compare off (r109, walk r108 finding 4)', () => {
  const noop = vi.fn();
  const arrangeApi = {
    picked: null, origin: null, message: '', cols: 12, keyDown: () => noop,
    pickUp: noop, place: noop, cancel: noop, nudge: noop, resize: noop,
  } as unknown as ArrangeApi;
  const RAW = {
    posConnected: true, revenue: 100, checkCount: 3, from: '2026-10-29', to: '2026-11-27', days: 30,
    dailySeries: [{ date: '2026-11-01', revenue: 100, checks: 3 }],
  };
  const drawTill = (arranging: boolean) =>
    render(
      <MemoryRouter>
        <Cutting
          id="till"
          graph="table"
          register={{ data: CATALOGUE.till.select(RAW), loading: false, failure: null, refetch: vi.fn() } as never}
          ctx={{ days: 30, compare: false }}
          arranging={arranging}
          swapOptions={ANALYSIS_IDS.map((id) => ({ id, taken: false }))}
          arrange={arrangeApi}
          onGraph={vi.fn()}
          onSwap={vi.fn()}
          onRemove={vi.fn()}
          onDays={vi.fn()}
          onCompare={vi.fn()}
        />
      </MemoryRouter>,
    );
  const rule = (selector: RegExp) => css.match(selector)?.[0] ?? '';

  it('[REVERT-FAILS] the held height is a floor: the card is never set shorter than its content, so no last line is cut', () => {
    // The hold is a height (it settles over 160 ms), so it clips a card whose content outgrew it unless the
    // item also refuses to shrink below its content (card 370, content 394 at 375, compare off).
    expect(rule(/\.rp-stack__item\[data-holds\]\s*\{[^}]*\}/)).toMatch(/min-height:\s*min-content/);
    phone();
    const off = sheet(0);
    expect(item(off.container).style.height).toBe(`${slotHeightPx(SLOT.h)}px`);
    expect(item(off.container).hasAttribute('data-holds')).toBe(true);
  });

  it('[REVERT-FAILS] the till head is marked for the phone only while reading, so the picker can take its own row', () => {
    expect(drawTill(false).container.querySelector('.rp-cut__head')?.hasAttribute('data-window')).toBe(true);
    cleanup();
    expect(drawTill(true).container.querySelector('.rp-cut__head')?.hasAttribute('data-window')).toBe(false);
  });

  it('[REVERT-FAILS] at a phone width the sub-line is one line and the picker has a row of its own', () => {
    const phoneCss = css.slice(css.indexOf('@media (max-width: 767px)'));
    expect(phoneCss).toMatch(/\.rp-cut__head\[data-window\]\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(phoneCss).toMatch(
      /\.rp-cut__head\[data-window\] > div:first-child,\s*\.rp-cut__head\[data-window\] > \.rp-row\s*\{[^}]*flex:\s*1 1 100%/,
    );
    expect(phoneCss).toMatch(/\.rp-cut__head\[data-window\] \.rp-cut__window\s*\{[^}]*white-space:\s*nowrap/);
    // the rule is the phone's: the 1440 head keeps its two columns
    expect(css.slice(0, css.indexOf('@media (max-width: 767px)'))).not.toMatch(/\.rp-cut__head\[data-window\]/);
  });
});
