/**
 * r112 mail-gap g5: Forward on a letter. An owner or a manager sees it on each letter that arrived or
 * left (never on one still queued), 44 px, and it hands the page that stored letter: its id, the
 * thread's subject, its day, its kind and who wrote it. Staff see none.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const base = {
  direction: 'inbound', channel: 'email', text: 'Prices for December', aiGenerated: false, status: 'RECEIVED',
  sentAt: null, receivedAt: '2026-11-06T09:00:00Z', createdAt: '2026-11-06T09:00:00Z', rawDeletedAt: null as string | null,
  automatic: false, noReplyMarkedAt: null, kind: 'vendor', fromAddress: 'ali@v.example',
  toAddresses: ['orders@house.example'], attachments: [], door: 'house_mailbox',
};
const LETTERS = [
  { ...base, id: 'in1' },
  { ...base, id: 'out1', door: 'from_house', direction: 'outbound', status: 'SENT', sentAt: '2026-11-06T10:00:00Z', receivedAt: null, createdAt: '2026-11-06T10:00:00Z' },
  { ...base, id: 'q1', door: 'from_house', direction: 'outbound', status: 'QUEUED', sentAt: null, receivedAt: null, createdAt: '2026-11-06T11:00:00Z' },
];

let shown = LETTERS;

function mount(onForward = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?thread=gm%3At1']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onForward={onForward} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return onForward;
}

const asRole = (role: string) => {
  auth.current = { user: { role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role };
};

beforeEach(() => {
  shown = LETTERS;
  asRole('owner');
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread')
      return {
        data: {
          key: 'gm:t1', subject: 'Prices', person: { key: 'vendor:p1', kind: 'vendor', providerId: 'p1', name: 'Ali' },
          order: null, messages: shown, before: null, waiting: false, attachmentsRead: true,
        },
      };
    if (url === '/mail/summary')
      return {
        data: {
          waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
          doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
          address: { configured: true, address: 'kitchen@mail.mudavym.com' }, zone: { zone: 'Europe/Istanbul', source: 'house' },
        },
      };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: [] } };
    if (url === '/mail/threads') return { data: { person: null, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

describe('Forward on a letter', () => {
  it('is on each letter that arrived or left, not on one still queued, and hands the page that letter', async () => {
    const onForward = mount();
    const rows = await screen.findAllByTestId('mail-letter');
    const byId = (id: string) => rows.find((r) => r.getAttribute('data-letter-id') === id)!;
    expect(within(byId('q1')).queryByTestId('letter-forward')).toBeNull();
    const forward = within(byId('in1')).getByRole('button', { name: 'Forward' });
    expect(forward).toHaveStyle({ minHeight: '44px' });
    fireEvent.click(forward);
    expect(onForward).toHaveBeenCalledWith({ letterId: 'in1', subject: 'Prices', at: '2026-11-06T09:00:00Z', kind: 'vendor', writer: 'Ali' });
    fireEvent.click(within(byId('out1')).getByRole('button', { name: 'Forward' }));
    expect(onForward).toHaveBeenLastCalledWith(expect.objectContaining({ letterId: 'out1', at: '2026-11-06T10:00:00Z', writer: 'The house' }));
  });

  it('has none on a letter whose words mail retention deleted, and keeps it on the one beside it', async () => {
    shown = [
      { ...base, id: 'in1' },
      { ...base, id: 'del1', text: '', rawDeletedAt: '2026-12-01T00:00:00Z', receivedAt: '2026-11-06T12:00:00Z', createdAt: '2026-11-06T12:00:00Z' },
    ];
    mount();
    const rows = await screen.findAllByTestId('mail-letter');
    const byId = (id: string) => rows.find((r) => r.getAttribute('data-letter-id') === id)!;
    expect(within(byId('del1')).queryByTestId('letter-forward')).toBeNull();
    expect(within(byId('in1')).getByTestId('letter-forward')).toBeInTheDocument();
  });

  it('staff see no Forward', async () => {
    asRole('staff');
    mount();
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByTestId('letter-forward')).toBeNull();
  });
});
