/**
 * The real page over the real hooks, with only HTTP stubbed: what a person
 * started must survive the lists moving under it.
 *
 *   1. an approval or a delivery answered after another stage was chosen still
 *      settles: the row leaves "To approve", or stays there with the reason.
 *   2. a letter being edited or sent is never dropped by opening another order.
 *   3. a letter never multiplies its quantity by a price whose unit it does
 *      not state.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Answer = { ok: () => void; no: (status: number, message: string) => void };
const net = vi.hoisted(() => ({
  orders: [] as Record<string, unknown>[],
  letters: [] as Record<string, unknown>[],
  waiting: new Map<string, unknown>(),
  posts: [] as string[],
  /** While set, the orders read is refused with this. */
  ordersDown: false,
  lettersDown: false,
}));

vi.mock('@/services/api/client', async (importOriginal) => {
  const get = async (url: string) => {
    if (url === '/procurement/orders' && net.ordersDown) throw new Error('down');
    if (url === '/procurement/orders') return { data: { orders: net.orders.map((o) => ({ ...o })) } };
    if (url === '/procurement/conversations/active' && net.lettersDown) throw new Error('down');
    if (url === '/procurement/conversations/active') return { data: net.letters };
    if (url === '/procurement/order-approval-gate') return { data: { readable: true, orders: [], policyNote: '' } };
    if (url.endsWith('/draft')) {
      const l = net.letters.find((x) => url.includes(`/${String(x.orderId)}/`));
      return {
        data: {
          draft: l ? { id: l.id, content: l.draftContent, send_request: null, at_send: { unfillable: [], fills: [] } } : null,
          sendOrAsk: { readable: true, maySend: true, mode: 'send', basis: 'owner', grant: null, sentence: null },
        },
      };
    }
    return { data: [] };
  };
  const post = (url: string) => {
    net.posts.push(url);
    if (/challenge|seal/.test(url)) return Promise.resolve({ data: { challenge: 'seal-1', token: 'seal-1' } });
    return new Promise((ok, no) => {
      net.waiting.set(url, {
        ok: () => ok({ data: {} }),
        no: (status: number, message: string) =>
          no(Object.assign(new Error(message), { isAxiosError: true, response: { status, data: { message } } })),
      });
    });
  };
  const apiClient = { get, post, patch: post, put: post };
  return { ...(await importOriginal<typeof import('@/services/api/client')>()), apiClient, default: apiClient };
});
vi.mock('@/contexts/RealtimeContext', () => ({ useOrdersSubscription: () => {}, useInventorySubscription: () => {} }));
vi.mock('@/hooks/queries/useProviderQueries', () => ({
  useProviders: () => ({ data: [{ id: 'p1', name: 'Urla' }], isError: false, isLoading: false }),
}));
vi.mock('@/lib/mudavym/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mudavym/motion')>()),
  useReducedMotion: () => true,
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    activeRestaurantId: 'rest-A',
    isAuthenticated: true,
    user: { userId: 'u1', restaurantId: 'rest-A', role: 'owner' },
  }),
}));

import OrdersNext from './OrdersNext';

const order = (id: string, status: string, over = {}) => ({
  id, orderNumber: id, wineName: `Item ${id}`, providerId: 'p1', providerName: 'Urla', quantity: 2, unitType: 'bottle',
  bottlesTotal: 2, finalPrice: 100, totalCost: 200, currency: 'TRY', priceUom: 'bottle', pricePackSize: 1, status,
  requestedAt: '2026-12-20T10:00:00Z', ...over,
});
const letter = (id: string, over = {}) => ({
  id: `c-${id}`, orderId: id, providerId: 'p1', emailType: 'INITIAL_ORDER', roundCount: 1, createdAt: '2026-12-20T10:00:00Z',
  constraintFlags: null, draftContent: `Words for ${id}.`, orderNumber: id, quantity: 2, quotedPrice: 100, wineName: `Item ${id}`,
  providerName: 'Urla', providerEmail: 'a@example.com', subject: 's', sendRequest: null, ...over,
});

