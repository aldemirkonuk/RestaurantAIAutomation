/**
 * The plan before a menu is chosen (ADR 0193 round 3, L13). The founder,
 * 2026-09-21, verbatim: "add a section to that where you can lock price, but
 * wha f that menu item disappears? so think verify validate your decision and
 * build". The API modules are replaced (the gateway is not the unit here); the
 * section itself runs for real.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuPlan, kitchenChangeWords, kindWords, largestMove, notOnFileWords, orderedRows, planNewWords, planSentence } from './MenuPlan';
import { getMenuPlan, makeMenuCurrent, type MenuPlan as Plan, type PlanLine } from '../../../services/api/menus';
import { lockPrice, releasePriceLock } from '../../../services/api/pricing';
import { formatMoney } from '../../../lib/currency';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
/** A price as a lira house writes it: the page routes every price through formatMoney. */
const m = (n: number) => formatMoney(n, 'TRY');
/** The page's text as the DOM matcher reads it: Intl's no-break space read as a space. */
const shown = (s: string) => s.replace(/\s+/g, ' ');


vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenuPlan: vi.fn(), makeMenuCurrent: vi.fn() };
});
vi.mock('../../../services/api/pricing', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/pricing')>('../../../services/api/pricing');
  return { ...actual, lockPrice: vi.fn(), releasePriceLock: vi.fn() };
});

const mockPlan = vi.mocked(getMenuPlan);
const mockMake = vi.mocked(makeMenuCurrent);
const mockLock = vi.mocked(lockPrice);
const mockRelease = vi.mocked(releasePriceLock);

const person = (name: string | null) => ({ userId: 'u1', name });

function line(over: Partial<PlanLine> = {}): PlanLine {
  return {
    menuItemId: 'n1',
    name: 'Chianti',
    producer: null,
    vintage: null,
    wineLibraryId: 'mw-2',
    inventoryId: 'inv-2',
    house: { wineName: 'Chianti', vintage: 2021, active: true },
    bottle: {
      kind: 'bottle',
      menuPrice: 55,
      housePrice: 50,
      result: 'change',
      lastSet: { by: person('Deniz'), at: '2026-09-10T08:00:00Z', source: 'manual' },
      lock: null,
    },
    glass: { kind: 'glass', menuPrice: null, housePrice: null, result: 'blank_never_priced', lastSet: null, lock: null },
    flag: null,
    returned: false,
    vintageMismatch: false,
    ...over,
  };
}

const BAROLO = line({
  menuItemId: 'n2',
  name: 'Barolo',
  vintage: '2020',
  inventoryId: 'inv-1',
  house: { wineName: 'Barolo', vintage: 2019, active: true },
  bottle: {
    kind: 'bottle',
    menuPrice: 64,
    housePrice: 60,
    result: 'held_by_lock',
    lastSet: null,
    lock: { lockId: 'lock-1', lockedPrice: 60, lockedBy: person('Aylin'), lockedAt: '2026-09-01T09:00:00Z' },
  },
  returned: true,
  vintageMismatch: true,
});

function plan(over: Partial<Plan> = {}): Plan {
  return {
    menuId: 'menu-new',
    current: false,
    generatedAt: '2026-09-21T12:00:00Z',
    fingerprint: 'fp-1',
    lines: [line(), BAROLO],
    counts: { change: 1, unchanged: 0, held_by_lock: 1, blank_kept: 0, blank_never_priced: 2, not_linked: 0, new_wine: 0 },
    dormantLocks: [
      { lockId: 'lock-9', inventoryId: 'inv-9', kind: 'bottle', lockedPrice: 80, lockedBy: person('Aylin'), lockedAt: '2026-08-01T09:00:00Z', wineName: 'Old Rioja', active: false },
    ],
    namesReadable: true,
    namesReason: null,
    ...over,
  };
}

function mount(canManage: boolean, onDone = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MenuPlan menuId="menu-new" canManage={canManage} onDone={onDone} onCancel={vi.fn()} />
    </QueryClientProvider>,
  );
  return { onDone };
}

beforeEach(() => {
  mockPlan.mockReset();
  mockMake.mockReset();
  mockLock.mockReset();
  mockRelease.mockReset();
});

