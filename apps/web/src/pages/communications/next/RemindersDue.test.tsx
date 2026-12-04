/**
 * "You asked to hear back" (r112 mail-gap g3): the caller's due reminders on
 * top of "No answer yet". Only due ones show; a failed read is never "none";
 * Open goes to the person; Stop reminding drops one and leaves at once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockGet = vi.hoisted(() => vi.fn());
const mockDelete = vi.hoisted(() => vi.fn());
vi.mock('../../../services/api/client', () => ({ apiClient: { get: mockGet, delete: mockDelete, post: vi.fn() } }));
vi.mock('./useMailData', () => ({ useHouse: () => 'h1' }));

import { RemindersDue } from './RemindersDue';

const row = (id: string, due: boolean, subject: string | null = 'Order') => ({
  letterId: id,
  with: `vendor:${id}`,
  subject,
  sentAt: '2027-03-29T06:00:00Z',
  dueAt: '2027-03-31T07:00:00Z',
  local: '2027-03-31 09:00',
  zone: 'Europe/Berlin',
  due,
});

function draw(onOpenPerson = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RemindersDue onOpenPerson={onOpenPerson} />
    </QueryClientProvider>,
  );
  return { onOpenPerson };
}

beforeEach(() => {
  mockGet.mockReset();
  mockDelete.mockReset();
});

describe('the reminders that are due', () => {
  it('shows only the due ones, in words, and Open goes to the person', async () => {
    mockGet.mockResolvedValue({ data: [row('a', true), row('b', false, 'Later')] });
    const { onOpenPerson } = draw();
    await waitFor(() => expect(screen.getAllByTestId('reminder-due')).toHaveLength(1));
    expect(mockGet).toHaveBeenCalledWith('/mail/reminders');
    expect(screen.getByTestId('reminder-due').textContent).toContain('“Order” · You asked to hear back by Wed 09:00');
    expect(screen.queryByText(/Later/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpenPerson).toHaveBeenCalledWith('vendor:a');
  });

  it('nothing due draws nothing at all', async () => {
    mockGet.mockResolvedValue({ data: [row('b', false)] });
    draw();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(screen.queryByTestId('reminders-due')).toBeNull();
  });

  it('a failed read says so, never "none"', async () => {
    mockGet.mockRejectedValue(new Error('503'));
    draw();
    await waitFor(() => expect(screen.getByTestId('reminders-unread').textContent).toMatch(/does not mean there are none/));
  });

  it('Stop reminding drops it and the row leaves at once', async () => {
    mockGet.mockResolvedValue({ data: [row('a', true), row('c', true, 'Wine')] });
    mockDelete.mockResolvedValue({ data: { letterId: 'a', dropped: true } });
    draw();
    await waitFor(() => expect(screen.getAllByTestId('reminder-due')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Stop reminding me about Order' }));
    await waitFor(() => expect(screen.getAllByTestId('reminder-due')).toHaveLength(1));
    expect(mockDelete).toHaveBeenCalledWith('/mail/reminders/a');
    expect(screen.getByTestId('reminder-due').textContent).toContain('Wine');
  });

  it('a failed drop keeps the row and says it is still set', async () => {
    mockGet.mockResolvedValue({ data: [row('a', true)] });
    mockDelete.mockRejectedValue(new Error('503'));
    draw();
    await waitFor(() => expect(screen.getAllByTestId('reminder-due')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Stop reminding me about/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/still set/));
    expect(screen.getAllByTestId('reminder-due')).toHaveLength(1);
  });
});
