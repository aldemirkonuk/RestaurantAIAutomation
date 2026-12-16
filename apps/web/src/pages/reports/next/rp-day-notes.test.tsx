/**
 * The house's day notes on the till (r115 reports-g4): who is asked, over
 * which days, what a slot carries, and the tick and the tip. The hook tests
 * run the real hook and the real till; only HTTP and the role are doubled.
 */
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const auth = vi.hoisted(() => ({ rid: 'r1', role: 'owner' as string | null }));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/contexts/AuthContext', async () => ({
  ...(await vi.importActual<object>('@/contexts/AuthContext')),
  useAuth: () => ({ activeRestaurantId: auth.rid, activeRole: auth.role, loading: false }),
}));
vi.mock('@/services/api/client', async () => ({
  ...(await vi.importActual<object>('@/services/api/client')),
  apiClient: api,
}));
vi.mock('@/hooks/useUserPreferences', () => ({
  useUserPreferences: () => ({ preferences: {}, updatePreferencesAsync: vi.fn(), isPlaceholderData: false, error: null }),
}));
vi.mock('./useGoalsDesk', () => ({ useGoalsDesk: () => ({}) }));
vi.mock('./useReportExports', () => ({ useReportExports: () => ({}) }));
vi.mock('recharts', async () => ({
  ...(await vi.importActual<typeof import('recharts')>('recharts')),
  ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 800, height: 320 } as never),
}));

import { useReportsNextData } from './useReportsNextData';
import { daysBetween, till, type TillWindow } from './rp-registers-trade';
import { bodyStart, noteWords, type DayNotesRead } from './rp-day-notes';
import { CatPlot, ComboPlot, thinCats } from './rp-plot';
import type { Compare } from './rp-spec';

const note = (id: string, businessDate: string, over: object = {}) => ({
  id, businessDate, docType: 'call_log' as const, body: 'Asked for the late slot', authorName: 'Ayla', createdAt: `${businessDate}T10:00:00Z`, ...over,
});
const days = (from: string, to: string) =>
  daysBetween(from, to).map((date, i) => ({ date, revenue: 100 + i, checks: 4, pricedChecks: 4 }));
const raw = (from: string, to: string, extra: object = {}) => ({
  posConnected: true, from, to, days: daysBetween(from, to).length, timezone: 'America/Detroit', zoneUnset: false,
  revenue: 1, checkCount: 1, pricedCheckCount: 1, dailySeries: days(from, to), ...extra,
});
const read = (r: unknown) => till.select(r) as TillWindow;
const MONTH = raw('2026-10-29', '2026-11-27');
const at = (dayNotes: DayNotesRead, ctx: object = {}, r: unknown = MONTH) =>
  till.view(read(r), { days: 30, currency: 'USD', dayNotes, ...ctx });

afterEach(cleanup);

describe('the words of a note', () => {
  it('[REVERT-FAILS] the title, or the kind of note; sixty characters of the body; who wrote it', () => {
    expect(noteWords(note('a', '2026-11-03'))).toBe('Call log: Asked for the late slot (Ayla)');
    expect(noteWords(note('a', '2026-11-03', { eventTitle: 'Wine rep', authorName: '' }))).toBe('Wine rep: Asked for the late slot');
    expect(bodyStart('é'.repeat(61))).toBe(`${'é'.repeat(60)}…`);
    expect(bodyStart('😀'.repeat(60))).toBe('😀'.repeat(60));
    expect(bodyStart('two\n  lines')).toBe('two lines');
  });
});

