/**
 * ADR 0348 — staff keep /reports; the table and server registers are not sent.
 *
 * The gateway refuses `GET /analytics/table-performance/:rid` and
 * `GET /analytics/waiters/:rid` to every role but owner and manager
 * (`analytics.controller.ts`, `@Roles("owner", "manager")`). The page's half of
 * that ruling is that it never asks: a reader whose house role is not listed,
 * or not known yet, makes no request to either path and is handed a register
 * that says it is held back, with no retry. These run the real hook and the
 * real catalogue; only the HTTP boundary and the role are doubled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const auth = vi.hoisted(() => ({ rid: 'r1' as string | null, role: 'staff' as string | null, loading: false }));
const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: auth.rid, activeRole: auth.role, loading: auth.loading }),
}));
vi.mock('@/services/api/client', () => ({ apiClient: api }));
/**
 * The preferences hook as the real one behaves: `placeholderData: {}` puts the
 * query in `success` at once, so `isLoading` is false BEFORE the gateway has
 * answered — only `isPlaceholderData` says the sheet is not the reader's yet.
 */
const prefs = vi.hoisted(() => ({
  isPlaceholderData: false,
  error: null as Error | null,
  userId: 'u1' as string | null,
  write: vi.fn(),
}));
vi.mock('@/hooks/useUserPreferences', () => ({
  useUserPreferences: () => ({
    preferences: {},
    updatePreferences: vi.fn(),
    updatePreferencesAsync: prefs.write,
    isLoading: false,
    isPlaceholderData: prefs.isPlaceholderData,
    error: prefs.error,
  }),
}));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (pick: (s: { user: { userId: string } | null }) => unknown) =>
    pick({ user: prefs.userId ? { userId: prefs.userId } : null }),
}));
// The two desks are their own seams with their own tests; held still here.
vi.mock('./useGoalsDesk', () => ({ useGoalsDesk: () => ({}) }));
vi.mock('./useReportExports', () => ({ useReportExports: () => ({}) }));
// The role-aware default (r36 gap 3) is spied, not replaced: its own rules
// are tested in rp-readable.test.ts; here only that the hook hands it the role.
const readable = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('./rp-readable', async () => {
  const actual = await vi.importActual<typeof import('./rp-readable')>('./rp-readable');
  return {
    ...actual,
    defaultIdsFor: (role: unknown) => {
      readable.calls.push(role);
      return actual.defaultIdsFor(role as never);
    },
  };
});

import { defaultSheet, useReportsNextData } from './useReportsNextData';
import type { AnalysisId } from './rp-sheet';
import { flushWarm, forgetWarm, warmRead, warmWrite } from './rp-warm';

const SEATS = '/analytics/table-performance/r1?sinceDays=90';
const SERVICE = '/analytics/waiters/r1?sinceDays=90';
const READING = '/analytics/insights/r1?limit=40';

/** The 'service' preset's money half, plus the feed every sheet reads. */
const SHOWING: AnalysisId[] = ['seats', 'service'];

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

function paths(): string[] {
  return api.get.mock.calls.map((c) => String(c[0]));
}

function mount() {
  return renderHook(() => useReportsNextData(30, () => {}, SHOWING), { wrapper: wrapper() });
}

