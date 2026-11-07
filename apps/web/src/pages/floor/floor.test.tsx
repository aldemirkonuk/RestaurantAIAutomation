/**
 * The floor's web promises (ADR 0345 E7/E8, ADR 0346):
 *
 * - `floor_checker` off: every floor route answers the house's 404 and draws
 *   nothing of the floor.
 * - Role: the board and builder are owners' and managers'; staff on `/floor`
 *   land on `/floor/me`; staff on `/floor/me` see their phone.
 * - `/floor/me` prints no figure of any kind — no minutes, no score, no party
 *   size, no seat count, no percentage.
 * - The Team list prints "—" for a waiter with no evidence, and is sorted,
 *   never ranked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const floorOn = vi.hoisted(() => ({ value: true as boolean | null }));
vi.mock('../../lib/floor/useFloorSwitch', () => ({
  FLOOR_SWITCH: 'floor_checker',
  useFloorSwitch: () => floorOn.value,
  floorSwitch: { read: async () => floorOn.value === true, clear: () => undefined },
}));
// The house's 404 is its own component, under its own tests.
vi.mock('../../components/mudavym/ShellCatchAll', () => ({
  ShellCatchAll: () => <p data-testid="house-404">Not found</p>,
}));

const myTables = vi.hoisted(() => vi.fn());
vi.mock('../../services/api/floor', async (orig) => {
  const real = await orig<typeof import('../../services/api/floor')>();
  return {
    ...real,
    floorMe: {
      ...real.floorMe,
      tables: () => myTables(),
      notes: async () => [],
      outTonight: async () => ({ serviceDate: '2026-11-07', items: [{ id: 'o1', menuItemId: null, name: 'Sea bass' }] }),
    },
  };
});
vi.mock('../../services/api/team', () => ({ getTeamMembers: async () => [] }));

import { AuthContext } from '../../contexts/AuthContext';
import { FloorFrame } from './FloorFrame';
import FloorMe from './FloorMe';
import { TeamList } from './BoardRail';
import type { WaiterFigures } from '../../services/api/floor';

function authAs(role: string) {
  return {
    user: { userId: 'u-1', email: 'a@b.c', name: 'Maya', role, restaurantId: 'r1' },
    activeRestaurantId: 'r1',
    activeRole: role,
    availableRestaurants: [],
    loading: false,
  } as never;
}

function mount(role: string, path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={authAs(role)}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/floor"
              element={
                <FloorFrame need="manager">
                  <main data-testid="board">board</main>
                </FloorFrame>
              }
            />
            <Route
              path="/floor/builder"
              element={
                <FloorFrame need="manager">
                  <main data-testid="builder">builder</main>
                </FloorFrame>
              }
            />
            <Route
              path="/floor/me"
              element={
                <FloorFrame need="member" chromeFree>
                  <main data-testid="phone">phone</main>
                </FloorFrame>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  floorOn.value = true;
  myTables.mockReset();
});
afterEach(cleanup);

describe('floor_checker off hides every floor route', () => {
  for (const path of ['/floor', '/floor/builder', '/floor/me']) {
    it(`${path} answers the house's 404 and draws no floor`, () => {
      floorOn.value = false;
      mount('owner', path);
      expect(screen.getByTestId('house-404')).toBeTruthy();
      expect(screen.queryByTestId('board')).toBeNull();
      expect(screen.queryByTestId('builder')).toBeNull();
      expect(screen.queryByTestId('phone')).toBeNull();
    });
  }

  it('waits, drawing nothing of the floor, while the switch is being read', () => {
    floorOn.value = null;
    mount('owner', '/floor');
    expect(screen.queryByTestId('board')).toBeNull();
    expect(screen.queryByTestId('house-404')).toBeNull();
  });
});

describe('role gating', () => {
  it('owners and managers see the board and the builder', () => {
    mount('owner', '/floor');
    expect(screen.getByTestId('board')).toBeTruthy();
    cleanup();
    mount('manager', '/floor/builder');
    expect(screen.getByTestId('builder')).toBeTruthy();
  });

  it('staff on /floor land on their own phone, never the board', () => {
    mount('staff', '/floor');
    expect(screen.queryByTestId('board')).toBeNull();
    expect(screen.getByTestId('phone')).toBeTruthy();
  });

  it('staff on /floor/builder land on their phone too', () => {
    mount('staff', '/floor/builder');
    expect(screen.queryByTestId('builder')).toBeNull();
    expect(screen.getByTestId('phone')).toBeTruthy();
  });

  it('staff, owners and managers all open /floor/me', () => {
    for (const role of ['staff', 'manager', 'owner']) {
      mount(role, '/floor/me');
      expect(screen.getByTestId('phone')).toBeTruthy();
      cleanup();
    }
  });
});

describe('/floor/me prints no figure', () => {
  it('shows table labels and status words, never minutes, seats, party size or a score', async () => {
    myTables.mockResolvedValue([
      { tableId: 't1', label: 'Terrace A', seats: 6, seatingId: 's1', partySize: 4, paid: false, status: 'late', statusLabel: 'Overdue' },
      { tableId: 't2', label: 'Bar B', seats: 2, seatingId: 's2', partySize: 2, paid: true, status: 'fresh', statusLabel: 'Visited' },
      { tableId: 't3', label: 'Window C', seats: null, seatingId: null, partySize: null, paid: false, status: 'idle', statusLabel: 'Empty' },
    ]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={authAs('staff')}>
          <MemoryRouter initialEntries={['/floor/me']}>
            <FloorMe />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('Terrace A')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('Sea bass')).toBeTruthy());
    const text = container.textContent ?? '';
    expect(text).toContain('Overdue');
    // No digit anywhere: every label in this fixture is letters only, so any
    // number on the page would be a figure the phone must not show.
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(/%|\bmin\b|score|seats?\b|party of/i);
  });
});

describe('Team list (ADR 0346)', () => {
  const none: WaiterFigures = {
    userId: 'w1',
    name: 'Ada',
    gaps: 0,
    avgGapMin: null,
    onTimePct: null,
    overdueGaps: 0,
    score: null,
    band: null,
    bandLabel: null,
    liveOnTimePct: null,
  };
  const some: WaiterFigures = {
    userId: 'w2',
    name: 'Ben',
    gaps: 12,
    avgGapMin: 9.5,
    onTimePct: 75,
    overdueGaps: 3,
    score: 71,
    band: 'some_late',
    bandLabel: 'Some late',
    liveOnTimePct: 50,
  };

  it('prints "—" for a waiter with no evidence, never 100 or 0', () => {
    render(<TeamList waiters={[none]} onOpen={() => undefined} />);
    const item = screen.getByText('Ada').closest('button')!;
    expect(item.textContent).toContain('—');
    expect(item.textContent).not.toMatch(/\b100\b|\b0\b/);
  });

  it('sorts by score with the no-evidence row last, and prints no rank', () => {
    const { container } = render(<TeamList waiters={[none, some]} onOpen={() => undefined} />);
    const names = [...container.querySelectorAll('.fl-item__name')].map((n) => n.textContent);
    expect(names).toEqual(['Ben', 'Ada']);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/#\s?\d|\b\d+(st|nd|rd|th)\b|rank(ed)?\s*\d|top|bottom/i);
    expect(text).toContain('not a ranking');
    expect(text).toContain('Some late');
  });
});
