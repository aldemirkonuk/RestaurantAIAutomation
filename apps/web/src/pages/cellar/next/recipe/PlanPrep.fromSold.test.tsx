/**
 * r113 drinks-g3: Plan prep fills its empty boxes from what sold on the last 4 same weekdays, rounded up once; a typed
 * box is kept, an unread day or too few days withholds a drink in words, and Clear takes back only what was filled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { DrinkCard, ListDrinkSold, ListSold } from '../../../../services/api/recipes';
import { DAYS_NOT_READ, NOT_READ, filledSaid, sameDays, suggestServes } from './prepFromSold';
import { planKey } from './prepPlan';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: RID, activeRole: 'staff', user: { userId: 'u', role: 'staff' } }),
}));
import PlanPrep from './PlanPrep';

// D is Saturday 2026-12-05, the house's today; its last four Saturdays are 11-28, 11-21, 11-14, 11-07.
const D = '2026-12-05';
const drink = (o: Partial<ListDrinkSold>): ListDrinkSold => ({ sold: 0, given: 0, unreadLines: 0, added: null, recent: [], ...o });
const read: Extract<ListSold, { readable: true }> = {
  readable: true,
  zone: 'UTC',
  from: '2026-11-06',
  to: D,
  totals: { sold: 0, given: 0, unreadLines: 0 },
  openDays: ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'],
  source: '',
  drinks: {
    // 11 (10 sold + 1 given), 12, 11, 9: 43 / 4 = 10.75, up to 11. A Friday's 50 is not a Saturday.
    n: drink({ recent: [['2026-11-07', 9, 0, 0], ['2026-11-14', 11, 0, 0], ['2026-11-21', 12, 0, 0], ['2026-11-27', 50, 0, 0], ['2026-11-28', 10, 1, 0]] }),
    // Added 11-18: only 11-21 and 11-28 are its days; the 30 on 11-14 is not its mean. (5 + 6) / 2 = 5.5, up to 6.
    s: drink({ added: '2026-11-18', recent: [['2026-11-14', 30, 0, 0], ['2026-11-21', 5, 0, 0], ['2026-11-28', 6, 0, 0]] }),
    // Added 10 days before D: one Saturday only.
    y: drink({ added: '2026-11-25', recent: [['2026-11-28', 8, 0, 0]] }),
    // A till line on 11-21 could not be read.
    u: drink({ recent: [['2026-11-21', 4, 0, 1], ['2026-11-28', 4, 0, 0]] }),
    // Never poured on a Saturday: 0, which is honest.
    z: drink({}),
    // Typed by hand before the fill.
    t: drink({ recent: [['2026-11-28', 40, 0, 0]] }),
  },
};

describe('the suggestion', () => {
  it('takes the last four complete same weekdays, never today', () => {
    expect(sameDays(D, D)).toEqual(['2026-11-28', '2026-11-21', '2026-11-14', '2026-11-07']);
    // Planning next Saturday from a Monday: the Saturday just gone is the newest.
    expect(sameDays('2026-12-12', '2026-12-07')).toEqual(['2026-12-05', '2026-11-28', '2026-11-21', '2026-11-14']);
  });

  it('is the mean of sold and given, rounded up once; withheld in words when it cannot be stood behind', () => {
    const got = suggestServes(['n', 's', 'y', 'u', 'z', 'gone'], read, D);
    expect(got.get('n')).toEqual({ serves: 11, days: 4 });
    expect(got.get('s')).toEqual({ serves: 6, days: 2 });
    expect(got.get('y')).toEqual({ why: 'not suggested: fewer than 2 Saturdays since it was added' });
    expect(got.get('u')).toEqual({ why: NOT_READ });
    expect(got.get('z')).toEqual({ serves: 0, days: 4 });
    expect(got.get('gone')).toEqual({ why: 'not suggested: its sales were not read' });
  });

  it('leaves a day the till never synced out of the mean instead of reading it as 0', () => {
    // The Saturday sold 10 on 11-28 and 11-21; 11-14 and 11-07 were never synced (no check, so no cell).
    const gap = { ...read, drinks: { g: drink({ recent: [['2026-11-28', 10, 0, 0], ['2026-11-21', 10, 0, 0]] }) }, openDays: ['2026-11-21', '2026-11-28'] };
    expect(suggestServes(['g'], gap, D).get('g')).toEqual({ serves: 10, days: 2 });
    // The same cells with every Saturday open DID sell 0 on the others: (10 + 10 + 0 + 0) / 4 = 5.
    const real = { ...gap, openDays: ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'] };
    expect(suggestServes(['g'], real, D).get('g')).toEqual({ serves: 5, days: 4 });
  });

  it('with fewer than 2 open days, or the open days unread, it withholds in words', () => {
    const one = { ...read, drinks: { g: drink({ recent: [['2026-11-28', 10, 0, 0]] }) }, openDays: ['2026-11-28'] };
    expect(suggestServes(['g'], one, D).get('g')).toEqual({ why: 'not suggested: fewer than 2 Saturdays with till sales' });
    const unread = { ...read, openDays: null };
    expect(suggestServes(['n'], unread, D).get('n')).toEqual({ why: DAYS_NOT_READ });
  });

  it('is capped at 999', () => {
    const big = { ...read, drinks: { b: drink({ recent: [['2026-11-28', 5000, 0, 0], ['2026-11-21', 5000, 0, 0]] }) } };
    expect(suggestServes(['b'], big, D).get('b')).toEqual({ serves: 999, days: 4 });
  });

  it('says what it did once', () => {
    expect(filledSaid(7, D)).toBe('Filled 7 drinks from the last 4 Saturdays, counting those with till sales: the average, rounded up.');
  });
});

const card = (cocktailId: string, name: string): DrinkCard =>
  ({ cocktailId, name, section: null, glass: null, method: null, garnish: null, yieldServes: 1, version: 1, versionDate: null, lines: [], allergens: { readable: false } }) as unknown as DrinkCard;
const cards = { drinks: [card('n', 'Negroni'), card('s', 'Spritz'), card('u', 'Unread'), card('t', 'Typed')], components: [] };

let qc = new QueryClient();
const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T15:00:00Z'));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  window.localStorage.clear();
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === `/recipes/${RID}/cocktails/sold`) return { data: read };
    if (url === '/settings/time-zone') return { data: { restaurantId: RID, zone: 'UTC', readable: true } };
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    return { data: cards };
  });
});
afterEach(() => vi.useRealTimers());

const open = async () => {
  render(<PlanPrep />, { wrapper: wrap });
  fireEvent.click(screen.getByTestId('prep-open'));
  await screen.findByLabelText('Negroni');
  await waitFor(() => expect(screen.getByTestId('prep-fill')).not.toBeDisabled());
};

describe('Fill from what sold', () => {
  it('fills only the empty boxes, keeps a typed one, and says why a drink was left', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Typed'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('prep-fill'));
    expect(screen.getByLabelText('Negroni')).toHaveValue('11');
    expect(screen.getByLabelText('Spritz')).toHaveValue('6');
    expect(screen.getByLabelText('Typed')).toHaveValue('3');
    expect(screen.getByLabelText('Unread')).toHaveValue('');
    expect(screen.getByTestId('prep-why-u')).toHaveTextContent(NOT_READ);
    expect(screen.getByTestId('prep-fill-said')).toHaveTextContent('Filled 2 drinks from the last 4 Saturdays, counting those with till sales: the average, rounded up.');
    // The plan is kept under the house and its day, as typed serves are.
    expect(JSON.parse(window.localStorage.getItem(planKey(RID, D)) ?? '{}')).toEqual({ n: '11', s: '6', t: '3' });
  });

  it('Clear takes back the filled boxes and nothing typed', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Typed'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('prep-fill'));
    fireEvent.change(screen.getByLabelText('Spritz'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('prep-clear-filled'));
    expect(screen.getByLabelText('Negroni')).toHaveValue('');
    expect(screen.getByLabelText('Spritz')).toHaveValue('9');
    expect(screen.getByLabelText('Typed')).toHaveValue('3');
    expect(screen.getByTestId('prep-fill')).toBeInTheDocument();
  });

  it('holds its button from the first paint and says an unread sales read in words', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) return { data: { readable: false, reason: 'This house has no time zone set.' } };
      if (url.startsWith('/settings/')) return { data: { readable: false } };
      return { data: cards };
    });
    render(<PlanPrep />, { wrapper: wrap });
    fireEvent.click(screen.getByTestId('prep-open'));
    await screen.findByLabelText('Negroni');
    expect(screen.getByTestId('prep-fill')).toBeDisabled();
    await waitFor(() => expect(screen.getByTestId('prep-fill-said')).toHaveTextContent('What sold could not be read: This house has no time zone set.'));
    expect(screen.getByTestId('prep-fill')).toBeDisabled();
  });
});
