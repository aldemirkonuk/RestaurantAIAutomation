/**
 * r115 drinks-r115-5: the drinks sheets and ADR 0112 (MOTIONS.md). Under
 * reduced motion, opening and closing Poured against counted and Plan prep
 * schedule no animation at all (opacity fades included) and close at once,
 * with no timer between the Close and the sheet going. With motion allowed
 * they open on their motion but leave with no exit animation: the only overlay
 * exit is the dirty-sheet tear, and neither sheet holds a draft.
 *
 * The shared Sheet's own fix is #3146 + #3189 (reports-r114-g5, its spec is
 * Sheet.exit.test.tsx); this pins that the drinks sheets get it, through the
 * real Sheet, not a mock. jsdom has no Web Animations, so `animate` is a spy
 * on every element and the test reads what was scheduled.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { resetLabelWarnings, resetSheetWidth } from '../../../../components/mudavym/overlayState';
import { resetMudavymShell } from '../../../../lib/mudavym/shellGround';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: RID, activeRole: 'manager', user: { userId: 'u', role: 'manager' } }),
}));

import PouredVsCounted from './PouredVsCounted';
import PlanPrep from './PlanPrep';

let reduced = true;
const animate = vi.fn((..._a: unknown[]) => ({ cancel: vi.fn(), finished: Promise.resolve() }));

beforeEach(() => {
  reduced = true;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetMudavymShell();
  resetLabelWarnings();
  resetSheetWidth();
  animate.mockClear();
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  window.matchMedia = ((q: string) => ({
    matches: reduced && q.includes('reduce'), media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as never;
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === '/settings/time-zone') return { data: { restaurantId: RID, zone: 'UTC', readable: true } };
    if (url.endsWith('/drinks/poured-vs-counted')) return { data: { goods: [] } };
    return { data: { drinks: [], components: [] } };
  });
});
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  vi.useRealTimers();
});

const mount = (node: JSX.Element) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <div className="mudavym">{node}</div>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const SHEETS = [
  { name: 'Poured against counted', node: () => <PouredVsCounted manages />, opener: 'poured-open', ready: 'poured-none' },
  { name: 'Plan prep', node: () => <PlanPrep />, opener: 'prep-open', ready: null },
] as const;

describe.each(SHEETS)('$name under reduced motion', ({ node, opener, ready }) => {
  it('opens with no animation and says so on the panel', async () => {
    mount(node());
    fireEvent.click(screen.getByTestId(opener));
    if (ready) await screen.findByTestId(ready);
    const dialog = await screen.findByRole('dialog');
    expect(animate).not.toHaveBeenCalled();
    expect(dialog.closest('[data-motion]')?.getAttribute('data-motion') ?? dialog.getAttribute('data-motion')).toBe('none');
  });

  it('closes at once, with no exit animation and no timer', async () => {
    mount(node());
    fireEvent.click(screen.getByTestId(opener));
    if (ready) await screen.findByTestId(ready);
    await screen.findByRole('dialog');
    animate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // Gone in the same act: nothing was scheduled to run first.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(500));
    expect(animate).not.toHaveBeenCalled();
  });
});

describe.each(SHEETS)('$name with motion allowed', ({ node, opener, ready }) => {
  it('opens on its motion (so the reduced pin is not vacuous) and closes at once, only its picture leaving', async () => {
    reduced = false;
    mount(node());
    fireEvent.click(screen.getByTestId(opener));
    if (ready) await screen.findByTestId(ready);
    const dialog = await screen.findByRole('dialog');
    expect(animate).toHaveBeenCalled();
    expect(dialog.closest('[data-motion]')?.getAttribute('data-motion') ?? dialog.getAttribute('data-motion')).not.toBe('none');
    animate.mockClear();
    // The close is never waited for. What may still move is an inert picture of the sheet, for 160 ms (MOTIONS.md).
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.mdv-ovl:not([data-leaving="true"])')).toBeNull();
    for (const el of animate.mock.instances as unknown as Element[]) {
      expect(el.closest('[data-leaving="true"]')?.hasAttribute('inert')).toBe(true);
    }
  });
});
