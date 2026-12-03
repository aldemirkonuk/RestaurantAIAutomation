/**
 * Drawn by on a component's sheet (r111 inventory g2): each current drawer
 * with its amount and a link that opens it; "Reading…" holds a row; a failed
 * read says unread, never none; an empty answer says none in words.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({ drawnBy: vi.fn() }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, drawnBy: h.drawnBy } };
});

import DrawnBy from './DrawnBy';

let qc: QueryClient;
const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>
    <MemoryRouter>{children}</MemoryRouter>
  </QueryClientProvider>
);

beforeEach(() => {
  h.drawnBy.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('Drawn by', () => {
  it('lists each drawer with its amount a serve or a batch, and links that open it', async () => {
    h.drawnBy.mockResolvedValue({
      dishId: 's',
      name: 'Simple syrup',
      cycle: false,
      drawers: [
        { kind: 'dish', id: 'p', name: 'Bread plate', level: 1, through: null, amount: 2500, unit: 'ml10', per: 'serve', why: null },
        { kind: 'dish', id: 'b', name: 'Walk batch', level: 1, through: null, amount: 30000, unit: 'ml10', per: 'batch', why: null },
        { kind: 'cocktail', id: 'm', name: 'Walk Martini', level: 2, through: 'Walk batch', amount: 900, unit: 'ml10', per: 'serve', why: null },
        { kind: 'cocktail', id: 'n', name: 'Odd fizz', level: 1, through: null, amount: null, unit: null, per: null, why: 'no_serves' },
      ],
    });
    render(<DrawnBy dishId="s" />, { wrapper: wrap });
    expect(screen.getByTestId('drawn-by-note').textContent).toBe('Reading…');
    const martini = await screen.findByRole('link', { name: 'Walk Martini' });
    expect(h.drawnBy).toHaveBeenCalledWith('r1', 's');
    expect(martini.getAttribute('href')).toBe('/cocktails?open=m');
    expect(screen.getByRole('link', { name: 'Bread plate' }).getAttribute('href')).toBe('/dishes?open=p');
    const text = screen.getByTestId('drawn-by').textContent ?? '';
    expect(text).toContain('Bread plate 250 ml a serve');
    expect(text).toContain('Walk batch 3000 ml a batch (it is made in batches too)');
    expect(text).toContain('Walk Martini through Walk batch, 90 ml a serve');
    expect(text).toContain('Odd fizz how much is not known: its serves are not stated');
    expect(text).not.toMatch(/€|\$|cost/i);
  });

  it('a failed read says unread, never that nothing draws it', async () => {
    h.drawnBy.mockImplementation(() => Promise.reject(new Error('Network Error')));
    render(<DrawnBy dishId="s" />, { wrapper: wrap });
    await waitFor(() => expect(screen.getByTestId('drawn-by-note').textContent).toBe('Which recipes draw this could not be read. This is unread, not none.'));
    expect(screen.getByTestId('drawn-by').textContent).not.toMatch(/No current recipe/);
  });

  it('an empty answer says no current recipe draws it, and a loop is said', async () => {
    h.drawnBy.mockResolvedValue({ dishId: 's', name: 'S', cycle: false, drawers: [] });
    const { unmount } = render(<DrawnBy dishId="s" />, { wrapper: wrap });
    await waitFor(() => expect(screen.getByTestId('drawn-by-note').textContent).toBe('No current recipe draws it.'));
    unmount();
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    h.drawnBy.mockResolvedValue({ dishId: 's', name: 'S', cycle: true, drawers: [{ kind: 'dish', id: 'b', name: 'B', level: 1, through: null, amount: 100, unit: 'mg', per: 'serve', why: null }] });
    render(<DrawnBy dishId="s" />, { wrapper: wrap });
    expect(await screen.findByTestId('drawn-by-cycle')).toBeTruthy();
  });
});

describe('where Drawn by is drawn', () => {
  it('the sheet mounts it for a dish with a yield only, for every role that reads the sheet', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sheet = readFileSync(join(__dirname, 'RecipeSheet.tsx'), 'utf8');
    expect(sheet).toContain('{isDish && data.yield ? <DrawnBy dishId={owner.id} /> : null}');
    expect(sheet).not.toMatch(/canEdit && isDish && data\.yield \? <DrawnBy/);
  });
});
