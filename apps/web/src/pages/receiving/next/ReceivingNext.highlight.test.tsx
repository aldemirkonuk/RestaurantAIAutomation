/**
 * `?order=` on `/receiving` — the `/deliveries/:id` hand-off
 * (DeliveryRedirect.tsx) — reaching the staff and owner renderings, not only
 * the manager one.
 *
 * `highlightOrderId` used to be passed only to `ManagerBody`
 * (RcManagerQueue): a staff or owner rendering silently ignored the hand-off
 * with no sign it had even arrived. Delivery notifications
 * are persisted for the WHOLE house (`delivery-clock.service.ts`
 * `persistForRestaurant`) and production is majority owner-only (6 of 10
 * restaurants, production-tenant-shape memory; re-measured live 2026-09-19),
 * so an owner is the person most likely to actually
 * follow the link.
 *
 * ADR 0149 row 44 (2026-09-18): the decision queue itself
 * now opens for the owner rendering too, not only manager — an owner is
 * often the only person in the house who can act on it. The owner rendering
 * therefore now behaves like manager for this hand-off: `RcManagerQueue`
 * mounts directly (and highlights the row itself) instead of a note pointing
 * "elsewhere". Only staff, which still has no queue at all, keeps the note.
 *
 * The underlying data hooks (`useReceivingNextData`) are mocked wholesale —
 * their own correctness is `ReceivingNext.test.tsx`'s job; this file is only
 * about whether the note (or the queue itself) reaches each rendering.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  CreditDraftsData,
  ManagerQueueData,
  OutboxData,
  RecoveryData,
  StaffLaneData,
} from './useReceivingNextData';

const role = vi.hoisted(() => ({ current: 'owner' as string }));
vi.mock('@/contexts/AuthContext', async () => {
  const React = await import('react');
  return {
    // The day line (sketch 119 E, a page element on this page) reads the
    // context itself; with none, its shell gate resolves off — the default.
    AuthContext: React.createContext(null),
    useAuth: () => ({ user: { userId: 'u1', restaurantId: 'rest-A', role: role.current } }),
  };
});

const staffData: StaffLaneData = {
  deliveries: [],
  totalOutForDelivery: null,
  listTruncated: false,
  hasData: false,
  isLoading: true,
  isError: false,
  isFetching: false,
  failure: null,
  refetch: vi.fn(),
};

const managerData: ManagerQueueData = {
  items: [],
  laneCounts: { accepted: null, short: null, refused: null },
  totalAtRiskByCurrency: [],
  itemsAtFloor: false,
  unverified: null,
  unverifiedAtFloor: false,
  providerNamesUnavailable: false,
  itemNamesUnavailable: false,
  hasData: false,
  isLoading: true,
  isError: false,
  errorMessage: null,
  failure: null,
  refetch: vi.fn(),
};

const creditDraftsData: CreditDraftsData = {
  drafts: [],
  hasData: false,
  isLoading: true,
  isError: false,
  failure: null,
  refetch: vi.fn(),
};

const ownerData: RecoveryData = {
  stats: null,
  trend: null,
  trendIsError: false,
  trendFailure: null,
  statsAtFloor: false,
  trendAtFloor: false,
  hasData: false,
  isLoading: true,
  isError: false,
  failure: null,
  refetch: vi.fn(),
};

const outboxData: OutboxData = {
  queued: [],
  drops: [],
  lastFlush: null,
  online: true,
  dismissDrop: vi.fn(),
  flushNow: vi.fn(),
  resend: vi.fn(),
  discard: vi.fn(),
};

vi.mock('./useReceivingNextData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useReceivingNextData')>();
  return {
    ...actual,
    useStaffDeliveries: () => staffData,
    useManagerQueue: () => managerData,
    useCreditDrafts: () => creditDraftsData,
    useOwnerRecovery: () => ownerData,
    useDoorOutbox: () => outboxData,
  };
});

import ReceivingNext from './ReceivingNext';

/** These reads never answer here, so what waits for them shows at its cap. */
const LATE = { timeout: 4000 };