describe('the notes on the drawn slots', () => {
  it('[REVERT-FAILS] by day: the noted day carries its notes and no other day does, a closed day included', () => {
    const r = { ...MONTH, dailySeries: MONTH.dailySeries.filter((d) => d.date !== '2026-11-03') };
    const data = at([note('a', '2026-11-03'), note('b', '2026-11-03')], {}, r).cats!.data;
    expect(data.filter((d) => d.noted).map((d) => [d.label, d.value, d.noted!.n])).toEqual([['Nov 3', null, 2]]);
    expect(data.find((d) => d.noted)!.noted!.words).toBe('2 day notes. Call log: Asked for the late slot (Ayla), and 1 more');
  });

  it('[REVERT-FAILS] by week: the week says how many, and whose day the first is', () => {
    const v = at([note('a', '2026-11-03'), note('b', '2026-11-06'), note('c', '2026-11-12')], { grain: 'week' });
    expect(v.cats!.data.filter((d) => d.noted).map((d) => d.noted!.n)).toEqual([2, 1]);
    expect(v.cats!.data.find((d) => d.noted)!.noted!.words).toMatch(/^2 day notes\. Nov 3, Call log: .*, and 1 more$/);
  });

  it('[REVERT-FAILS] a weekday left out keeps its note in the list, on no slot', () => {
    // Nov 3 is a Tuesday, Nov 6 a Friday.
    const v = at([note('a', '2026-11-03'), note('b', '2026-11-06')], { weekdays: [4] });
    expect(v.dayNotes!.rows.map((r) => [r.day, r.at])).toEqual([['Nov 3', null], ['Nov 6', 'Nov 6']]);
    expect(v.cats!.data.filter((d) => d.noted).map((d) => d.label)).toEqual(['Nov 6']);
  });

  it('[REVERT-FAILS] a failed read is said; a read still out says nothing; neither claims there are none', () => {
    const failed = at('unread');
    expect(failed.notes.join(' ')).toContain('The day notes for this window could not be read');
    expect(failed.dayNotes).toBeUndefined();
    const out = at(null);
    expect(out.notes.join(' ')).not.toMatch(/day note/);
    expect(out.dayNotes).toBeUndefined();
    expect(at([]).dayNotes).toEqual({ rows: [], last: '2026-11-27' });
  });
});

describe('the tick and the tip', () => {
  const cats = () => at([note('a', '2026-11-03')]).cats!;
  it.each(['bars', 'line', 'area'] as const)('[REVERT-FAILS] %s: one 6 px tick under the noted day, at rest, named', (kind) => {
    const { container } = render(<CatPlot series={cats()} kind={kind} />);
    const ticks = container.querySelectorAll('.rp-note-tick');
    expect(ticks).toHaveLength(1);
    expect(ticks[0].getAttribute('data-at')).toBe('Nov 3');
    expect(Number(ticks[0].getAttribute('y2')) - Number(ticks[0].getAttribute('y1'))).toBe(6);
    expect(ticks[0].closest('.recharts-bar-rectangle')).toBeNull();
    expect(container.querySelector('[role="group"].rp-plot')!.getAttribute('aria-label')).toContain('1 day note ticked under the axis');
  });

  it('[REVERT-FAILS] bars and a line: the tick, and the note in the detail', () => {
    const { container } = render(<ComboPlot series={cats()} />);
    expect(container.querySelectorAll('.rp-note-tick')).toHaveLength(1);
    const x = Number(container.querySelector('.rp-note-tick')!.getAttribute('x1'));
    fireEvent.mouseMove(container.querySelector('.recharts-wrapper')!, { clientX: x, clientY: 120 });
    expect(container.querySelector('.rp-tip')!.textContent).toContain('Call log: Asked for the late slot (Ayla)');
  });

  it('[REVERT-FAILS] the detail of the noted day carries the note, and the day beside it does not', async () => {
    const { container } = render(<CatPlot series={cats()} kind="bars" />);
    const x = Number(container.querySelector('.rp-note-tick')!.getAttribute('x1'));
    const plot = container.querySelector('.recharts-wrapper')!;
    fireEvent.mouseMove(plot, { clientX: x, clientY: 120 });
    expect(container.querySelector('.rp-tip')!.textContent).toContain('Asked for the late slot');
    fireEvent.mouseMove(plot, { clientX: x + 60, clientY: 120 });
    await waitFor(() => expect(container.querySelector('.rp-tip')!.textContent).not.toContain('Asked for the late slot'));
  });

  it('[REVERT-FAILS] a long window never thins a noted day away', () => {
    const all = Array.from({ length: 365 }, (_, i) => ({ label: `d${i}`, value: i % 7 === 3 ? 1 : 50, ...(i === 101 ? { noted: { n: 1, words: 'x' } } : {}) }));
    expect(thinCats(all).length).toBeLessThan(200);
    expect(thinCats(all).some((d) => d.label === 'd101')).toBe(true);
  });
});

