/**
 * BottleLeaf — "what the library knows", and the legacy taste profile it no
 * longer draws.
 *
 * ADR 0160 sec110 Owed #4/#11 drew "the wine's own detail" (sketch 121's
 * `.band`: body, acidity, tannin, sweetness, aromas, the serving line) and a
 * composed wine sentence. ADR 0270 takes both off this page: every one of
 * those cells was written by the enrichment model, and ADR 0163 Q8 stops
 * showing them until P8 redoes them from real sources. It also drops "The
 * producer", the unsourced `producer_story` prose: a producer story is stated,
 * sourced or absent (ADR 0163:884-889).
 *
 * Scope: pure rendering off the notes fields, plus `toBottle`, which is where
 * the wire's legacy profile and producer prose are dropped. The order/inventory mutation paths are
 * `OrderCeremony.test.tsx`'s own file.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BottleLeaf from './BottleLeaf';
import { EM } from './cellar-format';
import { toBottle, type BottleVM, type CellarRow } from './useCellarNextData';

vi.mock('../../../hooks/queries/useInventoryQueries', () => ({
  useCreateInventoryItem: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../../../hooks/queries/useProviderQueries', () => ({
  useRecommendedProviders: () => ({ data: undefined, isError: false }),
}));
// The lock list (ADR 0193 round 3, L8): read, and empty unless a test says otherwise.
const listPriceLocks = vi.fn(async () => ({
  restaurantId: 'r1',
  generatedAt: '2026-09-21T12:00:00Z',
  readable: true,
  reason: null,
  scope: 'this house' as const,
  currentMenus: [],
  locks: [] as unknown[],
  counts: { open: 0, onCurrentMenu: 0, notOnCurrentMenu: 0, toReview: 0 },
  namesReadable: true,
  namesReason: null,
  markersReadable: true,
  markersReason: null,
}));
vi.mock('../../../services/api/pricing', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  listPriceLocks: () => listPriceLocks(),
}));
vi.mock('./useCellarNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCellarSettings: () => ({
    data: {
      restaurantId: 'r1',
      holdCeremony: 'hold',
      holdCeremonyConfigured: false,
      gazetteerMeasures: ['bottles'],
      gazetteerMeasuresConfigured: false,
      setBy: null,
      setAt: null,
      readable: true,
      readError: null,
    },
    loading: false,
    save: { mutateAsync: vi.fn(), isPending: false, isError: false, error: null },
  }),
}));

/** Every cell of the legacy profile, as `mapWine` sends it (wines.service.ts). */
const LEGACY_PROFILE = {
  body: 'full',
  acidity: 'medium-high',
  tannins: 'grippy',
  sweetness: 'dry',
  primaryAromas: ['plum', 'clove'],
  servingTempCelsius: 17,
  glassType: 'Bordeaux',
  decantingRecommended: true,
  agingPotentialYears: 8,
};

function bottle(over: Partial<BottleVM> = {}): BottleVM {
  return {
    id: 'w1',
    name: 'Boğazkere 2021',
    producer: 'Kavaklıdere',
    grape: 'Boğazkere',
    country: 'Türkiye',
    region: 'Diyarbakır',
    appellation: null,
    style: 'Red',
    vintage: 2021,
    listPrice: 62,
    marketPrice: null,
    bottleSizeMl: 750,
    tastingNotes: null,
    pairingNotes: null,
    imageUrl: null,
    knowledge: 'inferred',
    observedAt: null,
    cellar: null,
    beverageKind: 'wine',
    ...over,
  };
}

function mount(b: BottleVM) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <BottleLeaf bottle={b} providers={[]} vendorsError={null} restaurantId="r1" onClose={() => {}} />
    </QueryClientProvider>,
  );
}

function cellarRow(over: Partial<CellarRow> = {}): CellarRow {
  return {
    inventoryId: 'inv-1',
    stockLive: 9,
    thresholdMin: 12,
    providerId: null,
    providerName: null,
    lastCountedAt: null,
    glassesPerBottle: null,
    menuPriceGlass: null,
    menuPriceBottle: null,
    velocityPerDay: null,
    daysSinceSale: null,
    analyticsReadable: true,
    ...over,
  };
}

