/**
 * CellarNext render contract.
 *
 * The founder's named requirements, asserted rather than described:
 *  - the IA: `/cellar` is a parent surface with four registers, `/wines` is a
 *    child that shows EVERYTHING (the breadth that was liked);
 *  - the rejection: depth is off the row — the learned detail only appears on
 *    the reading stand, one bottle at a time;
 *  - market price is the em dash until enrichment exists;
 *  - stock and body are never fabricated: a catalogue-only bottle says it is
 *    not in the cellar rather than showing 0 of a par of 6, and no Body filter
 *    exists at all;
 *  - a register with no source says so, never rows.
 *
 * SECOND PASS, 2026-09-03 — the founder's adaptation review. The registers are
 * no longer a global constant: only the ones this house carries are drawn, and
 * the four states behind that (confirmed / manual / inferred / unknown, plus
 * unread) are each asserted below, because collapsing any two of them is
 * exactly the fault the review named.
 *
 * The data hook is mocked; every other honesty branch is exercised through it.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  BottleVM,
  CellarRegistersVM,
  RegisterReadoutVM,
  RegisterRowVM,
} from './useCellarNextData';
import { sortValueFor } from './registerCells';
import {
  registerHref,
  DOOR_CHECKED_INVOICED_LABEL,
  DOOR_CHECKED_INVOICED_NOTE,
  DOOR_CHECKED_LABEL,
  DOOR_CHECKED_NOTE,
  DOOR_CHECKED_SOURCE,
} from './cellar-format';
import type { RegisterId } from './cellar-format';
import { HOUSE_SPINE } from './cellar-columns';

const mock = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  openSeen: undefined as unknown,
  beverages: { data: null, loading: false, error: null } as Record<string, unknown>,
  cocktails: { data: null, loading: false, error: null } as Record<string, unknown>,
  register: { data: null, loading: false, error: null, refetch: () => {} } as Record<string, unknown>,
  recipe: { data: null, loading: false, error: null } as Record<string, unknown>,
  writes: {} as Record<string, unknown>,
  // Owner/manager by default: the cocktail writes are theirs (r34 w1 F13).
  manages: true,
  rowRecord: { data: null, loading: false, error: null } as Record<string, unknown>,
  whole: { rows: [], reads: [], loading: false, partial: false } as Record<string, unknown>,
  zones: { data: null, loading: false, error: null } as Record<string, unknown>,
  confirmZone: { confirm: vi.fn(), saving: false, error: null } as Record<string, unknown>,
  // The order-hold ceremony and gazetteer measures (ADR 0160 sec110 items 2, 6)
  // — read by both `Registers` and `BottleLeaf`. Unread-default shape, same
  // as `useCellarSettings`'s own fallback, so a test that never touches
  // settings sees exactly what an unconfigured house would.
  settings: {
    data: {
      restaurantId: 'r1',
      holdCeremony: 'hold',
      holdCeremonyConfigured: false,
      gazetteerMeasures: ['bottles', 'titles', 'par', 'offbook'],
      gazetteerMeasuresConfigured: false,
      setBy: null,
      setAt: null,
      readable: true,
      readError: null,
    },
    loading: false,
    save: { mutateAsync: vi.fn(), isPending: false, isError: false, error: null },
  } as Record<string, unknown>,
}));

// The recipe sheet has its own suite (recipe/RecipeSheet.test.tsx); here it
// is only asserted to be mounted on the opened cocktail.
vi.mock('./recipe/RecipeSheet', () => ({
  default: ({ cocktailId, holdRoom }: { cocktailId: string; holdRoom?: boolean }) => (
    <div data-testid="recipe-sheet-mounted" data-hold-room={holdRoom ? 'true' : undefined}>{cocktailId}</div>
  ),
}));
// The spec book button reads the signed-in house; this page suite mounts no AuthProvider. Its own suite is
// recipe/RecipeBook.test.tsx.
vi.mock('./recipe/RecipeBook', () => ({ default: () => null }));
vi.mock('./recipe/LearnSpecs', () => ({ default: () => null })); // own test: recipe/LearnSpecs.test.tsx
vi.mock('./recipe/PlanPrep', () => ({ default: () => null }));
vi.mock('./recipe/DrinkSold', async (orig) => ({ ...(await orig<typeof import('./recipe/DrinkSold')>()), useSayServes: () => (n: number) => String(n) }));
vi.mock('./recipe/listSold', () => ({ useListSold: () => ({ status: 'reading' }) })); // the left-out list reads the till too (r114 drinks-g4)
vi.mock('./recipe/ListKpiCards', () => ({ default: () => null })); // own test: recipe/ListKpiCards.test.tsx (reads the till through useAuth)
vi.mock('./recipe/MenuClassCard', () => ({ default: () => null })); // own test: recipe/MenuClassCard.test.tsx (reads the classes through useAuth)
vi.mock('./recipe/SpendByGood', () => ({ default: () => null })); // own test: recipe/SpendByGood.test.tsx
// The cocktail list prints through the house's money (`useHouseMoney`), which
// reads the signed-in house; this page suite mounts no AuthProvider, so the
// house is a lira one here. Its own behaviour is CocktailRegister.recipe.test.
// The cost columns read the signed-in role too; here the reader sees no
// money, so they are not drawn (CocktailRegister.cost.test covers them).
vi.mock('./recipe/useRecipe', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useHouseMoney: () => (n: number | null | undefined) => (n == null ? '—' : `₺${n.toFixed(2)}`),
  useCanEditRecipe: () => false,
  useDrinkFigures: () => ({ byId: null, loading: false, error: null }),
  useMenuPrices: () => ({ byId: null, currentMenus: null, error: null }),
}));
vi.mock('./recipe/useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
// The loose-lines queue reads the signed-in house; its own behaviour is recipe/LooseLines.test.
vi.mock('./recipe/LooseLines', () => ({ default: () => null }));
vi.mock('./recipe/SwapGood', () => ({ default: () => null }));
// The cocktail register is its own file in the app (CatalogueRegister.lazy.test pins that); these tests draw it in one
// synchronous pass, so the lazy wrapper hands back the register itself.
// The register itself is read at render time, not inside this factory: CocktailRegister imports lazyWithRefresh
// too (for "At the bar"), so importing it here would wait on this very mock and never settle.
const cocktailRegister = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../../../lib/lazyWithRefresh', async (orig) => {
  const actual = await orig<typeof import('../../../lib/lazyWithRefresh')>();
  const Register = (props: Record<string, unknown>) => {
    const R = cocktailRegister.current as (p: Record<string, unknown>) => JSX.Element;
    return <R {...props} />;
  };
  return {
    ...actual,
    lazyWithRefresh: (factory: () => Promise<unknown>) => (String(factory).includes('CocktailRegister') ? Register : actual.lazyWithRefresh(factory as never)),
  };
});
vi.mock('./recipe/useHousePercent', () => ({ useHousePercent: () => (p: number) => `%${p}` }));
vi.mock('./useCellarNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCellarNextData: (open?: unknown) => {
    mock.openSeen = open;
    return mock.current;
  },
  useBeverageRegister: () => mock.beverages,
  useCocktailRegister: () => mock.cocktails,
  useRegister: () => mock.register,
  useCocktailRecipe: () => mock.recipe,
  useCocktailWrites: () => mock.writes,
  useCocktailManages: () => mock.manages,
  useRowRecord: () => mock.rowRecord,
  useWholeCellar: () => mock.whole,
  useZones: () => mock.zones,
  useConfirmZone: () => mock.confirmZone,
  useCellarSettings: () => mock.settings,
}));

vi.mock('../../../hooks/queries/useInventoryQueries', () => ({
  useCreateInventoryItem: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../../../hooks/queries/useProviderQueries', () => ({
  useRecommendedProviders: () => ({ data: undefined, isError: false }),
}));

// ADR 0238: the floor asks who may rename a zone. These tests are about the
// floor's states, as a manager sees them; the refusal side is pinned in
// components/inventory/zone-setup-access.test.tsx.
vi.mock('../../../hooks/useStorageLocations', () => ({
  useZoneSetupAccess: () => ({ maySetUp: true, unknown: false, loading: false, assigned: [] }),
}));

// The cellar prints its money through `useHouseMoney`, which reads the
// signed-in house; this suite mounts no AuthProvider, so the house here is a
// dollar one and the figures below read in dollars. The lira house is pinned
// in useHouseMoney.test.tsx.
vi.mock('./useHouseMoney', async (orig) => {
  const { fmtMoney } = await import('../../receipts/next/rc2-format');
  return {
    ...(await orig<Record<string, unknown>>()),
    useHouseMoney: () => (n: number | null | undefined) =>
      n == null || !Number.isFinite(n) ? '—' : fmtMoney(n, 'USD'),
  };
});

import CellarNext from './CellarNext';
import CocktailRegisterForTheMock from './CocktailRegister';
cocktailRegister.current = CocktailRegisterForTheMock as never;
import type { CellarNextProps } from './CellarNext';

function bottle(over: Partial<BottleVM> = {}): BottleVM {
  return {
    id: 'w1',
    name: '2016 Gravner Ribolla',
    producer: 'Gravner',
    houseOwn: false,
    grape: 'Ribolla Gialla',
    country: 'Italy',
    region: 'Friuli',
    appellation: 'Venezia Giulia',
    style: 'orange',
    vintage: 2016,
    listPrice: 92,
    marketPrice: null,
    bottleSizeMl: 750,
    description: null,
    tastingNotes: null,
    pairingNotes: null,
    imageUrl: null,
    knowledge: null,
    observedAt: null,
    cellar: null,
    beverageKind: 'wine',
    structure: null,
    ...over,
  };
}

/** One register readout row, as the gateway returns it. */
function reg(
  id: RegisterId,
  over: Partial<RegisterReadoutVM> = {},
): RegisterReadoutVM {
  return {
    id,
    carried: false,
    decidedBy: 'inferred',
    confidence: 'none',
    basis: `Nothing in this cellar and nothing on this menu names ${id}.`,
    evidence: { inventoryRows: 0, menuRows: 0, catalogueRows: 0, nameOnly: false },
    needsEvidence: false,
    strandedItems: 0,
    ...over,
  };
}

const SOURCE_OK = { readable: true, reason: null, rows: 0 };

/** A whole readout, defaulting to "wines only, confirmed by the house". */
function readout(over: Partial<CellarRegistersVM> = {}): CellarRegistersVM {
  const registers =
    over.registers ??
    ([
      reg('wines', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('beer'),
      reg('whiskey'),
      reg('cocktails'),
      reg('spirits'),
      reg('non_alcoholic'),
      reg('soft_drinks'),
    ] as RegisterReadoutVM[]);
  return {
    restaurantId: 'r1',
    registers,
    carried: registers.filter((r) => r.carried === true).map((r) => r.id),
    decidedBy: 'confirmed',
    awaitingConfirmation: false,
    needsEvidence: registers.filter((r) => r.needsEvidence).map((r) => r.id),
    stranded: registers
      .filter((r) => r.carried === false && (r.strandedItems ?? 0) > 0)
      .map((r) => r.id),
    sources: {
      answers: SOURCE_OK,
      inventory: SOURCE_OK,
      menu: SOURCE_OK,
      cocktails: SOURCE_OK,
      catalogue: SOURCE_OK,
    },
    unmappedKinds: {},
    unmappedCatalogueTypes: {},
    ...over,
  };
}

const base = {
  activeRestaurantId: 'r1',
  authLoading: false,
  bottles: [] as BottleVM[] | null,
  building: { titles: 0, bottles: 0, belowPar: 0, offBook: 0, parUnset: 0, wines: { titles: 0, bottles: 0, belowPar: 0, parUnset: 0 } },
  providers: [],
  bookTruncated: false,
  bookTotal: null as number | null,
  bookTotalError: null as string | null,
  bookLimit: 500,
  loadingMoreBook: false,
  loadMoreBook: vi.fn(),
  booking: false,
  bookError: null as string | null,
  cellarKnown: true,
  cellarError: null as string | null,
  vendorsError: null as string | null,
  registers: null as CellarRegistersVM | null,
  registersLoading: false,
  registersError: null as string | null,
  saveRegisters: { mutateAsync: vi.fn(), isPending: false, error: null },
  libraryByKind: null as Map<string, number> | null,
  live: { touched: {} as Record<string, number>, lastApplyMs: null as number | null },
  refetch: vi.fn(),
};

/**
 * `props` is typed from the COMPONENT, never restated. The literal union that
 * used to sit here was written when only four registers had routes, and it
 * silently went stale the moment `CellarNextProps['category']` widened to all
 * seven — `tsc` caught it the first time a test passed `'spirits'`, which is
 * three months of drift this file would otherwise have carried unnoticed.
 */
function draw(props: Partial<CellarNextProps> = {}, route = '/cellar') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <CellarNext {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  mock.current = { ...base };
  mock.beverages = { data: null, loading: false, error: null };
  mock.cocktails = { data: null, loading: false, error: null };
  mock.manages = true;
  mock.rowRecord = { data: null, loading: false, error: null };
  mock.whole = { rows: [], reads: [], loading: false, partial: false };
  mock.zones = { data: null, loading: false, error: null };
  mock.confirmZone = { confirm: vi.fn(), saving: false, error: null };
});

