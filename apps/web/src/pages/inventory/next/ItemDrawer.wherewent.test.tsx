/**
 * Where it went (r113 inventory g1): the Usage card's evidence lists what took
 * the stock over the 30 house days, from the activity door's `split`. Each
 * drink links to its recipe, a gone drink is named in words (never its id),
 * a truncated read withholds the total, a food says dishes are not drawn yet,
 * and nothing here animates on its own (it rides ivd-ev-in; numbers snap).
 */
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ItemActivity } from '../../../services/api/inventory';

const inv = vi.hoisted(() => ({ activity: vi.fn() }));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemActivity: inv.activity,
}));

import { WhereItWent, NO_DISH_SALE } from './WhereItWent';

const NEGRONI = 'c0c0c0c0-0000-0000-0000-000000000001';
const GONE = 'c0c0c0c0-0000-0000-0000-000000000002';

function activity(split: ItemActivity['split']): ItemActivity {
  return { daily: [], heat: [], totalOut28d: 0, totalIn28d: 0, includes: { out: '', in: '', window: '' }, split };
}

async function draw(split: ItemActivity['split'], food = false) {
  inv.activity.mockResolvedValue(activity(split));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <WhereItWent restaurantId="r1" id="i1" uom="ml" food={food} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.findByTestId('where-it-went');
}

describe('Where it went', () => {
  it('lists each drink with a link to its recipe, the till, write-offs and counts, and the total they add to', async () => {
    const box = await draw({
      total: 860,
      truncated: false,
      namesReadable: true,
      groups: [
        { kind: 'drink', cocktailId: NEGRONI, name: 'Negroni', qty: 500 },
        { kind: 'till', qty: 300 },
        { kind: 'void_before_window', qty: -50 },
        { kind: 'wasted', qty: 150 },
        { kind: 'over', qty: -40 },
      ],
    });
    expect(box.textContent).toContain('860 ml in the last 30 days');
    const link = screen.getByRole('link', { name: 'Negroni' });
    expect(link.getAttribute('href')).toBe(`/cocktails?open=${NEGRONI}`);
    expect(box.textContent).toContain('Sold as itself at the till');
    expect(box.textContent).toContain('Given back by a void, sale before the window');
    expect(box.textContent).toContain('Written off');
    expect(box.textContent).toContain('Found over');
    expect(box.querySelectorAll('li')).toHaveLength(5);
  });

  it('a drink no longer on the list is said in words, never its id; an unread name is said as unread', async () => {
    const box = await draw({ total: 10, truncated: false, namesReadable: true, groups: [{ kind: 'drink', cocktailId: GONE, name: null, qty: 10 }] });
    expect(box.textContent).toContain('A drink no longer on the list');
    expect(box.textContent).not.toContain(GONE);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('a failed name read is not called a gone drink', async () => {
    const box = await draw({ total: 10, truncated: false, namesReadable: false, groups: [{ kind: 'drink', cocktailId: GONE, name: null, qty: 10 }] });
    expect(box.textContent).toContain('A drink whose name could not be read');
  });

  it('a truncated read withholds the total and says so', async () => {
    // Even a door that sent a figure with a truncated read is not believed.
    const box = await draw({ total: 30, truncated: true, namesReadable: true, groups: [{ kind: 'till', qty: 30 }] });
    expect(box.textContent).toContain('only the newest 50,000 movements were read, so no total is claimed');
    expect(box.textContent).not.toMatch(/in the last 30 days/);
  });

  it('a food whose split has no dish says so about these 30 days, and never that dishes do not draw', async () => {
    const food = await draw({ total: 0, truncated: false, groups: [] }, true);
    expect(food.textContent).toContain(NO_DISH_SALE);
    expect(food.textContent).not.toContain('does not draw');
    expect(food.textContent).toContain('nothing left the shelf in these 30 days');
  });

  it('a food a dish drew is never told that no dish sale took it', async () => {
    const food = await draw({ total: 460, truncated: false, groups: [{ kind: 'dish', qty: 460 }] }, true);
    expect(food.textContent).toContain("Through a dish's recipe");
    expect(food.textContent).not.toContain(NO_DISH_SALE);
    expect(food.textContent).not.toContain('does not draw');
  });

  it('a drink good is not told about dishes', async () => {
    const drink = await draw({ total: 0, truncated: false, groups: [] }, false);
    expect(drink.textContent).not.toContain(NO_DISH_SALE);
  });

  it('a bottle opened by pours is not "sold at the till"; the drinks that drew its ml sit under it, unread is said', async () => {
    const box = await draw({
      total: 3,
      truncated: false,
      namesReadable: true,
      groups: [{ kind: 'poured', qty: 3 }],
      pouredBy: [{ cocktailId: NEGRONI, name: 'Negroni', ml: 1800 }, { ml: 300 }, { cocktailId: GONE, name: null, ml: 90 }],
    });
    expect(box.textContent).toContain('Opened for pours (a bottle has no single drink)');
    expect(box.textContent).not.toContain('Sold as itself at the till');
    expect(screen.getByRole('link', { name: 'Negroni' }).getAttribute('href')).toBe(`/cocktails?open=${NEGRONI}`);
    expect(screen.getByTestId('poured-by').textContent).toContain("A dish's recipes");
    expect(screen.getByTestId('poured-by').textContent).toContain('A drink no longer on the list');
    expect(screen.getByTestId('poured-by').textContent).toContain('1.8 l poured');
    cleanup();
    const unread = await draw({ total: 3, truncated: false, namesReadable: true, groups: [{ kind: 'poured', qty: 3 }], pouredBy: null });
    expect(unread.textContent).toContain('Which drinks drew it could not be read');
  });

  it('has no motion of its own: no animation or transition on its rows, and the drawer renders it beside the 30-day bars', () => {
    const css = readFileSync(join(__dirname, 'inventory-next.css'), 'utf8');
    const block = css.slice(css.indexOf('.iv-wherewent-list {'));
    expect(block.slice(0, block.indexOf('@media (pointer: coarse)'))).not.toMatch(/animation|transition/);
    const rd = readFileSync(join(__dirname, 'RowDropdown.tsx'), 'utf8');
    expect(rd).toMatch(/<LedgerDays [^>]*\/>\s*\{\/\*[^*]*\*\/\}\s*<WhereItWent /);
  });
});