function harness(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ReceivingNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('staff rendering', () => {
  it('names the delivery hand-off instead of saying nothing about it', () => {
    role.current = 'staff';
    harness('/receiving?order=ord-9');
    const note = screen.getByTestId('highlight-elsewhere-note');
    expect(note).toHaveTextContent('ord-9');
    expect(note).toHaveTextContent('decision queue');
    // ADR 0149 row 44: the queue now opens for owner too, so staff (the one
    // rendering still without it) is told both roles can act on it.
    expect(note).toHaveTextContent('manager or owner');
  });

  it('renders nothing extra when no order is named', () => {
    role.current = 'staff';
    harness('/receiving');
    expect(screen.queryByTestId('highlight-elsewhere-note')).not.toBeInTheDocument();
  });
});

describe('owner rendering', () => {
  it('mounts the decision queue directly instead of a note pointing elsewhere', () => {
    role.current = 'owner';
    harness('/receiving?order=ord-9');
    // The queue now opens for owner (ADR 0149 row 44): no "elsewhere" note,
    // and the queue section (RcManagerQueue) is on the page alongside the
    // owner's own ledger.
    expect(screen.queryByTestId('highlight-elsewhere-note')).not.toBeInTheDocument();
    expect(screen.getByText('Needing a decision')).toBeInTheDocument();
  });

  it('names the missing order when the loaded queue does not have it (wave-5 links R3)', () => {
    // Regression for a real test gap (mutation M-b2): giving
    // the owner's mounted `RcManagerQueue` a loaded queue without the
    // highlighted order, via `highlightOrderId={null}`, still passed all 97
    // receiving tests. Nothing asserted that OwnerBody actually threads
    // `?order=` into its own queue rather than dropping it on the floor.
    role.current = 'owner';
    const original = { ...managerData };
    Object.assign(managerData, {
      hasData: true,
      isLoading: false,
      isError: false,
      items: [
        {
          orderId: 'ord-2',
          orderNumber: 'PO-2',
          verdict: 'qty_short',
          summary: 'Two bottles short',
          backorderBottles: 0,
          backorderWhy: null,
          verifiedAt: '2026-08-30T09:00:00.000Z',
          dollarsAtRisk: 120,
          selfEvidenced: false,
          openClaims: 1,
          lane: 'short',
          laneLabel: 'Short',
          chip: 'Short shipment',
          atRisk: 120,
          openClaimsFloor: 1,
        },
      ],
    });
    try {
      // ord-9 is highlighted but the loaded queue only holds ord-2.
      harness('/receiving?order=ord-9');
      expect(screen.getByTestId('highlight-order-missing')).toHaveTextContent('ord-9');
    } finally {
      Object.assign(managerData, original);
    }
  });
});

describe('manager rendering', () => {
  it('does not duplicate the note — RcManagerQueue already highlights the row itself', () => {
    role.current = 'manager';
    harness('/receiving?order=ord-9');
    expect(screen.queryByTestId('highlight-elsewhere-note')).not.toBeInTheDocument();
  });
});

describe('the line under the title', () => {
  it('says what is known of an order nobody has put on a truck: it is not here yet', () => {
    role.current = 'staff';
    const original = { ...staffData };
    Object.assign(staffData, { hasData: true, isLoading: false, totalOutForDelivery: 12 });
    try {
      const { container } = harness('/receiving');
      expect(screen.getByText('12 not here yet')).toBeInTheDocument();
      expect(container).not.toHaveTextContent(/on the way/i);
    } finally {
      Object.assign(staffData, original);
    }
  });
});

describe('the page opens on what is arriving', () => {
  it('puts deliveries first, and keeps the queue and the money one press away', async () => {
    role.current = 'owner';
    harness('/receiving');
    expect(screen.getByRole('heading', { level: 1, name: 'Receiving' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Deliveries not here yet' })).toBeInTheDocument();
    expect(screen.queryByText('Needing a decision')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /To decide/ }));
    expect(screen.getByText('Needing a decision')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Credits/ }));
    expect(screen.getByRole('region', { name: 'Drafted credit requests' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Money recovered from vendors' }, LATE)).toBeInTheDocument();
  });

  it('opens the tab the address names', () => {
    role.current = 'manager';
    harness('/receiving?view=credits');
    expect(screen.getByRole('region', { name: 'Drafted credit requests' })).toBeInTheDocument();
    // The recovered ledger is the owner's (ADR 0149 row 44).
    expect(screen.queryByRole('region', { name: 'Money recovered from vendors' })).not.toBeInTheDocument();
  });

  it('gives staff no tabs, and no way to the money', () => {
    role.current = 'staff';
    harness('/receiving?view=credits');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Drafted credit requests' })).not.toBeInTheDocument();
  });
});

describe('a delivery nobody counted by bottle', () => {
  const uncounted = (n: number, severity: 'fresh' | 'overdue', ageHours: number) => ({
    orderId: `u${n}`, orderNumber: `PO-${n}`, providerId: null, providerName: null,
    countedQtyBottles: 12, countedAt: '2026-08-30T09:00:00.000Z', ageHours, severity, papers: 0,
  });
  const withQueue = (over: Partial<ManagerQueueData>, check: () => void) => {
    role.current = 'owner';
    const original = { ...managerData };
    const trucks = { ...staffData };
    Object.assign(managerData, { hasData: true, isLoading: false, ...over });
    Object.assign(staffData, { hasData: true, isLoading: false });
    try {
      harness('/receiving');
      check();
    } finally {
      Object.assign(managerData, original);
      Object.assign(staffData, trucks);
    }
  };

  it('is said within a moment even while the deliveries are still being read', async () => {
    role.current = 'owner';
    const original = { ...managerData };
    Object.assign(managerData, { hasData: true, isLoading: false, unverified: [uncounted(1, 'overdue', 73)] });
    try {
      harness('/receiving');
      expect(await screen.findByText(/too late to claim/)).toBeInTheDocument();
      expect(screen.getByRole('status', { name: 'Reading the deliveries' })).toBeInTheDocument();
    } finally {
      Object.assign(managerData, original);
    }
  });

  it('is on the page it opens on, and in the count, when nothing else needs a decision', () => {
    withQueue({ unverified: [uncounted(1, 'overdue', 73), uncounted(2, 'fresh', 14)], unverifiedAtFloor: true }, () => {
      expect(screen.getByRole('region', { name: 'Deliveries not here yet' })).toBeInTheDocument();
      expect(screen.getByText(/not counted by bottle/)).toBeInTheDocument();
      expect(screen.getByText(/too late to claim/)).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /To decide/ })).toHaveTextContent('≥2');
    });
  });

  it('counts an order once when it is also a queue row', () => {
    const item = { orderId: 'u1' } as ManagerQueueData['items'][number];
    withQueue({ items: [item], unverified: [uncounted(1, 'fresh', 3)], unverifiedAtFloor: true }, () =>
      expect(screen.getByRole('tab', { name: /To decide/ })).toHaveTextContent('≥1'),
    );
  });

  it('says so when it is not known, and never a bare zero', () => {
    withQueue({ unverified: null }, () => {
      expect(screen.getByText(/the uncounted list did not load/)).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /To decide/ })).toHaveTextContent('≥0');
    });
    withQueue({ unverified: null, hasData: false, isError: true }, () =>
      expect(screen.getByText(/The queue could not be loaded/)).toBeInTheDocument(),
    );
  });

  it('is silent for a measured zero', () => {
    withQueue({ unverified: [] }, () => {
      expect(screen.queryByText(/not counted by bottle|uncounted list/)).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /To decide/ })).toHaveTextContent(/decide0$/);
    });
  });
});