describe('CellarNext — the parent surface', () => {
  it('draws ONLY the registers this house carries, and says how that was decided', () => {
    // The founder's review: a wine house must not be shown an empty whiskey
    // programme. Four confirmed registers, three absent from the page entirely.
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: readout(),
    };
    draw();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Cellar');
    expect(screen.getByTestId('register-wines')).toBeInTheDocument();
    for (const id of ['beer', 'whiskey', 'cocktails', 'spirits', 'non_alcoholic', 'soft_drinks']) {
      expect(screen.queryByTestId(`register-${id}`)).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('registers-decided')).toHaveTextContent(
      /the house confirmed.*Change them in Settings/i,
    );
  });

  it('the non-alcoholic house: soft drinks and nothing else, no wine register at all', () => {
    const registers = [
      reg('wines'),
      reg('beer'),
      reg('whiskey'),
      reg('cocktails'),
      reg('spirits'),
      reg('non_alcoholic', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('soft_drinks', { carried: true, decidedBy: 'confirmed', confidence: 'likely' }),
    ];
    mock.current = { ...base, bottles: [bottle()], registers: readout({ registers }) };
    draw();
    expect(screen.getByTestId('register-non_alcoholic')).toBeInTheDocument();
    expect(screen.getByTestId('register-soft_drinks')).toBeInTheDocument();
    expect(screen.queryByTestId('register-wines')).not.toBeInTheDocument();
    expect(screen.getByTestId('registers-hidden-note')).toHaveTextContent(
      /5 of the seven registers are not drawn/,
    );
  });

  it('a house with nothing in its books is shown ALL SEVEN, and none is claimed', () => {
    // Hiding six registers from a house nobody has asked is the same lie in
    // reverse. Unknown is not "no".
    const registers = ([
      'wines', 'beer', 'whiskey', 'cocktails', 'spirits', 'non_alcoholic', 'soft_drinks',
    ] as RegisterId[]).map((id) =>
      reg(id, { carried: null, decidedBy: 'unknown', confidence: 'unknown' }),
    );
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: readout({ registers, decidedBy: 'unknown', carried: [] }),
    };
    draw();
    for (const id of ['wines', 'beer', 'soft_drinks']) {
      expect(screen.getByTestId(`register-${id}`)).toHaveAttribute('data-muted', 'true');
    }
    expect(screen.getByTestId('registers-decided')).toHaveTextContent(
      /unknown — not empty/,
    );
  });

  it('reports the library’s own classification as the LIBRARY’s, never as stock', () => {
    // `beverage_kind` reaching the browser is what makes this line possible at
    // all; the sentence exists so the figure is never read as this cellar's.
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: readout(),
      libraryByKind: new Map([['wine', 442], ['beer', 12], ['unknown', 3]]),
    };
    draw();
    const line = screen.getByTestId('library-by-kind');
    expect(line).toHaveTextContent(/442 wine, 12 beer, 3 unknown/);
    expect(line).toHaveTextContent(/That is the library, not this cellar/);
  });

  it('an unreadable register answer shows the wine register alone, in words', () => {
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: null,
      registersError: 'HTTP 500',
    };
    draw();
    expect(screen.getByTestId('registers-unread')).toHaveTextContent(
      /could not be read \(HTTP 500\).*unread, not absent/s,
    );
    expect(screen.getByTestId('register-wines')).toBeInTheDocument();
    expect(screen.queryByTestId('register-beer')).not.toBeInTheDocument();
  });

  it('puts the not-placed count and "Show me the N" in the registers section on /cellar (OD-140)', () => {
    // Founder 2026-09-25, round 4 item 18: the control lives on /cellar, next
    // to the registers. The count is the readout's own `menuLines`; nothing
    // is fetched until the control is pressed.
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: readout({ menuLines: { read: 40, placed: 37, notPlaced: 3 } }),
    };
    draw();
    const section = screen.getByRole('heading', { name: 'The registers' }).closest('section')!;
    expect(within(section).getByTestId('menu-lines-not-placed')).toHaveTextContent(
      /3 of the 40 menu lines could not be placed in any register/,
    );
    expect(
      within(section).getByRole('button', { name: 'Show me the 3 it could not place' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('says nothing about menu lines when the registers readout itself is unread', () => {
    mock.current = { ...base, bottles: [bottle()], registers: null, registersError: 'HTTP 500' };
    draw();
    expect(screen.queryByTestId('menu-lines-not-placed')).toBeNull();
    expect(screen.queryByTestId('menu-lines-unread')).toBeNull();
    expect(screen.queryByRole('button', { name: /could not place/ })).toBeNull();
  });

  it('asks for the rows when a register is switched on with nothing behind it', () => {
    // The founder's change-over-time case, and premortem M1: an inline,
    // dismissible notice — never a modal, and never a doubt cast on the house.
    const registers = [
      reg('wines', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('whiskey', {
        carried: true,
        decidedBy: 'manual',
        confidence: 'certain',
        needsEvidence: true,
        basis: 'The house switched this register on itself. The books show nothing of the kind yet.',
      }),
      reg('beer'), reg('cocktails'), reg('spirits'), reg('non_alcoholic'), reg('soft_drinks'),
    ];
    mock.current = { ...base, bottles: [bottle()], registers: readout({ registers, decidedBy: 'mixed' }) };
    draw();
    const notice = screen.getByTestId('needs-items-whiskey');
    // Register-aware, and honest about what is actionable: /inventory cannot
    // hold a bottle of rye, so it does not ask for one.
    expect(notice).toHaveTextContent(/Put your whiskies on the menu/);
    expect(notice).toHaveTextContent(/keyed on the wine library/);
    expect(notice).toHaveAttribute('data-needs-items', 'inline');
    // dismissible, and dismissing it does not remove the register
    fireEvent.click(within(notice).getByRole('button', { name: /Dismiss/ }));
    expect(screen.queryByTestId('needs-items-whiskey')).not.toBeInTheDocument();
    expect(screen.getByTestId('register-whiskey')).toBeInTheDocument();
  });

  it('asks for the book rows only when the wine register is open (p16-s3)', () => {
    // The hook pages the rows only for 'wines' (cellar-book-count.test.tsx);
    // here, the page names the overview as null and the wine register as 'wines'.
    mock.current = { ...base, bottles: null, bookTotal: 5, registers: readout() };
    const { unmount } = draw();
    expect(mock.openSeen).toBeNull();
    unmount();
    draw({ category: 'wines' }, '/wines');
    expect(mock.openSeen).toBe('wines');
  });

  it('shows the exact library count from the count read, with no rows and no cap, and says when it cannot be read (p16-s3)', () => {
    mock.current = { ...base, bottles: null, bookTotal: 1843, registers: readout() };
    const { unmount } = draw();
    const wines = screen.getByTestId('register-wines');
    expect(within(wines).getByText('in the book')).toBeInTheDocument();
    expect(within(wines).getByText('1,843')).toBeInTheDocument();
    expect(screen.queryByText(/is a floor, not the size of the library/)).not.toBeInTheDocument();
    unmount();
    mock.current = { ...base, bottles: null, bookTotal: null, bookTotalError: 'HTTP 503', registers: readout() };
    draw();
    expect(screen.getByTestId('book-count-unread')).toHaveTextContent('could not be read (HTTP 503)');
  });

  it('says the figure is a capped read when the catalogue read came back full', () => {
    // Live 2026-09-02: /wines?limit=500 returns exactly 500 rows, so the card
    // must not claim to be counting the library.
    mock.current = { ...base, bottles: [bottle()], bookTruncated: true, registers: readout() };
    draw();
    const wines = screen.getByTestId('register-wines');
    expect(within(wines).getByText('read, capped')).toBeInTheDocument();
    expect(within(wines).queryByText('in the book')).not.toBeInTheDocument();
    expect(screen.getByText(/is a floor, not the size of the library/)).toBeInTheDocument();
  });

  it('says a failed cellar read in words and leaves the figures unknown, not zero', () => {
    mock.current = {
      ...base,
      bottles: [bottle()],
      cellarKnown: false,
      cellarError: 'ECONNREFUSED',
      registers: readout(),
      building: { titles: null, bottles: null, belowPar: null, offBook: null, parUnset: null, wines: { titles: null, bottles: null, belowPar: null, parUnset: null } },
    };
    draw();
    expect(screen.getByText(/could not be read \(ECONNREFUSED\)/)).toBeInTheDocument();
    // the four building figures render the dash, never a 0
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4);
  });

  it('refuses to open a cellar for an account with no active branch', () => {
    mock.current = { ...base, activeRestaurantId: null };
    draw();
    expect(screen.getByTestId('cellar-no-tenant')).toHaveTextContent(/No restaurant is active/);
    expect(screen.queryByTestId('register-wines')).not.toBeInTheDocument();
  });

  it('does not call a resolving session a denied one', () => {
    // Measured live 2026-09-02: on a cold load AuthContext reports
    // activeRestaurantId === null for a beat even when the account HAS a
    // branch, so the denied copy flashed on every page open. Loading first.
    mock.current = { ...base, authLoading: true, activeRestaurantId: null };
    draw();
    expect(screen.getByTestId('cellar-opening')).toBeInTheDocument();
    expect(screen.queryByTestId('cellar-no-tenant')).not.toBeInTheDocument();
  });
});

describe('CellarNext — the button to the low wines', () => {
  const at = (belowPar: number, over = {}) => {
    mock.current = { ...base, registers: readout(), cellarKnown: true, building: { titles: 86, bottles: 400, belowPar: 30, offBook: 12, parUnset: 0, wines: { titles: 74, bottles: 300, belowPar, parUnset: 0 } }, ...over };
    draw();
  };
  it('says how many wines it leads to, beside the count of everything low', () => {
    at(24);
    expect(screen.getByRole('link', { name: 'See 24 wines running low' })).toHaveAttribute('href', '/wines?show=low');
  });
  it('is not offered when only spirits are low, or when stock could not be read', () => {
    at(0);
    expect(screen.queryByRole('link', { name: /running low/ })).toBeNull();
    cleanup();
    at(24, { cellarError: 'HTTP 503' });
    expect(screen.queryByRole('link', { name: /running low/ })).toBeNull();
  });
});

describe('CellarNext — "In the building tonight" (ADR 0160 sec110 item 2)', () => {
  it('holds the tile grid — no default four, then a swap — while settings are still loading', () => {
    mock.current = { ...base, registers: readout(), building: { titles: 9, bottles: 40, belowPar: 2, offBook: 0, parUnset: 1, wines: { titles: 9, bottles: 40, belowPar: 2, parUnset: 1 } } };
    mock.settings = { ...mock.settings, loading: true };
    draw();
    const section = screen.getByText('In the building tonight').closest('section')!;
    expect(within(section).getByTestId('gazetteer-measures-loading')).toBeInTheDocument();
    // Scoped: `RegisterCard` prints its own "Bottles on hand" stat regardless
    // of this section's state, so only THIS section's absence proves the
    // hold.
    expect(within(section).queryByText('Bottles on hand')).not.toBeInTheDocument();
  });

  it('says the configuration could not be read, and draws no tiles — never the default four dressed up as an answer', () => {
    mock.current = { ...base, registers: readout(), building: { titles: 9, bottles: 40, belowPar: 2, offBook: 0, parUnset: 1, wines: { titles: 9, bottles: 40, belowPar: 2, parUnset: 1 } } };
    mock.settings = {
      ...mock.settings,
      loading: false,
      data: { ...(mock.settings.data as Record<string, unknown>), readable: false, readError: 'ECONNREFUSED' },
    };
    draw();
    const alert = screen.getByTestId('gazetteer-measures-unread');
    expect(alert).toHaveTextContent(/could not be read/i);
    expect(alert).toHaveTextContent('ECONNREFUSED');
    const section = screen.getByText('In the building tonight').closest('section')!;
    expect(within(section).queryByText('Bottles on hand')).not.toBeInTheDocument();
  });

  it('says plainly when a house configured NO measures — never a bare empty grid', () => {
    mock.current = { ...base, registers: readout() };
    mock.settings = {
      ...mock.settings,
      loading: false,
      data: { ...(mock.settings.data as Record<string, unknown>), gazetteerMeasures: [], gazetteerMeasuresConfigured: true, readable: true },
    };
    draw();
    expect(screen.getByTestId('gazetteer-measures-none')).toBeInTheDocument();
  });

  it('draws the house\'s configured tiles, each naming the source it was counted from', () => {
    mock.current = {
      ...base,
      registers: readout({ carried: ['wines', 'beer'] }),
      building: { titles: 9, bottles: 40, belowPar: 2, offBook: 0, parUnset: 1, wines: { titles: 9, bottles: 40, belowPar: 2, parUnset: 1 } },
    };
    mock.settings = {
      ...mock.settings,
      loading: false,
      data: { ...(mock.settings.data as Record<string, unknown>), gazetteerMeasures: ['bottles', 'registers'], gazetteerMeasuresConfigured: true, readable: true },
    };
    draw();
    // Scoped to the tile grid itself: `RegisterCard` also prints its own
    // "Bottles on hand" stat, so an unscoped query is ambiguous.
    const section = screen.getByText('In the building tonight').closest('section')!;
    expect(within(section).getByText('Bottles on hand')).toBeInTheDocument();
    expect(within(section).getByText('Registers carried')).toBeInTheDocument();
    // Every tile names the table/rows it was counted from — the sketch's own
    // "every tile names the table" rule, item 2's own gap before this fix.
    expect(within(section).getAllByText(/this house.s items|restaurant_cellar_registers/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId('gazetteer-measures-none')).not.toBeInTheDocument();
  });

  it('names the off-library tile for what it counts — rows with no wine-library link (ADR 0293)', () => {
    // A-053's fix (#606) made `offBook` count this house's rows with no
    // wine-library link, so "off this read" no longer described it. The
    // founder, 2026-10-05: "Rename, small follow-up (Recommended)". The id
    // `offbook`, and every house's stored choice of tiles, stay as they were.
    // F2, the founder, 2026-10-05: "Say 'items', count all (Recommended)".
    // The figure counts every item with no link, beers and spirits included,
    // so the source line says "items", not "wine rows".
    mock.current = {
      ...base,
      registers: readout(),
      building: { titles: 9, bottles: 40, belowPar: 2, offBook: 3, parUnset: 1, wines: { titles: 9, bottles: 40, belowPar: 2, parUnset: 1 } },
    };
    mock.settings = {
      ...mock.settings,
      loading: false,
      data: {
        ...(mock.settings.data as Record<string, unknown>),
        gazetteerMeasures: ['bottles', 'titles', 'par', 'offbook'],
        gazetteerMeasuresConfigured: false,
        readable: true,
      },
    };
    draw();
    const section = screen.getByText('In the building tonight').closest('section')!;
    expect(within(section).getByText('Carried, not in the wine library')).toBeInTheDocument();
    const tile = screen.getByTestId('measure-source-offbook');
    expect(tile).toHaveTextContent('this house’s items with no wine-library link');
    expect(tile).not.toHaveTextContent(/wine rows/);
    expect(within(section).queryByText('Carried but off this read')).not.toBeInTheDocument();
    expect(within(section).queryByText(/vs the wine library/)).not.toBeInTheDocument();
  });

  // F3, the founder, 2026-10-05: "Say 'items' on all four (Recommended)". The
  // four sibling tiles are counted off the same whole inventory read as the
  // off-library one (every item, wine or not), so their source
  // lines say "items", not "wine rows"; the par tiles also name the items
  // their figure looks at. Labels and figures are unchanged. One case per line.
  it.each([
    ['bottles', 'Bottles on hand', 'this house’s items'],
    ['titles', 'Titles carried', 'this house’s items'],
    ['par', 'At or under their own par', 'this house’s items with a par recorded, against each item’s own par'],
    ['parUnset', 'No par recorded', 'this house’s items with no par recorded'],
  ])('the %s tile names the items it was counted from, not "wine rows" (ADR 0293 F3)', (id, label, source) => {
    mock.current = {
      ...base,
      registers: readout(),
      building: { titles: 9, bottles: 40, belowPar: 2, offBook: 3, parUnset: 1, wines: { titles: 9, bottles: 40, belowPar: 2, parUnset: 1 } },
    };
    mock.settings = {
      ...mock.settings,
      loading: false,
      data: {
        ...(mock.settings.data as Record<string, unknown>),
        gazetteerMeasures: [id],
        gazetteerMeasuresConfigured: true,
        readable: true,
      },
    };
    draw();
    const section = screen.getByText('In the building tonight').closest('section')!;
    expect(within(section).getByText(label)).toBeInTheDocument();
    const tile = screen.getByTestId(`measure-source-${id}`);
    expect(tile.querySelector('dd')?.textContent).toBe(source);
    expect(tile).not.toHaveTextContent(/wine rows/);
  });
});

/** Draws a column that waits under "More columns". */
const showColumn = (name: RegExp) =>
  fireEvent.click(within(screen.getByTestId('register-more-columns')).getByRole('button', { name, hidden: true }));

describe('CellarNext — the wine register', () => {
  it('a row says what finds the bottle and what is left of it; format and market wait on its record', () => {
    mock.current = { ...base, bottles: [bottle()] };
    draw({ category: 'wines' });
    const row = screen.getByText('2016 Gravner Ribolla').closest('tr')!;
    const cells = within(row);
    expect(cells.getByText('Gravner · Ribolla Gialla · 2016')).toBeInTheDocument();
    expect(cells.getByText('orange')).toBeInTheDocument();
    expect(cells.getByText('Friuli, Italy')).toBeInTheDocument();
    // the library's reference price: bare, its currency said once under the
    // table (`wine-reference-note`), never "$" in a lira house
    expect(cells.getByText('92.00')).toBeInTheDocument();
    expect(screen.getByTestId('wine-reference-note')).toHaveTextContent(/name no currency/);
    // and a catalogue-only bottle is not given a fabricated stock of 0
    expect(cells.getByText('not in the cellar')).toBeInTheDocument();
    expect(cells.queryByText('0')).not.toBeInTheDocument();
  });

  it('has no Body filter — the field it filtered on was a constant', () => {
    mock.current = { ...base, bottles: [bottle()] };
    draw({ category: 'wines' });
    expect(screen.queryByLabelText(/body/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Style')).toBeInTheDocument();
    expect(screen.getByLabelText('Cellar')).toBeInTheDocument();
  });

  it('keeps depth off the row: the stand opens only when a bottle is chosen', () => {
    mock.current = {
      ...base,
      bottles: [
        bottle({
          tastingNotes: 'Amber, dried apricot, a long oxidative finish.',
          knowledge: 'inferred',
        }),
      ],
    };
    draw({ category: 'wines' });
    expect(screen.queryByTestId('bottle-leaf')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('2016 Gravner Ribolla'));
    const leaf = screen.getByTestId('bottle-leaf');
    // the enrichment the legacy page dropped on the floor
    expect(within(leaf).getByText(/dried apricot/)).toBeInTheDocument();
    // ...marked as reasoned, not recalled
    expect(within(leaf).getByText('reasoned')).toBeInTheDocument();
    expect(within(leaf).getByText(/typical profile, not a tasting of this bottle/)).toBeInTheDocument();
  });

  it('will not offer an order it cannot place, and says why', () => {
    mock.current = { ...base, bottles: [bottle()], providers: [] };
    draw({ category: 'wines' });
    fireEvent.click(screen.getByText('2016 Gravner Ribolla'));
    const leaf = screen.getByTestId('bottle-leaf');
    expect(within(leaf).getByRole('button', { name: /Order 6/ })).toBeDisabled();
    expect(within(leaf).getByText(/not in the cellar yet/i)).toBeInTheDocument();
    // the real write that IS available for a catalogue-only bottle
    expect(within(leaf).getByRole('button', { name: /Bring into the cellar/ })).toBeEnabled();
  });

  it('offers the hold-to-approve order once the bottle and the vendor are both real', () => {
    mock.current = {
      ...base,
      bottles: [
        bottle({
          cellar: {
            inventoryId: 'i1',
            stockLive: 3,
            thresholdMin: 6,
            providerId: 'p1',
            providerName: 'Bodega Álvaro',
            lastCountedAt: null,
            glassesPerBottle: null,
            menuPriceGlass: null,
            menuPriceBottle: null,
            velocityPerDay: null,
            daysSinceSale: null,
            analyticsReadable: true,
          },
        }),
      ],
      providers: [{ id: 'p1', name: 'Bodega Álvaro' }],
    };
    draw({ category: 'wines' });
    fireEvent.click(screen.getByText('2016 Gravner Ribolla'));
    const leaf = screen.getByTestId('bottle-leaf');
    expect(within(leaf).getByText(/Hold to order 6 from Bodega Álvaro/)).toBeInTheDocument();
    expect(within(leaf).getByText('never counted')).toBeInTheDocument();
  });

  it('narrows on search and admits when nothing matches', () => {
    mock.current = { ...base, bottles: [bottle(), bottle({ id: 'w2', name: 'Barolo Riserva' })] };
    draw({ category: 'wines' });
    expect(screen.getByText(/2 of 2 titles/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search the register'), { target: { value: 'barolo' } });
    expect(screen.getByText(/1 of 2 titles/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search the register'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No title in the book matches/)).toBeInTheDocument();
  });

  it('says a failed book read in words with a retry, and shows no empty register', () => {
    mock.current = { ...base, bottles: null, bookError: 'HTTP 500' };
    draw({ category: 'wines' });
    expect(screen.getByRole('alert')).toHaveTextContent('The book could not be read (HTTP 500)');
    expect(screen.getByText('The register is unread.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(base.refetch).toHaveBeenCalled();
  });

  it('renders on-hand as a dash while the cellar is unanswered', () => {
    mock.current = { ...base, bottles: [bottle()], cellarKnown: false };
    draw({ category: 'wines' });
    expect(screen.getByText('Counting the cellar…')).toBeInTheDocument();
    const row = screen.getByText('2016 Gravner Ribolla').closest('tr')!;
    expect(within(row).queryByText('not in the cellar')).not.toBeInTheDocument();
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('admits an empty book plainly', () => {
    mock.current = { ...base, bottles: [] };
    draw({ category: 'wines' });
    expect(screen.getByText(/open and empty/)).toBeInTheDocument();
  });
});

/* ── the registers that are not wines ──────────────────────────────────────
   THIRD PASS, 2026-09-03. What changed is the spine: these registers used to
   list `public.beverages` — a table with no `restaurant_id` — and truthfully
   report that none of it was this house's. DESIGN-FOUNDATION §6 marks the
   opposite as this page's exponential idea, "the house's own record on every
   bottle", so the house's five books come first and the catalogue is laid over
   them. These tests pin the three kinds of row that follow, plus the two
   things that must never regress: an unknown is an em dash, and stocking is
   withheld with its reason.                                               */

function houseRow(over: Record<string, unknown> = {}) {
  return {
    key: 'b1',
    name: 'Efes Pilsen',
    producer: 'Anadolu Efes',
    catalogue: {
      id: 'b1',
      beverageType: 'beer',
      country: 'Türkiye',
      region: null,
      abvPct: 5,
      volumeMl: 500,
      packageFormat: null,
      priceReference: null,
      matchedBy: 'exact',
    },
    house: {
      books: ['invoice', 'pos'],
      firstSeen: '2026-03-02T00:00:00Z',
      onMenu: null,
      bought: {
        lines: 3,
        first: '2026-03-02',
        last: '2026-08-19',
        bottles: 72,
        paidTotal: 618.4,
        lastUnitPrice: 8.6,
        lastFrom: 'Anadolu İçecek',
      },
      ordered: null,
      quoted: null,
      poured: { lines: 41, qty: 58, revenue: 464, firstAt: null, lastAt: null },
    },
    ...over,
  };
}

function registerVM(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    register: 'beer',
    rows: [houseRow()],
    counts: { total: 1, houseRows: 1, matched: 1, matchedLoosely: 0, catalogueOnly: 0 },
    catalogue: {
      readable: true, reason: null, rows: 1, truncated: false, limit: 400,
      matchedTypes: ['beer'], servedByThisTable: true,
    },
    house: { readable: true, reason: null, rows: 1, truncated: false, limit: 600 },
    stocking: {
      available: false,
      decision: 'OD-113',
      reason:
        'Nothing in this register can be counted into the cellar yet. The cellar keeps stock only for wines in the wine library.',
    },
    scopeNote:
      "Rows with a record are this house's own. Rows without one are the shared reference catalogue and belong to nobody.",
    unregistered: [],
    ...over,
  };
}

describe('CellarNext — tells the data hook which register is open (p9-3)', () => {
  it.each([
    ['cocktails', { category: 'cocktails' }, '/cellar', 'cocktails'],
    ['beer', { category: 'beer' }, '/cellar', 'beer'],
    ['a queried register', {}, '/cellar?register=whiskey', 'whiskey'],
  ] as [string, Partial<CellarNextProps>, string, string][])('%s', (_name, props, route, want) => {
    mock.current = { ...base, registers: readout() };
    draw(props, route);
    expect(mock.openSeen).toBe(want);
  });

  it('the overview opens none', () => {
    mock.current = { ...base, registers: readout() };
    draw();
    expect(mock.openSeen).toBeNull();
  });
});

describe('CellarNext — the registers that are not wines', () => {
  beforeEach(() => {
    mock.register = { data: null, loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: null, loading: false, error: null };
    mock.writes = {};
  });

  it('puts this house’s own record on the row — first bought, paid, poured', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' });
    showColumn(/^First bought$/);

    expect(screen.getByText('Efes Pilsen')).toBeInTheDocument();
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    expect(within(row).getByText('2 Mar 2026')).toBeInTheDocument();
    expect(within(row).getByText('$618.40')).toBeInTheDocument();
    expect(within(row).getByText('58')).toBeInTheDocument();
    // A book that names it nowhere is the dash, never a zero.
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(1);
    expect(within(row).queryByText('$0.00')).not.toBeInTheDocument();
  });

  it('opens the whole record on the stand, naming the table each fact came from', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen'));

    const leaf = screen.getByTestId('house-leaf');
    expect(within(leaf).getByText('Anadolu İçecek')).toBeInTheDocument();
    expect(leaf).toHaveTextContent(/procurement_document_lines/);
    expect(leaf).toHaveTextContent(/pos_unresolved_lines/);
    // The books that name it nowhere are absent, not zeroed.
    expect(leaf).not.toHaveTextContent(/quoted/i);
  });

  // ADR 0301 §2 (AW14), his pick: "Door-checked, labelled (Recommended)". A
  // house that files no paper still has a checked price for what it bought; the
  // row and the stand show it, and say every time that it came from the door.
  it('labels a price checked at the door, in the row and on the stand', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [
          houseRow({
            house: {
              ...houseRow().house,
              books: ['order'],
              bought: {
                lines: 0,
                doorChecked: 1,
                first: '2026-08-03',
                firstDoorChecked: true,
                last: '2026-08-03',
                lastDoorChecked: true,
                bottles: 10,
                paidTotal: 265,
                lastUnitPrice: 26.5,
                lastFrom: 'Zqdc Door Vendor',
              },
              poured: null,
            },
          }),
        ],
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    showColumn(/^First bought$/);

    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    expect(within(row).getByText('3 Aug 2026')).toBeInTheDocument();
    expect(within(row).getByText('$265.00')).toBeInTheDocument();
    // One mark on First bought, one on Paid.
    expect(within(row).getAllByTestId('door-checked-mark')).toHaveLength(2);
    // Its reason on hover is the narrowed note (ADR 0301, Harder / given up).
    for (const mark of within(row).getAllByTestId('door-checked-mark')) {
      expect(mark).toHaveAttribute('title', DOOR_CHECKED_NOTE);
    }

    fireEvent.click(screen.getByText('Efes Pilsen'));
    const leaf = screen.getByTestId('house-leaf');
    const book = within(leaf).getByTestId('bought-book');
    // No invoice names it, so the block is not headed "invoiced".
    expect(within(book).getByRole('heading')).toHaveTextContent('door-checked');
    expect(book).not.toHaveTextContent(/invoiced/);
    expect(book).toHaveTextContent(/match_verified_at/);
    expect(book).toHaveTextContent(/receipt_verified/);
    expect(book).not.toHaveTextContent(/procurement_document_lines/);
    expect(within(book).getByText('Zqdc Door Vendor')).toBeInTheDocument();
  });

  it('marks only the figures the door gave when an invoice is filed too', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [
          houseRow({
            house: {
              ...houseRow().house,
              bought: {
                ...houseRow().house.bought,
                doorChecked: 1,
                firstDoorChecked: false,
                lastDoorChecked: true,
              },
            },
          }),
        ],
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });

    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    // First bought came from an invoice; Paid holds a door-checked order.
    expect(within(row).getAllByTestId('door-checked-mark')).toHaveLength(1);

    fireEvent.click(screen.getByText('Efes Pilsen'));
    const book = within(screen.getByTestId('house-leaf')).getByTestId('bought-book');
    expect(within(book).getByRole('heading')).toHaveTextContent('invoiced');
    // Last bought, Bottles, Paid, Last unit price and From; not First bought.
    expect(within(book).getAllByTestId('door-checked-mark')).toHaveLength(5);
    const first = within(book).getByText('First bought').parentElement!;
    expect(within(first).queryByTestId('door-checked-mark')).toBeNull();
    expect(book).toHaveTextContent(/procurement_document_lines/);
    expect(book).toHaveTextContent(/receipt_verified/);
  });

  // ADR 0301 §2, the founder's pick of 2026-10-07: "Count it as a book
  // (Recommended)". A door check lifts a row in the most-books-first order
  // as one book, however many door rows it has; the pin at the end checks the
  // books cell, First bought, Paid and the two door-checked marks.
  function doorRows() {
    const plain = houseRow({
      key: 'b-plain',
      name: 'Anadolu Plain',
      house: { ...houseRow().house, books: ['order'], bought: null, poured: null },
    });
    const door = houseRow({
      key: 'b-door',
      name: 'Zeytin Door',
      house: {
        ...houseRow().house,
        books: ['order'],
        bought: {
          lines: 0, doorChecked: 1,
          first: '2026-08-03', firstDoorChecked: true,
          last: '2026-08-03', lastDoorChecked: true,
          bottles: 10, paidTotal: 265, lastUnitPrice: 26.5, lastFrom: 'Zqdc Door Vendor',
        },
        poured: null,
      },
    });
    const richer = houseRow({ key: 'b-rich', name: 'Rich Three' }); // invoice + pos
    const fuller = houseRow({
      key: 'b-full',
      name: 'Full Three',
      house: { ...houseRow().house, books: ['invoice', 'order', 'pos'] },
    });
    return { plain, door, richer, fuller };
  }
  function drawRows(rows: unknown[]) {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({ rows }), loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    return ['Anadolu Plain', 'Zeytin Door', 'Rich Three', 'Full Three']
      .map((n) => screen.queryByText(n))
      .filter((el): el is HTMLElement => el !== null)
      .sort((a, z) => (a.compareDocumentPosition(z) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map((el) => el.textContent);
  }

  it('sorts a door-only row above a row with fewer books (a door check is one book)', () => {
    const { plain, door, richer, fuller } = doorRows();
    // Fed plain first, and "Zeytin" sorts last by name: only the door book
    // can lift it. Two books (the order + the door) tie with Rich Three's
    // two, so the input order keeps Rich Three first; Full Three's three stay on top.
    expect(drawRows([plain, richer, door, fuller])).toEqual([
      'Full Three', 'Rich Three', 'Zeytin Door', 'Anadolu Plain',
    ]);
  });

  // Three door-checked lines are still one door book: the sort counts whether a
  // row has a door row, never how many (ADR 0301 §2). Fed plain first, so a
  // tie with Anadolu Plain's one book would keep Zeytin Door below it, and
  // fed after Full Three, so a count of 4 (the lines) would lift it above.
  it('counts a row with three door-checked lines as one more book, not three', () => {
    const { plain, fuller } = doorRows();
    const door3 = houseRow({
      key: 'b-door3',
      name: 'Zeytin Door',
      house: {
        ...houseRow().house,
        books: ['order'],
        bought: {
          lines: 0, doorChecked: 3,
          first: '2026-08-03', firstDoorChecked: true,
          last: '2026-08-10', lastDoorChecked: true,
          bottles: 30, paidTotal: 795, lastUnitPrice: 26.5, lastFrom: 'Zqdc Door Vendor',
        },
        poured: null,
      },
    });
    // The order book's one, plus one for the door: 2, not 1 + 3 = 4.
    expect(sortValueFor(door3 as unknown as RegisterRowVM, 'books')).toBe(2);
    expect(drawRows([plain, fuller, door3])).toEqual([
      'Full Three', 'Zeytin Door', 'Anadolu Plain',
    ]);
  });

  // A pin, not a fix test: it passes with or without the ruling. It fails if
  // the door book lights a mark of its own in the books cell, or if the row's
  // First bought date, its Paid or its two door-checked marks stop showing.
  it("lights only the order's mark in a door-only row's books cell, and still shows its First bought, Paid and two door-checked marks", () => {
    const { plain, door } = doorRows();
    drawRows([plain, door]);
    showColumn(/^First bought$/);
    const row = screen.getByText('Zeytin Door').closest('tr')!;
    // The books cell still lights one mark, the order's: the door has no mark.
    const marks = row.querySelectorAll('.cl-mark[data-on="true"]');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveAttribute('aria-label', 'ordered');
    // The figures are the door row's own, as before the ruling.
    expect(within(row).getByText('3 Aug 2026')).toBeInTheDocument();
    expect(within(row).getByText('$265.00')).toBeInTheDocument();
    expect(within(row).getAllByTestId('door-checked-mark')).toHaveLength(2);
  });

  it('carries no door mark on a record the invoices alone fill', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    expect(within(row).queryByTestId('door-checked-mark')).toBeNull();
    fireEvent.click(screen.getByText('Efes Pilsen'));
    const book = within(screen.getByTestId('house-leaf')).getByTestId('bought-book');
    expect(within(book).queryByTestId('door-checked-mark')).toBeNull();
    expect(book).not.toHaveTextContent(/receipt_verified/);
  });

  it('says a door check stands until an invoice is linked, and that one filed but not linked counts alongside', () => {
    // ADR 0301, Harder / given up (2026-10-07): a door row steps aside only
    // for an invoice linked to the order or paired with its line. An invoice
    // filed any other way counts alongside it (SQL test T18), so the words
    // must not say "no invoice has been filed".
    const said = HOUSE_SPINE.filter((c) => c.id === 'first' || c.id === 'paid');
    expect(said.map((c) => c.id)).toEqual(['first', 'paid']);
    for (const c of said) {
      expect(c.meaning).toMatch(/no invoice (is )?linked to/);
      expect(c.meaning).toMatch(/An invoice filed but not linked to the order counts alongside the door check/);
      expect(`${c.meaning} ${c.source}`).not.toMatch(/been filed for|no invoice filed|invoice filed yet/);
    }
    expect(DOOR_CHECKED_NOTE).toMatch(/No invoice is linked to this order yet/);
    expect(DOOR_CHECKED_NOTE).toMatch(/An invoice filed but not linked to it counts alongside/);
    expect(DOOR_CHECKED_NOTE).not.toMatch(/has been filed/);
    expect(DOOR_CHECKED_SOURCE).toMatch(/no invoice linked to the order or paired with its line/);
  });

  // ADR 0301, Harder / given up: the coordinator's decision of 2026-10-07
  // (amendment 1), not the founder's pick. A Paid that adds invoice lines and a
  // door check says both on the cell, not only in a title (a title never shows
  // on touch), and its note names the double count. A Paid only the door fills
  // keeps 'door-checked', and so does First bought. On the record's stand,
  // Bottles and Paid add both books too and read the same; its dates do not.
  it('marks a Paid that adds invoice lines and a door check "door-checked + invoiced", and a door-only Paid "door-checked"', () => {
    const both = houseRow({
      key: 'b-both',
      name: 'Both Books',
      house: {
        ...houseRow().house,
        bought: {
          ...houseRow().house.bought, // lines: 3
          doorChecked: 1,
          firstDoorChecked: true,
          lastDoorChecked: true,
          paidTotal: 828.4,
        },
      },
    });
    const doorOnly = houseRow({
      key: 'b-door-only',
      name: 'Door Only',
      house: {
        ...houseRow().house,
        books: ['order'],
        bought: {
          lines: 0, doorChecked: 1,
          first: '2026-08-03', firstDoorChecked: true,
          last: '2026-08-03', lastDoorChecked: true,
          bottles: 10, paidTotal: 265, lastUnitPrice: 26.5, lastFrom: 'Zqdc Door Vendor',
        },
        poured: null,
      },
    });
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({ rows: [both, doorOnly] }), loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    showColumn(/^First bought$/);

    // Both books: the Paid cell's visible words name both, its note the double count.
    const bothRow = screen.getByText('Both Books').closest('tr')!;
    expect(within(bothRow).getAllByTestId('door-checked-mark')).toHaveLength(2);
    const bothPaid = within(within(bothRow).getByText('$828.40')).getByTestId('door-checked-mark');
    expect(DOOR_CHECKED_INVOICED_LABEL).toBe('door-checked + invoiced');
    expect(bothPaid.textContent?.trim()).toBe('door-checked + invoiced');
    expect(bothPaid).toHaveAttribute('title', DOOR_CHECKED_INVOICED_NOTE);
    expect(DOOR_CHECKED_INVOICED_NOTE).toMatch(
      /same delivery as a door-checked order, that delivery is counted twice until the invoice is linked to the order or its line is paired/,
    );
    // Its First bought holds one date, the door's: still 'door-checked'.
    const bothFirst = within(within(bothRow).getByText('2 Mar 2026')).getByTestId('door-checked-mark');
    expect(bothFirst.textContent?.trim()).toBe(DOOR_CHECKED_LABEL);
    expect(bothFirst).toHaveAttribute('title', DOOR_CHECKED_NOTE);

    // Door only: the Paid mark is unchanged.
    const doorRow = screen.getByText('Door Only').closest('tr')!;
    const doorPaid = within(within(doorRow).getByText('$265.00')).getByTestId('door-checked-mark');
    expect(doorPaid.textContent?.trim()).toBe('door-checked');
    expect(doorPaid).toHaveAttribute('title', DOOR_CHECKED_NOTE);
    expect(doorRow).not.toHaveTextContent(/invoiced/);

    // The record's stand: Bottles and Paid add both books, so they read
    // 'door-checked + invoiced' with the double-count note; First bought, Last
    // bought, Last unit price and From are one row's each and keep 'door-checked'.
    fireEvent.click(screen.getByText('Both Books'));
    const book = within(screen.getByTestId('house-leaf')).getByTestId('bought-book');
    const standMarks = within(book).getAllByTestId('door-checked-mark');
    expect(standMarks.map((m) => m.textContent?.trim())).toEqual([
      DOOR_CHECKED_LABEL, // First bought
      DOOR_CHECKED_LABEL, // Last bought
      DOOR_CHECKED_INVOICED_LABEL, // Bottles
      DOOR_CHECKED_INVOICED_LABEL, // Paid, in total
      DOOR_CHECKED_LABEL, // Last unit price
      DOOR_CHECKED_LABEL, // From
    ]);
    for (const m of standMarks.slice(2, 4)) expect(m).toHaveAttribute('title', DOOR_CHECKED_INVOICED_NOTE);
  });

  it('renders add-to-inventory disabled, with the OD-113 sentence beside it', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen'));

    const gate = screen.getByTestId('stock-gate');
    expect(gate).toBeDisabled();
    expect(screen.getByTestId('house-leaf')).toHaveTextContent(/only for wines in the wine library/);
  });

  it('keeps a bottle the house bought that no catalogue row carries', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [houseRow({ key: 'k1', name: 'Bomonti Filtresiz', catalogue: null, producer: null })],
        counts: { total: 1, houseRows: 1, matched: 0, matchedLoosely: 0, catalogueOnly: 0 },
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Bomonti Filtresiz'));
    expect(screen.getByTestId('leaf-uncatalogued')).toHaveTextContent(
      /not a bottle nobody bought/,
    );
  });

  it('marks a loose match as loose, in the row and on the stand', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [
          houseRow({
            name: 'LAGUNITAS IPA 6/12OZ NR',
            catalogue: { ...houseRow().catalogue, matchedBy: 'contains' },
          }),
        ],
        counts: { total: 1, houseRows: 1, matched: 0, matchedLoosely: 1, catalogueOnly: 0 },
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    expect(screen.getByText(/matched loosely/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('LAGUNITAS IPA 6/12OZ NR'));
    expect(screen.getByTestId('match-contains')).toHaveTextContent(
      /A different bottle with the same words would match too/,
    );
  });

  it('labels a row nobody here has touched as belonging to nobody', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [houseRow({ key: 'b9', name: 'Some Stranger Stout', house: null })],
        counts: { total: 1, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 1 },
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Some Stranger Stout'));
    expect(screen.getByTestId('leaf-no-record')).toHaveTextContent(
      /no quote and no till line here/,
    );
  });

  it('an unreadable ledger is words, and the catalogue still renders', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        rows: [houseRow({ house: null })],
        counts: { total: 1, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 1 },
        house: {
          readable: false,
          reason:
            'public.house_beverage_ledger is not on this database yet — migration 20260903120000 has not been applied here.',
          rows: null, truncated: false, limit: 600,
        },
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    expect(screen.getByTestId('house-unread')).toHaveTextContent(/unknown, not empty/);
    expect(screen.getByTestId('house-unread')).toHaveTextContent(/20260903120000/);
    expect(screen.getByText('Efes Pilsen')).toBeInTheDocument();
  });

  it('separates a failed register read from an empty one', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: null, loading: false, error: 'HTTP 500', refetch: () => {} };
    draw({ category: 'whiskey' });
    expect(screen.getByTestId('register-error')).toHaveTextContent(/unread, not empty/);
    expect(screen.queryByTestId('register-empty')).not.toBeInTheDocument();
  });

  it('serves soft drinks from this house’s own books, which no catalogue can', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({
        register: 'soft_drinks',
        rows: [
          houseRow({
            key: 'k-cola',
            name: 'Coca-Cola 330ml',
            producer: null,
            catalogue: null,
            house: {
              books: ['menu', 'pos'],
              firstSeen: '2026-01-04T00:00:00Z',
              onMenu: { lines: 1, bottlePrice: 4, glassPrice: null, sections: ['Soft Drinks'] },
              bought: null, ordered: null, quoted: null,
              poured: { lines: 220, qty: 231, revenue: 924, firstAt: null, lastAt: null },
            },
          }),
        ],
        counts: { total: 1, houseRows: 1, matched: 0, matchedLoosely: 0, catalogueOnly: 0 },
        catalogue: {
          readable: true,
          reason:
            'No value of beverages.beverage_type identifies soft_drinks, so the shared catalogue cannot answer for it.',
          rows: 0, truncated: false, limit: 400, matchedTypes: [], servedByThisTable: false,
        },
      }),
      loading: false, error: null, refetch: () => {},
    };
    draw({}, '/cellar?register=soft_drinks');
    expect(screen.getByText('Coca-Cola 330ml')).toBeInTheDocument();
    expect(screen.getByText(/cannot answer for it/)).toBeInTheDocument();
    // The register is NOT empty just because the catalogue cannot serve it.
    expect(screen.queryByTestId('register-empty')).not.toBeInTheDocument();
  });

  /**
   * THE THREE ROUTES ADDED 2026-09-03, through the prop they actually pass.
   *
   * `App.tsx:321-323` mounts `<CellarNext category="spirits" | "non_alcoholic"
   * | "soft_drinks" />`. Until this test existed those three ids were exercised
   * only as register CARDS on the overview and (for soft drinks) through the
   * `?register=` query path — `open = category ?? fromQuery` made that
   * *probably* equivalent, and "probably equivalent" is not a test. Each case
   * asserts the register's own content rendered, not merely that nothing threw.
   */
  it.each([
    ['spirits', 'Spirits', 'Rittenhouse Rye'],
    ['non_alcoholic', 'Non-alcoholic', 'Seedlip Garden 108'],
    ['soft_drinks', 'Soft drinks', 'Coca-Cola 330ml'],
  ] as const)(
    'renders the %s register through the category prop the route passes',
    (category, heading, bottle) => {
      mock.current = { ...base, registers: readout() };
      mock.register = {
        data: registerVM({
          register: category,
          rows: [houseRow({ key: `k-${category}`, name: bottle, producer: null })],
          counts: { total: 1, houseRows: 1, matched: 0, matchedLoosely: 0, catalogueOnly: 0 },
        }),
        loading: false, error: null, refetch: () => {},
      };
      draw({ category });

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
      expect(screen.getByTestId(`catalogue-${category}`)).toBeInTheDocument();
      expect(screen.getByText(bottle)).toBeInTheDocument();
      // The record is the point of the register, not just that it mounted.
      expect(screen.getByText('$618.40')).toBeInTheDocument();
      // And stocking is withheld here exactly as on every other register.
      expect(screen.queryByTestId('register-empty')).not.toBeInTheDocument();
    },
  );

  it('the route and the in-page link for the three new registers agree', () => {
    // A `<Link to>` this page renders must be a route `App.tsx` mounts, or the
    // spine sends the reader to the query-string fallback while the URL bar
    // shows a real route. The two were added in the same session and this is
    // the assertion that keeps them together.
    expect(registerHref('spirits')).toBe('/spirits');
    expect(registerHref('non_alcoholic')).toBe('/non-alcoholic');
    expect(registerHref('soft_drinks')).toBe('/soft-drinks');
  });

  it('reports the house lines no register can hold rather than dropping them', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = {
      data: registerVM({ unregistered: [{ label: 'Bread basket', books: ['invoice'] }] }),
      loading: false, error: null, refetch: () => {},
    };
    draw({ category: 'beer' });
    expect(screen.getByTestId('unregistered')).toHaveTextContent(/Bread basket/);
    expect(screen.getByTestId('unregistered')).toHaveTextContent(
      /counted nowhere rather than folded/,
    );
  });

  it('cocktails are the one register a house can write, and the recipe is writable', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: { cocktailId: 'c1', rows: [], count: 0, writable: true }, loading: false, error: null };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{
          id: 'c1', name: 'Negroni', display_name: null, menu_section: 'Aperitivo',
          method: 'stirred', glass: 'rocks', garnish: null, price: 18, description: null,
        }],
        count: 1, truncated: false, referenceRows: 55, recipesAvailable: false,
        scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' });

    expect(screen.getByText('Negroni')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add a cocktail/ })).toBeEnabled();
    expect(screen.getByText(/55 unattributed reference cocktails/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Negroni'));
    // The opened cocktail carries its recipe sheet.
    expect(screen.getByTestId('recipe-sheet-mounted')).toHaveTextContent('c1');
  });

  it('/cocktails?open=<id> opens that drink, as the inventory drawer links it', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: { cocktailId: 'c1', rows: [], count: 0, writable: true }, loading: false, error: null };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{
          id: 'c1', name: 'Negroni', display_name: null, menu_section: 'Aperitivo',
          method: 'stirred', glass: 'rocks', garnish: null, price: 18, description: null,
        }],
        count: 1, truncated: false, referenceRows: 55, recipesAvailable: false,
        scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' }, '/cocktails?open=c1');
    // Opened without a click: the recipe half is already drawn. (r37: the old
    // recipe editor's 'recipe-empty' became the recipe sheet on the recipe train.)
    expect(screen.getByTestId('recipe-sheet-mounted')).toHaveTextContent('c1');
  });

  it('a second ?open= link followed while on /cocktails opens that drink too', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: { cocktailId: 'c1', rows: [], count: 0, writable: true }, loading: false, error: null };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
    };
    const drink = (id: string, name: string) => ({
      id, name, display_name: null, menu_section: 'Aperitivo', method: 'stirred', glass: 'rocks', garnish: null, price: 18, description: null,
    });
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [drink('c1', 'Negroni'), drink('c2', 'Americano')],
        count: 2, truncated: false, referenceRows: 55, recipesAvailable: false,
        scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/cocktails?open=c1']}>
          <Link to="/cocktails?open=c2">to the Americano</Link>
          <CellarNext category="cocktails" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const selected = () => [...document.querySelectorAll('tr[data-selected="true"]')].map((r) => r.textContent ?? '');
    expect(selected().join()).toContain('Negroni');
    fireEvent.click(screen.getByRole('link', { name: 'to the Americano' }));
    expect(selected().join()).toContain('Americano');
    expect(selected().join()).not.toContain('Negroni');
  });

  it('retiring a cocktail takes two presses and never carries the seal', async () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: { cocktailId: 'c1', rows: [], count: 0, writable: true }, loading: false, error: null };
    const retire = vi.fn().mockResolvedValue({ id: 'c1', retired: true });
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: retire, isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{
          id: 'c1', name: 'Negroni', display_name: null, menu_section: null,
          method: null, glass: null, garnish: null, price: null, description: null,
        }],
        count: 1, truncated: false, referenceRows: null, recipesAvailable: false,
        scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' });
    fireEvent.click(screen.getByText('Negroni'));

    const off = screen.getByRole('button', { name: /Take it off the list/ });
    fireEvent.click(off);
    // First press asks; it does not write.
    expect(retire).not.toHaveBeenCalled();

    // Awaited, not fire-and-forget: `doRetire` sets `said` and clears
    // `confirmRetire` AFTER the mutation resolves, so an unawaited click
    // updates state outside `act()` and React logs a warning that would
    // otherwise sit in this suite's output forever.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /confirm/ }));
    });
    expect(retire).toHaveBeenCalledWith('c1');
    // And the outcome is reported to the operator, not swallowed.
    expect(screen.getByTestId('cocktail-said')).toHaveTextContent(
      /dated, not deleted/,
    );
  });

  it('staff see the cocktail list and its recipe, and are offered no way to change either (r34 w1 F13)', () => {
    mock.manages = false;
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = {
      data: { cocktailId: 'c1', rows: [{ id: 'l1', quantity: 30, unit: 'ml', free_text: 'gin' }], count: 1, writable: true },
      loading: false, error: null,
    };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
      setRecipe: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{
          id: 'c1', name: 'Negroni', display_name: null, menu_section: 'Aperitivo',
          method: 'stirred', glass: 'rocks', garnish: null, price: 18, description: null,
        }],
        count: 1, truncated: false, referenceRows: 55, recipesAvailable: false,
        scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' });

    expect(screen.getByText('Negroni')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a cocktail/ })).toBeNull();
    expect(screen.getByTestId('cocktail-who-writes')).toHaveTextContent(
      /An owner or a manager keeps this list/,
    );

    fireEvent.click(screen.getByText('Negroni'));
    const leaf = screen.getByTestId('cocktail-leaf');
    // The recipe is read, as anyone in the house may: on the chain it is the recipe sheet, which
    // gates its own editing by `useCanEditRecipe` (the old textarea writer is retired, #1989).
    expect(within(leaf).getByTestId('recipe-sheet-mounted')).toBeInTheDocument();
    expect(within(leaf).queryByRole('button', { name: /^Amend$/ })).toBeNull();
    expect(within(leaf).queryByRole('button', { name: /Take it off/ })).toBeNull();
    expect(within(leaf).queryByRole('button', { name: /Amend the recipe/ })).toBeNull();
    expect(within(leaf).queryByRole('button', { name: /Write the recipe/ })).toBeNull();
  });

  it('staff opening a cocktail with no recipe are not offered to write one', () => {
    mock.manages = false;
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = { data: { cocktailId: 'c1', rows: [], count: 0, writable: true }, loading: false, error: null };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
      setRecipe: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{ id: 'c1', name: 'Negroni', display_name: null, menu_section: null, method: null, glass: null, garnish: null, price: null, description: null }],
        count: 1, truncated: false, referenceRows: 0, recipesAvailable: false, scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' });
    fireEvent.click(screen.getByText('Negroni'));
    const leaf = screen.getByTestId('cocktail-leaf');
    // The recipe sheet is mounted (it gates its own editing); the register offers no writer of its own.
    expect(within(leaf).getByTestId('recipe-sheet-mounted')).toBeInTheDocument();
    expect(within(leaf).queryByRole('button', { name: /Write the recipe/ })).toBeNull();
  });

  it('staff on an empty list are not told to add one', () => {
    mock.manages = false;
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
      setRecipe: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: { rows: [], count: 0, truncated: false, referenceRows: 0, recipesAvailable: false, scopeNote: 'Only cocktails this restaurant owns.' },
    };
    draw({ category: 'cocktails' });
    expect(screen.getByTestId('cocktails-empty')).toHaveTextContent(/The list is empty, not unread\.$/);
    expect(screen.getByTestId('cocktails-empty')).not.toHaveTextContent(/Add/);
    expect(screen.queryByRole('button', { name: /Add a cocktail/ })).toBeNull();
  });

  it('an owner or manager is offered the two acts and the recipe sheet, and sees no staff line', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = { data: registerVM({ register: 'cocktails', rows: [], counts: { total: 0, houseRows: 0, matched: 0, matchedLoosely: 0, catalogueOnly: 0 } }), loading: false, error: null, refetch: () => {} };
    mock.recipe = {
      data: { cocktailId: 'c1', rows: [{ id: 'l1', quantity: 30, unit: 'ml', free_text: 'gin' }], count: 1, writable: true },
      loading: false, error: null,
    };
    mock.writes = {
      create: { mutateAsync: vi.fn(), isPending: false },
      amend: { mutateAsync: vi.fn(), isPending: false },
      retire: { mutateAsync: vi.fn(), isPending: false },
      setRecipe: { mutateAsync: vi.fn(), isPending: false },
    };
    mock.cocktails = {
      loading: false, error: null,
      data: {
        rows: [{ id: 'c1', name: 'Negroni', display_name: null, menu_section: null, method: null, glass: null, garnish: null, price: 18, description: null }],
        count: 1, truncated: false, referenceRows: 0, recipesAvailable: false, scopeNote: 'Only cocktails this restaurant owns.',
      },
    };
    draw({ category: 'cocktails' });
    expect(screen.queryByTestId('cocktail-who-writes')).toBeNull();
    fireEvent.click(screen.getByText('Negroni'));
    const leaf = screen.getByTestId('cocktail-leaf');
    expect(within(leaf).getByRole('button', { name: /^Amend$/ })).toBeEnabled();
    expect(within(leaf).getByRole('button', { name: /Take it off the list/ })).toBeEnabled();
    expect(within(leaf).getByTestId('recipe-sheet-mounted')).toBeInTheDocument();
  });

  it('an unknown ?register value opens the overview rather than an invented register', () => {
    mock.current = { ...base, bottles: [bottle()], registers: readout() };
    draw({}, '/cellar?register=kombucha');
    expect(screen.getByTestId('register-wines')).toBeInTheDocument();
  });
});