// Cellar lane, 2026-09-19 (the house price is menu_price_current since ADR
// 0193, 2026-09-21). The founder: "we're
// going to add a per house bottle price ... our library price will be just
// the average price." Two changes, one section: a new house-typed fact
// (`menuPriceBottle`, mirroring the existing `menuPriceGlass`), and the
// existing library figure relabelled from "List price" to "Market average"
// so a reader cannot mistake one for the other.
describe('BottleLeaf — bottle price vs. the library\'s market average', () => {
  it('labels the library figure "Market average", never "List price"', () => {
    mount(bottle());
    expect(screen.getByText('Market average')).toBeInTheDocument();
    expect(screen.queryByText('List price')).not.toBeInTheDocument();
  });

  it('shows this house\'s own bottle price once it is in the cellar and set — a DIFFERENT figure from the library\'s market average', () => {
    // Deliberately not 62 (the fixture's default listPrice): if the bottle
    // price fact ever fell back to the library figure, a coincidentally
    // equal value would hide it.
    mount(bottle({ listPrice: 62, cellar: cellarRow({ menuPriceBottle: 65 }) }));
    const facts = screen.getByTestId('bottle-leaf-fact-set');
    expect(within(facts).getByText('Bottle price (this house)')).toBeInTheDocument();
    expect(within(facts).getByText('$65.00')).toBeInTheDocument();
    // The library figure is still shown too, under its own, different label —
    // this house's price never replaces it, and the two numbers differ.
    const marketAvgDd = within(facts).getByText('Market average (bottle)').nextElementSibling!;
    expect(marketAvgDd).toHaveTextContent('$62.00');
  });

  it('shows the em dash, and the "set one in Inventory" note, when no bottle price is recorded', () => {
    mount(bottle({ cellar: cellarRow({ menuPriceBottle: null, menuPriceGlass: 15 }) }));
    const facts = screen.getByTestId('bottle-leaf-fact-set');
    const bottlePriceDd = within(facts).getByText('Bottle price (this house)').nextElementSibling!;
    expect(bottlePriceDd).toHaveTextContent(EM);
    expect(screen.getByText(/No by-the-bottle price recorded on this row/)).toBeInTheDocument();
    // The glass note is independent: set here, so it must NOT also claim no
    // glass price is recorded — the two facts are not fate-shared.
    expect(screen.queryByText(/No by-the-glass price recorded/)).not.toBeInTheDocument();
  });

  it('never uses the library\'s market average as a fallback for an unset house bottle price', () => {
    // bottle.listPrice (the library figure) is a real, non-null number here —
    // if the bottle-price fact ever fell back to it, this test would not
    // catch a `?? bottle.listPrice`-shaped regression by accident.
    mount(bottle({ listPrice: 92, cellar: cellarRow({ menuPriceBottle: null }) }));
    const facts = screen.getByTestId('bottle-leaf-fact-set');
    const bottlePriceDd = within(facts).getByText('Bottle price (this house)').nextElementSibling!;
    expect(bottlePriceDd).not.toHaveTextContent('92');
  });
});

describe('BottleLeaf — a locked house price is said beside the price (ADR 0193 round 3, L8)', () => {
  it('says the lock on this row, read from the lock list', async () => {
    listPriceLocks.mockResolvedValueOnce({
      ...(await listPriceLocks()),
      locks: [
        {
          lockId: 'lk-1',
          inventoryId: 'inv-1',
          kind: 'bottle',
          lockedPrice: 65,
          lockedAt: '2026-09-21T10:00:00Z',
          ageDays: 0,
          note: null,
          movedFromLockId: null,
          lockedBy: { userId: 'u-1', name: 'Ayse' },
          wine: { name: 'Boğazkere', vintage: 2021, masterWineId: 'w1', active: true, housePrice: 65 },
          dormant: false,
          menuPrice: null,
          markers: [],
          advice: null,
          adviceUnknownReason: null,
        },
      ],
    });
    mount(bottle({ cellar: cellarRow({ inventoryId: 'inv-1', menuPriceBottle: 65 }) }));
    expect(await screen.findByTestId('bottle-leaf-lock-bottle')).toHaveTextContent(
      'The bottle price is locked at $65.00 at this house, by Ayse since 2026-09-21.',
    );
  });
});

