/**
 * Par bars play their fill once, for the rows the first window drew, and a
 * finished entrance is released (r111 g6): a row a scroll mounts is still, the
 * fill rules hold no `both` or `forwards`, and reduced motion covers the bar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import InventoryTable, { GROUP_PX, ROW_PX, type InventoryTableProps } from './InventoryTable';
import { type InvRow } from './useInventoryNextData';

const drawsOf = vi.hoisted(() => new Map<string, number>());
vi.mock('../command/HousePriceCell', () => ({
  HousePriceCell: ({ bottle, inventoryId }: { bottle: number | null; inventoryId?: string }) => {
    drawsOf.set(String(inventoryId), (drawsOf.get(String(inventoryId)) ?? 0) + 1);
    return <span data-testid="price-cell">{bottle}</span>;
  },
}));
vi.mock('./NameThisWine', () => ({ NameHint: () => null }));

function row(over: Partial<InvRow> = {}): InvRow {
  return {
    id: 'i1',
    rollupReadable: true,
    locationsReadable: true,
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
    openMl: null,
    zones: [{ locationId: 'z1', qty: 12 }],
    providerId: null,
    providerName: null,
    standing: 'above',
    active: true,
    ...over,
  };
}

const N = 1200;
const many = (over: (i: number) => Partial<InvRow> = () => ({})): InvRow[] =>
  Array.from({ length: N }, (_, i) => row({ id: `i${i}`, wineId: `w${i}`, name: `Good ${i}`, ...over(i) }));

function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes('767'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const base: Omit<InventoryTableProps, 'rows'> = {
  openId: null,
  onToggle: vi.fn(),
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

/** Put the list's top `y` px above the screen's top, as a scrolled page does. */
function scrollTo(selector: string, y: number) {
  const el = document.querySelector(selector) as HTMLElement;
  el.getBoundingClientRect = () => ({ top: -y, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: -y, toJSON: () => ({}) });
  window.dispatchEvent(new Event('scroll'));
}

const original = window.matchMedia;
afterEach(() => {
  cleanup();
  window.matchMedia = original;
});

const css = () => readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/inventory-next.css'), 'utf8');
const bar = (id: string) => screen.getByTestId(`inv-row-${id}`).querySelector('.iv-parbar > i') as HTMLElement;

describe('par bars do not replay on scroll', () => {
  beforeEach(() => setPhone(false));

  it('a row of the first window plays the fill; a row a scroll mounts is still', async () => {
    draw(many());
    expect(bar('i0').hasAttribute('data-still')).toBe(false);
    scrollTo('.iv-tablewrap', 1000 * ROW_PX);
    await waitFor(() => expect(screen.getByTestId('inv-row-i1000')).toBeTruthy());
    expect(bar('i1000').getAttribute('data-still')).toBe('true');
  });

  it('the fill rule and the card entrance hold no both or forwards, and a still bar has no animation', () => {
    const c = css();
    const fill = c.match(/animation:\s*iv-parfill[^;]*;/)?.[0] ?? '';
    const card = c.match(/animation:\s*ivc-in[^;]*;/)?.[0] ?? '';
    expect(fill).not.toBe('');
    expect(card).not.toBe('');
    expect(fill).not.toMatch(/\b(both|forwards)\b/);
    expect(card).not.toMatch(/\b(both|forwards)\b/);
    expect(card).toMatch(/\bbackwards\b/);
    expect(c).toMatch(/\.iv-parbar > i\[data-still='true'\]\s*\{\s*animation:\s*none;/);
  });

  it('a saved count moves the bar on transform alone', () => {
    const block = css().match(/\.iv-parbar > i \{[^}]*\}/)?.[0] ?? '';
    expect(block).toMatch(/transition:\s*transform 240ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
  });

  it('the reduced block still kills animation and transition under the page, (the bar is a descendant of the page)', () => {
    const c = css();
    const reduced = c.slice(c.indexOf('@media (prefers-reduced-motion: reduce)'));
    const block = reduced.slice(0, reduced.indexOf('}\n}') + 3);
    expect(block).toMatch(/\.iv-page \*,/);
    expect(block).toMatch(/animation:\s*none !important/);
    expect(block).toMatch(/transition:\s*none !important/);
  });
});
