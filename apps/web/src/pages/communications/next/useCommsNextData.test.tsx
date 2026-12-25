/**
 * useCommsNextData contract — the two things a reader of this page must be able
 * to trust about its cache and its failures.
 *
 * P2 — EVERY query bucket names the tenant. The gateway NEVER reads the
 * `X-Restaurant-Id` header for these endpoints (a repo-wide grep finds it only
 * in test fixtures); `procurement.controller.ts:737` scopes the history from
 * `user.restaurantId` on the JWT. So the only thing separating one restaurant's
 * conversations from another's in this cache is the key literal. An unkeyed key
 * plus a failed re-mint (AuthContext.tsx catches it and proceeds) renders the
 * PREVIOUS tenant's book with no banner.
 *
 * P3/P4 — a failure is not latency, and every source the page OWNS can say it
 * failed. Since the ADR 0083 amendment of 2026-09-25 the page owns three: the
 * conversation book, the thread index and the drafts. The report schedules
 * (`scheduled_reports` is created by no migration, so the read failed for
 * every house) and the Gmail watch status (deployment plumbing, now read on
 * the admin desk) left the page — and so did their requests: this hook must
 * not ask for either.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockAxiosGet = vi.hoisted(() => vi.fn());
const mockApiGet = vi.hoisted(() => vi.fn());
const mockListSchedules = vi.hoisted(() => vi.fn());

vi.mock('axios', () => {
  const instance = {
    get: mockAxiosGet,
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  };
  return { default: { create: () => instance }, create: () => instance };
});

vi.mock('../../../services/api/client', () => ({
  apiClient: { get: mockApiGet },
}));

vi.mock('../../../services/api/reports', () => ({
  listReportSchedules: mockListSchedules,
}));

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: vi.fn() }));

import { useAuth } from '../../../contexts/AuthContext';
import { useCommsNextData } from './useCommsNextData';

function wrapper(qc: QueryClient) {
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: qc }, children);
}

function auth(activeRestaurantId: string | null, jwtRestaurantId = 'jwt-rest-A') {
  (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
    user: { restaurantId: jwtRestaurantId, userId: 'u1', email: 'a@b.com', name: 'A', role: 'owner' },
    activeRestaurantId,
    isAuthenticated: true,
  });
}

function keys(qc: QueryClient): string[] {
  return qc.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAxiosGet.mockResolvedValue({ data: [] });
  mockApiGet.mockResolvedValue({ data: { configured: false } });
  mockListSchedules.mockResolvedValue([]);
});

describe('useCommsNextData — every cache bucket names the tenant (P2)', () => {
  it('keys the conversation history by the ACTIVE restaurant, not by a constant', async () => {
    auth('active-rest-B');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(keys(qc).length).toBeGreaterThan(0));

    const history = keys(qc).filter((k) => k.includes('procurement') && k.includes('history'));
    expect(history.length).toBeGreaterThan(0);
    for (const k of history) {
      expect(k, `history key ${k} must name the active restaurant`).toContain('active-rest-B');
    }
    // The constant key is the defect: two tenants share one bucket.
    expect(history).not.toContain(JSON.stringify(['procurement', 'history']));
  });

  it('two restaurants never share a cache bucket', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    auth('rest-one');
    const first = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(keys(qc).length).toBeGreaterThan(0));
    const before = keys(qc);
    first.unmount();

    auth('rest-two');
    renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(keys(qc).length).toBeGreaterThan(before.length));

    const after = keys(qc);
    const oneKeys = after.filter((k) => k.includes('rest-one'));
    const twoKeys = after.filter((k) => k.includes('rest-two'));
    expect(oneKeys.length).toBeGreaterThan(0);
    expect(twoKeys.length).toBeGreaterThan(0);
    // No bucket may be shared: every key that exists must name exactly one tenant.
    for (const k of after) {
      expect(
        k.includes('rest-one') || k.includes('rest-two'),
        `key ${k} names no tenant, so both restaurants read and write it`,
      ).toBe(true);
    }
  });
});

const LABELS = {
  history: 'the conversation book',
  drafts: 'the replies the house has written',
  mail: 'the count of letters in',
} as const;

/** Route each owned source to its own client so one can fail alone. */
function sources(fail: Partial<Record<keyof typeof LABELS, boolean>>) {
  mockAxiosGet.mockImplementation((url: string) => {
    if (url === '/api/v1/procurement/conversations/history') {
      return fail.history ? Promise.reject(new Error('history 500')) : Promise.resolve({ data: [] });
    }
    return Promise.resolve({ data: [] });
  });
  mockApiGet.mockImplementation((url: string) => {
    if (url.includes('/procurement/conversations/active')) {
      return fail.drafts ? Promise.reject(new Error('drafts 500')) : Promise.resolve({ data: [] });
    }
    if (url === '/mail/summary') {
      return fail.mail ? Promise.reject(new Error('mail 503')) : Promise.resolve({ data: { inLast30: 0 } });
    }
    return Promise.resolve({ data: {} });
  });
}