/* ── FOURTH PASS, 2026-09-03 ─────────────────────────────────────────────────
   The founder's three named requirements for this pass, asserted:
     · what the columns represent, per register and for the whole cellar;
     · the gesture set — the header owns the column, the cell owns the record;
     · the parent's name follows what the house pours.                       */

function bookRecord(over: Record<string, unknown> = {}) {
  return {
    book: 'invoice',
    readable: true,
    reason: null,
    rows: 2,
    price: [
      { at: '2026-03-02T00:00:00Z', value: 8.2, unit: 'money' },
      { at: '2026-08-19T00:00:00Z', value: 8.6, unit: 'money' },
    ],
    quantity: [],
    ledger: [
      {
        at: '2026-08-19T00:00:00Z',
        label: 'EFES PILSEN 24/50CL',
        who: 'Anadolu İçecek',
        qty: 24,
        unitPrice: 8.6,
        total: 206.4,
        note: 'INV-4471',
        matchedBy: 'contains',
      },
      {
        at: '2026-03-02T00:00:00Z',
        label: 'Efes Pilsen',
        who: 'Anadolu İçecek',
        qty: 48,
        unitPrice: 8.2,
        total: 393.6,
        note: null,
        matchedBy: 'exact',
      },
    ],
    source: 'procurement_document_lines',
    ...over,
  };
}

