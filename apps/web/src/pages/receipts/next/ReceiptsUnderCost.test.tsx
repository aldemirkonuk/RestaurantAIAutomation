/** r115 invoices-r115-6: the till buttons that rang under their cost, one row under the coverage strip. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UnderCostResponse } from '../../../services/api/posHub';

const api = vi.hoisted(() => ({ underCost: vi.fn(), rid: 'rest-A' as string | null }));
vi.mock('../../../services/api/posHub', () => ({ getUnderCost: api.underCost }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: api.rid, activeRole: 'manager', user: null }),
}));
import {
  ReceiptsUnderCost,
  underCostApart,
  underCostButtonLine,
  underCostSentence,
} from './ReceiptsUnderCost';

/** The server's own figures. Its order is NOT the client's to change: Anfora (smaller) is sent first on purpose. */
const res = (over: Partial<UnderCostResponse> = {}): UnderCostResponse => ({
  days: 7, from: '2026-12-05', to: '2026-12-11', currency: 'USD',
  buttons: [
    { button: 'Anfora Rosso glass', lines: 1, underCents: 130, worst: { checkId: 'T-9', underCents: 130 } },
    { button: 'House Red 175ml', lines: 3, underCents: 620, worst: { checkId: '1042', underCents: 290 } },
  ],
  // Deliberately NOT the sum of the buttons (750 / 4): the row must print the server's totals, not add its own.
  linesUnder: 5, underCents: 1840,
  given: { lines: 0, costCents: 0 },
  apart: { taxWithheld: 0, costNotKept: 0, priceNotKept: 0, voided: 0, notOnACheck: 0, discountNotStated: 0 },
  checks: 12,
  ...over,
});
const httpError = (status: number, message: string) => Object.assign(new Error(message), { response: { status, data: { message } } });
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReceiptsUnderCost />
    </QueryClientProvider>,
  );
const reducedMotion = (reduce: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: reduce && q.includes('reduce'),
    media: q,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

afterEach(() => {
  api.underCost.mockReset();
  api.rid = 'rest-A';
  vi.restoreAllMocks();
});

describe('ReceiptsUnderCost (r115-6)', () => {
  it('says the server totals verbatim, never the client sum of the buttons', () => {
    expect(underCostSentence(res())).toBe('Last 7 days 2 till buttons rang under their cost: $18.40 under, on 5 lines.');
    expect(underCostSentence(res({ buttons: res().buttons.slice(0, 1), linesUnder: 1, underCents: 130 }))).toBe(
      'Last 7 days 1 till button rang under its cost: $1.30 under, on 1 line.',
    );
    expect(underCostSentence(res({ buttons: [], linesUnder: 0, underCents: 0 }))).toBe('Last 7 days no till button rang under its cost.');
    expect(underCostSentence(res({ buttons: [], linesUnder: 0, underCents: 0, checks: 0 }))).toBe(
      'Last 7 days no drink line was rung on a check this page could read.',
    );
  });

  it('says each count set apart on its own, in words; comps are given, apart', () => {
    expect(underCostApart(res())).toBeNull();
    expect(
      underCostApart(
        res({
          apart: { taxWithheld: 2, costNotKept: 1, priceNotKept: 0, voided: 3, notOnACheck: 1, discountNotStated: 4 },
          given: { lines: 2, costCents: 905 },
        }),
      ),
    ).toBe(
      'Not in the list: 4 lines rang at or above cost on a check whose discount is not stated, so may be under; 2 lines whose tax inside the price is not known; 1 line that kept no cost; 3 voided lines; 1 line not on a check this page could read. 2 comped lines gave away $9.05 at cost, apart.',
    );
    expect(underCostApart(res({ given: { lines: 1, costCents: 410 } }))).toBe('1 comped line gave away $4.10 at cost, apart.');
    // A gateway without #3231 sends no discountNotStated: nothing is said, nothing breaks.
    const { discountNotStated: _drop, ...older } = res().apart;
    expect(underCostApart(res({ apart: older }))).toBeNull();
  });

  it('a button line prints its figures and its worst check as the server sent them', () => {
    expect(underCostButtonLine(res().buttons[1], 'USD')).toBe('House Red 175ml · 3 lines · $6.20 under · worst on check 1042, $2.90');
  });

  it('opens the buttons in the server order, one row each, and asks again for 30 days', async () => {
    reducedMotion(false);
    api.underCost.mockResolvedValue(res());
    show();
    expect(await screen.findByText('$18.40')).toBeTruthy(); // the server's total on the closed row
    expect(api.underCost).toHaveBeenCalledWith(7, 'rest-A');
    expect(screen.queryByRole('list')).toBeNull(); // nothing below unasked
    fireEvent.click(screen.getByRole('button', { name: /^Sold under cost/ }));
    expect(screen.getByText('Last 7 days 2 till buttons rang under their cost: $18.40 under, on 5 lines.')).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Anfora Rosso glass1 line · worst on check T-9, $1.30$1.30',
      'House Red 175ml3 lines · worst on check 1042, $2.90$6.20',
    ]);
    api.underCost.mockResolvedValue(res({ days: 30 }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    await waitFor(() => expect(api.underCost).toHaveBeenCalledWith(30, 'rest-A'));
  });

  it('the closed row never says a flat None while lines could not be checked', async () => {
    const none = { buttons: [], linesUnder: 0, underCents: 0 };
    api.underCost.mockResolvedValue(res(none));
    const { unmount } = show();
    expect(await screen.findByText('None')).toBeTruthy();
    unmount();
    api.underCost.mockResolvedValue(res({ ...none, apart: { ...res().apart, costNotKept: 2 } }));
    show();
    expect(await screen.findByText('None found')).toBeTruthy();
    expect(screen.getByText('Last 7 days · some lines could not be checked')).toBeTruthy();
  });

  it('a 403 renders nothing at all, not even the controls', async () => {
    api.underCost.mockRejectedValue(httpError(403, 'What the till took against what it cost is the house money.'));
    const { container } = show();
    await waitFor(() => expect(api.underCost).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('a 422 (no time zone) says why in the server words, with no day choice that cannot help', async () => {
    const why = "This house's time zone isn't set, so its days have no edges and no till line can be filed on one.";
    api.underCost.mockRejectedValue(httpError(422, why));
    show();
    expect(await screen.findByText('Could not be read')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Sold under cost/ }));
    expect(await screen.findByText(why)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Last 30 days' })).toBeNull();
  });

  it('with no house there is no request and nothing on the page', () => {
    api.rid = null;
    const { container } = show();
    expect(container.innerHTML).toBe('');
    expect(api.underCost).not.toHaveBeenCalled();
  });

  it('the figures snap in and the row closes at once: nothing in it is animated from script', async () => {
    reducedMotion(false);
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true });
    api.underCost.mockResolvedValue(res());
    show();
    await screen.findByText('$18.40');
    fireEvent.click(screen.getByRole('button', { name: /^Sold under cost/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /^Sold under cost/ }));
    expect(screen.queryByRole('list')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });
});
