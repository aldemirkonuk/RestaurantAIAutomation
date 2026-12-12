/**
 * The menu-class card on /cocktails (DD-r114-52). A read card groups each
 * drink under its class and lists the unknown ones with their reason; a
 * refusal shows its sentence and no group; staff get no card and no read.
 * Fixtures are synthetic.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MenuClass } from '../../../../services/api/recipes';

const api = vi.hoisted(() => ({ menuClass: vi.fn() }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, menuClass: api.menuClass } };
});
vi.mock('../../../../services/api/settings', () => ({ settingsApi: { houseCurrency: async () => ({ readable: true, code: 'USD' }) } }));

import MenuClassCard, { MenuClassView, menuClassRule } from './MenuClassCard';

const READ: Extract<MenuClass, { readable: true }> = {
  readable: true,
  from: '2026-11-12',
  to: '2026-12-11',
  drinks: 6,
  sold: 100,
  popularAt: 0.1167,
  marginAt: 6.9,
  taxSaid: 'Margins are of the price as your list has it, which holds no tax.',
  unreadLines: 1,
  source: 'From the till.',
  rows: [
    { cocktailId: 'A', name: 'Negroni', sold: 40, share: 0.4, popular: true, margin: 9, cls: 'star', notClassed: null },
    { cocktailId: 'B', name: 'Mojito', sold: 30, share: 0.3, popular: true, margin: 4, cls: 'plowhorse', notClassed: null },
    { cocktailId: 'C', name: 'Sazerac', sold: 5, share: 0.05, popular: false, margin: 12, cls: 'puzzle', notClassed: null },
    { cocktailId: 'D', name: 'Spritz', sold: 5, share: 0.05, popular: false, margin: 2, cls: 'dog', notClassed: null },
    { cocktailId: 'F', name: 'Martinez', sold: 0, share: 0, popular: false, margin: null, cls: null, notClassed: 'Not classed: its cost is not complete.' },
  ],
};
const money = (n: number | null | undefined) => (n == null ? '—' : `$${n.toFixed(2)}`);
const pct = (p: number) => `${p}%`;
const serves = (n: number) => String(n);

afterEach(() => {
  cleanup();
  api.menuClass.mockReset();
});

describe('menu class card', () => {
  it('groups each drink under its class and lists the unknown ones with their reason', () => {
    render(<MenuClassView state={{ status: 'read', data: READ }} money={money} pct={pct} serves={serves} />);
    expect(screen.getByTestId('menu-class-star').textContent).toContain('Negroni: 40 sold, $9.00 a serve');
    expect(screen.getByTestId('menu-class-plowhorse').textContent).toContain('Mojito');
    expect(screen.getByTestId('menu-class-puzzle').textContent).toContain('Sazerac');
    expect(screen.getByTestId('menu-class-dog').textContent).toContain('Spritz');
    expect(screen.getByTestId('menu-class-loose').textContent).toContain('Martinez: Not classed: its cost is not complete.');
    expect(screen.getByTestId('menu-class-star').textContent).not.toContain('Martinez');
  });

  it('says the line it draws: 11.7% of serves across 6 drinks, $6.90 a serve weighted by sales', () => {
    expect(menuClassRule(READ, money, pct)).toBe(
      'Popular at 11.7% of serves or more (70% of an even share across 6 till drinks); earning well at $6.90 a serve or more, the margin weighted by what sold.',
    );
  });

  it('a refusal shows its sentence and no group', () => {
    render(<MenuClassView state={{ status: 'unread', reason: 'Only 4 drinks are sold through the till.' }} money={money} pct={pct} serves={serves} />);
    expect(screen.getByTestId('menu-class-said').textContent).toBe('No drink is classed: Only 4 drinks are sold through the till.');
    expect(screen.queryByTestId('menu-class-star')).toBeNull();
  });

  it('staff get no card and the class is never asked for; an owner gets it read', async () => {
    const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const staff = render(<QueryClientProvider client={qc()}><MenuClassCard seesCost={false} /></QueryClientProvider>);
    expect(staff.container.innerHTML).toBe('');
    expect(api.menuClass).not.toHaveBeenCalled();
    cleanup();
    api.menuClass.mockResolvedValue(READ);
    render(<QueryClientProvider client={qc()}><MenuClassCard seesCost /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId('menu-class-star').textContent).toContain('Negroni'));
    expect(api.menuClass).toHaveBeenCalledWith('r1');
  });
});