describe('BottleLeaf — the legacy profile is not drawn (ADR 0270)', () => {
  it('drops the wire\'s legacy profile in the view-model, so nothing on the page can render it', () => {
    const vm = toBottle(
      { id: 'w1', name: 'Boğazkere 2021', structure: LEGACY_PROFILE } as unknown as Parameters<typeof toBottle>[0],
      new Map(),
    );
    expect('structure' in vm).toBe(false);
    expect(JSON.stringify(vm)).not.toMatch(/dry|grippy|plum|Bordeaux/);
  });

  // Both of the notes section's paths: no written note, and a written note
  // with its provenance line. The old page leaked the profile on each.
  it.each([
    ['with no written note', {}],
    ['beside a written note', { tastingNotes: 'Dark fruit.', knowledge: 'known' as const }],
  ])('draws none of it %s, even from a bottle object that still carries it', (_case, over) => {
    mount({ ...bottle(over), structure: LEGACY_PROFILE } as unknown as BottleVM);
    const leaf = screen.getByTestId('bottle-leaf');
    expect(screen.queryByTestId('wine-structure')).not.toBeInTheDocument();
    expect(screen.queryByText("The wine's own detail")).not.toBeInTheDocument();
    for (const label of ['Body', 'Acidity', 'Tannin', 'Sweetness']) {
      expect(within(leaf).queryByText(label)).not.toBeInTheDocument();
    }
    // Text node by text node: `leaf.textContent` glues neighbours together
    // ("dry" + "recalled" reads "dryrecalled"), which hides a leaked word
    // from a word-boundary match.
    const texts: string[] = [];
    const walker = document.createTreeWalker(leaf, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? '');
    for (const word of [/\bdry\b/, /grippy/, /medium-high/, /plum/, /Bordeaux glass/, /Typical aromas/, /-bodied wine/]) {
      expect(texts.filter((t) => word.test(t))).toEqual([]);
    }
  });

  it('puts nothing in its place — no "not recorded" line, since the value is recorded and only withheld', () => {
    mount(bottle());
    expect(screen.queryByTestId('wine-structure-none')).not.toBeInTheDocument();
    expect(screen.queryByText(/How to serve it is not recorded/)).not.toBeInTheDocument();
  });
});

describe('BottleLeaf — unsourced producer prose is not drawn (ADR 0270)', () => {
  const PROSE = 'Founded in 1890 by the Fixture family on the river terraces.';

  it('drops the wire\'s producer prose in the view-model', () => {
    const vm = toBottle(
      { id: 'w1', name: 'Boğazkere 2021', description: PROSE } as unknown as Parameters<typeof toBottle>[0],
      new Map(),
    );
    expect('description' in vm).toBe(false);
    expect(JSON.stringify(vm)).not.toMatch(/Founded in 1890/);
  });

  it.each([
    ['with no written note', {}],
    ['beside a written note', { tastingNotes: 'Dark fruit.', knowledge: 'known' as const }],
  ])('draws no "The producer" block %s, even from a bottle object that still carries it', (_case, over) => {
    mount({ ...bottle(over), description: PROSE } as unknown as BottleVM);
    expect(screen.queryByText('The producer')).not.toBeInTheDocument();
    expect(screen.queryByText(/Founded in 1890/)).not.toBeInTheDocument();
  });

  it('shows the plain "no notes" message when producer prose is all the row has', () => {
    mount({ ...bottle(), description: PROSE } as unknown as BottleVM);
    expect(screen.getByText(/The library holds no notes for this bottle/)).toBeInTheDocument();
  });
});

describe('BottleLeaf — "what the library knows"', () => {
  it('shows a written note with its provenance mark', () => {
    mount(bottle({ tastingNotes: 'Dark fruit, firm tannin.' }));
    expect(screen.getByText('Dark fruit, firm tannin.')).toBeInTheDocument();
    expect(screen.getByText('reasoned')).toBeInTheDocument();
  });

  it('marks a recalled note as recalled and unchecked, without the seal that means approved', () => {
    mount(bottle({ tastingNotes: 'Dark fruit, firm tannin.', knowledge: 'known' }));
    const chip = screen.getByText('recalled');
    expect(chip).toHaveAttribute('data-seal', 'false');
    expect(screen.getByText(/not checked against a label or a source/)).toBeInTheDocument();
    expect(screen.queryByText(/recorded facts/)).not.toBeInTheDocument();
  });

  it('shows the plain "no notes" message when there is no written note — a legacy profile does not count as one', () => {
    mount({ ...bottle(), structure: LEGACY_PROFILE } as unknown as BottleVM);
    expect(screen.getByText(/The library holds no notes for this bottle/)).toBeInTheDocument();
  });
});