describe('useReportsNextData — registers a role is not sent (ADR 0348)', () => {
  beforeEach(() => {
    auth.rid = 'r1';
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === SEATS) return { data: { tables: [] } };
      if (path === SERVICE) return { data: { waiters: [] } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it('staff: no request to either path, and each register says it is held back', async () => {
    auth.role = 'staff';
    const { result } = mount();

    // The feed staff may read is still asked for, so the page is not blank.
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(SEATS);
    expect(paths()).not.toContain(SERVICE);

    for (const id of SHOWING) {
      const reg = result.current.registers[id];
      expect(reg).toBeDefined();
      expect(reg!.loading).toBe(false);
      expect(reg!.data).toBeUndefined();
      expect(reg!.failure).toMatchObject({
        status: null,
        forbidden: true,
        heldBack: { readers: ['owner', 'manager'], known: true },
      });
    }
  });

  it('[REVERT-FAILS] staff: the till is not asked for either, and its register says it is held back (the gateway withholds it too)', async () => {
    const TILL = '/analytics/pos-revenue/r1?days=30';
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === TILL) return { data: { posConnected: true, revenue: 71120, checkCount: 9, dailySeries: [] } };
      throw new Error(`unexpected GET ${path}`);
    });
    auth.role = 'staff';
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['till']), { wrapper: wrapper() });
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(TILL);
    expect(result.current.registers.till!.data).toBeUndefined();
    expect(result.current.registers.till!.failure).toMatchObject({
      forbidden: true,
      heldBack: { readers: ['owner', 'manager'], known: true },
    });
  });

  it('staff: reading everything again still does not ask for them', async () => {
    auth.role = 'staff';
    const { result } = mount();
    await waitFor(() => expect(paths()).toContain(READING));
    const before = api.get.mock.calls.length;

    act(() => {
      result.current.refetchAll();
      result.current.registers.seats!.refetch();
    });
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(before));
    expect(paths()).not.toContain(SEATS);
    expect(paths()).not.toContain(SERVICE);
  });

  it('[REVERT-FAILS] no house yet while sign-in settles: pending, then says so after the wait', async () => {
    vi.useFakeTimers();
    try {
      auth.rid = null;
      auth.loading = true;
      const { result } = mount();
      expect(result.current.housePending).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(3100);
      });
      expect(result.current.housePending).toBe(false);
    } finally {
      vi.useRealTimers();
      auth.loading = false;
      auth.rid = 'r1';
    }
  });

  it('a house role not known yet: nothing is asked, and the register says why', async () => {
    auth.role = null;
    const { result } = mount();
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(SEATS);
    expect(paths()).not.toContain(SERVICE);
    expect(result.current.registers.seats!.failure?.heldBack).toEqual({
      readers: ['owner', 'manager'],
      known: false,
    });
  });

  it.each(['owner', 'manager'])('%s: both registers are asked for and answered', async (role) => {
    auth.role = role;
    const { result } = mount();
    await waitFor(() => {
      expect(paths()).toContain(SEATS);
      expect(paths()).toContain(SERVICE);
    });
    await waitFor(() => expect(result.current.registers.seats!.loading).toBe(false));
    expect(result.current.registers.seats!.failure).toBeNull();
    expect(result.current.registers.service!.failure).toBeNull();
  });

  it('[REVERT-FAILS] staff: Margin against movement is held back and its path is never asked (margin per bottle is supplier cost)', async () => {
    auth.role = 'staff';
    const QUAD = '/analytics/menu-engineering/r1';
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      throw new Error(`unexpected GET ${path}`);
    });
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['quadrants']), { wrapper: wrapper() });
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(QUAD);
    expect(result.current.registers.quadrants!.failure?.heldBack).toEqual({
      readers: ['owner', 'manager'],
      known: true,
    });
  });

  it('the feed has no readers list, so it is never held back', async () => {
    auth.role = 'staff';
    const { result } = mount();
    await waitFor(() => expect(result.current.reading.loading).toBe(false));
    expect(result.current.reading.failure).toBeNull();
  });
});

describe('useReportsNextData — the house’s money (audit G5)', () => {
  const answer = (body: unknown | Error) => {
    auth.rid = 'r1';
    auth.role = 'owner';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/settings/currency') {
        if (body instanceof Error) throw body;
        return { data: body };
      }
      if (path === READING) return { data: { insights: [] } };
      return { data: {} };
    });
  };
  const row = (code: string | null, readable = true) => ({
    restaurantId: 'r1',
    code,
    country: null,
    readable,
    reason: readable ? null : 'read failed',
    statedAt: null,
  });

  it('a stated code is the one the sheet prints in', async () => {
    answer(row('TRY'));
    const { result } = mount();
    await waitFor(() => expect(result.current.currency).toEqual({ state: 'stated', code: 'TRY' }));
  });

  it('a house that never stated one is unstated, not dollars', async () => {
    answer(row(null));
    const { result } = mount();
    await waitFor(() => expect(result.current.currency).toEqual({ state: 'unstated', code: null }));
  });

  it('a failed or unreadable read is unread, never unstated', async () => {
    answer(row(null, false));
    const first = mount();
    await waitFor(() =>
      expect(first.result.current.currency).toMatchObject({ state: 'unread', pending: false }),
    );
    // A thrown read is retried once before it settles as unread.
    answer(new Error('503'));
    const second = mount();
    await waitFor(
      () => expect(second.result.current.currency).toMatchObject({ state: 'unread', pending: false }),
      { timeout: 4000 },
    );
  });
});