describe('useCommsNextData — ADR 0083 amended 2026-09-25 and 2026-10-01: two owned sources', () => {
  it('never asks for the report schedules, the Gmail watch status or the thread index', async () => {
    auth('active-rest-B');
    sources({});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.glance.draftsPending).toBe(0));
    await waitFor(() => expect(result.current.hasData).toBe(true));
    await waitFor(() => expect(result.current.glance.repliesLast30).toBe(0));

    expect(mockListSchedules).not.toHaveBeenCalled();
    const urls = [...mockAxiosGet.mock.calls, ...mockApiGet.mock.calls].map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/reports/schedules'))).toBe(false);
    expect(urls.some((u) => u.includes('/webhooks/gmail/status'))).toBe(false);
    // COMMS-W3 (2026-10-01): the Threads figure counted a list this page never
    // showed, so the read left with the figure.
    expect(urls.some((u) => u.includes('/conversations/threads'))).toBe(false);
    expect(keys(qc).some((k) => k.includes('report-schedules') || k.includes('gmail'))).toBe(false);
    // healthy owned sources: nothing for the banner to say
    expect(result.current.failedSources).toEqual([]);
  });

  for (const source of ['history', 'drafts', 'mail'] as const) {
    it(`a real failure of ${LABELS[source]} alone is still named (ADR 0051: never swallowed)`, async () => {
      auth('active-rest-B');
      sources({ [source]: true });
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

      await waitFor(() => expect(result.current.failed[source]).toBe(true));
      expect(result.current.failedSources).toEqual([LABELS[source]]);
      // failed is not unanswered: the other one answered and is not named
      for (const other of Object.keys(LABELS) as Array<keyof typeof LABELS>) {
        if (other !== source) expect(result.current.failed[other]).toBe(false);
      }
    });
  }

  it('an owned source that has not answered yet is NOT a failure', async () => {
    auth('active-rest-B');
    mockAxiosGet.mockReturnValue(new Promise(() => {}));
    mockApiGet.mockReturnValue(new Promise(() => {}));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(keys(qc).length).toBeGreaterThan(0));
    expect(result.current.glance.repliesLast30).toBeNull();
    expect(result.current.glance.draftsPending).toBeNull();
    expect(result.current.failedSources).toEqual([]);
  });

  it('exposes a failed state for every one of the three queries (P4)', async () => {
    auth('active-rest-B');
    sources({ history: true, drafts: true, mail: true });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.failed.history).toBe(true));
    await waitFor(() => expect(result.current.failed.drafts).toBe(true));
    await waitFor(() => expect(result.current.failed.mail).toBe(true));
    expect(result.current.failedSources).toEqual([LABELS.history, LABELS.drafts, LABELS.mail]);
    expect(Object.keys(result.current.failed).sort()).toEqual(['drafts', 'history', 'mail']);
  });
});

describe('useCommsNextData — sent is the book figure, replies are the Mail count (COMMS-W3, D6)', () => {
  const row = (over: Record<string, unknown>) => ({
    id: String(Math.random()),
    direction: 'OUTBOUND',
    status: 'SENT',
    createdAt: new Date().toISOString(),
    sentAt: new Date().toISOString(),
    ...over,
  });

  it('counts sent from the book, and replies as the server counts letters in, never the book inbound rows', async () => {
    auth('active-rest-B');
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    mockAxiosGet.mockImplementation((url: string) =>
      url === '/api/v1/procurement/conversations/history'
        ? Promise.resolve({
            data: [
              row({}),
              row({ direction: 'INBOUND', status: 'DRAFT' }),
              row({ direction: 'INBOUND', status: 'DELIVERED' }),
              row({ direction: 'INBOUND', status: 'DRAFT', sentAt: old, createdAt: old }),
            ],
          })
        : Promise.resolve({ data: [] }),
    );
    // Mail counted 4 letters in over 30 days: a bounce, an auto-reply and a
    // second copy are not among them, whatever the book holds (D6: the strip
    // read 7 beside Mail's 4 when it counted the book's inbound rows).
    mockApiGet.mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/mail/summary' ? { inLast30: 4 } : [] }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.hasData).toBe(true));
    expect(result.current.glance.sentLast30).toBe(1);
    await waitFor(() => expect(result.current.glance.repliesLast30).toBe(4));
  });
});

