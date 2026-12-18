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
import { NOT_READ, NO_BUTTON, filledSaid, sameDays, suggestServes } from './prepFromSold';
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
const drink = (o: Partial<ListDrinkSold>): ListDrinkSold => ({ sold: 0, given: 0, unreadLines: 0, added: null, recent: [], buttons: 1, ...o });
const read: Extract<ListSold, { readable: true }> = {
  readable: true,
  zone: 'UTC',
  from: '2026-11-06',
  to: D,
  totals: { sold: 0, given: 0, unreadLines: 0 },
  retiredSold: 0,
  buttons: 6,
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

  it('is capped at 999', () => {
    const big = { ...read, drinks: { b: drink({ recent: [['2026-11-28', 5000, 0, 0], ['2026-11-21', 5000, 0, 0]] }) } };
    expect(suggestServes(['b'], big, D).get('b')).toEqual({ serves: 999, days: 4 });
  });

  it('says what it did once', () => {
    expect(filledSaid(7, D)).toBe('Filled 7 drinks from the last 4 Saturdays: the average, a day with no checks counting as 0, rounded up.');
  });

  it('counts only the drinks that had sales to fill, and names the ones that had none (r114 drinks-7)', () => {
    expect(filledSaid(1, D, 1)).toBe('Filled 1 drink from the last 4 Saturdays: the average, a day with no checks counting as 0, rounded up. 1 had no sales to go on and shows 0.');
    expect(filledSaid(6, D, 2)).toMatch(/ 2 had no sales to go on and show 0\.$/);
    expect(filledSaid(0, D, 3)).toMatch(/^Filled 0 drinks /);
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
    expect(screen.getByTestId('prep-fill-said')).toHaveTextContent('Filled 2 drinks from the last 4 Saturdays: the average, a day with no checks counting as 0, rounded up.');
    // The plan is kept under the house and its day, as typed serves are.
    expect(JSON.parse(window.localStorage.getItem(planKey(RID, D)) ?? '{}')).toEqual({ n: '11', s: '6', t: '3' });
  });

  it('a drink that poured nothing is typed 0 but is not counted as filled', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) return { data: read };
      if (url === '/settings/time-zone') return { data: { restaurantId: RID, zone: 'UTC', readable: true } };
      if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
      return { data: { drinks: [card('n', 'Negroni'), card('z', 'Zero')], components: [] } };
    });
    await open();
    fireEvent.click(screen.getByTestId('prep-fill'));
    expect(screen.getByLabelText('Negroni')).toHaveValue('11');
    expect(screen.getByLabelText('Zero')).toHaveValue('0');
    expect(screen.getByTestId('prep-fill-said')).toHaveTextContent(
      'Filled 1 drink from the last 4 Saturdays: the average, a day with no checks counting as 0, rounded up. 1 had no sales to go on and shows 0.',
    );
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

/* r114 drinks g5 part C: a drink no till button names is never filled with 0. */
describe('no till button names the drink (r114 drinks g5)', () => {
  const nb: Extract<ListSold, { readable: true }> = {
    ...read,
    buttons: 1,
    drinks: {
      // No button and nothing on its Saturdays: the till could not count it.
      nb: drink({ buttons: 0 }),
      // No button now, but its Saturdays still hold sales from a button removed since: (3 + 5) / 4 = 2.
      was: drink({ buttons: 0, recent: [['2026-11-21', 3, 0, 0], ['2026-11-28', 5, 0, 0]] }),
      // A button and nothing sold: 0 is honest.
      z: drink({}),
    },
  };
  it('says no till button names it, never a 0 fill; a drink whose days hold sales keeps its suggestion', () => {
    const got = suggestServes(['nb', 'was', 'z'], nb, D);
    expect(got.get('nb')).toEqual({ why: NO_BUTTON });
    expect(got.get('was')).toEqual({ serves: 2, days: 4 });
    expect(got.get('z')).toEqual({ serves: 0, days: 4 });
  });
});