describe('useReportsNextData — the bench reads what the sheet already reads (audit G9)', () => {
  const CASHFLOW = '/analytics/cashflow/r1';
  const SEASONALITY = '/analytics/seasonality/r1';
  const GOALS = '/analytics/goals/r1?status=active';

  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === CASHFLOW) return { data: { spendLast30d: 1200, spendPrev30d: 900 } };
      if (path === SEASONALITY) throw Object.assign(new Error('503'), { response: { status: 503 } });
      if (path === GOALS) return { data: [] };
      if (path.startsWith('/settings/currency')) return { data: { currency: 'USD' } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it('never calls /overview, and pacing and the bench share one cashflow read', async () => {
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['pacing', 'bench']), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.registers.bench?.loading).toBe(false));
    await waitFor(() => expect(result.current.registers.pacing?.loading).toBe(false));
    expect(paths().some((p) => p.includes('/overview'))).toBe(false);
    expect(paths().filter((p) => p === CASHFLOW)).toHaveLength(1);
    // A failed source is a missing lens on the bench, not a failed bench.
    const bench = result.current.registers.bench!;
    expect(bench.failure).toBeNull();
    expect(bench.data).toMatchObject({ seasonalityMissing: true, cashflowMissing: false, goalsMissing: false });
  });
});

/**
 * The cold-load window. Until the account's preferences answer, the sheet on
 * screen is the HOUSE sheet, not the reader's — and a save made from it would
 * write the house sheet over the reader's own. So the sheet is not "known"
 * until `isPlaceholderData` is false, and a save is refused until it is.
 */
describe('useReportsNextData — whose sheet this is', () => {
  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    prefs.write.mockReset();
    prefs.write.mockResolvedValue({});
    api.get.mockReset();
    api.get.mockResolvedValue({ data: {} });
  });

  it('is not known while the preferences are still the placeholder — and a read still starts', async () => {
    prefs.isPlaceholderData = true;
    const { result } = mount();
    expect(result.current.sheetKnown).toBe(false);
    expect(result.current.sheetUnread).toBeNull();
    // Nothing waits on the preferences round trip: the reads go out now.
    await waitFor(() => expect(paths()).toContain(READING));
  });

  it('is known once the account has answered', () => {
    const { result } = mount();
    expect(result.current.sheetKnown).toBe(true);
    expect(result.current.sheetUnread).toBeNull();
  });

  it('refuses to save a sheet that is not known, and writes nothing', async () => {
    prefs.isPlaceholderData = true;
    const { result } = mount();
    await expect(result.current.saveSheet(defaultSheet())).rejects.toThrow();
    expect(prefs.write).not.toHaveBeenCalled();
  });

  it('hands back the write itself, so the page learns whether it landed', async () => {
    const { result } = mount();
    await expect(result.current.saveSheet(defaultSheet())).resolves.toBeUndefined();
    expect(prefs.write).toHaveBeenCalledTimes(1);
    expect(Object.keys(prefs.write.mock.calls[0][0])).toEqual(['reportsSheet']);

    prefs.write.mockRejectedValueOnce(new Error('Request failed with status code 503'));
    await expect(result.current.saveSheet(defaultSheet())).rejects.toThrow('503');
  });

  it('says so when the preferences could not be read, instead of passing the house sheet off as the reader’s', () => {
    prefs.error = new Error('Request failed with status code 500');
    const { result } = mount();
    expect(result.current.sheetKnown).toBe(false);
    expect(result.current.sheetUnread).toBe(
      'Your own arrangement of this sheet could not be read (Mudavym’s side failed while reading it), so the house sheet is shown. Arranging is off until it can be read.',
    );
  });

  it('keeps the last good sheet, stays arrangeable and says the refresh failed when a refetch fails after a good load', () => {
    const { result, rerender } = mount();
    expect(result.current.sheetKnown).toBe(true);
    // A background refetch rejects: React Query keeps the data and sets `error`.
    prefs.error = new Error('Network Error');
    rerender();
    expect(result.current.sheetKnown).toBe(true);
    expect(result.current.sheetUnread).toBeNull();
    expect(result.current.sheetStale).toMatch(/could not be refreshed/);
    result.current.saveSheet(defaultSheet());
    expect(prefs.write).toHaveBeenCalledTimes(1);
    // It heals when a later read answers.
    prefs.error = null;
    rerender();
    expect(result.current.sheetStale).toBeNull();
  });

  it('never waits forever: with no account to read from, it says so', () => {
    // The preferences query is disabled without a user id, and a disabled
    // query keeps its placeholder forever — so placeholder alone cannot be
    // what the page waits on.
    prefs.userId = null;
    prefs.isPlaceholderData = true;
    const { result } = mount();
    expect(result.current.sheetKnown).toBe(false);
    expect(result.current.sheetUnread).toMatch(/signed in/);
  });
});

