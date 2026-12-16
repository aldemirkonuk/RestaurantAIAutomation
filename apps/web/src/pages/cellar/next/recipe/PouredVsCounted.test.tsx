import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PouredGood, PouredVsCounted as Answer } from '../../../../services/api/recipes';
import PouredVsCounted, { GLASS_LIMIT, POURED_SIGN, POURED_UNREAD, byTheGlassNote, inUnit, withheldSentence } from './PouredVsCounted';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'manager', user: { role: 'manager' } }) }));
vi.mock('../useHouseMoney', () => ({ useHouseMoney: () => (n: number | null | undefined) => (n == null ? '—' : `₺${n.toFixed(2)}`) }));

const good = (id: string, over: Partial<PouredGood> = {}): PouredGood => ({
  inventoryId: id, name: `Good ${id}`, uom: 'ml', withheld: null, byTheGlass: false, dishes: 0, waiting: 0,
  since: '2026-11-17T10:00:00Z', until: '2026-12-05T10:00:00Z',
  countedUse: 1500, sold: 1200, voidedBack: 100, wasted: 50, comped: 60, booked: 1210, gap: 290,
  unitCost: 0.03, costBasis: 'last_purchase_price', gapCost: 8.7,
  byDrink: [{ cocktailId: 'c-neg', name: 'Negroni', qty: 1020.5 }], ...over,
});
const held = (id: string, withheld: PouredGood['withheld'], over: Partial<PouredGood> = {}) =>
  good(id, { withheld, since: null, until: null, countedUse: null, sold: null, voidedBack: null, wasted: null, comped: null,
    booked: null, gap: null, unitCost: null, costBasis: null, gapCost: null, byDrink: [], ...over });

function mount(manages = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PouredVsCounted manages={manages} />
    </QueryClientProvider>,
  );
}

afterEach(() => h.get.mockReset());

/** The poured answer, and the house's zone (null: none stated). */
function answer(body: Answer, zone: string | null) {
  h.get.mockImplementation(async (url: string) => (url === '/settings/time-zone' ? { data: { zone, readable: zone !== null } } : { data: body }));
}