describe('who is asked, and over which days', () => {
  const asked = () => api.get.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith('/calendar/day-notes'));
  let tillAnswer: unknown;
  let notesAnswer: () => Promise<unknown>;
  beforeEach(() => {
    auth.rid = 'r1';
    auth.role = 'owner';
    sessionStorage.clear();
    tillAnswer = MONTH;
    notesAnswer = async () => [note(`${auth.rid}-a`, '2026-11-03')];
    api.get.mockReset();
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/calendar/day-notes')) return { data: await notesAnswer() };
      if (path.includes('/pos-revenue/')) return { data: tillAnswer };
      return { data: {} };
    });
  });
  const mount = (compare: Compare = false) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    return renderHook(() => useReportsNextData(30, () => {}, ['till'], undefined, null, compare), { wrapper });
  };

  it('[REVERT-FAILS] an owner and a manager: the till’s own days, once', async () => {
    for (const role of ['owner', 'manager']) {
      auth.role = role;
      api.get.mockClear();
      const { result, unmount } = mount();
      await waitFor(() => expect(Array.isArray(result.current.dayNotes)).toBe(true));
      expect(asked()).toEqual(['/calendar/day-notes?from=2026-10-29&to=2026-11-27']);
      unmount();
    }
  });

  it('[REVERT-FAILS] beside the window before, only the days on the card: not the doubled read', async () => {
    tillAnswer = raw('2026-09-29', '2026-11-27');
    const { result } = mount('prior');
    await waitFor(() => expect(Array.isArray(result.current.dayNotes)).toBe(true));
    expect(asked()).toEqual(['/calendar/day-notes?from=2026-10-29&to=2026-11-27']);
  });

  it.each([
    ['staff', 'staff', MONTH],
    ['a role not known yet', null, MONTH],
    ['a withheld till', 'manager', { ...MONTH, salesWithheld: true }],
    ['a house with no till', 'owner', { ...MONTH, posConnected: false }],
  ])('[REVERT-FAILS] %s: no request', async (_what, role, answer) => {
    auth.role = role;
    tillAnswer = answer;
    const { result } = mount();
    await waitFor(() => expect(result.current.registers.till?.loading).toBe(false));
    await waitFor(() => expect(result.current.reading.loading).toBe(false));
    expect(asked()).toEqual([]);
    expect(result.current.dayNotes).toBeNull();
  });

  it('[REVERT-FAILS] a switch of house drops the first house’s notes at once and reads the second’s', async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect((result.current.dayNotes as Array<{ id: string }>)?.[0]?.id).toBe('r1-a'));
    let land = (_: unknown) => {};
    notesAnswer = () => new Promise((r) => (land = r));
    auth.rid = 'r2';
    rerender();
    expect(result.current.dayNotes).toBeNull();
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(result.current.dayNotes).toBeNull();
    land([note('r2-a', '2026-11-04')]);
    await waitFor(() => expect((result.current.dayNotes as Array<{ id: string }>)?.[0]?.id).toBe('r2-a'));
  });

  it('[REVERT-FAILS] a read that fails is unread, never an empty window', async () => {
    notesAnswer = async () => { throw new Error('502'); };
    const { result } = mount();
    await waitFor(() => expect(result.current.dayNotes).toBe('unread'));
  });
});