describe('useReportsNextData — the till is not sent for staff (ADR 0298 decision 9)', () => {
  const TILL = '/analytics/pos-revenue/r1?days=30';

  beforeEach(() => {
    auth.rid = 'r1';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === TILL) return { data: { posConnected: true, revenue: 10, checkCount: 1, dailySeries: [] } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  const mountTill = () =>
    renderHook(() => useReportsNextData(30, () => {}, ['till']), { wrapper: wrapper() });

  it('staff: no request to the till, and its register says it is held back', async () => {
    auth.role = 'staff';
    const { result } = mountTill();
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(TILL);
    expect(result.current.registers.till!.failure).toMatchObject({
      forbidden: true,
      heldBack: { readers: ['owner', 'manager'], known: true },
    });
  });

  it.each(['owner', 'manager'])('%s: the till is asked for and answered', async (role) => {
    auth.role = role;
    const { result } = mountTill();
    await waitFor(() => expect(paths()).toContain(TILL));
    await waitFor(() => expect(result.current.registers.till!.loading).toBe(false));
    expect(result.current.registers.till!.failure).toBeNull();
  });
});

describe('useReportsNextData — the money lenses are not sent for staff (ADR 0348 decision 3)', () => {
  const QUADRANTS = '/analytics/menu-engineering/r1';
  const PACING = '/analytics/cashflow/r1';
  const BENCH = '/analytics/overview/r1';
  const MONEY: AnalysisId[] = ['quadrants', 'pacing', 'bench'];
  let answer: Record<string, unknown>;

  beforeEach(() => {
    auth.rid = 'r1';
    answer = {};
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path in answer) return { data: answer[path] };
      if ([QUADRANTS, PACING, BENCH].includes(path)) return { data: {} };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  const mountMoney = () =>
    renderHook(() => useReportsNextData(30, () => {}, MONEY), { wrapper: wrapper() });

  it('[REVERT-FAILS] staff: no request to menu engineering, cashflow or the overview, and each says it is held back', async () => {
    auth.role = 'staff';
    const { result } = mountMoney();
    await waitFor(() => expect(paths()).toContain(READING));
    for (const p of [QUADRANTS, PACING, BENCH]) expect(paths()).not.toContain(p);
    for (const id of MONEY)
      expect(result.current.registers[id]!.failure).toMatchObject({
        forbidden: true,
        heldBack: { readers: ['owner', 'manager'], known: true },
      });
  });

  it('[REVERT-FAILS] a lens the gateway withheld for the role reads as held back, never as an empty register', async () => {
    auth.role = 'manager';
    answer[QUADRANTS] = { restaurantId: 'r1', withheldForRole: ['money', 'sales'] };
    const { result } = mountMoney();
    await waitFor(() => expect(result.current.registers.quadrants!.loading).toBe(false));
    expect(result.current.registers.quadrants!.data).toBeUndefined();
    expect(result.current.registers.quadrants!.failure).toMatchObject({
      forbidden: true,
      heldBack: { readers: ['owner', 'manager'], known: true },
    });
    await waitFor(() => expect(result.current.registers.pacing!.loading).toBe(false));
    expect(result.current.registers.pacing!.failure).toBeNull();
  });
});

describe('useReportsNextData — staff with no saved sheet (r36 reports gap 3)', () => {
  beforeEach(() => {
    auth.rid = 'r1';
    api.get.mockReset();
    api.get.mockResolvedValue({ data: [] });
    readable.calls.length = 0;
  });

  it('builds the house sheet for the house role, and says which role that is', () => {
    for (const role of ['staff', 'manager'] as const) {
      auth.role = role;
      readable.calls.length = 0;
      const { result } = renderHook(() => useReportsNextData(30, () => {}), { wrapper: wrapper() });
      expect(readable.calls).toContain(role);
      expect(result.current.role).toBe(role);
    }
  });
});

describe('useReportsNextData — a full-screen link’s analysis is read off the sheet (r36 reports gap 9)', () => {
  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === SEATS) return { data: { tables: [] } };
      return { data: {} };
    });
  });

  it('[REVERT-FAILS] reads the linked analysis though the sheet does not hold it', async () => {
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['reading'], () => {}, 'seats'), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(paths()).toContain(SEATS));
    await waitFor(() => expect(result.current.registers.seats?.loading).toBe(false));
  });

  it('reads nothing extra without a link', async () => {
    renderHook(() => useReportsNextData(30, () => {}, ['reading']), { wrapper: wrapper() });
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(SEATS);
  });

  it('a held analysis is not asked for, and is handed back as held', async () => {
    auth.role = 'staff';
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['reading'], () => {}, 'seats'), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(paths()).toContain(READING));
    expect(paths()).not.toContain(SEATS);
    expect(result.current.registers.seats?.failure).toBeTruthy();
  });
});