const show = (path = '/orders') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <OrdersNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const open = async (path = '/orders') => {
  show(path);
  await screen.findAllByTestId(/^order-row-/);
};
const list = (name: string) => within(screen.getByRole('region', { name }));
const row = (id: string) => within(screen.getByTestId(`order-row-${id}`));
const card = (id: string) => screen.getByTestId(`draft-card-${id}`);
const stage = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));
const hold = (die: HTMLElement) => {
  fireEvent.keyDown(die, { key: 'Enter' });
  fireEvent.keyDown(die, { key: 'Enter' });
};
const answered = async (end: string): Promise<Answer> => {
  await waitFor(() => expect([...net.waiting.keys()].some((k) => k.endsWith(end))).toBe(true));
  return net.waiting.get([...net.waiting.keys()].find((k) => k.endsWith(end)) as string) as Answer;
};
const settle = (f: () => void) =>
  act(async () => {
    f();
    await new Promise((r) => setTimeout(r, 30));
  });

beforeEach(() => {
  net.orders = [order('p1', 'PENDING')];
  net.letters = [];
  net.waiting.clear();
  net.posts = [];
  net.ordersDown = false;
  net.lettersDown = false;
});

describe('an approval, answered', () => {
  const approve = async () => {
    fireEvent.click(row('p1').getByTestId('row-click'));
    hold(row('p1').getByRole('button', { name: /Hold to approve/ }));
    return answered('/p1/approve');
  };
  const accept = (a: Answer) =>
    settle(() => {
      net.orders = [order('p1', 'APPROVED')];
      a.ok();
    });

  it('stays under "To approve" until the gateway answers, then says so there', async () => {
    await open();
    const a = await approve();
    await settle(() => {});
    expect(list('To approve').getByTestId('order-row-p1')).toHaveTextContent('Confirming approval…');
    // Nothing on the page may call it approved before the gateway has.
    expect(list('To approve').getByTestId('order-row-p1')).not.toHaveTextContent('Approved');
    await accept(a);
    expect(list('To approve').getByText(/^Approved: Item p1/)).toBeInTheDocument();
    expect(list('Not here yet').getByTestId('order-row-p1')).toBeInTheDocument();
  });

  it('keeps the row, and the reason, when the gateway refuses', async () => {
    await open();
    const a = await approve();
    await settle(() => a.no(403, 'Over your limit: an owner signs this.'));
    expect(list('To approve').getByRole('alert')).toHaveTextContent('Over your limit: an owner signs this.');
  });

  it('settles when another stage was chosen before the answer', async () => {
    await open();
    const a = await approve();
    stage(/approved/i);
    await accept(a);
    stage(/approved/i);
    expect(screen.getByText('Nothing to approve · 1 not here yet')).toBeInTheDocument();
    expect(list('Not here yet').getByTestId('order-row-p1')).toBeInTheDocument();
  });

  it('still says why it was refused after another stage was chosen', async () => {
    await open();
    const a = await approve();
    stage(/approved/i);
    await settle(() => a.no(403, 'Over your limit: an owner signs this.'));
    stage(/approved/i);
    expect(list('To approve').getByRole('alert')).toHaveTextContent('Over your limit: an owner signs this.');
    expect(row('p1').getByRole('button', { name: /Hold to approve/ })).toBeEnabled();
  });
});