describe('the plan in one sentence', () => {
  it('says what the choice will do, in the order a person reads it, and counts lines where lines are meant', () => {
    expect(planSentence(plan())).toBe(
      'Choosing this menu will change the price of 1 wine the house already has and leave 1 wine at its locked price. 1 locked price is not on this menu and stays locked.',
    );
    const unmatched = line({ menuItemId: 'n5', wineLibraryId: null, inventoryId: null, house: null, bottle: { ...line().bottle, result: 'not_linked', lastSet: null }, glass: { ...line().glass, result: 'not_linked' } });
    const unpriced = line({ menuItemId: 'n6', flag: 'blank_no_house_price', bottle: { ...line().bottle, menuPrice: null, result: 'blank_never_priced', lastSet: null } });
    expect(
      planSentence(plan({ lines: [unmatched, unpriced], counts: { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 3, not_linked: 2, new_wine: 0 }, dormantLocks: [] })),
    ).toBe('Choosing this menu changes no price. 1 line shows no price and the house has none either, so it stays unpriced, and the line carries a note saying so; 1 line is not matched to a wine, so no price.');
    expect(planSentence(plan({ current: true, counts: { change: 0, unchanged: 2, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 0 } }))).toBe('This is already the current menu. Choosing it again changes nothing.');
  });

  // Menu walk 2026-11-12: "add 7 prices for wines new to the house" against the
  // result's "4 wines priced from this menu", and "add 1 price for wines".
  it('counts what the menu prices in wines, as the result does, and locks and matches in prices', () => {
    const fresh = (id: string, glass: number | null) =>
      line({
        menuItemId: id,
        inventoryId: null,
        house: null,
        bottle: { kind: 'bottle', menuPrice: 60, housePrice: null, result: 'new_wine', lastSet: null, lock: null },
        glass:
          glass === null
            ? { kind: 'glass', menuPrice: null, housePrice: null, result: 'blank_never_priced', lastSet: null, lock: null }
            : { kind: 'glass', menuPrice: glass, housePrice: null, result: 'new_wine', lastSet: null, lock: null },
      });
    const same = line({ menuItemId: 'n9', bottle: { ...line().bottle, menuPrice: 50, result: 'unchanged' } });
    const four = [fresh('a', 14), fresh('b', 12), fresh('c', 11), fresh('d', null)];
    expect(
      planSentence(plan({ lines: four, counts: { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 1, not_linked: 0, new_wine: 7 }, dormantLocks: [] })),
    ).toBe('Choosing this menu will add 4 wines new to the house at their menu prices.');
    expect(
      planSentence(plan({ lines: [fresh('a', null)], counts: { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 1, not_linked: 0, new_wine: 1 }, dormantLocks: [] })),
    ).toBe('Choosing this menu will add 1 wine new to the house at its menu price.');
    expect(
      planSentence(plan({ lines: [line(), fresh('a', null), same], counts: { change: 1, unchanged: 1, held_by_lock: 0, blank_kept: 0, blank_never_priced: 3, not_linked: 0, new_wine: 1 }, dormantLocks: [] })),
    ).toBe(
      "Choosing this menu will change the price of 1 wine the house already has, add 1 wine new to the house at its menu price and keep 1 wine already at the menu's price.",
    );
  });

  it('names the kitchen lines it leaves on the menu and carries nowhere', () => {
    expect(planSentence(plan({ dormantLocks: [], kitchenLines: [{ menuItemId: 'k1', name: 'Tiramisu' }] }))).toBe(
      'Choosing this menu will change the price of 1 wine the house already has and leave 1 wine at its locked price. 1 kitchen line stays on the menu and is not carried (Tiramisu).',
    );
    expect(planSentence(plan({ dormantLocks: [], kitchenLines: [] }))).toBe(
      'Choosing this menu will change the price of 1 wine the house already has and leave 1 wine at its locked price.',
    );
  });
});

