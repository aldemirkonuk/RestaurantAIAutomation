/**
 * r115 menu-g1: the plan says FIRST the prices that look misread, in the
 * house's money, each name a 44 px link to its plan row. Staff see it too
 * (prices, not costs). It warns; Make it current stays as it was. No motion.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuPlan, misreadWords } from './MenuPlan';
import { getMenuPlan, type MenuPlan as Plan, type MisreadPrice, type PlanLine } from '../../../services/api/menus';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenuPlan: vi.fn(), makeMenuCurrent: vi.fn() };
});

const TL = (n: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

const raki: MisreadPrice = {
  menuItemId: 'mi-1',
  name: 'Rakı Yeni',
  section: 'raki',
  line: 'wine',
  kind: 'bottle',
  menuMinor: 1250,
  baseMinor: 125000,
  how: 'decimal',
  factor: 100,
  times: 100,
  lower: true,
};
const burrata: MisreadPrice = {
  menuItemId: null,
  name: 'Burrata',
  section: 'starters',
  line: 'dish',
  kind: 'bottle',
  menuMinor: 48000,
  baseMinor: 16000,
  how: 'far',
  factor: null,
  times: 3,
  lower: false,
};

const line: PlanLine = {
  menuItemId: 'mi-1',
  name: 'Rakı Yeni',
  producer: null,
  vintage: null,
  wineLibraryId: 'mw-1',
  inventoryId: 'inv-1',
  house: { wineName: 'Rakı Yeni', vintage: null, active: true },
  bottle: { kind: 'bottle', menuPrice: 12.5, housePrice: 1250, result: 'change', lastSet: null, lock: null },
  glass: { kind: 'glass', menuPrice: null, housePrice: null, result: 'blank_never_priced', lastSet: null, lock: null },
  flag: null,
  returned: false,
  vintageMismatch: false,
} as unknown as PlanLine;

const plan = (misread: MisreadPrice[] | undefined): Plan =>
  ({
    menuId: 'menu-new',
    current: false,
    readAt: null,
    generatedAt: '2026-12-11T09:00:00Z',
    fingerprint: 'fp',
    lines: [line],
    counts: { change: 1, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 1, not_linked: 0, new_wine: 0 },
    dormantLocks: [],
    namesReadable: true,
    namesReason: null,
    kitchenLines: [],
    notOnThisFile: [],
    kitchenChanges: {
      changed: [{ name: 'Burrata', section: 'starters', priceKind: 'bottle', wasMinor: 16000, nowMinor: 48000, how: 'moved' }],
      added: [],
      gone: [],
      notCompared: [],
    },
    ...(misread === undefined ? {} : { misread }),
  }) as unknown as Plan;

function mount(p: Plan, canManage = true) {
  vi.mocked(getMenuPlan).mockResolvedValue(p);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MenuPlan menuId="menu-new" canManage={canManage} onDone={() => undefined} onCancel={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('the misread words', () => {
  it('a decimal slip names both prices in house money, the factor and the decimal point', () => {
    const w = misreadWords(raki, 'TRY');
    expect(w.name + w.rest).toBe(
      `Rakı Yeni, bottle: the menu reads ${TL(12.5)}; the house has ${TL(1250)} now. That is 100 times lower: a decimal point may have been read in the wrong place.`,
    );
  });
  it('a far dish is held against the current menu, with no decimal words', () => {
    const w = misreadWords(burrata, 'TRY');
    expect(w.name + w.rest).toBe(`Burrata: the menu reads ${TL(480)}; the current menu has ${TL(160)}. That is 3 times higher.`);
  });
  it('a far ratio that is not whole is said to one decimal; a dish glass says glass', () => {
    const w = misreadWords({ ...burrata, kind: 'glass', times: 3.4, lower: true }, 'TRY');
    expect(w.rest).toBe(`, glass: the menu reads ${TL(480)}; the current menu has ${TL(160)}. That is 3.4 times lower.`);
  });
});

describe('the misread block on the plan', () => {
  it('is the first thing under the heading, a role=note with its words', async () => {
    mount(plan([raki, burrata]));
    const block = await screen.findByTestId('menu-plan-misread');
    expect(block.getAttribute('role')).toBe('note');
    expect(block.textContent).toContain('Check these prices before you make it current');
    const section = screen.getByTestId('menu-plan');
    const heading = section.querySelector('h3')!;
    expect(heading.nextElementSibling).toBe(block);
    const lines = within(block).getAllByTestId('menu-plan-misread-line');
    expect(lines.map((l) => l.textContent)).toEqual([
      misreadWords(raki, 'TRY').name + misreadWords(raki, 'TRY').rest,
      misreadWords(burrata, 'TRY').name + misreadWords(burrata, 'TRY').rest,
    ]);
  });

  it('each name is a 44 px link to its plan row; following it opens Every line and focuses the row', async () => {
    mount(plan([raki, burrata]));
    const block = await screen.findByTestId('menu-plan-misread');
    const [wine, dish] = within(block).getAllByRole('link');
    expect(wine.textContent).toBe('Rakı Yeni, bottle');
    expect(wine.getAttribute('href')).toBe('#plan-line-mi-1');
    expect(wine.style.minHeight).toBe('44px');
    expect(dish.getAttribute('href')).toBe('#plan-dishes-menu-new');
    expect(dish.style.minHeight).toBe('44px');
    const fold = screen.getByTestId('menu-plan-every-line') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    fireEvent.click(wine);
    expect(fold.open).toBe(true);
    expect(document.activeElement?.id).toBe('plan-line-mi-1');
    fireEvent.click(dish);
    expect(document.activeElement).toBe(screen.getByTestId('menu-plan-dish-changes'));
  });

  it('no block when nothing looks misread, or from an older gateway', async () => {
    const { unmount } = mount(plan([]));
    await screen.findByTestId('menu-plan');
    expect(screen.queryByTestId('menu-plan-misread')).toBeNull();
    unmount();
    mount(plan(undefined));
    await screen.findByTestId('menu-plan');
    expect(screen.queryByTestId('menu-plan-misread')).toBeNull();
  });

  it('staff see it too: prices, not costs', async () => {
    mount(plan([raki]), false);
    const block = await screen.findByTestId('menu-plan-misread');
    expect(block.textContent).toContain('100 times lower');
  });
});
