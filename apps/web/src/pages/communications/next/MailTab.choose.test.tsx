/**
 * Choose many waiting people and say "No reply needed" once (r114 mail-gap g4).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('./mail-motion', async (orig) => ({
  ...(await orig<typeof import('./mail-motion')>()),
  prefersReducedMotion: () => motion.reduced,
}));

import { MailTab } from './MailTab';
import { MAIL_MOTION_CSS } from './mail-motion';
import { LEAVE_MS, UNDO_MS } from './MailChoose';

const SUMMARY = {
  waitingPeople: 3,
  oldestWaitAt: null,
  inToday: 0,
  outToday: 0,
  heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: false, address: null },
};
const person = (n: number) => ({
  key: `vendor:p${n}`,
  kind: 'vendor',
  providerId: `p${n}`,
  name: `Vendor ${n}`,
  lastLine: `Line ${n}`,
  lastAt: '2026-11-27T10:00:00Z',
  lastDirection: 'inbound',
  waiting: true,
  waitingSince: '2026-11-27T10:00:00Z',
  channels: ['email'],
  openThreads: 1,
  newestOpenOrderId: null,
  newestOpenOrderNumber: null,
  unsentStatus: null,
});

let waitingKeys: number[] = [];

function mount(role: string) {
  auth.current = { user: { role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?tab=mail']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

async function toWaiting() {
  const group = await screen.findByRole('group', { name: 'Show' });
  fireEvent.click(within(group).getByRole('button', { name: /^Waiting on/ }));
  await waitFor(() => expect(screen.getAllByTestId('mail-person')).toHaveLength(waitingKeys.length));
}
const names = () => screen.queryAllByTestId('mail-person').map((r) => r.getAttribute('data-mail-key'));

beforeEach(() => {
  motion.reduced = false;
  waitingKeys = [1, 2, 3];
  api.get.mockReset();
  api.post.mockReset();
  api.delete.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/people') return { data: { people: waitingKeys.map(person), next: null, storedKinds: ['vendor'] } };
    if (url === '/mail/summary') return { data: SUMMARY };
    if (url === '/communications/letters/sender') return { data: { address: null, words: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
  api.post.mockImplementation(async (url: string, body: { keys: string[] }) => {
    expect(url).toBe('/mail/people/no-reply-needed');
    waitingKeys = waitingKeys.filter((n) => !body.keys.includes(`vendor:p${n}`));
    return { data: { marked: Object.fromEntries(body.keys.map((k, i) => [k, [`id-${i}`]])), people: body.keys.length } };
  });
  api.delete.mockImplementation(async () => {
    waitingKeys = [1, 2, 3];
    return { data: { unmarked: ['id-0', 'id-1'] } };
  });
});
afterEach(() => vi.useRealTimers());

describe('Choose in the Waiting view', () => {
  it('is offered to an owner in Waiting only, never in All, never to staff', async () => {
    mount('owner');
    await screen.findAllByTestId('mail-person');
    expect(screen.queryByTestId('choose-start')).toBeNull();
    await toWaiting();
    expect(screen.getByTestId('choose-start')).toHaveTextContent('Choose');
  });

  it('is not offered to staff', async () => {
    mount('staff');
    await toWaiting();
    expect(screen.queryByTestId('choose-start')).toBeNull();
  });

  it('turns rows into checkboxes, marks the chosen, fades them 120 ms, drops them, and Undo takes back the ids', async () => {
    mount('manager');
    await toWaiting();
    fireEvent.click(screen.getByTestId('choose-start'));
    const rows = screen.getAllByTestId('mail-person');
    expect(rows.every((r) => r.getAttribute('role') === 'checkbox')).toBe(true);
    fireEvent.click(rows[0]);
    fireEvent.click(rows[2]);
    expect(rows[0]).toHaveAttribute('aria-checked', 'true');
    expect(rows[1]).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('choose-count')).toHaveTextContent('2 chosen');
    fireEvent.click(screen.getByTestId('choose-no-reply'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/mail/people/no-reply-needed', { keys: ['vendor:p1', 'vendor:p3'] }));
    // Fading: opacity only, still drawn, no longer a checkbox.
    await waitFor(() => expect(screen.getByTestId('choose-undo-line')).toHaveTextContent('2 people need no reply · Undo'));
    const leaving = screen.getAllByTestId('mail-person').filter((r) => r.closest('li')?.className.includes('mail-leave'));
    expect(leaving.map((r) => r.getAttribute('data-mail-key'))).toEqual(['vendor:p1', 'vendor:p3']);
    await waitFor(() => expect(names()).toEqual(['vendor:p2']), { timeout: LEAVE_MS + 1000 });
    fireEvent.click(screen.getByTestId('choose-undo'));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/mail/people/no-reply-needed', { data: { ids: ['id-0', 'id-1'] } }));
    await waitFor(() => expect(names()).toEqual(['vendor:p1', 'vendor:p2', 'vendor:p3']));
  });

  it('under reduced motion drops the rows at once, with no fade, before the list is read again', async () => {
    motion.reduced = true;
    mount('owner');
    await toWaiting();
    fireEvent.click(screen.getByTestId('choose-start'));
    fireEvent.click(screen.getAllByTestId('mail-person')[1]);
    // The list's next read never lands: the rows must go on the press's own answer.
    const base = api.get.getMockImplementation()!;
    api.get.mockImplementation((url: string, cfg?: unknown) => (url === '/mail/people' ? new Promise(() => {}) : base(url, cfg)));
    fireEvent.click(screen.getByTestId('choose-no-reply'));
    await screen.findByTestId('choose-undo-line');
    expect(names()).toEqual(['vendor:p1', 'vendor:p3']);
    expect(document.querySelector('.mail-leave')).toBeNull();
  });

  it('the Undo line goes after 8 s', async () => {
    mount('owner');
    await toWaiting();
    fireEvent.click(screen.getByTestId('choose-start'));
    fireEvent.click(screen.getAllByTestId('mail-person')[0]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByTestId('choose-no-reply'));
    await vi.waitFor(() => expect(screen.getByTestId('choose-undo-line')).toHaveTextContent('1 person needs no reply'));
    await act(async () => {
      vi.advanceTimersByTime(UNDO_MS + 10);
    });
    expect(screen.queryByTestId('choose-undo-line')).toBeNull();
    expect(screen.getByTestId('choose-start')).toBeInTheDocument();
  });

  it('Escape leaves Choose and a row opens the person again', async () => {
    mount('owner');
    await toWaiting();
    fireEvent.click(screen.getByTestId('choose-start'));
    fireEvent.click(screen.getAllByTestId('mail-person')[0]);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('choose-start')).toBeInTheDocument();
    expect(screen.getAllByTestId('mail-person')[0].getAttribute('role')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a failed press says so and leaves every row', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 503, data: { message: 'The marks could not be saved just now, so nothing changed. Try again.' } } });
    mount('owner');
    await toWaiting();
    fireEvent.click(screen.getByTestId('choose-start'));
    fireEvent.click(screen.getAllByTestId('mail-person')[0]);
    fireEvent.click(screen.getByTestId('choose-no-reply'));
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing changed');
    expect(names()).toEqual(['vendor:p1', 'vendor:p2', 'vendor:p3']);
  });

  it('acts are 44 px on a coarse pointer, and the leave fade is the exit token, none under reduced motion', async () => {
    mount('owner');
    await toWaiting();
    expect(screen.getByTestId('choose-start').className).toContain('[@media(pointer:coarse)]:min-h-[44px]');
    expect(MAIL_MOTION_CSS).toMatch(/\.mail-leave \{ animation: mail-fade-out var\(--dur-fade\) var\(--ease-exit\) both/);
    const reduced = MAIL_MOTION_CSS.slice(MAIL_MOTION_CSS.indexOf('prefers-reduced-motion'));
    expect(reduced).toMatch(/\.mail-leave \{ animation: none !important \}/);
  });
});