describe('2d: not on this file -- shown, never acted on (L12)', () => {
  const BAROLO_GONE = {
    menuItemId: 'old-2', name: 'Barolo', producer: null, vintage: '2016', wineLibraryId: 'mw-2', inventoryId: 'inv-2',
    bottle: 80, glass: 14, locked: ['bottle' as const],
  };
  const HOUSE_RED = {
    menuItemId: 'old-3', name: 'House red', producer: null, vintage: null, wineLibraryId: null, inventoryId: null,
    bottle: null, glass: null, locked: [],
  };

  it('counts them in the sentence and says they keep their price', () => {
    expect(planSentence(plan({ dormantLocks: [], notOnThisFile: [BAROLO_GONE, HOUSE_RED] }))).toBe(
      'Choosing this menu will change the price of 1 wine the house already has and leave 1 wine at its locked price. 2 drinks on the current menu are not on this file and keep their price.',
    );
    expect(planSentence(plan({ dormantLocks: [], notOnThisFile: [] }))).toBe(
      'Choosing this menu will change the price of 1 wine the house already has and leave 1 wine at its locked price.',
    );
  });

  it('says each one in a line: what the house keeps, its locks, or that the house never had it', () => {
    expect(notOnFileWords(BAROLO_GONE, 'TRY')).toBe(`Barolo 2016: keeps bottle ${m(80)}, glass ${m(14)}, bottle locked`);
    expect(notOnFileWords(HOUSE_RED, 'TRY')).toBe("House red: not on the house's list, so nothing is kept for it");
    expect(notOnFileWords({ ...BAROLO_GONE, bottle: null, glass: null, locked: [] }, 'TRY')).toBe('Barolo 2016: keeps no price (it had none)');
    expect(notOnFileWords({ ...BAROLO_GONE, active: false }, 'TRY')).toBe(
      `Barolo 2016: the house no longer sells it; its row keeps bottle ${m(80)}, glass ${m(14)}, bottle locked`,
    );
    expect(notOnFileWords({ ...BAROLO_GONE, active: true }, 'TRY')).toBe(`Barolo 2016: keeps bottle ${m(80)}, glass ${m(14)}, bottle locked`);
  });

  it('lists them on the plan, with no control that would act on them', async () => {
    mockPlan.mockResolvedValue(plan({ notOnThisFile: [BAROLO_GONE, HOUSE_RED] }));
    mount(true);
    const box = await screen.findByTestId('menu-plan-not-on-file');
    expect(box).toHaveTextContent('Not on this file');
    expect(box).toHaveTextContent('the price, the house\'s row and any lock stay');
    expect(screen.getAllByTestId('menu-plan-not-on-file-line').map((l) => l.textContent)).toEqual([
      `Barolo 2016: keeps bottle ${m(80)}, glass ${m(14)}, bottle locked`,
      "House red: not on the house's list, so nothing is kept for it",
    ]);
    expect(box.querySelectorAll('button, input')).toHaveLength(0);
  });

  it('an older gateway that sends no list shows nothing', async () => {
    mockPlan.mockResolvedValue(plan());
    mount(true);
    await screen.findAllByTestId('menu-plan-row');
    expect(screen.queryByTestId('menu-plan-not-on-file')).not.toBeInTheDocument();
  });
});

describe('MenuPlan -- a line whose price was never set (r107, DD-r106-19)', () => {
  it('says no price has been set yet, and names no one, when the house had no price to replace', async () => {
    const blank = line({
      menuItemId: 'n9',
      name: 'Vermentino',
      bottle: { kind: 'bottle', menuPrice: 35, housePrice: null, result: 'change', lastSet: null, lock: null },
    });
    mockPlan.mockResolvedValue(plan({ lines: [blank] }));
    mount(true);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(rows[0]).toHaveTextContent(shown(`none → , this menu ${m(35)}`));
    expect(rows[0]).toHaveTextContent('No price has been set yet');
    expect(rows[0]).not.toHaveTextContent(/set by/i);
  });
});

describe('MenuPlan -- a price somebody cleared (r107)', () => {
  it('says who cleared it, and never says no price has been set', async () => {
    const cleared = line({
      menuItemId: 'n9',
      name: 'Vermentino',
      bottle: { kind: 'bottle', menuPrice: 35, housePrice: null, result: 'change', lastSet: { by: person('Aylin'), at: '2026-09-05T08:00:00Z', source: 'manual', cleared: true }, lock: null },
    });
    mockPlan.mockResolvedValue(plan({ lines: [cleared] }));
    mount(true);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(rows[0]).toHaveTextContent('Cleared by Aylin on 2026-09-05');
    expect(rows[0]).not.toHaveTextContent(/no price has been set yet/i);
  });
});