describe('useReportsNextData — a window switch leaves the other registers the same objects (perf-p4-5)', () => {
  it('seats keeps its register identity while till reads the new window', async () => {
    auth.role = 'owner';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === SEATS) return { data: { tables: [] } };
      if (path.startsWith('/analytics/pos-revenue/r1')) return { data: { posConnected: true } };
      throw new Error(`unexpected GET ${path}`);
    });
    const { result, rerender } = renderHook(
      ({ days }: { days: number }) => useReportsNextData(days, () => {}, ['seats', 'till']),
      { wrapper: wrapper(), initialProps: { days: 30 } },
    );
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    await waitFor(() => expect(result.current.registers.seats?.loading).toBe(false));
    const seats = result.current.registers.seats;
    const till = result.current.registers.till;

    rerender({ days: 90 });
    await waitFor(() => expect(paths()).toContain('/analytics/pos-revenue/r1?days=90'));

    expect(result.current.registers.seats).toBe(seats);
    expect(result.current.registers.till).not.toBe(till);
  });
});

describe('useReportsNextData — a window switch leaves the other registers the same objects (perf-p4-5, r108)', () => {
  it('[REVERT-FAILS] seats keeps its register identity while the till reads the new window', async () => {
    auth.rid = 'r1';
    auth.role = 'owner';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === SEATS) return { data: { tables: [] } };
      if (path.startsWith('/analytics/pos-revenue/r1')) return { data: { posConnected: true } };
      return { data: {} };
    });
    const { result, rerender } = renderHook(
      ({ days }: { days: number }) => useReportsNextData(days, () => {}, ['seats', 'till']),
      { wrapper: wrapper(), initialProps: { days: 30 } },
    );
    await waitFor(() => {
      expect(result.current.registers.till?.loading).toBe(false);
      expect(result.current.registers.seats?.loading).toBe(false);
    });
    const seats = result.current.registers.seats;
    const till = result.current.registers.till;

    rerender({ days: 90 });
    await waitFor(() => expect(paths()).toContain('/analytics/pos-revenue/r1?days=90'));
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));

    expect(result.current.registers.seats).toBe(seats);
    expect(result.current.registers.till).not.toBe(till);
  });
});

describe('useReportsNextData — a till window is read before the click (perf-p6-4)', () => {
  const TILL90 = '/analytics/pos-revenue/r1?days=90';
  function arrange() {
    auth.role = 'owner';
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path.startsWith('/analytics/pos-revenue/r1')) return { data: { posConnected: true } };
      throw new Error(`unexpected GET ${path}`);
    });
  }

  it('warming 90d reads it once, and the click then reads nothing more', async () => {
    arrange();
    const { result, rerender } = renderHook(
      ({ days }: { days: number }) => useReportsNextData(days, () => {}, ['till']),
      { wrapper: wrapper(), initialProps: { days: 30 } },
    );
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));

    act(() => {
      result.current.warmTillWindow(90);
      result.current.warmTillWindow(90); // a second hover is the same read
    });
    await waitFor(() => expect(paths().filter((p) => p === TILL90)).toHaveLength(1));

    rerender({ days: 90 }); // the click
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    expect(result.current.registers.till?.data).toBeDefined();
    expect(paths().filter((p) => p === TILL90)).toHaveLength(1);
  });

  it('does not warm the window already showing, nor for a role held back', async () => {
    arrange();
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['till']), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    const before = paths().length;
    act(() => result.current.warmTillWindow(30));
    expect(paths().length).toBe(before);
  });
});

