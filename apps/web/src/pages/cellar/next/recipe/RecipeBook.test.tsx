/**
 * The spec book (r108 drinks-g7): one print of every drink's card, by section and then name, one card per page,
 * with no money for anyone (the owner included), drawn only on paper, without animation, and never a shorter
 * book when the read fails.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DrinkCard } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), auth: {} as Record<string, unknown> }));

vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get, put: vi.fn(), post: vi.fn() }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => h.auth }));

import RecipeBook, { bookOrder } from './RecipeBook';

const free = Object.fromEntries(['gluten', 'milk', 'sulphites'].map((a) => [a, 'free']));
const card = (id: string, name: string, section: string | null, extra: Partial<DrinkCard> = {}): DrinkCard => ({
  cocktailId: id, name, section, glass: 'Rocks', method: 'Stir with ice', garnish: 'Orange peel', yieldServes: 1, version: 4,
  versionDate: '2026-11-07T10:00:00Z',
  lines: [{ label: 'gin', qty: 50, unit: 'ml', name: 'Plymouth gin' }],
  allergens: { readable: true, status: { ...free, sulphites: 'contains' } as never, unstatedBy: [] },
  ...extra,
});

const cards: DrinkCard[] = [
  card('c3', 'Whisky sour', null),
  card('c2', 'Spritz', 'Aperitivo'),
  card('c4', 'Old fashioned', 'Digestivo'),
  card('c1', 'Negroni', 'Aperitivo'),
];

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RecipeBook />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/cards`) return { data: { drinks: cards } };
    throw new Error(`unexpected GET ${url}`);
  });
  h.auth = { activeRestaurantId: RID, activeRole: 'owner', user: { userId: 'u1', role: 'owner' }, availableRestaurants: [{ id: RID, name: 'Meyhouse', city: null, chain_id: null, chain_name: null }] };
  window.print = vi.fn();
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-print-book');
});

describe('the spec book', () => {
  it('orders sections by name with the unsectioned last, and the drinks of a section by name', () => {
    expect(bookOrder(cards).map((s) => [s.section, s.cards.map((c) => c.name)])).toEqual([
      ['Aperitivo', ['Negroni', 'Spritz']],
      ['Digestivo', ['Old fashioned']],
      ['Other drinks', ['Whisky sour']],
    ]);
  });

  it('puts the title block on the first drink\'s page (no cover sheet), then one card per drink in section order', async () => {
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const cover = await screen.findByTestId('book-title');
    expect(screen.queryByTestId('book-cover')).toBeNull();
    await waitFor(() => expect(cover).toHaveTextContent(/Meyhouse: spec book/));
    // A pound house reads the day first ("7 Nov 2026"), a dollar house month first; the cover carries the count.
    expect(cover).toHaveTextContent(/\d{1,2} [A-Z][a-z]{2} 20\d\d · 4 drinks/);
    const pages = screen.getAllByTestId('book-card');
    expect(pages[0]).toContainElement(cover);
    expect(screen.getAllByTestId('book-title')).toHaveLength(1);
    expect(pages.map((p) => within(p).getByRole('heading', { name: /Negroni|Spritz|Old fashioned|Whisky sour/, hidden: true }).textContent)).toEqual(['Negroni', 'Spritz', 'Old fashioned', 'Whisky sour']);
    expect(pages[0]).toHaveTextContent('Makes 1 serve · Rocks · version 4, 7 Nov 2026');
    expect(pages[0]).toHaveTextContent('50 ml Plymouth gin');
    expect(pages[0]).toHaveTextContent('Garnish: Orange peel');
    expect(pages[0]).toHaveTextContent('Contains sulphites');
  });

  it('carries no money text for an owner, and offers no box to add it', async () => {
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const book = await screen.findByTestId('recipe-book');
    expect(book.textContent).not.toMatch(/£|\$|₺|Cost|Price|Pour cost|Margin/);
    expect(screen.queryByLabelText('Include cost')).toBeNull();
  });

  it('prints once, only while the book is the thing being printed, and clears the flag after', async () => {
    mount();
    expect(document.documentElement).not.toHaveAttribute('data-print-book');
    fireEvent.click(screen.getByTestId('book-print-button'));
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    expect(document.documentElement).toHaveAttribute('data-print-book');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    await waitFor(() => expect(document.documentElement).not.toHaveAttribute('data-print-book'));
    expect(screen.queryByTestId('recipe-book')).toBeNull();
  });

  it('a failed read says so and prints nothing, never a shorter book', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === '/settings/currency') return { data: { readable: false } };
      throw new Error('boom');
    });
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    expect(await screen.findByTestId('book-said')).toHaveTextContent('The spec book could not be read just now. Nothing was printed.');
    expect(window.print).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-book')).toBeNull();
  });

  it('a house with no saved recipe says there is no book, and prints nothing', async () => {
    h.get.mockImplementation(async (url: string) => (url === '/settings/currency' ? { data: { readable: false } } : { data: { drinks: [] } }));
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    expect(await screen.findByTestId('book-said')).toHaveTextContent('No drink has a saved recipe yet');
    expect(window.print).not.toHaveBeenCalled();
  });

  it('an allergen read that failed on a card is said, never read as allergen-free', async () => {
    h.get.mockImplementation(async (url: string) =>
      url === '/settings/currency' ? { data: { readable: false } } : { data: { drinks: [card('c1', 'Negroni', 'Aperitivo', { allergens: { readable: false } })] } },
    );
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    expect(await screen.findByTestId('book-card')).toHaveTextContent('Allergens could not be read.');
  });

  // r109 drinks-2 (DD-r107-40): with item_allergens missing (#2119, schema gap #922) every drink's read fails.
  it('when every drink\'s allergen read failed, every page says so: none prints free, blank or "none"', async () => {
    const failed = cards.map((c) => ({ ...c, allergens: { readable: false } as const }));
    h.get.mockImplementation(async (url: string) => (url === '/settings/currency' ? { data: { readable: false } } : { data: { drinks: failed } }));
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const pages = await screen.findAllByTestId('book-card');
    expect(pages).toHaveLength(4);
    for (const page of pages) {
      const said = within(page).getAllByText(/allergen/i).map((p) => p.textContent);
      expect(said).toEqual(['Allergens could not be read.']);
      expect(page.textContent).not.toMatch(/free of|none recorded|Contains|May contain/i);
    }
  });

  it('a drink whose lines state nothing prints not known, never free of the 14', async () => {
    const notStated = Object.fromEntries(['gluten', 'milk', 'sulphites'].map((a) => [a, 'not_stated']));
    h.get.mockImplementation(async (url: string) =>
      url === '/settings/currency'
        ? { data: { readable: false } }
        : { data: { drinks: [card('c1', 'Negroni', 'Aperitivo', { allergens: { readable: true, status: notStated as never, unstatedBy: [] } })] } },
    );
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const page = await screen.findByTestId('book-card');
    expect(page).toHaveTextContent('Allergens not known: nothing is recorded.');
    expect(page.textContent).not.toMatch(/free of/i);
  });

  it('draws only on paper, one card per page, without animation or transition', () => {
    const css = readFileSync(join(__dirname, '../cellar-next.css'), 'utf8');
    expect(css).toMatch(/\.cl-print-book \{ display: none; \}/);
    const start = css.indexOf('.cl-print-book { display: none; }');
    const block = css.slice(start, css.indexOf('/* The recipe card (r104 drinks need 4)'));
    expect(block).toMatch(/html\[data-print-book\] body > \*:not\(\.cl-print-book\) \{ display: none !important; \}/);
    expect(block).toMatch(/\.cl-book-page \{[^}]*break-after: page/);
    expect(block).not.toMatch(/animation|transition/);
  });
});

describe('the spec book prints each drink photo (r110 drinks-g3)', () => {
  it('draws the photo eager (the book is drawn only for paper, where a lazy image is never fetched) and prints once it is decoded', async () => {
    let decoded: () => void = () => undefined;
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, writable: true, value: () => new Promise<void>((res) => (decoded = res)) });
    h.get.mockImplementation(async (url: string) =>
      url === `/recipes/${RID}/drinks/cards`
        ? { data: { drinks: [card('c1', 'Negroni', 'Aperitivo', { photoUrl: 'https://signed/a.webp' })] } }
        : { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } },
    );
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const frame = await waitFor(() => screen.getByTestId('book-photo'));
    const img = frame.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('eager');
    expect(img.getAttribute('src')).toBe('https://signed/a.webp');
    expect(window.print).not.toHaveBeenCalled();
    await act(async () => decoded());
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
  });
});

describe('the spec book prints in the bar measures (r110 drinks-g2)', () => {
  beforeEach(() => {
    try {
      window.localStorage.clear();
    } catch {
      /* none */
    }
  });

  const negroni = card('c9', 'Negroni', 'Aperitivo', {
    lines: [
      { label: 'gin', qty: 30, unit: 'ml', name: 'Gin' },
      { label: 'campari', qty: 20, unit: 'ml', name: 'Campari' },
      { label: 'bitters', qty: 2, unit: 'dash', name: 'Orange bitters' },
    ],
  });

  const printOne = async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/drinks/cards`) return { data: { drinks: [negroni] } };
      return { data: { restaurantId: RID, code: 'USD', country: 'US', readable: true, reason: null, statedAt: null } };
    });
    fireEvent.click(screen.getByTestId('book-print-button'));
    return waitFor(() => screen.getByTestId('book-card'));
  };

  it('opens on As written and prints the saved spec unchanged, with no foot', async () => {
    mount();
    expect(screen.getByTestId('book-measures-as_written').getAttribute('aria-pressed')).toBe('true');
    const page = await printOne();
    expect([...page.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['30 ml Gin', '20 ml Campari', '2 dashes Orange bitters']);
    expect(within(page).queryByTestId('book-measure-foot')).toBeNull();
  });

  it('honours US oz: rounded figures are marked, a dash stays, and the foot says so; the choice is kept per house', async () => {
    mount();
    fireEvent.click(screen.getByTestId('book-measures-oz'));
    expect(screen.getByTestId('book-measures-oz').getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem(`mudavym.measure.v1:${RID}`)).toBe('oz');
    const page = await printOne();
    expect([...page.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['1 oz Gin', '≈ ⅝ oz Campari', '2 dashes Orange bitters']);
    expect(within(page).getByTestId('book-measure-foot').textContent).toMatch(/^Converted from the saved spec .*≈ means rounded\.$/);
  });

  it('a multi-serve line is a batch: it is read at the true US ounce, not the jigger 30 ml', async () => {
    mount();
    fireEvent.click(screen.getByTestId('book-measures-oz'));
    const punch = card('p1', 'Punch', null, { yieldServes: 4, lines: [{ label: 'rum', qty: 180, unit: 'ml', name: 'Rum' }] });
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/drinks/cards`) return { data: { drinks: [punch] } };
      return { data: { restaurantId: RID, code: 'USD', country: 'US', readable: true, reason: null, statedAt: null } };
    });
    fireEvent.click(screen.getByTestId('book-print-button'));
    const page = await waitFor(() => screen.getByTestId('book-card'));
    expect([...page.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['≈ 6⅛ oz Rum']);
  });

  it('chips are 44 px on a phone or a coarse pointer', () => {
    const css = readFileSync(join(__dirname, '../cellar-next.css'), 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('@media (max-width: 719px), (pointer: coarse) { .cl-measure-chip { min-height: 44px;');
  });
});