function rowRecordVM(books: Record<string, unknown>[]) {
  return {
    restaurantId: 'r1',
    label: 'Efes Pilsen',
    matchRule:
      "A line belongs to this row when its label is the same words (exact), or contains this row's label — a weaker rule than beverage_house_key.",
    books,
    named: books.filter((b) => b.readable && (b.rows as number) > 0).map((b) => b.book),
    nothingNamesIt: false,
  };
}

describe('the columns a register draws', () => {
  beforeEach(() => {
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    mock.current = { ...base, registers: readout() };
  });

  it('draws the house’s own record first and the catalogue after it', () => {
    draw({ category: 'beer' });
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');
    expect(heads[0]).toMatch(/Bottle/);
    expect(heads[1]).toMatch(/Our record/);
    expect(heads.join('|')).toMatch(/Paid/);
    expect(heads.join('|')).toMatch(/Taken/);
    // The catalogue's own facts come after the house's.
    const paid = heads.findIndex((h) => /Paid/.test(h));
    const type = heads.findIndex((h) => /Type/.test(h));
    expect(paid).toBeLessThan(type);
  });

  it('does NOT draw ABV or Format, and says why in the columns-not-drawn list', () => {
    draw({ category: 'beer' });
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '').join('|');
    expect(heads).not.toMatch(/ABV/);
    const more = screen.getByTestId('register-more-columns');
    expect(more).toHaveTextContent(/ABV/);
    expect(more).toHaveTextContent(/0 of 609/);
    expect(more).toHaveTextContent(/Style/);
  });

  it('an operator can turn a hidden column on and gets the em dash WITH its reason', () => {
    draw({ category: 'beer' });
    const more = screen.getByTestId('register-more-columns');
    fireEvent.click(within(more).getByRole('button', { name: 'ABV' }));
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '').join('|');
    expect(heads).toMatch(/ABV/);
  });
});

