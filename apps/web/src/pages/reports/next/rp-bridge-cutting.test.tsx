/**
 * "What moved it" (reports-r114-g2) on a cutting: offered only while the till
 * compares, drawn as a bridge whose loss grows downward, refused in the till's
 * own sentence. jsdom runs no animation, so the markup the stylesheet hangs
 * the motion on and the stylesheet's own rule are what is pinned.
 * [REVERT-FAILS] marks the cases a named mutant fails.
 */
import { cloneElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Cutting from './Cutting';
import { BridgePlot, bridgeFigure } from './rp-plot';
import { ANALYSIS_IDS } from './rp-sheet';
import type { ArrangeApi } from './rp-arrange';
import { bridgeOf, unevenWords } from './rp-bridge';
import { daysBetween, splitTill, till } from './rp-registers-trade';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 640, height: 320 } as never),
  };
});

afterEach(() => vi.unstubAllGlobals());

const P_FROM = '2026-08-03';
const P_TO = '2026-09-01';
const W_FROM = '2026-09-02';
const W_TO = '2026-10-01';
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** Mondays fell from 100 to 40; Fridays rose to 180; every other day held at 100. */
function payload(over: Record<string, unknown> = {}) {
  const prior = daysBetween(P_FROM, P_TO).map((date) => ({ date, revenue: 100, checks: 1, pricedChecks: 1 }));
  const mine = daysBetween(W_FROM, W_TO).map((date) => ({
    date,
    revenue: weekday(date) === 1 ? 40 : weekday(date) === 5 ? 180 : 100,
    checks: 1,
    pricedChecks: 1,
  }));
  const dailySeries = [...prior, ...mine];
  return {
    posConnected: true,
    revenue: dailySeries.reduce((a, d) => a + d.revenue, 0),
    checkCount: dailySeries.length,
    pricedCheckCount: dailySeries.length,
    from: P_FROM,
    to: W_TO,
    days: 60,
    timezone: 'America/Los_Angeles',
    zoneUnset: false,
    firstCheckDay: '2026-01-01',
    dailySeries,
    ...over,
  };
}

const noop = vi.fn();
const arrange: ArrangeApi = {
  ...{ picked: null, origin: null, message: '', cols: 12, keyDown: () => noop },
  ...{ pickUp: noop, place: noop, cancel: noop, nudge: noop, resize: noop },
};
const sheet = (data: unknown, compare: boolean) => (
  <MemoryRouter>
    <Cutting
      id="till"
      graph="bridge"
      register={{ data, loading: false, failure: null, refetch: vi.fn() }}
      ctx={{ days: 30, compare }}
      arranging={false}
      swapOptions={ANALYSIS_IDS.map((id) => ({ id, taken: false }))}
      arrange={arrange}
      onGraph={vi.fn()}
      onSwap={vi.fn()}
      onRemove={vi.fn()}
      onDays={vi.fn()}
    />
  </MemoryRouter>
);

describe('What moved it on the till', () => {
  it('[REVERT-FAILS] with compare on, a stored bridge draws one: ends, then each weekday by its sign', async () => {
    const { container } = render(sheet(till.select(payload()), true));
    await waitFor(() => expect(container.querySelector('.rp-bridge__step--down')).not.toBeNull());
    expect(container.querySelectorAll('.rp-bridge__end')).toHaveLength(2);
    expect(container.querySelectorAll('.rp-bridge__step--down')).toHaveLength(1);
    // Fridays rose, and Wednesdays rose too: Sep 2..30 holds 5 of them against Aug 3..31's 4 (the tip says so).
    expect(container.querySelectorAll('.rp-bridge__step--up')).toHaveLength(2);
    expect(container.textContent).toMatch(/Fridays \+/);
    expect(container.textContent).toMatch(/Mondays −/);
  });

  it('[REVERT-FAILS] with compare off it is not offered: the stored bridge falls back to the first drawing', async () => {
    const { container } = render(sheet(till.select(payload()), false));
    await waitFor(() => expect(container.querySelector('.rp-plot')).not.toBeNull());
    expect(container.querySelector('[class*="rp-bridge"]')).toBeNull();
    expect(container.textContent).not.toMatch(/What moved/);
  });

  it('[REVERT-FAILS] uneven coverage refuses it in the till’s own sentence', () => {
    const p = payload();
    const raw = {
      ...p,
      dailySeries: p.dailySeries.map((d) => (d.date === '2026-09-10' ? { ...d, pricedChecks: 0, checks: 1 } : d)),
    };
    const v = till.view(till.select(raw), { days: 30, compare: true, currency: 'USD' });
    expect(v.bridge).toEqual({ refused: unevenWords(1, 0) });
    const { container } = render(sheet(till.select(raw), true));
    expect(container.querySelector('[class*="rp-bridge"]')).toBeNull();
    expect(container.textContent).toContain('The change against the prior window is not stated');
  });
});