describe('a count that never left this phone', () => {
  const drop = { id: 'd1', label: 'PO-7', droppedAt: '2026-08-30T09:00:00.000Z', tenantUnknown: false };
  const parked = {
    id: 'q1', label: 'PO-8', queuedAt: '2026-08-30T09:00:00.000Z', retryCount: 1, lastError: null,
    parked: { reason: 'refused' as const, status: 409 },
  };

  it('comes before the list, once, and everything else stays at the end', async () => {
    role.current = 'staff';
    const original = { ...outboxData };
    Object.assign(outboxData, { drops: [drop], queued: [parked] });
    try {
      harness('/receiving');
      const first = screen.getByRole('region', { name: 'Counts that were not sent' });
      expect(first).toHaveTextContent('PO-7');
      expect(first).toHaveTextContent('PO-8');
      expect(
        first.compareDocumentPosition(screen.getByRole('region', { name: 'Deliveries not here yet' })) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getAllByText('PO-7')).toHaveLength(1);
      expect(screen.getAllByText('PO-8')).toHaveLength(1);
      expect(await screen.findByRole('region', { name: 'Door outbox' }, LATE)).toHaveTextContent('Nothing else waiting to send');
      expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
    } finally {
      Object.assign(outboxData, original);
    }
  });
});
