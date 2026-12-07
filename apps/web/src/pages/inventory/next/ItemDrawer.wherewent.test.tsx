/**
 * Where it went (r113 inventory g1): the Usage card's evidence lists what took
 * the stock over the 30 house days, from the activity door's `split`. Each
 * drink links to its recipe, a gone drink is named in words (never its id),
 * a truncated read withholds the total, a food says dishes are not drawn yet,
 * and nothing here animates on its own (it rides ivd-ev-in; numbers snap).
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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

import { WhereItWent, DISH_NOT_DRAWN } from './WhereItWent';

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

  it('a food says a dish sale does not draw its foods yet; a drink good does not', async () => {
    const food = await draw({ total: 0, truncated: false, groups: [] }, true);
    expect(food.textContent).toContain(DISH_NOT_DRAWN);
    expect(food.textContent).toContain('nothing left the shelf in these 30 days');
  });

  it('a drink good is not told about dishes', async () => {
    const drink = await draw({ total: 0, truncated: false, groups: [] }, false);
    expect(drink.textContent).not.toContain(DISH_NOT_DRAWN);
  });

  it('has no motion of its own: no animation or transition on its rows, and the drawer renders it beside the 30-day bars', () => {
    const css = readFileSync(join(__dirname, 'inventory-next.css'), 'utf8');
    const block = css.slice(css.indexOf('.iv-wherewent-list {'));
    expect(block.slice(0, block.indexOf('@media (pointer: coarse)'))).not.toMatch(/animation|transition/);
    const rd = readFileSync(join(__dirname, 'RowDropdown.tsx'), 'utf8');
    expect(rd).toMatch(/<LedgerDays [^>]*\/>\s*\{\/\*[^*]*\*\/\}\s*<WhereItWent /);
  });
});