describe('MenuPlan -- the section before the choice (L13)', () => {
  it('shows each price it would change with who set it, each held price with its lock, the returned wine, the vintage to check, and the dormant locks', async () => {
    mockPlan.mockResolvedValue(plan());
    mount(true);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Chianti');
    expect(rows[0]).toHaveTextContent('Set by hand by Deniz on 2026-09-10');
    expect(rows[0]).toHaveTextContent(shown(`House now ${m(50)} → , this menu ${m(55)}`));
    expect(rows[1]).toHaveTextContent(shown(`Stays ${m(60)}: locked by Aylin on 2026-09-01`));
    const back = screen.getByTestId('menu-plan-returned');
    expect(back).toHaveTextContent("Barolo comes back with this menu and its lock still holds (the house's Barolo 2019).");
    expect(back).toHaveTextContent('Check this one: the menu reads Barolo 2020, and the locked wine it is linked to is the 2019 vintage.');
    expect(screen.getByTestId('menu-plan-dormant')).toHaveTextContent(shown(`Old Rioja (bottle) at ${m(80)}, removed from inventory`));
  });

  it('Keep locks that price there and then, and the plan is read again', async () => {
    mockPlan.mockResolvedValueOnce(plan());
    mockPlan.mockResolvedValue(plan({ fingerprint: 'fp-2' }));
    mockLock.mockResolvedValue({ outcome: 'locked', lock: { lockId: 'k', inventoryId: 'inv-2', kind: 'bottle', lockedPrice: 50 }, previousLockId: null, housePrice: 50, sentence: 'The bottle price is locked at 50.00 at this house.' });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep the bottle price of Chianti' }));
    await waitFor(() => expect(mockLock).toHaveBeenCalledWith('inv-2', 'bottle', 'kept from the menu plan'));
    expect(await screen.findByText('The bottle price is locked at 50.00 at this house.')).toBeInTheDocument();
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(2));
  });

  it('a kept price can be let go from here too (the release changes no price)', async () => {
    mockPlan.mockResolvedValue(plan());
    mockRelease.mockResolvedValue({ outcome: 'released', lock: { lockId: 'lock-1', inventoryId: 'inv-1', kind: 'bottle', lockedPrice: 60 }, previousLockId: null, housePrice: 60, sentence: 'The lock is released.' });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Let the menu set the bottle price of Barolo' }));
    await waitFor(() => expect(mockRelease).toHaveBeenCalledWith('lock-1', 'released from the menu plan'));
  });

  it('"Make it current" sends the plan\'s fingerprint, and hands back what the choice did', async () => {
    mockPlan.mockResolvedValue(plan());
    const result = { outcome: 'made_current' as const, menuId: 'menu-new', previousMenuIds: [], lines: 2, priceSync: { changed: 1, locked: 1 }, flagged: 0, failed: [] };
    mockMake.mockResolvedValue(result);
    const { onDone } = mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    await waitFor(() => expect(mockMake).toHaveBeenCalledWith('menu-new', 'fp-1'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(result, expect.arrayContaining([expect.objectContaining({ menuItemId: expect.any(String) })])));
  });

  it('a choice that got no answer is not reported as "Nothing has changed": it may have gone through, and the plan is read again (r102 menu-func-2)', async () => {
    mockPlan.mockResolvedValue(plan());
    mockMake.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe(
      'Mudavym did not answer in time, so the menu may now be current. Look at the menu again before choosing it a second time.',
    );
    expect(said.textContent).not.toMatch(/Nothing has changed/);
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(2));
  });

  it('a menu already current with prices still to carry offers to finish the carry, and says so (r102 menu-func-2)', async () => {
    const pending = plan({ current: true, counts: { change: 2, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 1 } });
    expect(planSentence(pending)).toBe('This is already the current menu, but 3 prices have not reached the house yet. Choosing it again carries them.');
    mockPlan.mockResolvedValue(pending);
    mockMake.mockResolvedValue({ outcome: 'already_current' as const, menuId: 'menu-new', previousMenuIds: [], lines: 3, priceSync: { changed: 3 }, flagged: 0, failed: [] });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Finish carrying 3 prices' }));
    await waitFor(() => expect(mockMake).toHaveBeenCalledWith('menu-new', 'fp-1'));
  });

  it('a current menu with nothing to carry offers no button', async () => {
    mockPlan.mockResolvedValue(plan({ current: true, counts: { change: 0, unchanged: 3, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 0 } }));
    mount(true);
    await screen.findByTestId('menu-plan');
    expect(screen.queryByRole('button', { name: /Make it current|Finish carrying/ })).not.toBeInTheDocument();
  });

  it('a plan that moved (409) is said, nothing is changed, and it is read again', async () => {
    mockPlan.mockResolvedValue(plan());
    mockMake.mockRejectedValue({ response: { status: 409, data: { message: 'changed since it was shown' } } });
    const { onDone } = mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    expect(await screen.findByTestId('menu-plan-moved')).toHaveTextContent('A price or a lock changed since this was shown, so nothing was changed.');
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(2));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a refusal that already says nothing was changed is not followed by a second "nothing" or a doubled stop', async () => {
    mockPlan.mockResolvedValue(plan());
    mockMake.mockRejectedValue({ response: { status: 400, data: { message: 'A menu with no lines cannot be the current menu. Nothing was changed.' } } });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe('It was not made current: A menu with no lines cannot be the current menu. Nothing was changed.');
  });

  it('a refusal that does not say it gets the one closing sentence', async () => {
    mockPlan.mockResolvedValue(plan());
    mockMake.mockRejectedValue({ response: { status: 500, data: { message: 'The write failed' } } });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    expect((await screen.findByRole('alert')).textContent).toBe('It was not made current: The write failed. Nothing has changed.');
  });

  it('a plan that cannot be worked out says so, and offers no choice', async () => {
    mockPlan.mockRejectedValue({ response: { status: 500, data: { message: "the house's price locks could not be read" } } });
    mount(true);
    expect(await screen.findByTestId('menu-plan-error')).toHaveTextContent(
      "could not be worked out (the house's price locks could not be read), so it cannot be made current yet",
    );
    expect(screen.queryByRole('button', { name: 'Make it current' })).not.toBeInTheDocument();
  });

  it('an unreachable gateway on the plan is said in words, not as "Network Error"', async () => {
    mockPlan.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    mount(true);
    const said = await screen.findByTestId('menu-plan-error');
    expect(said).toHaveTextContent('could not be worked out (Mudavym could not be reached just now.)');
    expect(said.textContent).not.toContain('Network Error');
  });

  it('staff read the plan with no Keep and no choice', async () => {
    mockPlan.mockResolvedValue(plan());
    mount(false);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(within(rows[1]).getByText('Kept (locked)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Keep the/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make it current' })).not.toBeInTheDocument();
    expect(screen.getByText(/An owner or a manager chooses the current menu/)).toBeInTheDocument();
  });

  it('names that could not be read are said, and the prices still stand', async () => {
    mockPlan.mockResolvedValue(plan({ namesReadable: false, namesReason: 'the people named in this plan could not be named: timeout' }));
    mount(true);
    expect(await screen.findByText(/Some names could not be read \(the people named in this plan could not be named: timeout\)/)).toBeInTheDocument();
  });
});