// r109 drinks fixer: the same race as Plan prep, where a late book of the house left behind must not print under the house now open.
describe('the spec book across a house switch', () => {
  it('a late read for the house switched away from prints nothing and frees the button', async () => {
    const RID_B = '22222222-2222-4222-8222-222222222222';
    let lateA!: (v: unknown) => void;
    h.get.mockReset().mockImplementation((url: string) =>
      url === '/settings/currency' ? Promise.resolve({ data: { readable: false } }) : new Promise((r) => { lateA = r; }),
    );
    const view = mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    h.auth = { ...h.auth, activeRestaurantId: RID_B };
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RecipeBook />
      </QueryClientProvider>,
    );
    await act(async () => lateA({ data: { drinks: cards } }));
    expect(window.print).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-book')).toBeNull();
    expect(screen.getByTestId('book-print-button')).not.toBeDisabled();
  });
});

describe('the spec book prints a garnish share as its share (r112 drinks-g2)', () => {
  it('"1 of 12 from one" beside the good, never 0.083 each', async () => {
    const twisted = card('c8', 'Old fashioned', null, {
      lines: [
        { label: 'rye', qty: 60, unit: 'ml', name: 'Rye' },
        { label: 'Orange twist', qty: 1 / 12, unit: 'each', name: 'Orange', role: 'stocked' },
      ],
    });
    h.get.mockImplementation(async (url: string) => {
      if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
      if (url === `/recipes/${RID}/drinks/cards`) return { data: { drinks: [twisted] } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount();
    fireEvent.click(screen.getByTestId('book-print-button'));
    const page = await waitFor(() => screen.getByTestId('book-card'));
    expect([...page.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['60 ml Rye', '1 of 12 from one Orange']);
  });
});
