/**
 * Month close on the Verified lane (r112 invoices-r112-1, DD-r111-40).
 *
 * Pinned: the owner gets the close row and closes the named month; a manager
 * reads the months but never gets the row even when a month is closable
 * (the `canClose` gate); staff make no call; a 409 or 403 prints the gateway's
 * sentence; a house with no time zone says so; under reduced motion the hold is
 * press-then-press and nothing is animated; a month's note prints under it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext } from 'react';
import type { CostPeriods } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  role: 'owner' as string | null,
  periods: null as unknown,
  costPeriods: vi.fn(),
  closeMonth: vi.fn(),
  reopenMonth: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: api.role, user: null, isAuthenticated: true }),
  AuthContext: createContext(null),
}));

vi.mock('../../../services/api/documents', () => ({
  documentsApi: {
    costPeriods: (...a: unknown[]) => api.costPeriods(...a),
    closeMonth: (...a: unknown[]) => api.closeMonth(...a),
    reopenMonth: (...a: unknown[]) => api.reopenMonth(...a),
  },
}));

import { ReceiptsCloseMonth, monthWords } from './ReceiptsCloseMonth';

const open = (o: Partial<CostPeriods> = {}): CostPeriods => ({
  timeZoneMissing: false,
  timeZone: 'Europe/Istanbul',
  months: [
    { month: '2026-09', closed: true, closedAt: '2026-10-02T09:00:00Z', closedBy: 'u1', salesCost: '1200.40',
      adjustments: '0.00', corrections: 0, costOfGoods: '1200.40', salesUncosted: 0, note: null },
    { month: '2026-10', closed: false, closedAt: null, closedBy: null, salesCost: '980.05',
      adjustments: '1.10', corrections: 2, costOfGoods: '981.15', salesUncosted: 3, note: 'includes 2 corrections to closed months' },
  ],
  latestClosed: '2026-09',
  nextToClose: '2026-10',
  canClose: true,
  canReopen: true,
  ...o,
});

function setReduced(on: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: on && q.includes('reduce'),
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsCloseMonth />
    </QueryClientProvider>,
  );
}

const enter = (el: HTMLElement) => {
  fireEvent.keyDown(el, { key: 'Enter' });
  fireEvent.keyUp(el, { key: 'Enter' });
};

beforeEach(() => {
  api.role = 'owner';
  api.costPeriods.mockReset().mockImplementation(() => Promise.resolve(api.periods));
  api.closeMonth.mockReset().mockResolvedValue({ month: '2026-10', closed: true, salesCost: '980.05', salesUncosted: 3, goodsCounted: 4 });
  api.reopenMonth.mockReset().mockResolvedValue({ month: '2026-09', closed: false, correctionsFoldedBack: 0 });
  api.periods = open();
  setReduced(false);
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
});

const zero = (month: string) => ({
  month, closed: false, closedAt: null, closedBy: null, salesCost: '0.00',
  adjustments: '0.00', corrections: 0, costOfGoods: '0.00', salesUncosted: 0, note: null,
});
const emptyHouse = () =>
  open({
    months: [
      { month: '2026-06', closed: true, closedAt: '2026-07-02T09:00:00Z', closedBy: 'u1', salesCost: '10.00',
        adjustments: '0.00', corrections: 0, costOfGoods: '10.00', salesUncosted: 0, note: null },
      ...['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map(zero),
    ],
    canClose: false,
  });

describe('the empty months fold into one line (r113 invoices g8)', () => {
  it('a closed month stays listed; five zero open months fold into one 44 px line; Show reveals 5 rows', async () => {
    api.periods = emptyHouse();
    mount();
    const list = await screen.findByRole('list', { name: 'Cost of goods by month' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText(/June 2026 · closed/)).toBeTruthy();
    const fold = screen.getByRole('button', { name: /5 earlier months with no cost of goods · Show/ });
    expect(fold.style.minHeight).toBe('44px');
    fireEvent.click(fold);
    expect(list.querySelectorAll('li')).toHaveLength(6);
    expect(screen.queryByRole('button', { name: /earlier months/ })).toBeNull();
  });

  it('revealed rows fade opacity only, 30 ms apart, the first 6; reduced motion animates nothing', async () => {
    api.periods = emptyHouse();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /earlier months/ }));
    const rows = Array.from(screen.getByRole('list', { name: 'Cost of goods by month' }).querySelectorAll('li'));
    expect(rows[0].style.animation).toBe('');
    expect(rows[1].style.animation).toContain('rc-month-in 160ms cubic-bezier(0.16, 1, 0.3, 1) 0ms both');
    expect(rows[2].style.animation).toContain('30ms both');
    expect(document.body.innerHTML).not.toMatch(/translate/);
  });

  it('under reduced motion nothing animates, opacity included', async () => {
    setReduced(true);
    api.periods = emptyHouse();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /earlier months/ }));
    const rows = Array.from(screen.getByRole('list', { name: 'Cost of goods by month' }).querySelectorAll('li'));
    rows.forEach((r) => expect(r.style.animation).toBe(''));
  });

  it('an open month with cost, or a correction, is never folded', async () => {
    api.periods = open({ months: [zero('2026-07'), { ...zero('2026-08'), costOfGoods: '5.00' }, { ...zero('2026-09'), adjustments: '1.10', costOfGoods: '1.10' }, { ...zero('2026-10'), salesUncosted: 2 }] });
    mount();
    await screen.findByRole('list', { name: 'Cost of goods by month' });
    expect(screen.getByRole('button', { name: /1 earlier month with no cost of goods · Show/ })).toBeTruthy();
    expect(screen.getByText(/August 2026 · open/)).toBeTruthy();
    expect(screen.getByText(/September 2026 · open/)).toBeTruthy();
    expect(screen.getByText(/October 2026 · open/)).toBeTruthy();
  });
});

describe('month close on the Verified lane', () => {
  it('names the month in words', () => {
    expect(monthWords('2026-10')).toBe('October 2026');
    expect(monthWords('2027-01')).toBe('January 2027');
  });

  it('the owner gets a 44 px close row and the hold closes the named month', async () => {
    mount();
    const btn = await screen.findByRole('button', { name: /Close October 2026/ });
    expect(screen.getByTestId('close-month-row').style.minHeight).toBe('44px');
    enter(btn);
    enter(btn);
    await waitFor(() => expect(api.closeMonth).toHaveBeenCalledWith('2026-10'));
  });

  it('a manager reads the months but never gets the row, even when a month is closable', async () => {
    api.role = 'manager';
    api.periods = open({ canClose: false, canReopen: false });
    mount();
    expect(await screen.findByText(/September 2026 · closed · cost of goods/)).toBeTruthy();
    expect(screen.queryByTestId('close-month-row')).toBeNull();
    expect(screen.queryByRole('button', { name: /Close October 2026/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reopen/ })).toBeNull();
    expect(api.costPeriods).toHaveBeenCalled();
  });

  it('staff render nothing and make no call', async () => {
    api.role = 'staff';
    const { container } = mount();
    await act(async () => {});
    expect(container.textContent).toBe('');
    expect(api.costPeriods).not.toHaveBeenCalled();
  });

  it('a 409 prints the gateway sentence verbatim and the month is not called closed', async () => {
    api.closeMonth.mockRejectedValue(new Error('September 2026 must close before October 2026.'));
    mount();
    const btn = await screen.findByRole('button', { name: /Close October 2026/ });
    enter(btn);
    enter(btn);
    expect(await screen.findByText('September 2026 must close before October 2026.')).toBeTruthy();
    expect(screen.queryByText('October 2026 closed')).toBeNull();
  });

  it('a 403 on reopen prints the gateway sentence verbatim', async () => {
    api.reopenMonth.mockRejectedValue(new Error('Only the owner can reopen a month; ask the owner.'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen September 2026' }));
    expect(await screen.findByText('Only the owner can reopen a month; ask the owner.')).toBeTruthy();
    expect(api.reopenMonth).toHaveBeenCalledWith('2026-09');
  });

  it('a house with no time zone is told so, with no row', async () => {
    api.periods = {
      timeZoneMissing: true,
      message: 'This house has no time zone, so its months have no edges. Set the time zone in Settings before closing a month.',
      months: [], nextToClose: null, latestClosed: null, canClose: false, canReopen: false,
    };
    mount();
    expect(await screen.findByText(/This house has no time zone, so its months have no edges/)).toBeTruthy();
    expect(screen.queryByTestId('close-month-row')).toBeNull();
  });

  it('a month with a note prints it under its cost of goods, money exactly as sent', async () => {
    mount();
    expect(await screen.findByText('981.15')).toBeTruthy();
    expect(screen.getByText('includes 2 corrections to closed months')).toBeTruthy();
  });

  it('an open month with uncosted sales says so beside its figure: "so far", and how many sales have no cost', async () => {
    mount();
    const row = (await screen.findByText(/October 2026 · open · cost of goods/)).textContent ?? '';
    expect(row).toContain('cost of goods 981.15 so far · 3 sales have no cost');
    // A month with none says nothing of it.
    expect(screen.getByText(/September 2026 · closed · cost of goods/).textContent).toBe('September 2026 · closed · cost of goods 1200.40');
  });

  it('says it under the close row, before the hold, in the month about to freeze', async () => {
    mount();
    const note = await screen.findByTestId('close-month-uncosted');
    expect(note.textContent).toBe('Cost of goods for October 2026 counts 3 sales with no cost at 0. Closing freezes that.');
    const row = screen.getByTestId('close-month-row');
    expect(row.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says nothing when every sale has a cost, and one sale in the singular', async () => {
    api.periods = open({ months: open().months.map((m) => ({ ...m, salesUncosted: 0 })) });
    mount();
    await screen.findByText(/October 2026 · open · cost of goods/);
    expect(screen.queryByTestId('close-month-uncosted')).toBeNull();
    expect(screen.queryByText(/no cost/)).toBeNull();
  });

  it('the closed line carries the uncosted count from the close response', async () => {
    api.closeMonth.mockResolvedValue({ month: '2026-10', closed: true, salesCost: '980.05', salesUncosted: 1, goodsCounted: 4 });
    // The first read has October open; the read after the close has moved on to November.
    const after = open({ nextToClose: '2026-11', months: [open().months[0], { ...open().months[1], closed: true }] });
    api.costPeriods.mockImplementationOnce(() => Promise.resolve(open())).mockImplementation(() => Promise.resolve(after));
    mount();
    const btn = await screen.findByRole('button', { name: /Close October 2026/ });
    enter(btn);
    enter(btn);
    expect(await screen.findByText('October 2026 closed · 1 sale has no cost')).toBeTruthy();
  });

  it('under reduced motion the hold is press-then-press and nothing animates', async () => {
    setReduced(true);
    const animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: Promise.resolve() }));
    (Element.prototype as { animate?: unknown }).animate = animateSpy;
    mount();
    const btn = await screen.findByRole('button', { name: /Close October 2026/ });
    fireEvent.pointerDown(btn, { pointerId: 1 });
    expect(api.closeMonth).not.toHaveBeenCalled();
    expect(await screen.findByText(/Press again to close October 2026/)).toBeTruthy();
    fireEvent.pointerDown(btn, { pointerId: 1 });
    await waitFor(() => expect(api.closeMonth).toHaveBeenCalledWith('2026-10'));
    await act(async () => {});
    expect(animateSpy).not.toHaveBeenCalled();
    const block = screen.getByTestId('close-month');
    for (const el of [block, ...Array.from(block.querySelectorAll<HTMLElement>('*'))]) {
      expect(['', 'none']).toContain(el.style.transition);
      expect(['', 'none']).toContain(el.style.animation);
    }
  });
});