// Today is inside the 30 days, so a 30-day count below today's is a broken count. It is
// unknown (ADR 0020), never today's figure standing in as the 30-day one: that states a
// floor as the number. #2478 replaced #2055's substitution with null.
// Integration call (2026-11-27, #2055 x #2478): today is inside the 30 days, so a 30-day
// count below today's is a broken count. #2478 says it is unknown; #2055 put today in its
// place, which states a floor as the figure. The integration keeps #2478.
describe('useCommsNextData — the 30-day figure is never below today (r104 mail-gap g5)', () => {
  it('says unknown when a server counted the 30 days narrower than the day', async () => {
    mockApiGet.mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/mail/summary' ? { inLast30: 18, inToday: 8997 } : [] }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });
    // The summary has landed (so null below is the verdict, not the loading state).
    await waitFor(() => expect(qc.getQueryCache().findAll().some((q) => (q.state.data as { inToday?: number } | undefined)?.inToday === 8997)).toBe(true));
    await waitFor(() => expect(result.current.glance.repliesLast30).toBeNull());
  });
});

describe('useCommsNextData — one waiting draft per order (COMMS-W24)', () => {
  const draft = (id: string, orderId: string, createdAt: string) => ({ id, orderId, createdAt });

  it('keeps the newest draft of an order, counts what it replaces, and counts orders', async () => {
    auth('active-rest-B');
    mockApiGet.mockImplementation((url: string) =>
      url === '/procurement/conversations/active'
        ? Promise.resolve({
            data: [
              draft('old', 'o1', '2026-10-01T08:00:00Z'),
              draft('other', 'o2', '2026-10-01T09:00:00Z'),
              draft('new', 'o1', '2026-10-01T10:00:00Z'),
            ],
          })
        : Promise.resolve({ data: [] }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.draftsKnown).toBe(true));
    expect(result.current.drafts.map((d) => [d.id, d.replaces])).toEqual([
      ['new', 1],
      ['other', 0],
    ]);
    expect(result.current.glance.draftsPending).toBe(2);
  });
});

// r107 mail-gap g6: Mail's list reads neither the book nor the drafts.
describe('useCommsNextData — enabled (r107 mail-gap g6)', () => {
  const urls = () => [...mockAxiosGet.mock.calls, ...mockApiGet.mock.calls].map(([u]) => String(u));
  const history = () => urls().filter((u) => u.includes('/conversations/history'));
  const active = () => urls().filter((u) => u.includes('/conversations/active'));

  it('asks for neither the history nor the active drafts while disabled', async () => {
    auth('active-rest-B');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useCommsNextData({ enabled: false }), { wrapper: wrapper(qc) });
    await waitFor(() => expect(urls().some((u) => u.includes('/mail/summary'))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(history()).toHaveLength(0);
    expect(active()).toHaveLength(0);
  });

  it('asks for each exactly once when it turns on, and by default', async () => {
    auth('active-rest-B');
    mockApiGet.mockImplementation((url: string) =>
      Promise.resolve({ data: String(url).includes('/mail/summary') ? { configured: false } : [] }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = renderHook(({ on }: { on: boolean }) => useCommsNextData({ enabled: on }), {
      wrapper: wrapper(qc),
      initialProps: { on: false },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(history()).toHaveLength(0);
    rerender({ on: true });
    await waitFor(() => expect(history()).toHaveLength(1));
    await waitFor(() => expect(active()).toHaveLength(1));
    rerender({ on: true });
    expect(history()).toHaveLength(1);
    expect(active()).toHaveLength(1);

    mockAxiosGet.mockClear();
    mockApiGet.mockClear();
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useCommsNextData(), { wrapper: wrapper(qc2) });
    await waitFor(() => expect(history()).toHaveLength(1));
    await waitFor(() => expect(active()).toHaveLength(1));
  });
});

describe('reading again', () => {
  it.each(['/procurement', '/mail/summary'])('rejects when %s is refused, once every read has answered', async (path) => {
    auth('rest-A');
    let refused = false;
    const get = (url: string) =>
      refused && url.includes(path) ? Promise.reject(new Error('500')) : Promise.resolve({ data: url.includes('/mail/') ? {} : [] });
    mockApiGet.mockImplementation(get);
    mockAxiosGet.mockImplementation(get);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCommsNextData(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(result.current.draftsKnown && result.current.hasData).toBe(true));
    await expect(result.current.refetch()).resolves.toBeUndefined();
    refused = true;
    await expect(result.current.refetch()).rejects.toThrow('500');
  });
});