describe("the founder's L11 confirmation: a price a person set after the menu was read is listed first", () => {
  // "The menu sets it, locks keep" (2026-09-21, verbatim): the menu replaces
  // such a price, so the plan puts it first, with who and when, beside Keep.
  const TYPED = line({
    menuItemId: 'n3',
    name: 'Rioja',
    inventoryId: 'inv-3',
    bottle: {
      kind: 'bottle',
      menuPrice: 42,
      housePrice: 48,
      result: 'change',
      lastSet: { by: person('Deniz'), at: '2026-09-12T08:00:00Z', source: 'manual' },
      setAfterRead: true,
      lock: null,
    },
  });

  it('orders it before every other price, whatever the menu order', () => {
    const rows = orderedRows([line(), BAROLO, TYPED]);
    expect(rows.map((r) => `${r.line.name}:${r.k.kind}`)).toEqual(['Rioja:bottle', 'Chianti:bottle', 'Barolo:bottle']);
  });

  it('shows it first, says who set it and that it was after the read, and says why it is first', async () => {
    mockPlan.mockResolvedValue(plan({ lines: [line(), BAROLO, TYPED], readAt: '2026-09-05T10:00:00Z' }));
    mount(true);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(rows[0]).toHaveTextContent('Rioja');
    expect(rows[0]).toHaveAttribute('data-after-read', 'true');
    expect(rows[0]).toHaveTextContent('Set by hand by Deniz on 2026-09-12, after this menu was read');
    expect(rows[0]).toHaveTextContent(shown(`this menu ${m(42)}`));
    expect(within(rows[0]).getByRole('button', { name: 'Keep the bottle price of Rioja' })).toBeInTheDocument();
    expect(rows[1]).toHaveAttribute('data-after-read', 'false');
    expect(screen.getByTestId('menu-plan-typed-after')).toHaveTextContent(
      'This menu would replace 1 price a person set after it was read (2026-09-05), unless kept.',
    );
  });

  it('with none set after the read, no such line is shown', async () => {
    mockPlan.mockResolvedValue(plan());
    mount(true);
    await screen.findAllByTestId('menu-plan-row');
    expect(screen.queryByTestId('menu-plan-typed-after')).not.toBeInTheDocument();
  });
});