describe('a delivery, answered', () => {
  it('cannot be marked twice across a stage change, and settles', async () => {
    net.orders = [order('s1', 'ORDERED')];
    await open();
    fireEvent.click(row('s1').getByTestId('row-click'));
    fireEvent.click(row('s1').getByRole('button', { name: 'Mark delivered' }));
    await waitFor(() => expect(net.waiting.size).toBe(1));
    stage(/ordered/i);
    const busy = row('s1').getByRole('button', { name: 'Mark delivered' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    const sent = net.posts.length;
    fireEvent.click(busy);
    expect(net.posts).toHaveLength(sent);
    await settle(() => {
      net.orders = [order('s1', 'DELIVERED')];
      ([...net.waiting.values()][0] as Answer).ok();
    });
    stage(/ordered/i);
    expect(list('Delivered').getByTestId('order-row-s1')).toBeInTheDocument();
    expect(screen.getByText('Nothing to approve · nothing to arrive')).toBeInTheDocument();
  });
});

describe('a letter in hand', () => {
  beforeEach(() => {
    net.orders = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => order(id, 'PENDING'));
    net.letters = net.orders.map((o) => letter(o.id as string));
  });
  const type = async () => {
    await waitFor(() => card('p1'));
    fireEvent.click(within(card('p1')).getByRole('button', { name: /Item p1/ }));
    fireEvent.click(within(card('p1')).getByRole('button', { name: 'Edit the words' }));
    fireEvent.change(within(card('p1')).getByRole('textbox'), { target: { value: 'MY NEW WORDS' } });
  };

  it('keeps unsaved words in view when another order is opened, closed, or the stage changes', async () => {
    await open();
    await type();
    fireEvent.click(row('p2').getByTestId('row-click'));
    expect(within(card('p1')).getByRole('textbox')).toBeVisible();
    expect(card('p2')).toBeVisible();
    expect(card('p3')).not.toBeVisible();
    stage(/approved/i);
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
    expect(card('p1')).toBeVisible();
    expect(card('p2')).not.toBeVisible();
    stage(/approved/i);
    fireEvent.click(row('p2').getByTestId('row-click'));
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
  });

  it('keeps unsaved words through a re-read of orders that could not be read', async () => {
    net.ordersDown = true;
    show();
    const again = await screen.findByRole('button', { name: 'Try again' });
    await type();
    fireEvent.click(again);
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
    await settle(() => {});
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
    net.ordersDown = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('order-row-p1');
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
  });

  it('keeps unsaved words, and says so, when its own card is shut', async () => {
    await open();
    await type();
    const head = within(card('p1')).getByRole('button', { name: /Item p1/ });
    fireEvent.click(head);
    expect(head).toHaveTextContent('Your new words are not saved');
    fireEvent.click(head);
    expect(within(card('p1')).getByRole('textbox')).toHaveValue('MY NEW WORDS');
  });

  const refused = async () => {
    await open();
    await waitFor(() => card('p1'));
    fireEvent.click(within(card('p1')).getByRole('button', { name: /Item p1/ }));
    const die = within(card('p1')).getByRole('button', { name: /Hold to approve & send/ });
    await waitFor(() => expect(die).toBeEnabled());
    hold(die);
    const a = await answered('/approve-draft');
    fireEvent.click(row('p2').getByTestId('row-click'));
    await settle(() => a.no(502, 'upstream went away'));
    const warning = within(card('p1')).getByRole('alert');
    expect(warning).toHaveTextContent(/Send not confirmed .* Check the conversation before trying again/);
    expect(warning).toBeVisible();
    return warning;
  };

  it('shows a send that was not confirmed, whatever was opened meanwhile', async () => {
    await refused();
  });

  it('lets go of a send that was not confirmed once a person has read it', async () => {
    await refused();
    fireEvent.click(within(card('p1')).getByRole('button', { name: /Item p1/ }));
    expect(card('p1')).toHaveTextContent('Not confirmed. Open to read why');
    stage(/approved/i);
    expect(card('p1')).toBeVisible();
    fireEvent.click(within(card('p1')).getByRole('button', { name: /Item p1/ }));
    fireEvent.click(within(card('p1')).getByRole('button', { name: 'I have read this' }));
    expect(within(card('p1')).queryByRole('alert')).not.toBeInTheDocument();
    expect(card('p1')).not.toBeVisible();
    stage(/approved/i);
    expect(card('p1')).not.toHaveTextContent('Not confirmed');
  });

  it('says the letters could not be read on every stage, not only on Pending', async () => {
    net.lettersDown = true;
    await open();
    stage(/approved/i);
    expect(await screen.findByText(/whether drafts exist is unknown, not zero/)).toBeVisible();
    net.lettersDown = false;
    fireEvent.click(screen.getByRole('button', { name: 'Read the letters again' }));
    await waitFor(() => expect(screen.queryByText(/whether drafts exist is unknown/)).not.toBeInTheDocument());
    // Nothing is held and nothing failed, so the letters step back with their own stage.
    expect(card('p1')).not.toBeVisible();
  });
});

it('states a letter’s quantity and price apart: cases times a bottle price is no total', async () => {
  net.orders = [order('p1', 'PENDING', { quantity: 5, unitType: 'case', bottlesTotal: 60, finalPrice: 35, totalCost: 2100, pricePackSize: 1 })];
  net.letters = [letter('p1', { quantity: 5, quotedPrice: 35 })];
  await open();
  await waitFor(() => expect(card('p1')).toHaveTextContent('5 × ₺35'));
  expect(card('p1')).not.toHaveTextContent('175');
  expect(row('p1').getByTestId('row-click')).toHaveTextContent('₺2,100');
});
