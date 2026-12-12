/**
 * r114 mail-gap g6: a notice on this computer when a letter arrives, opt-in.
 * Pins: the browser is asked only on the press in Mail's header; nothing runs
 * before it; the notice names a person and carries no subject or words; one tag
 * per person; staff are told vendor names only; silent while Mail is on screen;
 * the click opens that person's thread; a failed head read still says a letter
 * is waiting; the summary shares the sidebar's cache key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ role: 'manager', house: 'rest-1' }));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: 'user-1', name: 'Ada', role: auth.role, restaurantId: 'rest-1' },
    activeRestaurantId: auth.house,
  }),
}));

import { MailNotices } from './MailNotices';
import { MailNoticeAct } from './MailNoticeAct';
import { houseDay, mailNoticeKey } from './mail-notice-pref';
import { mailKeys } from '../../pages/communications/next/useMailData';

interface Made {
  title: string;
  opts: { body: string; tag: string };
  onclick: (() => void) | null;
  close: () => void;
}
let made: Made[] = [];
let permission: NotificationPermission = 'default';
const requestPermission = vi.fn(async (): Promise<NotificationPermission> => {
  permission = 'granted';
  return permission;
});

function FakeNotification(this: Made, title: string, opts: { body: string; tag: string }) {
  this.title = title;
  this.opts = opts;
  this.onclick = null;
  this.close = vi.fn();
  made.push(this);
}

// One summary per house: people waiting, letters in today, and the house's zone.
interface Sum {
  waiting: number;
  inToday: number | null;
  zone: string | null;
}
let sums: Record<string, Sum> = {};
const ZONE = 'America/New_York';
let people: Array<{ key: string; kind: string; name: string | null }> = [];
let peopleFails = false;
let client: QueryClient;
let visible = 'visible';

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function mount(path = '/dashboard') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <MailNoticeAct />
        <MailNotices />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const reread = async (house = 'rest-1') => {
  await act(async () => {
    await client.invalidateQueries({ queryKey: mailKeys.summary(house) });
  });
};
// A letter arrives: one more in today, one more person waiting.
const rise = async (to: number) => {
  sums['rest-1'] = { ...sums['rest-1'], waiting: to, inToday: to };
  await reread();
};

beforeEach(() => {
  made = [];
  permission = 'default';
  sums = { 'rest-1': { waiting: 1, inToday: 1, zone: ZONE }, 'rest-2': { waiting: 7, inToday: 9, zone: ZONE } };
  auth.house = 'rest-1';
  people = [{ key: 'vendor:v1', kind: 'vendor', name: 'Harbor Fish' }];
  peopleFails = false;
  visible = 'visible';
  requestPermission.mockClear();
  window.localStorage.clear();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible });
  (FakeNotification as unknown as { requestPermission: unknown }).requestPermission = requestPermission;
  Object.defineProperty(FakeNotification, 'permission', { configurable: true, get: () => permission });
  Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: FakeNotification });
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/summary') {
      const h = sums[auth.house];
      return { data: { waitingPeople: h.waiting, inToday: h.inToday, zone: { zone: h.zone, source: h.zone ? 'house' : 'none' } } };
    }
    if (url === '/mail/people') {
      if (peopleFails) throw new Error('down');
      return { data: { people, next: null, storedKinds: [] } };
    }
    throw new Error(`unexpected ${url}`);
  });
});

afterEach(() => {
  delete (window as unknown as { Notification?: unknown }).Notification;
});

async function turnOn() {
  fireEvent.click(screen.getByTestId('mail-notice-act'));
  await waitFor(() => expect(screen.getByTestId('mail-notice-act').textContent).toMatch(/Stop telling me/));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/mail/summary'));
}

describe('mail notices on this computer', () => {
  it('asks nothing and reads nothing until the press', async () => {
    mount();
    await new Promise((r) => setTimeout(r, 30));
    expect(requestPermission).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(made).toHaveLength(0);
    fireEvent.click(screen.getByTestId('mail-notice-act'));
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
    expect(window.localStorage.getItem(mailNoticeKey('user-1', 'rest-1'))).toBe('on');
  });

  it('says a refusal and keeps off', async () => {
    requestPermission.mockImplementationOnce(async () => {
      permission = 'denied';
      return permission;
    });
    mount();
    fireEvent.click(screen.getByTestId('mail-notice-act'));
    await screen.findByTestId('mail-notice-blocked');
    expect(window.localStorage.getItem(mailNoticeKey('user-1', 'rest-1'))).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('names the person, with no subject or words, one tag per person', async () => {
    mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    expect(made).toHaveLength(0); // the first read is the baseline
    visible = 'hidden';
    await rise(2);
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0].opts.body).toBe('A letter from Harbor Fish');
    expect(made[0].opts.tag).toBe('mail-vendor:v1');
    expect(Object.keys(made[0].opts).sort()).toEqual(['body', 'tag']);
    expect(api.get).toHaveBeenCalledWith('/mail/people', { params: { waiting: '1', limit: '3' } });
  });

  it('does not notice a letter that arrives while Mail is open and visible', async () => {
    mount('/communications?tab=mail');
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    await rise(2);
    await new Promise((r) => setTimeout(r, 50));
    expect(made).toHaveLength(0);
  });

  it('tells staff vendor names only', async () => {
    auth.role = 'staff';
    people = [{ key: 'guest:g1', kind: 'guest', name: 'Dana Reyes' }];
    try {
      mount();
      await turnOn();
      await new Promise((r) => setTimeout(r, 30));
      await rise(2);
      await waitFor(() => expect(made).toHaveLength(1));
      expect(made[0].opts.body).toBe('A letter is waiting');
    } finally {
      auth.role = 'manager';
    }
  });

  it('still says a letter is waiting when the names cannot be read', async () => {
    peopleFails = true;
    mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    await rise(2);
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0].opts.body).toBe('A letter is waiting');
  });

  it('opens that person on click', async () => {
    mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    await rise(2);
    await waitFor(() => expect(made).toHaveLength(1));
    act(() => made[0].onclick?.());
    expect(screen.getByTestId('where').textContent).toBe('/communications?tab=mail&with=vendor%3Av1');
  });

  it('keeps reading while the tab is in the background', async () => {
    mount();
    await turnOn();
    const obs = client.getQueryCache().find({ queryKey: mailKeys.summary('rest-1') })?.observers[0];
    expect(obs?.options.refetchIntervalInBackground).toBe(true);
    expect(obs?.options.refetchInterval).toBe(30_000);
  });

  it('reads the sidebar’s cache entry', () => {
    expect(mailKeys.summary('rest-1')).toEqual(['mail-summary', 'rest-1']);
  });

  it('gives no letter notice when the waiting count rises with no letter in (Undo, Not now)', async () => {
    mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    visible = 'hidden';
    sums['rest-1'] = { ...sums['rest-1'], waiting: 4 }; // inToday stays 1
    await reread();
    await new Promise((r) => setTimeout(r, 50));
    expect(made).toHaveLength(0);
  });

  it('gives one notice for a second letter from a person already waiting', async () => {
    mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    visible = 'hidden';
    sums['rest-1'] = { ...sums['rest-1'], inToday: 2 }; // waiting stays 1
    await reread();
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0].opts.body).toBe('A letter from Harbor Fish');
  });

  it('with no zone, falls back to the waiting rise in neutral words and names no one', async () => {
    mount();
    sums['rest-1'] = { waiting: 1, inToday: null, zone: null };
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    visible = 'hidden';
    sums['rest-1'] = { waiting: 2, inToday: null, zone: null };
    await reread();
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0].opts.body).toBe('Someone is waiting on the house');
    expect(made[0].opts.body).not.toMatch(/A letter from/);
    expect(api.get).not.toHaveBeenCalledWith('/mail/people', expect.anything());
  });

  it('treats the first read of another house as a new baseline', async () => {
    window.localStorage.setItem(mailNoticeKey('user-1', 'rest-2'), 'on');
    const view = mount();
    await turnOn();
    await new Promise((r) => setTimeout(r, 30));
    visible = 'hidden';
    auth.house = 'rest-2'; // in place, no reload: 9 letters in today against house 1's 1
    view.rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <MailNoticeAct />
          <MailNotices />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 80));
    expect(made).toHaveLength(0);
    sums['rest-2'] = { ...sums['rest-2'], inToday: 10 };
    await reread('rest-2');
    await waitFor(() => expect(made).toHaveLength(1));
  });

  it('keys the day by the house zone', () => {
    const at = new Date('2026-12-11T03:30:00Z');
    expect(houseDay('America/New_York', at)).toBe('2026-12-10');
    expect(houseDay('Europe/Istanbul', at)).toBe('2026-12-11');
    expect(houseDay(null, at)).toBe('');
    expect(houseDay('Not/AZone', at)).toBe('');
  });

  it('keeps the 44 px touch floor on a phone and under a coarse pointer', () => {
    mount();
    const b = screen.getByTestId('mail-notice-act');
    expect(b.className).toContain('max-md:min-h-[44px]');
    expect(b.className).toContain('[@media(pointer:coarse)]:min-h-[44px]');
  });
});