describe('every line of the menu, per kind (L13)', () => {
  it('says in words what the choice does to each kind, the flagged and unmatched lines included', async () => {
    const unmatched = line({ menuItemId: 'n5', name: 'House red', wineLibraryId: null, inventoryId: null, house: null, bottle: { ...line().bottle, menuPrice: 20, result: 'not_linked', lastSet: null }, glass: { ...line().glass, result: 'not_linked' } });
    const unpriced = line({ menuItemId: 'n6', name: 'Mystery', flag: 'blank_no_house_price', bottle: { ...line().bottle, menuPrice: null, housePrice: null, result: 'blank_never_priced', lastSet: null } });
    mockPlan.mockResolvedValue(plan({ lines: [line(), BAROLO, unmatched, unpriced] }));
    mount(true);
    const all = await screen.findByTestId('menu-plan-every-line');
    expect(all).toHaveTextContent('Every line on this menu (4)');
    const lines = within(all).getAllByTestId('menu-plan-line');
    expect(lines[0]).toHaveTextContent(shown(`becomes ${m(55)} (now ${m(50)})`));
    expect(lines[1]).toHaveTextContent('Barolo 2020');
    expect(lines[1]).toHaveTextContent(shown(`stays ${m(60)}, locked`));
    expect(lines[2]).toHaveTextContent('not matched to a wine, so no price');
    expect(lines[3]).toHaveTextContent('no price on the menu or at the house (noted on the line)');
  });

  it('each result has its words, and one it does not know is still printed', () => {
    const l = line();
    const k = (over: Partial<PlanLine['bottle']>) => ({ ...l.bottle, ...over });
    expect(kindWords(l, k({ result: 'unchanged', housePrice: 50 }), 'TRY')).toBe(`already ${m(50)}`);
    expect(kindWords(l, k({ result: 'blank_kept', housePrice: 30 }), 'TRY')).toBe(`blank on the menu; the house keeps ${m(30)} (noted on the line)`);
    expect(kindWords(l, k({ result: 'new_wine', menuPrice: 40 }), 'TRY')).toBe(`new to the house at ${m(40)}`);
    expect(kindWords(l, k({ result: 'blank_never_priced' }), 'TRY')).toBe('—');
    expect(kindWords(l, k({ result: 'held_somewhere_else' as never }), 'TRY')).toBe('held somewhere else');
  });
});

