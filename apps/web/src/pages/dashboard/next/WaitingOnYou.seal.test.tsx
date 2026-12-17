/**
 * The dashboard's "Waiting on you" card, sealed.
 *
 * This card was one of the two approval call sites ADR 0116's addendum left
 * unsealed: it awaited `ordersApi.approveOrder(order.id)` with an id alone, so
 * from the moment the gateway began demanding a seal every approval from the
 * dashboard would have been refused — and the card would have said "the
 * approval didn't reach the server", a claim about the network that a refusal
 * makes false. The founder's decision of 2026-09-04 was to give it the hold
 * gesture rather than a one-click mint-and-approve.
 *
 * Each case below fails against the pre-fix file:
 *
 *  1. it mints before it writes — the pre-fix card never minted at all;
 *  2. a mint that fails approves nothing and says so — the pre-fix card had no
 *     mint to fail;
 *  3. the gateway's 403 sentence is printed as itself — the pre-fix card
 *     replaced every failure with one sentence about the network;
 *  4. the row leaves the queue only for an order the gateway actually
 *     approved.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

type ApproveInput = { orderId: string; challenge: string | null };
const approveMock = vi.hoisted(() => ({
  mutate: vi.fn(),
  mutateAsync: vi.fn<(input: ApproveInput) => Promise<unknown>>(async () => ({})),
  isPending: false,
}));
type Mint = (orderId: string) => Promise<string | null>;
const mintMock = vi.hoisted(() => vi.fn<Mint>(async () => 'seal-token'));

vi.mock('@/services/api/orders', () => ({
  mintOrderSeal: (id: string) => mintMock(id),
}));
vi.mock('@/hooks/queries/useOrderQueries', () => ({
  useApproveOrder: () => approveMock,
}));
// DASH-W21: the card reads the house's approval rules. Only `get` is replaced.
const gateGet = vi.hoisted(() => vi.fn());
vi.mock('@/services/api/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/api/client')>();
  return { ...real, apiClient: { ...real.apiClient, get: (...a: unknown[]) => gateGet(...a) } };
});

import { WaitingOnYou } from './WaitingOnYou';
import type { Order } from '@/services/api/types';

/**
 * One row of `GET /procurement/orders/pending` as `OrderResponseDto` actually
 * serialises it (`mapOrderRow`, procurement.service.ts). This fixture used to
 * carry `unitPrice`, `totalPrice`, `wineId`, `createdAt`, `updatedAt` and
 * `providerName` — six names the route has never sent — and a lowercase status
 * the gateway does not speak. Every test below passed on it while the live
 * card read `undefined` for both money figures and printed "$0" in the money
 * column and on the seal itself.
 */
function order(over: Partial<Order> = {}): Order {
  return {
    id: 'o-1',
    orderNumber: 'ORD-2026-00042',
    restaurantId: 'r-1',
    inventoryId: 'i-1',
    providerId: 'p-1',
    quantity: 5,
    unitType: 'case',
    bottlesTotal: 60,
    finalPrice: 400,
    totalCost: 2000,
    status: 'APPROVAL_NEEDED',
    requestedAt: '2026-09-01T10:00:00Z',
    wineName: 'Barolo Riserva',
    ...over,
  } as Order;
}

function mount(pending: Order[] | null | undefined, onChanged = vi.fn(), restaurantId?: string) {
  return render(
    <MemoryRouter>
      <WaitingOnYou pending={pending} onChanged={onChanged} restaurantId={restaurantId} />
    </MemoryRouter>,
  );
}

/** The gate readout for one order, as `GET /procurement/order-approval-gate` sends it. */
function gateFor(over: Record<string, unknown> = {}, house = 'r-1') {
  return {
    data: {
      restaurantId: house,
      callerRole: 'staff',
      policySet: true,
      policyNote: '',
      readable: true,
      reason: null,
      orders: [
        {
          orderId: 'o-1',
          requiredRole: 'manager',
          firedBy: ['amount'],
          reasons: ['over $500'],
          untestable: [],
          mayApprove: false,
          sentence: 'Orders over $500 need a manager’s seal.',
          ...over,
        },
      ],
    },
  };
}

/** Open the row so the ceremony is in the tree. */
function openRow(name = /Barolo Riserva/i) {
  fireEvent.click(screen.getByRole('button', { name }));
}

/**
 * The first row's die.
 *
 * Every row keeps its ceremony in the tree (the expand is a grid-rows
 * animation, not a mount), so a `getByRole` would find one per pending order.
 */
const die = () => screen.getAllByRole('button', { name: /hold to approve/i })[0];

function seal() {
  fireEvent.keyDown(die(), { key: 'Enter' });
  fireEvent.keyDown(die(), { key: 'Enter' });
}

beforeEach(() => {
  gateGet.mockReset();
  gateGet.mockResolvedValue(gateFor({ mayApprove: true, sentence: null }));
  approveMock.mutateAsync.mockReset();
  approveMock.mutateAsync.mockResolvedValue({});
  mintMock.mockReset();
  mintMock.mockResolvedValue('seal-token');
});