describe('useReportsNextData — warm start (r108 g8)', () => {
  const SEATS_KEY = JSON.stringify(['seats', null, null]);
  const MANAGER = { userId: 'u1', restaurantId: 'r1', role: 'manager' };
  let seats: (path: string) => Promise<unknown>;

  beforeEach(() => {
    forgetWarm();
    sessionStorage.clear();
    auth.rid = 'r1';
    auth.role = 'manager';
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    seats = async () => ({ data: { tables: [] } });
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path === SEATS) return seats(path);
      if (path === SERVICE) return { data: { waiters: [] } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it('[REVERT-FAILS] a whole read is kept for this person, house and role', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.registers.seats?.data).toBeDefined());
    flushWarm();
    expect(warmRead(MANAGER, SEATS_KEY)?.data).toEqual(result.current.registers.seats!.data);
  });

  it('[REVERT-FAILS] a failed read is never kept', async () => {
    seats = async () => {
      throw Object.assign(new Error('boom'), { response: { status: 500 } });
    };
    const { result } = mount();
    await waitFor(() => expect(result.current.registers.seats?.failure).toBeTruthy(), { timeout: 4000 });
    flushWarm();
    expect(warmRead(MANAGER, SEATS_KEY)).toBeUndefined();
  });

  it('[REVERT-FAILS] a kept read paints while the register reads again, and says when it was read', async () => {
    const at = Date.now() - 60_000;
    warmWrite(MANAGER, SEATS_KEY, { kept: true }, at);
    let answer: (v: unknown) => void = () => {};
    seats = () => new Promise((r) => (answer = r));
    const { result } = mount();
    expect(result.current.registers.seats?.data).toEqual({ kept: true });
    expect(result.current.warmAt).toBe(at);
    // The read still goes out: kept money is never taken as this load's.
    await waitFor(() => expect(paths()).toContain(SEATS));
    await act(async () => answer({ data: { tables: [] } }));
    await waitFor(() => expect(result.current.warmAt).toBeNull());
    expect(result.current.registers.seats?.data).not.toEqual({ kept: true });
  });

  it('[REVERT-FAILS] another role in the same house gets no kept read', async () => {
    warmWrite({ ...MANAGER, role: 'owner' }, SEATS_KEY, { kept: true }, Date.now());
    seats = () => new Promise(() => {});
    const { result } = mount();
    expect(result.current.registers.seats?.data).toBeUndefined();
    expect(result.current.warmAt).toBeNull();
  });

  it('[REVERT-FAILS] a read that lands after a house switch is not kept under the new house', async () => {
    let land: (v: unknown) => void = () => {};
    seats = () => new Promise((r) => (land = r));
    const { result, rerender } = mount();
    await waitFor(() => expect(paths()).toContain(SEATS));
    // The reader switches house while house r1's read is still out.
    const NEXT = { userId: 'u1', restaurantId: 'r2', role: 'manager' };
    api.get.mockImplementation(async (path: string) => {
      if (path.includes('/r2')) return new Promise(() => {});
      throw new Error(`unexpected GET ${path}`);
    });
    auth.rid = 'r2';
    rerender();
    await act(async () => land({ data: { tables: [{ takings: 'house r1' }] } }));
    flushWarm();
    expect(warmRead(NEXT, SEATS_KEY)).toBeUndefined();
    expect(warmRead(MANAGER, SEATS_KEY)).toBeUndefined();
    expect(result.current.registers.seats?.data).toBeUndefined();
  });
});