describe('a menu that changes many prices', () => {
  it('shows the first six and the rest one press away, with every one counted', async () => {
    const many = Array.from({ length: 9 }, (_, i) => line({ menuItemId: `w${i}`, name: `Wine ${i}`, inventoryId: `inv-w${i}` }));
    mockPlan.mockResolvedValue(plan({ lines: many }));
    mount(true);
    expect(await screen.findAllByTestId('menu-plan-row')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 9 prices' }));
    expect(screen.getAllByTestId('menu-plan-row')).toHaveLength(9);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });
});

describe('L2 on the plan: nothing to keep where the house has no price', () => {
  it('a price the menu would set for a kind the house never priced offers no Keep, and says why', async () => {
    const fresh = line({
      menuItemId: 'n8',
      name: 'Vermentino',
      inventoryId: 'inv-8',
      bottle: { kind: 'bottle', menuPrice: 38, housePrice: null, result: 'change', lastSet: null, setAfterRead: false, lock: null },
    });
    mockPlan.mockResolvedValue(plan({ lines: [fresh] }));
    mount(true);
    const rows = await screen.findAllByTestId('menu-plan-row');
    expect(within(rows[0]).getByText('Nothing to keep yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep the bottle price of Vermentino' })).not.toBeInTheDocument();
  });
});