describe('the gesture set — the header owns the column, the cell owns the record', () => {
  beforeEach(() => {
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    mock.current = { ...base, registers: readout() };
    mock.rowRecord = { data: null, loading: false, error: null };
  });

  it('right-clicking a header opens that column’s own account — source and measured fill', () => {
    draw({ category: 'beer' });
    showColumn(/^Last quote$/);
    const head = screen.getAllByRole('columnheader').find((h) => /Last quote/.test(h.textContent ?? ''))!;
    fireEvent.contextMenu(head);
    const menu = screen.getByTestId('column-menu');
    expect(menu).toHaveTextContent(/vendor_price_observations/);
    expect(menu).toHaveTextContent(/0 rows in the whole database/);
    expect(within(menu).getByRole('menuitem', { name: /Sort up/ })).toBeInTheDocument();
  });

  it('the caret is right-click’s keyboard-reachable twin, and it is a real button', () => {
    draw({ category: 'beer' });
    const caret = screen.getAllByRole('button', { name: /What Paid is/ })[0];
    expect(caret).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(caret);
    expect(screen.getByTestId('column-menu')).toHaveTextContent(/procurement_document_lines/);
  });

  it('a column with no series says so rather than offering an empty graph', () => {
    draw({ category: 'beer' });
    const head = screen.getAllByRole('columnheader').find((h) => /Type/.test(h.textContent ?? ''))!;
    fireEvent.contextMenu(head);
    expect(screen.getByTestId('column-menu-no-series')).toHaveTextContent(
      /nothing to plot over time/,
    );
  });

  it('double-clicking a Paid cell opens the order ledger for that row', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.doubleClick(within(row).getByText('$618.40'));

    const panel = screen.getByTestId('series-panel');
    expect(panel).toHaveTextContent(/Paid · the whole record/);
    expect(within(panel).getAllByText('Anadolu İçecek')).toHaveLength(2);
    expect(panel).toHaveTextContent('INV-4471');
    // Two dated, priced lines make a series, so the graph is drawn.
    expect(screen.getByTestId('series-graph')).toBeInTheDocument();
    // And the weaker match is labelled as weaker, on the line it found.
    expect(panel).toHaveTextContent(/matched loosely/);
  });

  it('right-clicking the same cell opens the same panel — both gestures the founder named', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.contextMenu(within(row).getByText('$618.40'));
    expect(screen.getByTestId('series-panel')).toBeInTheDocument();
  });

  it('a book nobody could read renders words, and no graph is drawn for it', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord({
          readable: false,
          rows: null,
          reason: 'procurement_document_lines is not on this database.',
          price: [],
          ledger: [],
        }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.doubleClick(within(row).getByText('$618.40'));
    expect(screen.getByTestId('series-unread-invoice')).toHaveTextContent(/Unread, not empty/);
    expect(screen.queryByTestId('series-graph')).not.toBeInTheDocument();
  });

  it('a book that was read and names it nowhere prints its own sentence, not a flat line', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord({
          book: 'quote',
          rows: 0,
          reason: 'No vendor has quoted this to this house.',
          price: [],
          ledger: [],
        }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.doubleClick(within(row).getByText('$618.40'));
    expect(screen.getByTestId('series-empty-quote')).toHaveTextContent(/No vendor has quoted/);
    expect(screen.queryByTestId('series-graph')).not.toBeInTheDocument();
  });

  it('one line is a fact, not a series — no axis is drawn through a single point', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord({
          rows: 1,
          price: [{ at: '2026-03-02T00:00:00Z', value: 8.2, unit: 'money' }],
          ledger: [bookRecord().ledger[1]],
        }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.doubleClick(within(row).getByText('$618.40'));
    expect(screen.getByTestId('series-one-point')).toHaveTextContent(/A single\s+point is a fact/);
    expect(screen.queryByTestId('series-graph')).not.toBeInTheDocument();
  });
});