describe('the seal the dashboard carries', () => {
  it('mints when the gesture BEGINS, not when it completes', async () => {
    mount([order()]);
    openRow();

    fireEvent.keyDown(die(), { key: 'Enter' });
    await waitFor(() => expect(mintMock).toHaveBeenCalledWith('o-1'));
    expect(approveMock.mutateAsync).not.toHaveBeenCalled();
  });

  it('carries the minted token into the approval', async () => {
    mount([order()]);
    openRow();
    seal();

    await waitFor(() =>
      expect(approveMock.mutateAsync).toHaveBeenCalledWith({
        orderId: 'o-1',
        challenge: 'seal-token',
      }),
    );
  });

  it('approves NOTHING when the seal cannot be issued, and says so', async () => {
    mintMock.mockResolvedValue(null);
    mount([order()]);
    openRow();
    seal();

    expect(
      await screen.findByText(/The seal could not be issued — nothing sent\./i),
    ).toBeInTheDocument();
    expect(approveMock.mutateAsync).not.toHaveBeenCalled();
  });
});

describe('what the card says when the gateway refuses', () => {
  it('prints the 403 sentence as itself, not as a claim about the network', async () => {
    const sentence =
      'This order is over the 1000 ceiling this house set for a manager, so it waits for an owner to seal it.';
    approveMock.mutateAsync.mockRejectedValue(
      Object.assign(new Error(sentence), { response: { status: 403 } }),
    );
    mount([order()]);
    openRow();
    seal();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(alert).not.toHaveTextContent(/didn’t reach the server/i);
  });

  it('keeps the generic line ONLY for a real network failure', async () => {
    // The pre-fix card gave this sentence to every failure, including a clean
    // 403. It is the right sentence for exactly one case: a request that did
    // not come back with a decision in it.
    approveMock.mutateAsync.mockRejectedValue(
      Object.assign(new Error('Network Error'), { response: { status: 500 } }),
    );
    mount([order()]);
    openRow();
    seal();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /The gateway refused \(Network Error\) — nothing approved on that order\./i,
    );
  });

  it('leaves the refused order in the queue', async () => {
    approveMock.mutateAsync.mockRejectedValue(
      Object.assign(new Error('refused'), { response: { status: 403 } }),
    );
    const onChanged = vi.fn();
    mount([order()], onChanged);
    openRow();
    seal();

    await screen.findByRole('alert');
    expect(screen.getByText(/Barolo Riserva/i)).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('an order the gateway did approve', () => {
  it('leaves the queue, and the count follows it', async () => {
    vi.useFakeTimers();
    try {
      const onChanged = vi.fn();
      mount([order(), order({ id: 'o-2', wineName: 'Chablis' })], onChanged);
      openRow();
      seal();

      await vi.waitFor(() => expect(approveMock.mutateAsync).toHaveBeenCalled());
      await vi.waitFor(() =>
        expect(screen.queryByText(/Barolo Riserva/i)).not.toBeInTheDocument(),
      );
      expect(screen.getByText(/Chablis/i)).toBeInTheDocument();
      // The refetch waits for the seal to land rather than racing it.
      expect(onChanged).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(onChanged).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the states that are not an approval', () => {
  it('prints the route\'s own total on the row and on the seal, never $0', () => {
    // The defect: `formatMoney(undefined)` is the string "$0", so a card reading
    // a key the route does not send showed a real order as costing nothing —
    // on the control a human holds to spend the money. Measured 2026-09-05.
    mount([order({ currency: 'EUR' })]);
    expect(screen.getByText('€2,000.00')).toBeInTheDocument();
    expect(screen.queryByText('€0')).not.toBeInTheDocument();
    expect(screen.queryByText('$0')).not.toBeInTheDocument();
    openRow();
    expect(screen.getByRole('button', { name: /Hold to approve · €2,000\.00/i })).toBeInTheDocument();
  });

  it('prints a TRY order in TRY, never $, and says "12 bottles" (browser walk 2026-11-12)', () => {
    // The defect: a TRY house's TRY order read "$456" on the row and
    // "12 bottle × $456" in the ceremony. The order names its currency.
    mount([order({ quantity: 12, unitType: 'bottle', finalPrice: 38, totalCost: 456, currency: 'TRY' })]);
    const row = screen.getByRole('button', { name: /Barolo Riserva/i });
    expect(row.textContent).toMatch(/(TRY|₺)\s?456\.00/);
    expect(row.textContent).not.toMatch(/\$/);
    openRow();
    expect(screen.getByText(/^12 bottles × (TRY|₺)\s?38\.00$/)).toBeInTheDocument();
    expect(screen.queryByText(/12 bottle\b(?!s)/)).not.toBeInTheDocument();
    expect(die()).toHaveAccessibleName(/Hold to approve · (TRY|₺)\s?456\.00/);
  });

  it('an order that names no currency says so, and borrows neither $ nor the house\'s code', () => {
    mount([order({ currency: null })]);
    expect(screen.getByText('2,000.00 (currency not recorded)')).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('a staff row says the quantity in words, without money', () => {
    render(
      <MemoryRouter>
        <WaitingOnYou pending={[order({ quantity: 1, unitType: 'case' })]} onChanged={vi.fn()} seesAmounts={false} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /Barolo Riserva/i }).textContent).toMatch(/1 case(?!s)/);
  });

  it('says nothing about money the route did not carry', () => {
    // An absent total is an em dash and a bare "Hold to approve" — not a zero,
    // and not a dash on the die, where it reads as a rendering fault.
    mount([order({ totalCost: undefined, finalPrice: undefined })]);
    expect(screen.getByText('—')).toBeInTheDocument();
    openRow();
    expect(screen.getByRole('button', { name: /^Hold to approve$/i })).toBeInTheDocument();
  });

  it('says the queue could not be reached rather than drawing an empty desk', () => {
    mount(null);
    expect(screen.getByText(/couldn’t be reached/i)).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been approved or lost/i)).toBeInTheDocument();
    // DASH-W19: the line offers to read the queue again.
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  // DASH-W21: /orders shuts the die for a role the house's rules do not let
  // seal an order; the dashboard now reads the same gate and does the same.
  describe('who may seal it', () => {
    it('shuts the die, says who to ask, and seals nothing on a held order', async () => {
      gateGet.mockResolvedValue(gateFor());
      mount([order()], vi.fn(), 'r-1');
      openRow();
      expect(await screen.findByText(/Waiting on a manager\. Orders over \$500 need a manager’s seal\./)).toBeInTheDocument();
      expect(die()).toBeDisabled();
      seal();
      await new Promise((r) => setTimeout(r, 0));
      expect(mintMock).not.toHaveBeenCalled();
      expect(approveMock.mutateAsync).not.toHaveBeenCalled();
      expect(gateGet).toHaveBeenCalledWith('/procurement/order-approval-gate');
    });

    it('leaves the die live for a role that may seal it', async () => {
      mount([order()], vi.fn(), 'r-1');
      openRow();
      await waitFor(() => expect(gateGet).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(die()).not.toBeDisabled();
      expect(screen.queryByText(/Waiting on a/)).not.toBeInTheDocument();
    });

    it('keeps the die live and says so when the rules cannot be read, or are another house’s', async () => {
      gateGet.mockRejectedValue(new Error('Network Error'));
      const { unmount } = mount([order()], vi.fn(), 'r-1');
      openRow();
      expect(await screen.findByText(/approval rules couldn’t be read just now/)).toBeInTheDocument();
      expect(die()).not.toBeDisabled();
      unmount();

      gateGet.mockResolvedValue(gateFor({}, 'r-OTHER'));
      const second = mount([order()], vi.fn(), 'r-1');
      openRow();
      expect(await screen.findByText(/approval rules couldn’t be read just now/)).toBeInTheDocument();
      expect(die()).not.toBeDisabled();
      second.unmount();

      // The route answered, but said it could not read the rules.
      const unreadable = gateFor();
      unreadable.data.readable = false;
      gateGet.mockResolvedValue(unreadable);
      mount([order()], vi.fn(), 'r-1');
      openRow();
      expect(await screen.findByText(/approval rules couldn’t be read just now/)).toBeInTheDocument();
      expect(die()).not.toBeDisabled();
    });

    it('does not ask the gate when nothing is waiting', async () => {
      mount([], vi.fn(), 'r-1');
      await new Promise((r) => setTimeout(r, 0));
      expect(gateGet).not.toHaveBeenCalled();
    });
  });

  it('tells "measured, none" apart from "not asked yet"', () => {
    mount([]);
    expect(screen.getByText(/Nothing is waiting on you\./i)).toBeInTheDocument();
  });

  it('names who is being paid', () => {
    // `GET /procurement/orders/pending` joins `providers` since 2026-09-05.
    // Until then this row named the wine and the total and never the vendor —
    // on the one panel in the house where a person approves money.
    mount([order({ providerName: 'Vinifera Imports' })]);
    expect(screen.getByText(/Vinifera Imports · requested/i)).toBeInTheDocument();
  });

  it('says the vendor is not named rather than leaving the slot blank', () => {
    // `null` is the join answering nothing; the key ABSENT is a route that does
    // not join. The card can do nothing different about the two, and a blank in
    // that slot reads as "no vendor" — which is the absence-reported-as-health
    // fault this whole change is about — so both print the words.
    mount([order({ providerName: null })]);
    expect(screen.getByText(/Vendor not named · requested/i)).toBeInTheDocument();

    const bare = order();
    delete (bare as { providerName?: unknown }).providerName;
    mount([bare]);
    expect(screen.getAllByText(/Vendor not named · requested/i).length).toBeGreaterThan(0);
  });
});
