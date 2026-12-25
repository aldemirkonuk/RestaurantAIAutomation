/**
 * /inventory on a phone (critic c2 P0-2): the table hands its rows to two-line
 * cards below 768 px, a tap opens the same drawer, and the touch rules (44 px
 * chips, 16 px fields) live in the stylesheet this page loads.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import InventoryTable, { type InventoryTableProps } from './InventoryTable';
import { toRow, type InvRow } from './useInventoryNextData';

vi.mock('../command/HousePriceCell', () => ({
  HousePriceCell: ({ bottle }: { bottle: number | null }) => <span data-testid="price-cell">{bottle}</span>,
}));
vi.mock('./NameThisWine', () => ({ NameHint: () => null }));

function row(over: Partial<InvRow> = {}): InvRow {
  return {
    id: 'i1',
    wineId: 'w1',
    name: 'Gravner Ribolla',
    libraryName: null,
    producer: 'Gravner',
    type: 'orange',
    kind: 'wine',
    vintage: 2016,
    grape: null,
    bottleSizeMl: 750,
    stock: 12,
    shadow: 0,
    par: 4,
    reorderPoint: null,
    analyticsReadable: true,
    velocity: 1,
    runway: 12,
    daysSinceSale: 1,
    deadStock: false,
    usageSource: null,
    usageSince: null,
    usageUntil: null,
    usageQty: null,
    bottle: 92,
    glass: 18,
    pourMl: 150,
    wac: 40,
    costProvenance: 'invoice',
    value: 480,
    lastCountedAt: null,
    rollupReadable: true,
    locationsReadable: true,
    openMl: null,
    zones: [{ locationId: 'z1', qty: 12 }],
    providerId: null,
    providerName: null,
    standing: 'above',
    active: true,
    ...over,
  };
}

function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes('767'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const toggle = vi.fn();
const base: Omit<InventoryTableProps, 'rows'> = {
  openId: null,
  onToggle: toggle,
  canManage: false,
  currency: { state: 'recorded', code: 'EUR' },
  zoneName: () => 'Cellar',
  locations: [],
  locationsUnavailable: false,
  providers: [],
  providersError: null,
  restaurantId: 'r1',
  advice: { status: 'loading' },
  onPriceChanged: vi.fn(),
  grouped: false,
};

const draw = (rows: InvRow[], over: Partial<InventoryTableProps> = {}) =>
  render(<InventoryTable {...base} rows={rows} {...over} />);

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
  toggle.mockClear();
});

describe('/inventory on a phone', () => {
  beforeEach(() => setPhone(true));

  it('a link to a late good keeps its card drawn once the first cards are measured at their real height', () => {
    // A card with the Used in row is 109 px (64 + 44 + the rule). The window is sized for that from the first
    // paint, so measuring the drawn cards does not move it off the good a link named.
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 109 });
    try {
      draw(Array.from({ length: 1200 }, (_, n) => row({ id: `i${n}`, name: `Good ${n}` })), { openId: 'i1100' });
      expect(screen.getByTestId('inv-row-i1100')).toBeTruthy();
    } finally {
      if (was) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', was);
    }
  });

  it('draws a good as two lines in a card, not a table row', () => {
    draw([row()]);
    expect(screen.queryByTestId('inventory-table')).toBeNull();
    const card = screen.getByTestId('inv-row-i1');
    expect(within(card).getByText('Gravner Ribolla')).toBeTruthy();
    expect(within(card).getByText('12 live · par 4')).toBeTruthy();
    expect(card.textContent).toContain('92');
  });

  it('animates only the first 6 cards; card 7 on renders still', () => {
    draw(Array.from({ length: 12 }, (_, n) => row({ id: `r${n}`, name: `Good ${n}` })));
    for (let n = 0; n < 6; n += 1) expect(screen.getByTestId(`inv-row-r${n}`).hasAttribute('data-still')).toBe(false);
    for (let n = 6; n < 12; n += 1) expect(screen.getByTestId(`inv-row-r${n}`).getAttribute('data-still')).toBe('true');
    const css = readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/inventory-next.css'), 'utf8');
    expect(css).toMatch(/\.ivc-card\[data-still='true'\]\s*\{\s*animation:\s*none;/);
  });

  it('a food-only house shows each food by its own name, not "Unnamed"', () => {
    const foods = [
      toRow({ id: 'f1', wineId: null, display_name: 'Arborio rice', stockLive: 4, thresholdMin: 2 } as never, null),
      toRow({ id: 'f2', wineId: null, displayName: 'Olive oil', stockLive: 1, thresholdMin: 2 } as never, null),
    ];
    draw(foods);
    expect(within(screen.getByTestId('inv-row-f1')).getByText('Arborio rice')).toBeTruthy();
    expect(within(screen.getByTestId('inv-row-f2')).getByText('Olive oil')).toBeTruthy();
    expect(screen.queryByText(/Unnamed/)).toBeNull();
  });

  it('says the status in a word a reader can hear, and shows it when it needs you', () => {
    draw([row({ id: 'a', standing: 'above' }), row({ id: 'b', name: 'Low one', standing: 'below', stock: 1 })]);
    expect(within(screen.getByTestId('inv-row-a')).getByText('Above par').className).toContain('iv-sr');
    expect(within(screen.getByTestId('inv-row-b')).getByText('Below par').className).toContain('ivc-word');
  });

  it('shows an unread count as a dash, never zero', () => {
    draw([row({ stock: null, par: null, standing: 'unknown' })]);
    expect(screen.getByText('— live · par —')).toBeTruthy();
  });

  it('opens the drawer from the tap and says it is open', () => {
    const { rerender } = draw([row()]);
    fireEvent.click(screen.getByRole('button', { name: /Gravner Ribolla/ }));
    expect(toggle).toHaveBeenCalledWith('i1');
    rerender(<InventoryTable {...base} rows={[row()]} openId="i1" />);
    expect(screen.getByRole('button', { name: /Gravner Ribolla/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the group heads of "Needs you first"', () => {
    draw([row({ id: 'o', standing: 'out', stock: 0 }), row({ id: 'k' })], { grouped: true });
    expect(screen.getByRole('heading', { name: /^Out/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Everything else, by runway' })).toBeTruthy();
  });

  it('lets a manager set the price from the card and shows a reader the figure', () => {
    const { unmount } = draw([row()], { canManage: true });
    expect(screen.getByTestId('price-cell')).toBeTruthy();
    unmount();
    draw([row()]);
    expect(screen.queryByTestId('price-cell')).toBeNull();
  });

  it('selects from a 44 px checkbox beside the card', () => {
    const onSelect = vi.fn();
    draw([row()], { selected: new Set<string>(), onSelect, onSelectAll: vi.fn() });
    fireEvent.click(screen.getByLabelText('Select Gravner Ribolla'));
    expect(onSelect).toHaveBeenCalledWith('i1');
  });
});

describe('/inventory on a wide screen', () => {
  it('keeps the table', () => {
    setPhone(false);
    draw([row()]);
    expect(screen.getByTestId('inventory-table')).toBeTruthy();
    expect(screen.queryByTestId('inventory-cards')).toBeNull();
  });
});

describe('the touch rules', () => {
  const here = (f: string) => readFileSync(resolve(process.cwd(), 'src/pages/inventory/next', f), 'utf8');
  const css = here('inventory-next.css');
  const touch = css.slice(css.indexOf('touch: 44 px targets'));

  it('raises the chips to 44 px and fields to 16 px on a phone or a coarse pointer', () => {
    const block = touch.slice(0, touch.indexOf('phone: the filter chips'));
    expect(block).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\)/);
    expect(block).toMatch(/\.iv-page \.iv-chip,[\s\S]*?min-height: 44px/);
    expect(block).toMatch(/\.iv-page \.iv-field,[\s\S]*?font-size: 16px/);
  });

  it('gives the price button and its editor fields 44 px and 16 px on a card', () => {
    const block = touch.slice(0, touch.indexOf('phone: the filter chips'));
    expect(block).toMatch(/\.iv-page \.ivc-price button,\s*\.iv-page \.ivc-price input \{\s*min-height: 44px;/);
    expect(block).toMatch(/\.iv-page \.ivc-price input \{\s*font-size: 16px;/);
  });

  it('moves only transform and opacity, and never says transition: all', () => {
    expect(css).not.toMatch(/transition:\s*all/);
    const cards = css.slice(css.indexOf('phone cards:'));
    expect(cards).toMatch(/transition: transform var\(--dur-press\)/);
    expect(cards).toMatch(/@keyframes ivc-in \{\s*from \{\s*opacity: 0;\s*transform: translateY\(6px\);/);
  });

  it("what replaces a 'Reading' note arrives on a fade, and reduced motion has none", () => {
    const drawer = here('item-drawer.css');
    expect(drawer).toMatch(/\.ivd-arrive \{\s*[^}]*animation: ivd-ev-in var\(--dur-hover\)/);
    expect(drawer).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.ivd-arrive \{\s*animation: none;/);
    expect(here('NutritionCard.tsx').match(/ivn ivd-arrive/g)?.length).toBe(2);
    expect(here('ItemUsedIn.tsx').match(/className="ivd-arrive"/g)?.length).toBe(2);
  });

  it('lets the drawer be a bottom sheet at 639 px and below', () => {
    const drawer = here('item-drawer.css');
    expect(drawer).toMatch(/@media \(min-width: 640px\) and \(max-width: 767px\) \{\s*\.mdv-ovl\.mdv-ovl--sheet/);
    expect(here('ItemDrawer.tsx')).not.toMatch(/detents=\{\['full'\]\}\s*\n\s*className="iv-drawer"/);
  });
});

describe('the 44 px tap rule at 640px and below (r81 walk, finding 3)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/inventory-next.css'), 'utf8');
  const block = css.slice(css.indexOf('phone: the drawer\'s small controls'));
  const phone = block.slice(block.indexOf('@media (max-width: 640px) {'), block.indexOf('/* ── phone: the filter chips'));
  it('the drawer Close, "All the evidence" and "Read again" take min-height 44', () => {
    expect(phone).toMatch(/\.iv-drawer \.mdv-ovl__close,\s*\.iv-drawer \.iv-linkish\s*\{[^}]*min-height:\s*44px/);
    expect(phone).toMatch(/\.iv-drawer \.mdv-ovl__close\s*\{\s*min-width:\s*44px/);
  });
  it('the row checkbox label is a 44 x 44 hit area', () => {
    expect(phone).toMatch(/\.ivc-pick\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px/);
  });
});

describe('a card says how many recipes use the good (r107 g2)', () => {
  beforeEach(() => setPhone(true));
  const used = (id = 'i1') => screen.getByTestId(`inv-usedin-${id}`);

  it('a count is a chip that opens the sheet on its Used in group, and not the plain toggle', () => {
    const onUsedIn = vi.fn();
    draw([row({ usedIn: 3 })], { onUsedIn });
    expect(used().textContent).toBe('Used in 3 recipes');
    fireEvent.click(used());
    expect(onUsedIn).toHaveBeenCalledWith('i1');
    expect(toggle).not.toHaveBeenCalled();
  });

  it('one recipe is singular', () => {
    draw([row({ usedIn: 1 })], { onUsedIn: vi.fn() });
    expect(used().textContent).toBe('Used in 1 recipe');
  });

  it('0 is said as 0, in plain words with nothing to open', () => {
    draw([row({ usedIn: 0 })], { onUsedIn: vi.fn() });
    expect(used().textContent).toBe('Used in 0 recipes');
    expect(used().tagName).not.toBe('BUTTON');
  });

  it('a read that has not landed says so and is not 0', () => {
    draw([row({ usedIn: undefined })], { onUsedIn: vi.fn() });
    expect(used().textContent).toBe('Used in: not read yet');
    expect(used().textContent).not.toMatch(/\b0\b/);
  });

  it('a read that failed says it could not be read and is not 0', () => {
    draw([row({ usedIn: null })], { onUsedIn: vi.fn() });
    expect(used().textContent).toBe('Used in: could not be read');
    expect(used().textContent).not.toMatch(/\b0\b/);
  });

  it('the chip is a 44 px target', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/inventory-next.css'), 'utf8');
    expect(css).toMatch(/\.ivc-used \{[^}]*min-height: 44px;[^}]*min-width: 44px;/);
  });
});