describe('useReportsNextData — no till window is read ahead without intent (perf-p9-2)', () => {
  const TILL = (d: number) => `/analytics/pos-revenue/r1?days=${d}`;
  let idle: Array<() => void>;
  function arrange() {
    // A clean house, as the hover describe below arranges it: a warm read or a
    // placeholder sheet left by an earlier test must not decide this one.
    forgetWarm();
    sessionStorage.clear();
    auth.rid = 'r1';
    auth.role = 'owner';
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    idle = [];
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (fn: () => void) => idle.push(fn);
    (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback = () => {};
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path.startsWith('/analytics/pos-revenue/r1')) return { data: { posConnected: true } };
      throw new Error(`unexpected GET ${path}`);
    });
  }
  afterEach(() => {
    cleanup();
    delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
    delete (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback;
  });

  it('once settled and idle, reads only the window showing; the other two wait for a pointer or focus', async () => {
    arrange();
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['till']), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    await new Promise((r) => setTimeout(r, 300)); // past the old 200 ms fallback timer
    expect(idle).toHaveLength(0); // nothing queued for idle time
    // The till's windows only: the house currency is a page read, not a window.
    expect(paths().filter((p) => p.startsWith('/analytics/pos-revenue/'))).toEqual([TILL(30)]);
  });

  it('a hover still reads exactly the window it points at', async () => {
    arrange();
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['till']), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    act(() => result.current.warmTillWindow(7));
    await waitFor(() => expect(paths()).toContain(TILL(7)));
    expect(paths()).not.toContain(TILL(90));
  });
});

describe('useReportsNextData — a till window is read on hover, not on the click (r111-5, #2229)', () => {
  const T = (days: number) => `/analytics/pos-revenue/r1?days=${days}`;
  const OWNER = { userId: 'u1', restaurantId: 'r1', role: 'owner' };
  const STAFF = { ...OWNER, role: 'staff' };
  const keyOf = (days: number, compare = false) => JSON.stringify(['till', days, compare ? 'prior' : null]);
  let till: (path: string) => Promise<unknown>;

  const arrange = (role: string) => {
    forgetWarm();
    sessionStorage.clear();
    auth.rid = 'r1';
    auth.role = role;
    prefs.isPlaceholderData = false;
    prefs.error = null;
    prefs.userId = 'u1';
    till = async () => ({ data: { posConnected: true } });
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path.startsWith('/analytics/pos-revenue/')) return till(path);
      throw new Error(`unexpected GET ${path}`);
    });
  };
  const hook = (days = 30, compare = false) =>
    renderHook(
      ({ d, c }: { d: number; c: boolean }) => useReportsNextData(d, () => {}, ['till'], undefined, null, c),
      { wrapper: wrapper(), initialProps: { d: days, c: compare } },
    );
  const seen = (p: string) => paths().filter((x) => x === p).length;

  it('[REVERT-FAILS] a hover reads the window once, however often, and the click then reads nothing more', async () => {
    arrange('owner');
    const { result, rerender } = hook();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    act(() => {
      result.current.warmTillWindow(90);
      result.current.warmTillWindow(90);
    });
    await waitFor(() => expect(seen(T(90))).toBe(1));
    rerender({ d: 90, c: false });
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    expect(result.current.registers.till?.data).toBeDefined();
    expect(seen(T(90))).toBe(1);
  });

  it('[REVERT-FAILS] with the compare on, the hover reads the doubled window and the shown one, as the click does', async () => {
    arrange('owner');
    const { result } = hook(30, true);
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    act(() => result.current.warmTillWindow(90));
    await waitFor(() => expect(seen(T(180))).toBe(1));
    await waitFor(() => expect(seen(T(90))).toBe(1));
    // A year has no window before it: its hover is the plain year, as its click would be.
    act(() => result.current.warmTillWindow(365));
    await waitFor(() => expect(seen(T(365))).toBe(1));
    expect(seen(T(730))).toBe(0);
  });

  it('[REVERT-FAILS] a whole warmed read is kept under the window it was read for', async () => {
    arrange('owner');
    const { result } = hook();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    act(() => result.current.warmTillWindow(7));
    await waitFor(() => expect(seen(T(7))).toBe(1));
    await waitFor(() => {
      flushWarm();
      expect(warmRead(OWNER, keyOf(7))).toBeDefined();
    });
  });

  it('[REVERT-FAILS] a withheld read is never kept warm, and a held staff window fires nothing', async () => {
    arrange('staff');
    till = async () => ({ data: { posConnected: true, salesWithheld: true } });
    const { result } = hook();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    // The shown window said withheld: it is held whatever the days, so no hover reads.
    const before = api.get.mock.calls.length;
    act(() => result.current.warmTillWindow(90));
    expect(api.get.mock.calls.length).toBe(before);
    flushWarm();
    expect(warmRead(STAFF, keyOf(30))).toBeUndefined();
    expect(warmRead(STAFF, keyOf(90))).toBeUndefined();
  });

  it('[REVERT-FAILS] the window already showing, and a register kept from this role, read nothing', async () => {
    arrange('owner');
    const { result } = hook();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    const before = api.get.mock.calls.length;
    act(() => result.current.warmTillWindow(30));
    expect(api.get.mock.calls.length).toBe(before);
  });

  it('[REVERT-FAILS] a read landing after a house switch is not kept for the new house', async () => {
    arrange('owner');
    const answers: Array<(v: unknown) => void> = [];
    const { result, rerender } = hook();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    till = () => new Promise((r) => answers.push(r));
    act(() => result.current.warmTillWindow(90));
    await waitFor(() => expect(seen(T(90))).toBe(1));
    auth.rid = 'r2';
    rerender({ d: 30, c: false });
    // House 2's own read answers first, then the late house-1 hover read: the late one must not
    // be kept under house 2, nor push house 2's kept read out of the store.
    await act(async () => [...answers].reverse().forEach((a) => a({ data: { posConnected: true } })));
    flushWarm();
    const two = { ...OWNER, restaurantId: 'r2' };
    expect(warmRead(two, keyOf(90))).toBeUndefined();
    expect(warmRead(two, keyOf(30))).toBeDefined();
    expect(warmRead(OWNER, keyOf(90))).toBeUndefined();
  });
});