describe('the bridge grows the way the money moved', () => {
  const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const md = readFileSync(resolve(__dirname, 'MOTIONS.md'), 'utf8');
  const all = payload().dailySeries;
  const b = bridgeOf(
    {
      from: W_FROM,
      to: W_TO,
      dailySeries: all.filter((d) => d.date >= W_FROM),
      prior: { from: P_FROM, to: P_TO, dailySeries: all.filter((d) => d.date <= P_TO), unpriced: 0 },
    },
    0,
    (v) => `USD ${v}`,
  );

  it('[REVERT-FAILS] a loss grows down from its start level: its own origin at the top', () => {
    expect(css).toMatch(/\.recharts-bar-rectangle > path\.rp-bridge__step--down\s*\{\s*transform-origin:\s*50% 0%;/);
    expect(css).not.toMatch(/rp-bridge__step--up\s*\{[^}]*transform-origin:\s*50% 0%/);
    expect(md).toMatch(/rp-bridge__step--down/);
  });

  it('every visible bar is a staggered rp-grow bar, and none moves under reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }));
    if (!('bridge' in b)) throw new Error('refused');
    const { container } = render(<BridgePlot bridge={b.bridge} />);
    const plot = container.querySelector('.rp-plot') as HTMLElement;
    expect(plot.dataset.draw).toBe('still');
    const shapes = container.querySelectorAll('path[class*="rp-bridge"]');
    // A weekday that did not move has no height and draws no shape: the two ends, Mon, Wed and Fri.
    expect(shapes).toHaveLength(5);
    expect([...shapes].map((s) => (s as HTMLElement).style.getPropertyValue('--rp-i'))).toEqual(['0', '1', '3', '5', '8']);
    expect([...shapes].map((s) => s.getAttribute('class')?.match(/rp-bridge__[a-z-]+/)?.[0])).toEqual([
      'rp-bridge__end',
      'rp-bridge__step--down',
      'rp-bridge__step--up',
      'rp-bridge__step--up',
      'rp-bridge__end',
    ]);
  });
});

describe('every bar of "What moved it" says its figure (r115 reports-8)', () => {
  const all = payload().dailySeries;
  const b = bridgeOf(
    {
      from: W_FROM,
      to: W_TO,
      dailySeries: all.filter((d) => d.date >= W_FROM),
      prior: { from: P_FROM, to: P_TO, dailySeries: all.filter((d) => d.date <= P_TO), unpriced: 0 },
    },
    0,
    (v) => `USD ${v}`,
  );

  it('[REVERT-FAILS] writes each end takings and each step signed change over its bar, in the till money', () => {
    if (!('bridge' in b)) throw new Error('refused');
    const { container } = render(<BridgePlot bridge={b.bridge} />);
    const said = Array.from(container.querySelectorAll('.rp-bar-value text, text.rp-bar-value')).map((t) => t.textContent);
    expect(said).toEqual(b.bridge.bars.map((bar) => bridgeFigure(bar, b.bridge.format)));
    expect(said.filter((t) => t?.startsWith('+')).length).toBeGreaterThan(0);
    expect(said.filter((t) => t?.startsWith('−')).length).toBeGreaterThan(0);
  });

  it('the label is the tip figure: an end unsigned, a rise plus, a fall minus', () => {
    const f = (v: number) => `$${v}`;
    const bar = { key: 'k', label: 'l', full: 'f', base: 0, size: 1 } as const;
    expect(bridgeFigure({ ...bar, kind: 'end', value: 900 }, f)).toBe('$900');
    expect(bridgeFigure({ ...bar, kind: 'up', value: 7 }, f)).toBe('+$7');
    expect(bridgeFigure({ ...bar, kind: 'down', value: -7 }, f)).toBe('−$7');
    expect(bridgeFigure({ ...bar, kind: 'flat', value: 0 }, f)).toBe('$0');
  });
});

const ok = (a: ReturnType<typeof bridgeOf>) => {
  if (!('bridge' in a)) throw new Error(`refused: ${a.refused}`);
  return a.bridge;
};

describe('the till hands the bridge the numerator of "Against the prior window"', () => {
  it('[REVERT-FAILS] (now - before) / before is the figure the till prints', () => {
    const prior = daysBetween(P_FROM, P_TO).map((date, i) => ({ date, revenue: 100 + (i % 5), checks: 1 }));
    const mine = daysBetween(W_FROM, W_TO).map((date, i) => ({ date, revenue: 120 + (i % 3), checks: 1 }));
    const dailySeries = [...prior, ...mine];
    const raw = {
      posConnected: true,
      revenue: dailySeries.reduce((a, d) => a + d.revenue, 0),
      checkCount: dailySeries.length,
      from: P_FROM,
      to: W_TO,
      days: 60,
      timezone: 'America/Los_Angeles',
      zoneUnset: false,
      firstCheckDay: '2026-01-01',
      dailySeries,
    };
    const v = till.view(till.select(raw), { days: 30, compare: true, currency: 'USD' });
    const ans = v.bridge!;
    const b = ok(ans);
    const pct = ((b.now - b.before) / b.before) * 100;
    const fig = v.figures.find((f) => f.label === 'Against the prior window')!.value;
    expect(fig).toBe(`${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`);
    expect(splitTill(till.select(raw) as never, 30).prior).not.toBeNull();
    // Off, nothing is compared, and the bridge is not offered.
    expect(till.view(till.select(raw), { days: 30, compare: false, currency: 'USD' }).bridge).toBeUndefined();
  });
});
