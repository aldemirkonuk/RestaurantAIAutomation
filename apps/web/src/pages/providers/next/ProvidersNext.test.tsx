/**
 * ProvidersNext render contract — the MERGE verdict's structural promises:
 * small closed cards (three real facts), the twin held back for the sheet,
 * and the honesty rules (EM for an unanswered orders book, plain words for
 * an unreachable gateway).
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { Provider } from '../../../services/api/providers';

const mockData = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock('./useProvidersNextData', () => ({
  useProvidersNextData: () => mockData.current,
}));

vi.mock('../../../components/providers/ProviderIntelligencePanel', () => ({
  ProviderIntelligencePanel: ({ providerName }: { providerName: string }) => (
    <div data-testid="twin-panel">twin of {providerName}</div>
  ),
}));

// The sheet now carries the terms register; this file is about the GRID and the
// sheet's shape, so the terms hook is stubbed here and asserted in
// TermsSection.test.tsx against a mocked apiClient.
vi.mock('./useProviderTerms', () => ({
  useProviderTerms: () => ({
    register: null,
    row: null,
    loading: true,
    error: null,
    denied: false,
    saving: false,
    saveError: null,
    audited: null,
    auditReason: null,
    save: vi.fn(),
    reload: vi.fn(),
  }),
}));

// The sheet also carries the vendor's usual currency (B1, founder 2026-09-06
// batch 65), which reads the session's role. This file is about the GRID and the
// sheet's shape; that section is asserted in UsualCurrencySection.test.tsx
// against a mocked apiClient and a mocked role.
// The double prints the ONE prop this file is about — whether the sheet was
// opened from the currency prompt and must therefore put the person at the
// field. The section's own scroll-and-focus behaviour is asserted in
// UsualCurrencySection.test.tsx, where the control actually renders.
vi.mock('./UsualCurrencySection', () => ({
  UsualCurrencySection: ({ takeFocus }: { takeFocus?: boolean }) => (
    <div data-testid="usual-currency-takefocus">{String(Boolean(takeFocus))}</div>
  ),
}));

// The grid also carries the batch-66 prompt panel, which reads its own count
// from the gateway. This file is about the GRID; the panel's three states are
// asserted in UsualCurrencyCoveragePanel.test.tsx against a mocked apiClient.
// The double keeps its two props visible so a rename cannot pass silently, and
// exposes the open-a-vendor callback the panel's links use.
vi.mock('./UsualCurrencyCoveragePanel', () => ({
  UsualCurrencyCoveragePanel: ({
    knownIds,
    onOpenVendor,
  }: {
    knownIds: Set<string>;
    onOpenVendor: (id: string) => void;
  }) => (
    <button type="button" data-testid="coverage-stub" onClick={() => onOpenVendor('p1')}>
      {`coverage over ${knownIds.size}`}
    </button>
  ),
}));

// Same reason as the terms double above, one section down: the sheet also
// carries the contacts register (ADR 0121 P0 item 2). Its own behaviour is
// asserted in ContactsSection.test.tsx against a mocked apiClient.
vi.mock('./useProviderContacts', async () => {
  const actual = await vi.importActual<typeof import('./useProviderContacts')>(
    './useProviderContacts',
  );
  return {
    ...actual,
    useProviderContacts: () => ({
      contacts: null,
      loading: true,
      error: null,
      saving: null,
      saveError: null,
      setPhoneType: vi.fn(),
      reload: vi.fn(),
    }),
  };
});

// And one more section down: the vendor's branches (founder, 2026-09-26,
// round 8, item 51). Its behaviour is asserted in BranchesSection.test.tsx.
vi.mock('./useVendorBranches', async () => {
  const actual = await vi.importActual<typeof import('./useVendorBranches')>(
    './useVendorBranches',
  );
  return {
    ...actual,
    useVendorBranches: () => ({
      branches: null,
      loading: true,
      error: null,
      busy: null,
      saveError: null,
      notice: null,
      add: vi.fn(),
      update: vi.fn(),
      makePrimary: vi.fn(),
      remove: vi.fn(),
      reload: vi.fn(),
    }),
  };
});

// The scope ladder (founder, 2026-09-26, item 36) reads its own evidence from
// the gateway. This file is about the GRID and the sheet; the ladder's rungs,
// counts, banner and empty states are asserted in VendorScopes.test.tsx against
// a mocked apiClient. The double shows every card on "All my vendors", chosen,
// so no banner draws here.
const ladder = vi.hoisted(() => ({ over: {} as Record<string, unknown>, menuIds: null as string[] | null, choose: vi.fn() }));
vi.mock('./useVendorScopes', () => ({
  useVendorScopes: (cards: { provider: { id: string } }[]) => ({
    scope: 'all',
    choose: ladder.choose,
    chosen: true,
    supply: { status: 'loading' },
    reason: null,
    counts: { menu: null, all: cards.length, find: null },
    visible: ladder.menuIds ? cards.filter((c) => ladder.menuIds!.includes(c.provider.id)) : cards,
    supplierOf: () => null,
    find: {
      q: '',
      setQ: vi.fn(),
      country: 'US',
      setCountry: vi.fn(),
      countryBasis: 'house',
      countryWritten: 'United States',
      status: 'loading',
      message: null,
      result: null,
      wine: { status: 'idle' },
    },
    book: { q: '', setQ: vi.fn(), wine: { status: 'idle' }, sellerOf: () => null },
    refetchSupply: vi.fn(),
    ...ladder.over,
  }),
}));

// The scorecard (ADR 0207): the grid reads each card's one fact from the Roll
// Call answer, the second view is the Roll Call, and the sheet carries the
// ledger card. Their own behaviour is asserted in scorecard/*.test.tsx against
// a mocked apiClient; here the doubles keep the props this file is about —
// the fact on the card, the view switch, the section in the sheet — visible.
const roll = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./scorecard/useVendorScorecard', () => ({
  useRollCall: () => roll.current,
}));
vi.mock('./scorecard/RollCall', () => ({
  RollCall: () => <div data-testid="roll-call-stub">roll call</div>,
}));
vi.mock('./scorecard/LedgerCard', () => ({
  LedgerCard: ({ providerName }: { providerName: string }) => (
    <div data-testid="ledger-stub">ledger of {providerName}</div>
  ),
}));
// "How their mail reads" is for owners and managers only (ADR 0207, round 3).
// Its own behaviour is asserted in scorecard/MailTone.test.tsx; here the role
// decides whether the sheet carries it at all.
vi.mock('./scorecard/MailTone', () => ({
  MailTone: ({ providerId }: { providerId: string }) => (
    <div data-testid="mail-tone-stub">mail of {providerId}</div>
  ),
}));
const auth = vi.hoisted(() => ({ role: 'owner' as 'owner' | 'manager' | 'staff' | null }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRole: auth.role, user: { role: auth.role }, activeRestaurantId: 'r1' }),
}));

import ProvidersNext from './ProvidersNext';

function provider(over: Partial<Provider>): Provider {
  return {
    id: 'p1',
    name: 'Bodega Álvaro',
    primaryBusinessType: 'Distributor',
    winePortfolio: '',
    phone: '',
    email: 'orders@alvaro.example',
    physicalAddress: '',
    website: '',
    restaurantId: 'r1',
    ...over,
  };
}

const base = {
  hasData: true,
  isError: false,
  errorMessage: '',
  ordersKnown: true,
  refetch: vi.fn(),
};

beforeEach(() => {
  mockData.current = { ...base, cards: [] };
  roll.current = { data: undefined, isError: false };
  ladder.over = {};
  ladder.menuIds = null;
  // Each test states its own URL; without the reset a `?vendor=` from one test
  // would open a sheet in the next and the failure would look like a leak in
  // the component rather than in this file.
  window.history.replaceState({}, '', '/vendors');
});

describe('ProvidersNext', () => {
  it('renders a row with its open orders, the rest of its facts in the sheet, and the twin off the page', () => {
    mockData.current = {
      ...base,
      cards: [
        {
          provider: provider({}),
          openOrders: 3,
          leadTimeDays: 2,
          lastContact: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        },
      ],
    };
    render(<ProvidersNext />);
    expect(screen.getByText('Bodega Álvaro')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    // the twin is not fetched or rendered until its tab opens
    fireEvent.click(screen.getByText('Bodega Álvaro'));
    expect(screen.queryByTestId('twin-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Terms' })).toBeInTheDocument();
  });

  it('opens the TwinSheet on card click and closes on Escape', async () => {
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    fireEvent.click(screen.getByText('Bodega Álvaro'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Learned' }));
    expect(await screen.findByTestId('twin-panel')).toHaveTextContent('twin of Bodega Álvaro');
    fireEvent.click(screen.getByRole('tab', { name: 'People' }));
    // the sheet carries the vendor's branches (item 51), not only in legacy
    expect(screen.getByRole('heading', { name: 'Branches' })).toBeInTheDocument();
    expect(screen.getByText('Reading Bodega Álvaro’s branches…')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a card says "Not stated" when nobody stated the vendor\'s type (founder answer 12)', () => {
    mockData.current = {
      ...base,
      cards: [{ provider: provider({ primaryBusinessType: undefined }), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    expect(screen.getByText('Not stated')).toBeInTheDocument();
  });

  it('the vendor sheet offers the edit path, type first', async () => {
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    fireEvent.click(screen.getByText('Bodega Álvaro'));
    fireEvent.click(await screen.findByRole('tab', { name: 'People' }));
    expect(await screen.findByTestId('vendor-record-edit')).toBeInTheDocument();
  });

  it('shows em dashes, not zeros, while the orders book is unanswered', () => {
    mockData.current = {
      ...base,
      ordersKnown: false,
      cards: [{ provider: provider({}), openOrders: null, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    expect(screen.getByText(/orders book hasn’t answered/)).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('a refused open-order count says it could not be counted, not that it is waiting', () => {
    mockData.current = {
      ...base,
      ordersKnown: false,
      ordersFailed: true,
      cards: [{ provider: provider({}), openOrders: null, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    expect(screen.getByText(/open orders could not be counted/)).toBeInTheDocument();
    expect(screen.queryByText(/hasn’t answered/)).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('says a gateway failure in words with a retry', () => {
    mockData.current = { ...base, hasData: false, isError: true, errorMessage: 'boom', cards: [] };
    render(<ProvidersNext />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not be reached');
    fireEvent.click(screen.getByText('Try again'));
    expect(base.refetch).toHaveBeenCalled();
  });

  it('opens a vendor’s sheet from the currency prompt panel’s link', async () => {
    // The panel names vendors that have stated no usual currency; its links must
    // land on the profile section where somebody can state one, or the prompt is
    // a nag with nowhere to go.
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    expect(screen.getByTestId('coverage-stub')).toHaveTextContent('coverage over 1');
    fireEvent.click(screen.getByTestId('coverage-stub'));
    expect(await screen.findByRole('dialog', { name: /Bodega Álvaro/ })).toBeInTheDocument();
    expect(screen.getByTestId('usual-currency-takefocus')).toHaveTextContent('true');
  });

  /*
   * `?vendor=<id>` — the link the ORDER SHEET's empty currency field carries.
   * Until these two tests, the URL-reading half of that path had no coverage:
   * the panel's callback was exercised, `vendorFromUrl` never was, so a rename
   * or a bad param name would have shipped green (Sonnet audit of 795d9c27,
   * finding 8).
   */
  it('opens the asked-for vendor’s sheet when the page is reached by ?vendor=', async () => {
    window.history.replaceState({}, '', '/vendors?vendor=p1');
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    expect(await screen.findByRole('dialog', { name: /Bodega Álvaro/ })).toBeInTheDocument();
    // and it arrives AT the field, not at the top of the sheet
    expect(screen.getByTestId('usual-currency-takefocus')).toHaveTextContent('true');
  });

  it('honours ?vendor= once — a later render does not reopen the closed sheet', async () => {
    window.history.replaceState({}, '', '/vendors?vendor=p1');
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    const { rerender } = render(<ProvidersNext />);
    await screen.findByRole('dialog');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // The param is still in the URL. Without the latch this render reopens the
    // sheet and the reader cannot close it at all.
    rerender(<ProvidersNext />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves a card-opened sheet where it always opened', async () => {
    // The focus jump belongs to the currency prompt, not to browsing.
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    fireEvent.click(screen.getByText('Bodega Álvaro'));
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('usual-currency-takefocus')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Terms' }));
    expect(screen.getByTestId('usual-currency-takefocus')).toHaveTextContent('false');
  });

  it('admits an empty roster plainly', () => {
    render(<ProvidersNext />);
    expect(screen.getByText(/open and empty/)).toBeInTheDocument();
  });

  describe('the list arrives once', () => {
    const cards = () => [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }];
    const foot = () => screen.queryByTestId('coverage-stub');

    it('holds the rows’ places, and draws no foot under them, until what sorts them has answered', () => {
      mockData.current = { ...base, cards: cards() };
      roll.current = { data: undefined, isError: false, isLoading: true };
      const { rerender, container } = render(<ProvidersNext />);
      expect(container.querySelector('.pv-wait')).toHaveAttribute('aria-busy', 'true');
      expect(screen.queryByText('Bodega Álvaro')).not.toBeInTheDocument();
      expect(foot()).toBeNull();
      roll.current = { data: { vendors: [] }, isError: false, isLoading: false };
      rerender(<ProvidersNext />);
      expect(container.querySelector('.pv-wait')).toBeNull();
      expect(screen.getByText('Bodega Álvaro')).toBeInTheDocument();
      expect(foot()).not.toBeNull();
    });

    it('does not keep a book that was read behind a slow scorecard', () => {
      vi.useFakeTimers();
      try {
        mockData.current = { ...base, cards: cards() };
        roll.current = { data: undefined, isError: false, isLoading: true };
        render(<ProvidersNext />);
        act(() => vi.advanceTimersByTime(1300));
        expect(screen.getByText('Bodega Álvaro')).toBeInTheDocument();
        expect(screen.getByTestId('pv-card-did')).toHaveTextContent('—');
      } finally {
        vi.useRealTimers();
      }
    });

    it('answers a retry where it was pressed, and claims nothing when it failed again', async () => {
      const refetch = vi.fn().mockRejectedValue(new Error('down'));
      mockData.current = { ...base, hasData: false, isError: true, errorMessage: 'boom', cards: [], refetch };
      render(<ProvidersNext />);
      const again = screen.getByRole('button', { name: 'Try again' });
      fireEvent.click(again);
      await waitFor(() => expect(again).toHaveAttribute('data-state', 'failed'));
    });
  });

  describe('overdue orders come first', () => {
    const vendor = (id: string, name: string) => ({
      provider: provider({ id, name }),
      openOrders: 2,
      leadTimeDays: null,
      lastContact: null,
    });
    const scored = (id: string, confirmed: number, unconfirmed: number) => ({
      providerId: id,
      fact: { text: '86% on time · 12 of 14', outcome: 'answered' },
      measures: [{ key: 'onTime', overdue: { confirmed, unconfirmed } }],
    });
    beforeEach(() => {
      mockData.current = { ...base, cards: [vendor('clean', 'Clean'), vendor('late', 'Late'), vendor('ask', 'Ask'), vendor('both', 'Both')] };
      roll.current = {
        isError: false,
        data: { vendors: [scored('clean', 0, 0), scored('late', 2, 0), scored('ask', 0, 1), scored('both', 1, 3)] },
      };
    });
    const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

    it('groups them above the others and says late and not confirmed apart, both when both', () => {
      render(<ProvidersNext />);
      const group = screen.getByTestId('pv-needs-you');
      expect(within(group).getByRole('heading', { name: /^Overdue/ })).toHaveTextContent('3');
      for (const n of ['Late', 'Ask', 'Both']) expect(group).toContainElement(row(n));
      expect(group).not.toContainElement(row('Clean'));
      expect(group.compareDocumentPosition(row('Clean')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(row('Late')).getByTestId('pv-flag')).toHaveTextContent('2 late');
      expect(within(row('Ask')).getByTestId('pv-flag')).toHaveTextContent('1 overdue, not confirmed');
      expect(within(row('Both')).getByTestId('pv-flag')).toHaveTextContent('1 late, 3 not confirmed');
      expect(within(row('Clean')).queryByTestId('pv-flag')).toBeNull();
      expect(screen.getByText(/3 late · 4 overdue, not confirmed/)).toBeInTheDocument();
      expect(screen.queryByTestId('pv-overdue-elsewhere')).toBeNull();
    });

    it('on the menu list, links to the overdue orders of the vendors it hides', () => {
      ladder.over = { scope: 'menu' };
      ladder.menuIds = ['clean', 'late'];
      render(<ProvidersNext />);
      const note = screen.getByTestId('pv-overdue-elsewhere');
      expect(note).toHaveTextContent('5 more overdue orders with other vendors');
      fireEvent.click(note);
      expect(ladder.choose).toHaveBeenCalledWith('all');
    });

    it('a failed scorecard read says so and shows no vendor as clean or overdue', () => {
      roll.current = { data: undefined, isError: true };
      render(<ProvidersNext />);
      expect(screen.getByTestId('pv-roll-failed')).toHaveTextContent('No vendor here is shown as clean');
      expect(screen.queryByTestId('pv-needs-you')).toBeNull();
      expect(screen.queryByTestId('pv-flag')).toBeNull();
      expect(screen.getAllByText('could not be read')).toHaveLength(4);
    });
  });

  it('an opened tab keeps its unsaved draft while another is looked at', async () => {
    mockData.current = {
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    };
    render(<ProvidersNext />);
    fireEvent.click(screen.getByText('Bodega Álvaro'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Terms' }));
    const terms = screen.getByTestId('usual-currency-takefocus');
    fireEvent.click(screen.getByRole('tab', { name: 'People' }));
    expect(terms).toBeInTheDocument();
    expect(terms).not.toBeVisible();
    expect(screen.getByRole('tabpanel', { name: 'People' })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Terms' }));
    expect(terms).toBeVisible();
  });

  describe('the scorecard (ADR 0207)', () => {
    const oneCard = () => ({
      ...base,
      cards: [{ provider: provider({}), openOrders: 0, leadTimeDays: null, lastContact: null }],
    });
    const rollOf = (fact: { text: string; outcome: string }) => ({
      isError: false,
      data: { vendors: [{ providerId: 'p1', fact }] },
    });

    it('puts one behavioural fact on the card, read from the Roll Call', () => {
      mockData.current = oneCard();
      roll.current = rollOf({ text: '86% on time · 12 of 14', outcome: 'answered' });
      render(<ProvidersNext />);
      const did = screen.getByTestId('pv-card-did');
      expect(did).toHaveTextContent('86% on time');
      expect(did).not.toHaveAttribute('data-soft');
      expect(did).toHaveAttribute('title', expect.stringContaining('86% on time · 12 of 14'));
    });

    it('prints a refusal on the row in soft words, never a zero', () => {
      mockData.current = oneCard();
      roll.current = rollOf({ text: '2 orders — too few to score', outcome: 'too_few' });
      render(<ProvidersNext />);
      const did = screen.getByTestId('pv-card-did');
      expect(did).toHaveTextContent('2 orders');
      expect(did).toHaveAttribute('data-soft');
      expect(did).toHaveAttribute('title', expect.stringContaining('2 orders — too few to score'));
    });

    it('draws an em dash while the fact is read, and words when the read failed', () => {
      mockData.current = oneCard();
      const { rerender } = render(<ProvidersNext />);
      expect(screen.getByTestId('pv-card-did')).toHaveTextContent('—');
      roll.current = { data: undefined, isError: true };
      rerender(<ProvidersNext />);
      expect(screen.getByTestId('pv-card-did')).toHaveTextContent('could not be read');
    });

    it('draws the dash, not a failure, for a vendor the Roll Call answer does not hold yet', () => {
      mockData.current = oneCard();
      roll.current = { isError: false, data: { vendors: [] } };
      render(<ProvidersNext />);
      const did = screen.getByTestId('pv-card-did');
      expect(did).toHaveTextContent('—');
      expect(did).not.toHaveTextContent('could not be read');
    });

    it('switches to the Roll Call and writes ?view=scorecard, keeping the Book one press away', () => {
      mockData.current = oneCard();
      render(<ProvidersNext />);
      expect(screen.queryByTestId('roll-call-stub')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Scorecard' }));
      expect(screen.getByTestId('roll-call-stub')).toBeInTheDocument();
      expect(screen.queryByText('Bodega Álvaro')).not.toBeInTheDocument();
      expect(window.location.search).toBe('?view=scorecard');
      fireEvent.click(screen.getByRole('button', { name: 'Book' }));
      expect(screen.getByText('Bodega Álvaro')).toBeInTheDocument();
      expect(window.location.search).toBe('');
    });

    it('opens on the Roll Call when reached by ?view=scorecard', () => {
      window.history.replaceState({}, '', '/providers?view=scorecard');
      mockData.current = oneCard();
      render(<ProvidersNext />);
      expect(screen.getByTestId('roll-call-stub')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Scorecard' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('carries the ledger card inside the vendor sheet', async () => {
      mockData.current = oneCard();
      render(<ProvidersNext />);
      fireEvent.click(screen.getByText('Bodega Álvaro'));
      expect(await screen.findByTestId('ledger-stub')).toHaveTextContent('ledger of Bodega Álvaro');
    });

    it('carries how their mail reads for an owner and a manager, and never for staff', async () => {
      for (const role of ['owner', 'manager'] as const) {
        auth.role = role;
        mockData.current = oneCard();
        const { unmount } = render(<ProvidersNext />);
        fireEvent.click(screen.getByText('Bodega Álvaro'));
        expect(await screen.findByTestId('mail-tone-stub')).toBeInTheDocument();
        unmount();
      }
      auth.role = 'staff';
      mockData.current = oneCard();
      render(<ProvidersNext />);
      fireEvent.click(screen.getByText('Bodega Álvaro'));
      await screen.findByTestId('ledger-stub');
      expect(screen.queryByTestId('mail-tone-stub')).not.toBeInTheDocument();
      auth.role = 'owner';
    });
  });
});