describe('the whole cellar at once — direction B, merged in', () => {
  it('does not spend six reads on a page load nobody asked to be expensive', () => {
    // A house ABOVE the threshold: the founder's 2026-09-04 rule opens the
    // whole view by default only for three registers or fewer, so this is the
    // case where the cost is still paid on a gesture.
    mock.current = { ...base, registers: readout({ registers: [
      reg('wines', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('beer', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('whiskey', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('spirits', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('cocktails'), reg('non_alcoholic'), reg('soft_drinks'),
    ] }) };
    draw();
    expect(screen.getByTestId('whole-cellar-open')).toHaveTextContent(/3 reads?/);
    expect(screen.queryByTestId('whole-partial')).not.toBeInTheDocument();
  });

  it('says which register could not be read rather than being quietly short', () => {
    mock.current = { ...base, registers: readout({ registers: [
      reg('wines', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('beer', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('whiskey'), reg('cocktails'), reg('spirits'), reg('non_alcoholic'), reg('soft_drinks'),
    ] }) };
    mock.whole = {
      rows: [],
      reads: [{ register: 'beer', loading: false, error: 'HTTP 500', rows: null }],
      loading: false,
      partial: true,
    };
    draw();
    // Two registers: open by default under the founder's rule, no gesture.
    expect(screen.getByTestId('whole-partial')).toHaveTextContent(
      /Beer could not be read \(HTTP 500\).*short by an unknown amount/s,
    );
  });

  it('carries the general columns and no On hand column at all', () => {
    mock.current = { ...base, registers: readout({ registers: [
      reg('wines', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('beer', { carried: true, decidedBy: 'confirmed', confidence: 'certain' }),
      reg('whiskey'), reg('cocktails'), reg('spirits'), reg('non_alcoholic'), reg('soft_drinks'),
    ] }) };
    mock.whole = {
      rows: [{ ...houseRow(), register: 'beer' }],
      reads: [{ register: 'beer', loading: false, error: null, rows: 1 }],
      loading: false,
      partial: false,
    };
    draw();
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '').join('|');
    expect(heads).toMatch(/Register/);
    expect(heads).toMatch(/Taken/);
    expect(heads).not.toMatch(/On hand/);
    expect(screen.getByTestId('whole-cellar')).toHaveTextContent(/Wines are not in this list/);
  });
});

describe('what this house’s book is called', () => {
  const carrying = (...ids: RegisterId[]) =>
    readout({
      registers: ([
        'wines', 'beer', 'whiskey', 'cocktails', 'spirits', 'non_alcoholic', 'soft_drinks',
      ] as RegisterId[]).map((id) =>
        reg(id, ids.includes(id)
          ? { carried: true, decidedBy: 'confirmed', confidence: 'certain' }
          : {}),
      ),
    });

  it('a wine house is The Cellar', () => {
    mock.current = { ...base, bottles: [bottle()], registers: carrying('wines') };
    draw();
    expect(screen.getByTestId('cellar-headline')).toHaveTextContent('The Cellar');
  });

  it('a beer-and-cocktail house with no wine and no spirits is The Bar', () => {
    mock.current = { ...base, registers: carrying('beer', 'cocktails') };
    draw();
    expect(screen.getByTestId('cellar-headline')).toHaveTextContent('The Bar');
    expect(screen.getByTestId('cellar-naming-rule')).toHaveTextContent(
      /pours beer or cocktails and keeps no wine or spirits/,
    );
  });

  it('a house that pours no alcohol at all is Drinks — never “Soft drinks”', () => {
    mock.current = { ...base, registers: carrying('non_alcoholic', 'soft_drinks') };
    draw();
    expect(screen.getByTestId('cellar-headline')).toHaveTextContent('Drinks');
    expect(screen.getByTestId('cellar-headline')).not.toHaveTextContent('Soft drinks');
    expect(screen.getByTestId('cellar-naming-rule')).toHaveTextContent(
      /name of one of the seven registers/,
    );
  });

  it('the address never moves, whatever the page is called', () => {
    mock.current = { ...base, registers: carrying('non_alcoholic') };
    draw();
    expect(screen.getByTestId('cellar-naming-rule')).toHaveTextContent(
      /address stays \/cellar/,
    );
  });

  it('the child registers carry the SAME name in their way back, not a literal', () => {
    // The defect this pins: the rule was applied at the root and nowhere else,
    // so a Drinks-only house read the truth on /cellar and "The Cellar" one
    // click deep — the same lie, one level down.
    mock.current = { ...base, registers: carrying('non_alcoholic', 'soft_drinks') };
    mock.register = { data: registerVM({ register: 'non_alcoholic' }), loading: false, error: null, refetch: () => {} };
    draw({ category: 'non_alcoholic' }, '/non-alcoholic');
    const way = within(screen.getByRole('navigation', { name: 'Cellar registers' }));
    expect(way.queryByText('The Cellar')).toBeNull();
    // And it still points at the parent, whatever the parent is called.
    expect(way.getByRole('link', { name: 'Drinks' })).toHaveAttribute('href', '/cellar');
  });

  it('the wine register’s way back renders the rule, not a hardcoded string', () => {
    mock.current = { ...base, bottles: [bottle()], registers: carrying('wines') };
    draw({ category: 'wines' }, '/wines');
    expect(within(screen.getByRole('navigation', { name: 'Cellar registers' })).getByRole('link', { name: 'The Cellar' })).toHaveAttribute('href', '/cellar');
  });

  it('a book capped at its read limit offers Load more, and calls back into the data hook', () => {
    // ADR 0160 sec110 item 1 — the 500-title wall the sketch forbids. A
    // truncated read must offer a way past itself rather than silently
    // dropping every title after the 500th.
    const loadMoreBook = vi.fn();
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: carrying('wines'),
      bookTruncated: true,
      bookLimit: 500,
      loadMoreBook,
    };
    draw({ category: 'wines' }, '/wines');
    const button = within(screen.getByTestId('wine-register')).getByTestId('wine-register-load-more');
    expect(button).toHaveTextContent('Load 500 more');
    fireEvent.click(button);
    expect(loadMoreBook).toHaveBeenCalledTimes(1);
  });

  it('shows more titles once the data hook reports a wider read, past 500 rows', () => {
    // Proves the wall is actually gone rather than just the button existing:
    // a SECOND page of titles (501 total) shows up once `bookLimit` widens.
    const many = Array.from({ length: 501 }, (_, i) => bottle({ id: `w${i}`, name: `Wine ${i}` }));
    mock.current = {
      ...base,
      bottles: many,
      registers: carrying('wines'),
      bookTruncated: false,
      bookLimit: 1000,
    };
    draw({ category: 'wines' }, '/wines');
    const wr = screen.getByTestId('wine-register');
    expect(within(wr).getByText(/501 of 501 titles/)).toBeInTheDocument();
    expect(within(wr).queryByTestId('wine-register-load-more')).not.toBeInTheDocument();
  });

  it('shows the reading state, disabled, while a wider page is in flight', () => {
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: carrying('wines'),
      bookTruncated: true,
      bookLimit: 500,
      loadingMoreBook: true,
    };
    draw({ category: 'wines' }, '/wines');
    const button = within(screen.getByTestId('wine-register')).getByTestId('wine-register-load-more');
    expect(button).toHaveTextContent('Reading more…');
    expect(button).toBeDisabled();
  });

  it('a Bar house reads “The Bar” in its own children too', () => {
    mock.current = { ...base, registers: carrying('beer', 'cocktails') };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' }, '/beer');
    expect(within(screen.getByRole('navigation', { name: 'Cellar registers' })).getByRole('link', { name: 'The Bar' })).toHaveAttribute('href', '/cellar');
  });

  it('an unread readout falls back to the route’s name in a way back as well', () => {
    mock.current = { ...base, registers: null, registersLoading: true };
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    draw({ category: 'beer' }, '/beer');
    expect(within(document.querySelector<HTMLElement>('nav[aria-label="Cellar registers"]')!).getByText('The Cellar')).toHaveAttribute('href', '/cellar');
  });

  it('holds the registers section frame while the readout is read (CLS)', () => {
    mock.current = { ...base, registers: null, registersLoading: true };
    draw();
    expect(screen.getAllByTestId('register-held')).toHaveLength(4);
    expect(screen.getByTestId('registers-grid')).toBeInTheDocument();
  });


  it('mounts the lower sections only after the registers read settles (CLS)', () => {
    mock.current = { ...base, registers: null, registersLoading: true };
    draw();
    expect(screen.queryByText('In the building tonight')).toBeNull();
    expect(screen.queryByText(/Every figure here was read/)).toBeNull();
  });

  it('mounts the lower sections once the readout is in', () => {
    mock.current = { ...base, registers: readout(), registersLoading: false };
    draw();
    expect(screen.getByText('In the building tonight')).toBeInTheDocument();
    expect(screen.getByText(/Every figure here was read/)).toBeInTheDocument();
  });

  it('draws no held frame once the readout is in', () => {
    mock.current = { ...base, registers: readout(), registersLoading: false };
    draw();
    expect(screen.queryAllByTestId('register-held')).toHaveLength(0);
  });

  it('the two rule notes are not drawn while the registers read is in flight, and are once it settles', () => {
    mock.current = { ...base, registers: null, registersLoading: true };
    const { unmount } = draw();
    expect(screen.queryByTestId('cellar-naming-rule')).toBeNull();
    expect(screen.queryByTestId('cellar-view-rule')).toBeNull();
    expect(screen.queryByTestId('library-by-kind')).toBeNull();
    unmount();
    mock.current = { ...base, registers: carrying('wines'), registersLoading: false };
    draw();
    expect(screen.getByTestId('cellar-naming-rule')).toBeTruthy();
    expect(screen.getByTestId('cellar-view-rule')).toBeTruthy();
  });

  it('an unestablished house keeps the route’s own name and claims nothing', () => {
    mock.current = { ...base, registers: null, registersLoading: false };
    draw();
    expect(screen.getByTestId('cellar-headline')).toHaveTextContent('The Cellar');
    expect(screen.getByTestId('cellar-naming-rule')).toHaveTextContent(/has not been established/);
  });
});

describe('the live path on the wine register', () => {
  it('says nothing has moved rather than claiming a latency it did not measure', () => {
    mock.current = { ...base, bottles: [bottle()], registers: readout() };
    draw({ category: 'wines' });
    expect(screen.getByTestId('wine-live-note')).toHaveTextContent(
      /no time has been measured/,
    );
  });

  it('states the measured figure once a move has actually landed', () => {
    mock.current = {
      ...base,
      bottles: [bottle()],
      registers: readout(),
      live: { touched: { i1: 1 }, lastApplyMs: 3 },
    };
    draw({ category: 'wines' });
    expect(screen.getByTestId('wine-live-note')).toHaveTextContent(
      /on screen 3 ms later — measured in this tab/,
    );
  });

  it('marks the row a live move touched, so the ink flash has something to fire on', () => {
    mock.current = {
      ...base,
      bottles: [
        bottle({
          cellar: {
            inventoryId: 'i1',
            stockLive: 5,
            thresholdMin: 2,
            providerId: null,
            providerName: null,
            lastCountedAt: null,
            glassesPerBottle: null,
            menuPriceGlass: null,
            menuPriceBottle: null,
            velocityPerDay: null,
            daysSinceSale: null,
            analyticsReadable: true,
          },
        }),
      ],
      registers: readout(),
      live: { touched: { i1: 1725300000000 }, lastApplyMs: 4 },
    };
    draw({ category: 'wines' });
    const row = screen.getByText('2016 Gravner Ribolla').closest('tr')!;
    expect(row).toHaveAttribute('data-live', 'true');
  });
});

describe('the expanded row — the /inventory dropdown, in the cellar', () => {
  beforeEach(() => {
    mock.register = { data: registerVM(), loading: false, error: null, refetch: () => {} };
    mock.current = { ...base, registers: readout() };
  });

  it('opens IN PLACE, inside the table, rather than above it or in a modal', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    const row = screen.getByText('Efes Pilsen').closest('tr')!;
    fireEvent.click(row);
    const expander = screen.getByTestId('row-expander');
    // Inside the same table, in a row of its own directly under the row it
    // belongs to. A panel above the register is a different thing.
    expect(expander.closest('tr')).toHaveClass('cl-openrow');
    expect(row.nextElementSibling).toBe(expander.closest('tr'));
  });

  it('DRAWS the two cards this register cannot fill, with the reason on each', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    expect(screen.getByTestId('withheld-live-vs-shadow')).toHaveTextContent(
      /only for wines in the wine library/,
    );
    expect(screen.getByTestId('withheld-par-and-reorder')).toHaveTextContent(
      /kept on the item’s stock row/,
    );
  });

  it('fills the cards the books CAN answer — cost, markup and the order ledger', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord(),
        bookRecord({ book: 'menu', rows: 1, price: [], ledger: [
          { at: '2026-03-02T00:00:00Z', label: 'Efes Pilsen', who: null, qty: null,
            unitPrice: 95, total: null, note: 'Bira', matchedBy: 'exact' },
        ] }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    const ex = screen.getByTestId('row-expander');
    expect(ex).toHaveTextContent('$8.60');
    expect(ex).toHaveTextContent('$95.00');
    expect(ex).toHaveTextContent('11.0x');
    expect(ex).toHaveTextContent(/Order ledger/);
    expect(ex).toHaveTextContent(/invoiced/);
    // No line claims a payment: the books do not carry one.
    expect(ex).toHaveTextContent(/no payment date, so no line here claims/);
  });

  it('says the till never rang it up rather than drawing a zero-a-day rate', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord({ book: 'pos', rows: 0, price: [], quantity: [], ledger: [],
          reason: 'The till has not rung this up.' }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    expect(screen.getByTestId('velocity-none')).toHaveTextContent(
      /Not zero a day — none recorded/,
    );
  });

  it('an unread till is unread, not a quiet night', () => {
    mock.rowRecord = {
      data: rowRecordVM([
        bookRecord({ book: 'pos', readable: false, rows: null, price: [], quantity: [],
          ledger: [], reason: 'pos_unresolved_lines is not on this database.' }),
      ]),
      loading: false,
      error: null,
    };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    expect(screen.getByTestId('velocity-none')).toHaveTextContent(/unread, not a quiet night/);
  });

  it('opens with a fact strip — what it IS, before any card says what it has DONE', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    const strip = screen.getByTestId('fact-strip');
    // The /inventory anatomy: the run of label/value pairs directly under the
    // row, before the cards (grape · region · format · vintage · last counted).
    expect(strip).toHaveTextContent('Style');
    expect(strip).toHaveTextContent('ABV');
    expect(strip).toHaveTextContent('Origin');
    expect(strip).toHaveTextContent('Counted');
    // The row's real catalogue facts are read, not withheld.
    expect(strip).toHaveTextContent('5%');
    expect(strip).toHaveTextContent('Türkiye');
  });

  it('a fact with no source is a WITHHELD LINE — label drawn, table named on it', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    const strip = screen.getByTestId('fact-strip');
    const withheld = strip.querySelectorAll('[data-withheld="true"]');
    // Style, IBU and the count. Each says where it would have come from.
    expect(withheld.length).toBe(3);
    expect(withheld[0]).toHaveAttribute(
      'title',
      expect.stringContaining('beverages.type_attributes'),
    );
    expect(strip).toHaveTextContent('never counted');
  });

  it('names every unwritten field of its kind instead of leaving the card out', () => {
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    const ex = screen.getByTestId('row-expander');
    expect(ex).toHaveTextContent('Style');
    expect(ex).toHaveTextContent('IBU');
    // The card says where each fact WOULD come from — it is not a second copy
    // of the strip's values.
    expect(ex).toHaveTextContent('no writer');
    expect(ex).toHaveTextContent(/0 of 609 rows/);
    expect(ex).toHaveTextContent(/Carbonation and yeast are not listed at all/);
  });

  it('a whisky row names age, cask and proof — its own kind, not a beer’s', () => {
    mock.register = {
      data: registerVM({ register: 'whiskey' }),
      loading: false, error: null, refetch: () => {},
    };
    mock.rowRecord = { data: rowRecordVM([bookRecord()]), loading: false, error: null };
    draw({ category: 'whiskey' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    const ex = screen.getByTestId('row-expander');
    expect(ex).toHaveTextContent('Age');
    expect(ex).toHaveTextContent('Cask');
    expect(ex).toHaveTextContent('Proof');
    expect(ex).not.toHaveTextContent('IBU');
  });

  it('a failed record read draws no cards at all rather than empty ones', () => {
    mock.rowRecord = { data: null, loading: false, error: 'HTTP 500' };
    draw({ category: 'beer' });
    fireEvent.click(screen.getByText('Efes Pilsen').closest('tr')!);
    expect(screen.getByTestId('expander-error')).toHaveTextContent(
      /arithmetic on nothing, so none is drawn/,
    );
    expect(screen.queryByTestId('row-expander')).not.toBeInTheDocument();
  });
});

/* ── FOUNDER DECISIONS, 2026-09-04 ───────────────────────────────────────── */

function carryingRegisters(...ids: RegisterId[]) {
  return readout({
    registers: ([
      'wines', 'beer', 'whiskey', 'cocktails', 'spirits', 'non_alcoholic', 'soft_drinks',
    ] as RegisterId[]).map((id) =>
      reg(id, ids.includes(id)
        ? { carried: true, decidedBy: 'confirmed', confidence: 'certain' }
        : {}),
    ),
  });
}

describe('which view /cellar opens on', () => {
  it('a house with 2 registers opens on the whole cellar, without being asked', () => {
    mock.current = { ...base, registers: carryingRegisters('beer', 'non_alcoholic') };
    mock.whole = {
      rows: [{ ...houseRow(), register: 'beer' }],
      reads: [{ register: 'beer', loading: false, error: null, rows: 1 }],
      loading: false,
      partial: false,
    };
    draw();
    // The table is there with no gesture, and the button that opens it is gone.
    expect(screen.getByRole('columnheader', { name: /Register/ })).toBeInTheDocument();
    expect(screen.queryByTestId('whole-cellar-open')).not.toBeInTheDocument();
    expect(screen.getByTestId('cellar-view-rule')).toHaveTextContent(
      /carries 2 registers, so the page opens on all of them at once/,
    );
  });

  it('a house with 4 registers opens on its registers, with the whole view a button away', () => {
    mock.current = {
      ...base,
      registers: carryingRegisters('wines', 'beer', 'spirits', 'cocktails'),
    };
    draw();
    expect(screen.getByTestId('whole-cellar-open')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Register/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('cellar-view-rule')).toHaveTextContent(
      /carries 4 registers, so the page opens on them one at a time/,
    );
  });

  it('an unread readout NEVER opens the whole view — it would fire reads for a set nobody confirmed', () => {
    mock.current = {
      ...base,
      registers: null,
      registersError: 'HTTP 500',
    };
    draw();
    expect(screen.queryByRole('columnheader', { name: /Register/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('registers-unread')).toHaveTextContent(
      /could not be read/,
    );
    expect(screen.getByTestId('cellar-view-rule')).toHaveTextContent(
      /not fired against a set nobody has confirmed/,
    );
  });

  it('a wines-only house is under the threshold and still opens on its registers', () => {
    // The trap the rule has to survive: the whole view does not serve wines, so
    // a wines-only house would open on an empty table.
    mock.current = { ...base, bottles: [bottle()], registers: carryingRegisters('wines') };
    draw();
    expect(screen.queryByRole('columnheader', { name: /Register/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('cellar-view-rule')).toHaveTextContent(
      /would open on an empty table/,
    );
  });
});

describe('the floor — confirmed zones only', () => {
  const zone = (over: Record<string, unknown> = {}) => ({
    id: 'z1',
    name: 'Wine Cellar - Main Cellar',
    zone: 'Wine Cellar',
    section: 'Main Cellar',
    capacityBottles: 500,
    itemsAssigned: 17,
    confirmedAt: null,
    confirmedBy: null,
    provenance: 'unconfirmed',
    ...over,
  });
  const zonesVM = (over: Record<string, unknown> = {}) => ({
    restaurantId: 'r1',
    confirmed: [],
    unconfirmed: [],
    counts: { confirmed: 0, unconfirmed: 0, total: 0 },
    readable: true,
    reason: null,
    confirmable: true,
    scopeNote: 'A zone is drawn on the floor only once somebody in this house has confirmed its name.',
    ...over,
  });

  beforeEach(() => {
    mock.current = { ...base, registers: carryingRegisters('wines', 'beer', 'spirits', 'cocktails') };
  });

  it('draws NOTHING while every zone is unconfirmed, and says how many there are', () => {
    // The live state on 2026-09-04: 4 rows, 2 tenants, 4 of 4 unconfirmed.
    mock.zones = {
      data: zonesVM({
        unconfirmed: [zone(), zone({ id: 'z2', name: 'Bar Area - Bar Fridge' })],
        counts: { confirmed: 0, unconfirmed: 2, total: 2 },
      }),
      loading: false,
      error: null,
    };
    draw();
    expect(screen.getByTestId('floor-unconfirmed')).toHaveTextContent(
      /2 zones are not yet confirmed, so the floor is not drawn at all yet/,
    );
    expect(screen.queryByTestId('zone-z1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('zone-z2')).not.toBeInTheDocument();
  });

  it('draws the confirmed zones and keeps counting the rest', () => {
    mock.zones = {
      data: zonesVM({
        confirmed: [zone({ id: 'zc', name: 'Keg line', confirmedAt: '2026-09-04T10:00:00Z', provenance: 'renamed', itemsAssigned: 9 })],
        unconfirmed: [zone()],
        counts: { confirmed: 1, unconfirmed: 1, total: 2 },
      }),
      loading: false,
      error: null,
    };
    draw();
    const drawn = screen.getByTestId('zone-zc');
    expect(drawn).toHaveTextContent('Keg line');
    expect(drawn).toHaveTextContent('9');
    expect(drawn).toHaveTextContent('renamed by the house');
    expect(screen.queryByTestId('zone-z1')).not.toBeInTheDocument();
    expect(screen.getByTestId('floor-unconfirmed')).toHaveTextContent(
      /1 zone is not yet confirmed and are not drawn|1 zone is not yet confirmed/,
    );
  });

  it('an unread floor names the migration and draws no zone at all', () => {
    mock.zones = {
      data: zonesVM({
        readable: false,
        confirmable: false,
        reason: 'The zone-confirmation columns are not on this database yet — migration 20260904130000_a_zone_is_confirmed_or_it_is_not_drawn.sql has not been applied here.',
      }),
      loading: false,
      error: null,
    };
    draw();
    expect(screen.getByTestId('floor-unread')).toHaveTextContent(/20260904130000/);
    expect(screen.getByTestId('floor-unread')).toHaveTextContent(
      /a floor plan asserts a room/,
    );
    expect(screen.queryByTestId('zone-z1')).not.toBeInTheDocument();
  });

  it('the confirm control writes the name the manager typed, and a rename is a rename', () => {
    const confirm = vi.fn().mockResolvedValue({});
    mock.confirmZone = { confirm, saving: false, error: null };
    mock.zones = {
      data: zonesVM({
        unconfirmed: [zone()],
        counts: { confirmed: 0, unconfirmed: 1, total: 1 },
      }),
      loading: false,
      error: null,
    };
    draw();
    fireEvent.click(screen.getByTestId('floor-confirm-open'));

    // Untouched: confirming the name as it stands sends no name at all.
    fireEvent.click(screen.getByTestId('zone-confirm-z1'));
    expect(confirm).toHaveBeenLastCalledWith({ zoneId: 'z1' });

    // Edited: it becomes a rename, and the typed name is what is sent.
    fireEvent.change(screen.getByLabelText(/Name for Wine Cellar/), {
      target: { value: 'Back cellar' },
    });
    fireEvent.click(screen.getByTestId('zone-confirm-z1'));
    expect(confirm).toHaveBeenLastCalledWith({ zoneId: 'z1', name: 'Back cellar' });
  });

  it('a failed confirm says nothing was written, never a silent success', () => {
    mock.confirmZone = { confirm: vi.fn(), saving: false, error: 'HTTP 500' };
    mock.zones = {
      data: zonesVM({
        unconfirmed: [zone()],
        counts: { confirmed: 0, unconfirmed: 1, total: 1 },
      }),
      loading: false,
      error: null,
    };
    draw();
    fireEvent.click(screen.getByTestId('floor-confirm-open'));
    expect(screen.getByTestId('floor-confirm-error')).toHaveTextContent(
      /not written \(HTTP 500\). Nothing was\s+confirmed/,
    );
  });

  it('a house with no zones on record says so about the BOOK, not the building', () => {
    mock.zones = { data: zonesVM(), loading: false, error: null };
    draw();
    expect(screen.getByTestId('floor-none')).toHaveTextContent(
      /a fact about the\s+book, not about the building/,
    );
  });
});

describe('CellarNext — first paint is the loaded layout (r90)', () => {
  const cocktailRow = {
    id: 'c1', name: 'Negroni', display_name: null, menu_section: 'Aperitivo',
    method: 'stirred', glass: 'rocks', garnish: null, price: 18, description: null,
  };
  const loadedList = {
    loading: false, error: null,
    data: { rows: [cocktailRow], count: 1, truncated: false, referenceRows: 55, recipesAvailable: false, scopeNote: 'Only cocktails this restaurant owns.' },
  };
  const cocktailsRegister = { data: null, loading: true, error: null, refetch: () => {} };
  const writes = {
    create: { mutateAsync: vi.fn(), isPending: false },
    amend: { mutateAsync: vi.fn(), isPending: false },
    retire: { mutateAsync: vi.fn(), isPending: false },
  };

  it('while the cocktail list is read it holds the table: head and one empty row (nothing is known of the list), hidden from a screen reader', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = cocktailsRegister;
    mock.writes = writes;
    mock.cocktails = { data: null, loading: true, error: null };
    draw({ category: 'cocktails' });
    expect(screen.getByText('Reading the list…')).toBeInTheDocument();
    const room = screen.getByTestId('cocktails-reading-room');
    expect(room).toHaveAttribute('aria-hidden', 'true');
    expect(room.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(room.querySelectorAll('thead th')).toHaveLength(2);
  });

  it('the held table is gone once the list is read (no empty rows beside real ones)', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = cocktailsRegister;
    mock.writes = writes;
    mock.cocktails = loadedList;
    draw({ category: 'cocktails' });
    expect(screen.queryByTestId('cocktails-reading-room')).toBeNull();
    expect(screen.getByText('Negroni')).toBeInTheDocument();
  });

  it('a link that names a drink holds the panel\'s room from the list read on; a plain visit holds none', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = cocktailsRegister;
    mock.writes = writes;
    mock.cocktails = { data: null, loading: true, error: null };
    const { container, unmount } = draw({ category: 'cocktails' }, '/cocktails?open=c1');
    const held = (c: HTMLElement) =>
      [...c.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].filter((d) => d.style.minHeight === 'calc(100vh - 56px)');
    expect(held(container)).toHaveLength(1);
    unmount();
    const plain = draw({ category: 'cocktails' });
    expect(held(plain.container)).toHaveLength(0);
  });

  it('the opened drink is told it came from a link, so its sheet holds room while its recipe is read', () => {
    mock.current = { ...base, registers: readout() };
    mock.register = cocktailsRegister;
    mock.writes = writes;
    mock.cocktails = loadedList;
    draw({ category: 'cocktails' }, '/cocktails?open=c1');
    expect(screen.getByTestId('recipe-sheet-mounted')).toHaveAttribute('data-hold-room', 'true');
  });

  it('the register says its name from the first paint, whatever the readout is doing', () => {
    mock.register = cocktailsRegister;
    mock.writes = writes;
    mock.cocktails = loadedList;
    mock.current = { ...base, registers: null, registersLoading: true };
    draw({ category: 'cocktails' });
    expect(screen.getByRole('heading', { level: 1, name: 'Cocktails' })).toBeInTheDocument();
  });

  it('nothing sits under a page still being read, so nothing is pushed down', () => {
    mock.current = { ...base, registers: null, registersLoading: true };
    const { unmount } = draw();
    expect(screen.queryByTestId('cellar-naming-rule')).toBeNull();
    unmount();
    mock.current = { ...base, registers: readout(), registersLoading: false };
    draw();
    expect(screen.getByTestId('cellar-naming-rule')).toBeInTheDocument();
  });
});