describe('PouredVsCounted', () => {
  it('reads nothing until the sheet opens, and only for an owner or manager', async () => {
    const { unmount } = mount(false);
    expect(screen.queryByTestId('poured-open')).toBeNull();
    unmount();
    mount();
    expect(h.get).not.toHaveBeenCalled();
    h.get.mockResolvedValue({ data: { goods: [] } satisfies Answer });
    fireEvent.click(screen.getByTestId('poured-open'));
    await screen.findByTestId('poured-none');
    expect(h.get).toHaveBeenCalledWith(`/recipes/${RID}/drinks/poured-vs-counted`);
  });

  it('says the gap in the unit and at cost, signed, with the sign said once', async () => {
    answer({ goods: [good('gin'), good('lime', { name: 'Lime', gap: -40, booked: 1540, gapCost: null, unitCost: null, byDrink: [] })] }, 'UTC');
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    const gin = await screen.findByTestId('poured-row-gin');
    expect(within(gin).getByTestId('poured-counted').textContent).toBe('1,500 ml');
    expect(within(gin).getByTestId('poured-booked').textContent).toBe('1,210 ml');
    expect(within(gin).getByTestId('poured-gap').textContent).toBe('+290 ml');
    expect(within(gin).getByTestId('poured-cost').textContent).toBe('+₺8.70');
    expect(within(gin).getByTestId('poured-by-drink').textContent).toBe('Drawn by Negroni 1,020.5 ml');
    expect(gin.textContent).toContain('Counted 17 Nov and 5 Dec');
    const lime = screen.getByTestId('poured-row-lime');
    expect(within(lime).getByTestId('poured-gap').textContent).toBe('−40 ml');
    // An unknown cost is said, never 0.
    expect(within(lime).getByTestId('poured-cost').textContent).toBe('no price yet');
    expect(screen.getAllByText(POURED_SIGN)).toHaveLength(1);
    // The sheet body carries no inset of its own (sheet.css): the page insets it, and a figure never breaks at its sign.
    expect(screen.getByTestId('poured-body').style.padding).toBe('12px 16px 16px');
    expect(within(gin).getByTestId('poured-gap').style.whiteSpace).toBe('nowrap');
    expect(within(gin).getByTestId('poured-cost').style.whiteSpace).toBe('nowrap');
  });

  it('under 480 px each good is a stacked row: name, then labelled figures; the signed figures never break', async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 479px'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
    try {
      answer({ goods: [good('gin'), good('lime', { name: 'Lime', gap: -40, booked: 1540, gapCost: null, unitCost: null, byDrink: [] })] }, 'UTC');
      mount();
      fireEvent.click(screen.getByTestId('poured-open'));
      const gin = await screen.findByTestId('poured-row-gin');
      expect(document.querySelector('table')).toBeNull();
      expect(gin.tagName).toBe('LI');
      expect(Array.from(gin.querySelectorAll('dt')).map((d) => d.textContent)).toEqual(['Counted use', 'Booked', 'Gap', 'At cost']);
      expect(within(gin).getByTestId('poured-gap').textContent).toBe('+290 ml');
      expect(within(gin).getByTestId('poured-gap').style.whiteSpace).toBe('nowrap');
      expect(within(gin).getByTestId('poured-cost').style.whiteSpace).toBe('nowrap');
      expect(within(gin).getByTestId('poured-by-drink').textContent).toBe('Drawn by Negroni 1,020.5 ml');
      expect(within(screen.getByTestId('poured-row-lime')).getByTestId('poured-cost').textContent).toBe('no price yet');
    } finally {
      window.matchMedia = mm;
    }
  });

  it('lists a withheld good with its reason and no figure', async () => {
    h.get.mockResolvedValue({
      data: {
        goods: [
          held('verm', 'by_the_glass', { name: 'Vermouth' }),
          held('soda', 'on_a_dish', { name: 'Soda', dishes: 2 }),
          held('bit', 'till_waiting', { name: 'Bitters', waiting: 1 }),
        ],
      },
    });
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    await screen.findByTestId('poured-held');
    expect(screen.queryByTestId('poured-measured')).toBeNull();
    expect(screen.getByTestId('poured-none-measured')).toBeTruthy();
    expect(screen.getByTestId('poured-held-verm').textContent).toBe(
      'Vermouth Poured by the glass but not kept in whole bottles: set its unit to bottle to measure it.',
    );
    expect(screen.getByTestId('poured-held-soda').textContent).toContain('Also in 2 dishes, which the till does not draw.');
    expect(screen.getByTestId('poured-held-bit').textContent).toContain('1 till line for its drinks is waiting to be matched.');
    expect(screen.queryByText(/ml/)).toBeNull();
  });

  it('measures a by-the-glass bottle in whole bottles, says so, and tallies what it measured', async () => {
    answer({
      goods: [
        good('camp', { name: 'Campari', uom: 'bottle', byTheGlass: true, countedUse: 4, booked: 3, gap: 1, gapCost: 24, byDrink: [{ cocktailId: 'c-neg', name: 'Negroni', qty: 2.5 }, { cocktailId: 'c-spl', name: 'Splash', qty: 0.004 }] }),
        good('gin'),
        held('lime', 'few_counts', { name: 'Lime' }),
      ],
    }, 'UTC');
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    const camp = await screen.findByTestId('poured-row-camp');
    expect(within(camp).getByTestId('poured-counted').textContent).toBe('4 bottles');
    expect(within(camp).getByTestId('poured-booked').textContent).toBe('3 bottles');
    expect(within(camp).getByTestId('poured-gap').textContent).toBe('+1 bottle');
    expect(within(camp).getByTestId('poured-cost').textContent).toBe('+₺24.00');
    expect(within(camp).getByTestId('poured-by-glass').textContent).toBe(byTheGlassNote('bottle'));
    expect(byTheGlassNote('bottle')).toContain('whole bottles');
    expect(within(camp).getByTestId('poured-by-drink').textContent).toBe('Drawn by Negroni 2.5 bottles, Splash under 0.01 bottle');
    expect(screen.getByTestId('poured-glass-limit').textContent).toBe(GLASS_LIMIT);
    expect(GLASS_LIMIT).toContain('the gap moves by one');
    // A good booked by the ml carries no such note.
    expect(within(screen.getByTestId('poured-row-gin')).queryByTestId('poured-by-glass')).toBeNull();
    expect(screen.getByTestId('poured-tally').textContent).toBe('Measured 2 of 3 goods.');
    expect(inUnit(2, 'keg')).toBe('2 kegs');
    expect(inUnit(1.5, 'ml')).toBe('1.5 ml');
  });

  it('does not measure a by-the-glass good the till opened none of: says so, tallies it, shows no figure', async () => {
    answer({ goods: [good('gin'), held('verm', 'no_opens', { name: 'Vermouth', uom: 'bottle', byTheGlass: true })] }, 'UTC');
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    const verm = await screen.findByTestId('poured-held-verm');
    expect(verm.textContent).toContain('the till opened none between the counts');
    expect(verm.textContent).not.toMatch(/\d/);
    expect(screen.queryByTestId('poured-row-verm')).toBeNull();
    expect(screen.getByTestId('poured-tally').textContent).toBe('Measured 1 of 2 goods; 1 is poured by the glass and needs its glass pours recorded.');
    // Nothing by the glass is measured, so the limit is not said.
    expect(screen.queryByTestId('poured-glass-limit')).toBeNull();
  });

  it('says a failed read in the house\'s words, never an empty list', async () => {
    h.get.mockRejectedValue(Object.assign(new Error('503'), { response: { status: 503 } }));
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    expect((await screen.findByTestId('poured-unread')).textContent).toBe(POURED_UNREAD);
    expect(screen.queryByTestId('poured-none')).toBeNull();
  });

  it('words every reason', () => {
    for (const w of ['by_the_glass', 'few_counts', 'found_more', 'on_a_dish', 'till_waiting', 'no_opens'] as const) {
      expect(withheldSentence({ withheld: w, dishes: 1, waiting: 3 })).not.toBe('');
    }
    expect(withheldSentence({ withheld: 'till_waiting', dishes: 0, waiting: 3 })).toBe('3 till lines for its drinks are waiting to be matched.');
  });

  it('is mounted on the drinks list for those who manage it', () => {
    const src = readFileSync(resolve(__dirname, '../CocktailRegister.tsx'), 'utf8');
    expect(src).toContain('<PouredVsCounted manages={manages} />');
  });

  it("writes the counts' days in the house's zone, never UTC, and no day while the zone is unknown", async () => {
    // 22:30 on 3 Dec in Detroit (UTC-5) is 03:30Z on 4 Dec.
    const late = { since: '2026-11-17T22:30:00-05:00', until: '2026-12-03T22:30:00-05:00' };
    answer({ goods: [good('gin', late)] }, 'America/Detroit');
    const { unmount } = mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    const gin = await screen.findByTestId('poured-row-gin');
    await screen.findByTestId('poured-counted-days');
    expect(gin.textContent).toContain('Counted 17 Nov and 3 Dec');
    expect(gin.textContent).not.toContain('4 Dec');
    unmount();
    answer({ goods: [good('gin', late)] }, null);
    mount();
    fireEvent.click(screen.getByTestId('poured-open'));
    const bare = await screen.findByTestId('poured-row-gin');
    expect(within(bare).queryByTestId('poured-counted-days')).toBeNull();
  });
});