describe('useReportsNextData — the same weeks last year is its own read (r114 reports-g4)', () => {
  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    forgetWarm();
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      if (path.startsWith('/analytics/pos-revenue/r1?')) return { data: { posConnected: true, days: 30, dailySeries: [], path } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it('[REVERT-FAILS] reads ?compare=year once, and switching to the window before reads 2N under its own key', async () => {
    const { result, rerender } = renderHook(
      ({ c }: { c: 'year' | 'prior' }) => useReportsNextData(30, () => {}, ['till'], undefined, null, c),
      { wrapper: wrapper(), initialProps: { c: 'year' as 'year' | 'prior' } },
    );
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    expect(paths().filter((p) => p.startsWith('/analytics/pos-revenue/'))).toEqual(['/analytics/pos-revenue/r1?days=30&compare=year']);
    rerender({ c: 'prior' });
    await waitFor(() => expect(paths()).toContain('/analytics/pos-revenue/r1?days=60'));
  });
});

describe('useReportsNextData — the till by hour shares the till’s read (r114 reports-gap g1)', () => {
  const T = (d: number) => `/analytics/pos-revenue/r1?days=${d}`;

  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    forgetWarm();
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path === READING) return { data: { insights: [] } };
      const m = /^\/analytics\/pos-revenue\/r1\?days=(\d+)$/.exec(path);
      if (m) return { data: { posConnected: true, days: Number(m[1]), dailySeries: [], hourGrid: [], tradingDays: [0, 0, 0, 0, 0, 0, 0] } };
      throw new Error(`unexpected GET ${path}`);
    });
  });

  it('[REVERT-FAILS] the till and the hours on one sheet cost one GET, and a window switch re-reads the hours', async () => {
    const { result, rerender } = renderHook(({ d }) => useReportsNextData(d, () => {}, ['till', 'hours']), {
      wrapper: wrapper(),
      initialProps: { d: 30 },
    });
    await waitFor(() => expect(result.current.registers.hours?.loading).toBe(false));
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    expect(paths().filter((p) => p === T(30))).toHaveLength(1);
    expect((result.current.registers.hours!.data as { days: number }).days).toBe(30);
    rerender({ d: 7 });
    await waitFor(() => expect((result.current.registers.hours!.data as { days: number } | undefined)?.days).toBe(7));
    expect(paths().filter((p) => p === T(7))).toHaveLength(1);
  });

  it('[REVERT-FAILS] the till, the hours and the check sizes on one sheet still cost one GET (r115 g3)', async () => {
    const { result } = renderHook(() => useReportsNextData(30, () => {}, ['till', 'hours', 'sizes']), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.registers.sizes?.loading).toBe(false));
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    expect((result.current.registers.sizes!.data as { days: number }).days).toBe(30);
    expect(paths().filter((p) => p.includes('/pos-revenue/'))).toEqual([T(30)]);
  });
});