// r102 menu-critic-3: the act that moves house prices says how much it moves.
describe('the price-change summary above Make it current (r102 menu-critic-3)', () => {
  const big = line({
    menuItemId: 'n7',
    name: 'Amarone',
    bottle: { kind: 'bottle', menuPrice: 120, housePrice: 90, result: 'change', lastSet: null, lock: null },
  });

  it('counts the prices that move, names the largest in the house money, and counts locked prices kept', () => {
    const move = largestMove(plan({ lines: [line(), BAROLO, big], counts: { ...plan().counts, change: 2 } }));
    expect(move).toEqual({ moved: 2, kept: 1, name: 'Amarone', kind: 'bottle', from: 90, to: 120 });
    expect(largestMove(plan({ lines: [BAROLO], counts: { ...plan().counts, change: 0 } }))).toBeNull();
  });

  it('shows it above the button, to a manager only, with a lock in the way or not', async () => {
    mockPlan.mockResolvedValue(plan({ lines: [line(), BAROLO, big], counts: { ...plan().counts, change: 2 } }));
    mount(true);
    const said = await screen.findByTestId('menu-plan-change-summary');
    expect(said.textContent).toBe('2 prices move. 1 locked price stays.');
    // The largest move is the first thing under the prices it belongs to.
    const largest = screen.getByTestId('menu-plan-largest');
    expect(largest.textContent).toBe(`The largest is Amarone, bottle: ${m(90)} to ${m(120)}.`);
    expect(largest.closest('details')).toHaveTextContent('Price changes (');
    expect(said.compareDocumentPosition(screen.getByRole('button', { name: 'Make it current' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says a price that falls falls, and no lock in the way', async () => {
    const cut = line({ bottle: { kind: 'bottle', menuPrice: 40, housePrice: 50, result: 'change', lastSet: null, lock: null } });
    mockPlan.mockResolvedValue(plan({ lines: [cut], counts: { ...plan().counts, change: 1, held_by_lock: 0 } }));
    mount(true);
    expect((await screen.findByTestId('menu-plan-change-summary')).textContent).toBe('1 price moves. No locked price is in the way.');
    expect(screen.getByTestId('menu-plan-largest').textContent).toBe(`The largest is Chianti, bottle: ${m(50)} to ${m(40)}.`);
  });

  it('a person who cannot choose is not shown a summary of a choice they cannot make', async () => {
    mockPlan.mockResolvedValue(plan());
    mount(false);
    await screen.findAllByTestId('menu-plan-row');
    expect(screen.queryByTestId('menu-plan-change-summary')).toBeNull();
  });
});

// Menu r21: who set a price, and when a lock was taken, are dated on the house's clock.
describe('the plan dates on the house clock', () => {
  it("dates the last set and the lock in the house's zone, not the device's", async () => {
    const late = line({
      bottle: { ...line().bottle, lastSet: { by: person('Deniz'), at: '2026-09-10T22:30:00Z', source: 'manual' } },
    });
    const locked = line({
      ...BAROLO,
      bottle: { ...BAROLO.bottle, lock: { lockId: 'lock-1', lockedPrice: 60, lockedBy: person('Aylin'), lockedAt: '2026-09-01T23:15:00Z' } },
    });
    mockPlan.mockResolvedValue(plan({ lines: [late, locked], timezone: 'Europe/Istanbul', timezoneReason: null }));
    mount(true);
    const sheet = await screen.findByTestId('menu-plan');
    expect(sheet).toHaveTextContent('Set by hand by Deniz on 2026-09-11');
    expect(sheet).toHaveTextContent('locked by Aylin on 2026-09-02');
    expect(screen.queryByTestId('menu-plan-clock')).not.toBeInTheDocument();
  });

  it("says when its dates are on the device's clock", async () => {
    mockPlan.mockResolvedValue(plan({ timezone: null, timezoneReason: 'the house has no time zone set' }));
    mount(true);
    expect(await screen.findByTestId('menu-plan-clock')).toHaveTextContent("this device's clock: the house has no time zone set");
  });
});

describe('r111 g2: what changes for the dishes', () => {
  const changes = {
    changed: [
      { name: 'Mercimek çorbası', section: 'Çorbalar', priceKind: 'bottle' as const, wasMinor: 18000, nowMinor: 21000, how: 'moved' as const },
      { name: 'Ayran', section: null, priceKind: 'bottle' as const, wasMinor: null, nowMinor: 2500, how: 'now_priced' as const },
      { name: 'Çay', section: null, priceKind: 'bottle' as const, wasMinor: 2000, nowMinor: null, how: 'no_longer_priced' as const },
    ],
    added: [{ name: 'Künefe', section: 'Tatlılar' }],
    gone: [{ name: 'Sütlaç', section: 'Tatlılar' }],
    notCompared: [{ name: 'Pilav', section: null, why: 'twice' as const }],
  };

  it('says was -> now in the house money, a blank in words, never with an arrow', () => {
    const words = kitchenChangeWords(changes, 'TRY');
    expect(words[0]).toBe(`Mercimek çorbası: ${formatMoney(180, 'TRY')} -> ${formatMoney(210, 'TRY')}`);
    expect(words.slice(1)).toEqual([
      `Ayran: now priced at ${formatMoney(25, 'TRY')}`,
      'Çay: no longer priced',
      'New: Künefe',
      'Not on this menu: Sütlaç',
      'Pilav: not compared (on the menu twice)',
    ]);
    expect(words.filter((w) => w.includes('->'))).toHaveLength(1);
  });

  it('shows the list on the plan, and nothing when no menu is replaced', async () => {
    mockPlan.mockResolvedValue(plan({ kitchenChanges: changes }));
    mount(true);
    const box = await screen.findByTestId('menu-plan-dish-changes');
    expect(box.closest('details')).toHaveTextContent('Dish changes (6)');
    expect(box.querySelectorAll('li')).toHaveLength(6);
    // Said in view too, and the list is one press away, not a fold inside a fold.
    const also = screen.getByTestId('menu-plan-also');
    expect(also.textContent).toBe('Dishes: 3 prices change, 1 new, 1 comes off, 1 not compared.');
    expect(also.closest('details')).toBeNull();
    expect(box.closest('details')!.parentElement!.closest('details')).toBeNull();
    cleanup();
    mockPlan.mockResolvedValue(plan({ kitchenChanges: null }));
    mount(true);
    await screen.findAllByTestId('menu-plan-row');
    expect(screen.queryByTestId('menu-plan-also')).toBeNull();
    expect(screen.queryByTestId('menu-plan-dish-changes')).not.toBeInTheDocument();
  });
});

describe('what choosing the menu does beside moving prices', () => {
  const kind = (k: 'bottle' | 'glass', result: string) => ({ ...line()[k], result }) as PlanLine['bottle'];
  it('counts the new, the unmatched and the blank prices kept, and says nothing when there is none', () => {
    const plan = {
      lines: [
        line({ menuItemId: 'a', bottle: kind('bottle', 'new_wine') }),
        line({ menuItemId: 'b', bottle: kind('bottle', 'not_linked'), glass: kind('glass', 'not_linked') }),
      ],
      counts: { blank_kept: 2 } as Plan['counts'],
    };
    expect(planNewWords(plan)).toBe('1 wine new to the house gets a price. 1 wine not matched. 2 blank prices stay as the house has them.');
    expect(planNewWords({ lines: [line()], counts: { blank_kept: 0 } as Plan['counts'] })).toBe('');
  });
});
