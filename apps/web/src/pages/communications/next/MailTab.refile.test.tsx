/**
 * r112 mail-gap g6: "They are a vendor…" on a guest's page. An owner or a manager says which vendor the
 * guest is: one in the book (the address is added as a contact unless the book already holds it) or a new
 * one (the existing AddVendorPanel). Then POST /mail/people/refile, and the page reopens as the vendor.
 * Both asks are Panels: `mdv-panel-settle` in, nothing out, nothing under reduced motion. Staff see none.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const ALI = 'ali@ege.example';
const GUEST = `guest:${ALI}`;
const BOOK = [
  { providerId: 'p1', providerName: 'Ege Balik', contactName: null, email: 'orders@ege.example', source: 'provider' },
  { providerId: 'p2', providerName: 'Deniz Gida', contactName: null, email: ALI, source: 'contact' },
];

let where = '';
function Where() {
  where = new URLSearchParams(useLocation().search).get('with') ?? '';
  return null;
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[`/communications?with=${encodeURIComponent(GUEST)}`]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const asRole = (role: string) => {
  auth.current = { user: { role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role };
};
const reduced = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
};
const posted = (url: string) => api.post.mock.calls.filter((c) => c[0] === url).map((c) => c[1]);

beforeEach(() => {
  asRole('owner');
  reduced(false);
  api.get.mockReset();
  api.post.mockReset();
  api.get.mockImplementation(async (url: string, opts?: { params?: Record<string, string> }) => {
    if (url === '/mail/threads') {
      const vendor = opts?.params?.with?.startsWith('vendor:');
      return {
        data: {
          person: vendor
            ? { key: opts!.params!.with, kind: 'vendor', providerId: opts!.params!.with.slice(7), name: 'Ege Balik' }
            : { key: GUEST, kind: 'guest', providerId: null, name: 'Ali' },
          threads: [], next: null,
        },
      };
    }
    if (url === '/communications/letters/book') return { data: { entries: BOOK } };
    if (url === '/mail/summary')
      return {
        data: {
          waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
          doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
          address: { configured: true, address: 'kitchen@mail.mudavym.com' }, zone: { zone: 'Europe/Istanbul', source: 'house' },
        },
      };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: [] } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
  api.post.mockImplementation(async (url: string, body: any) => {
    if (url === '/mail/people/refile') return { data: { key: `vendor:${body.providerId}`, providerId: body.providerId, letters: 3, notes: 1 } };
    if (url === '/providers') return { data: { id: 'p9' } };
    return { data: {} };
  });
});

describe('They are a vendor… on a guest’s page', () => {
  it('a vendor in the book: the address is added as its contact, the letters are re-filed, and the page reopens as the vendor', async () => {
    mount();
    const act = await screen.findByRole('button', { name: 'They are a vendor…' });
    expect(act).toHaveStyle({ minHeight: '44px' });
    fireEvent.click(act);
    expect(screen.getByRole('dialog')).toHaveAttribute('data-motion', 'settle');
    fireEvent.click(await screen.findByRole('button', { name: 'Ege Balik' }));
    await waitFor(() => expect(where).toBe('vendor:p1'));
    expect(posted('/providers/p1/contacts')).toEqual([{ name: 'Ali', email: ALI }]);
    expect(posted('/mail/people/refile')).toEqual([{ address: ALI, providerId: 'p1' }]);
    const contactAt = api.post.mock.calls.findIndex((c) => c[0] === '/providers/p1/contacts');
    const refileAt = api.post.mock.calls.findIndex((c) => c[0] === '/mail/people/refile');
    expect(contactAt).toBeLessThan(refileAt);
    expect(await screen.findByRole('heading', { name: /Ege Balik/ })).toBeInTheDocument();
    // A vendor's page offers no re-file.
    expect(screen.queryByTestId('mail-they-are-a-vendor')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a vendor whose book already holds the address: no second contact, only the re-file', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'They are a vendor…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Deniz Gida (already holds this address)' }));
    await waitFor(() => expect(posted('/mail/people/refile')).toEqual([{ address: ALI, providerId: 'p2' }]));
    expect(api.post.mock.calls.some((c) => String(c[0]).endsWith('/contacts'))).toBe(false);
  });

  it('a new vendor: the existing AddVendorPanel makes it from the guest’s name and address, then the letters follow', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'They are a vendor…' }));
    fireEvent.click(screen.getByTestId('refile-new-vendor'));
    expect(screen.getByRole('heading', { name: 'Add Ali as a vendor?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create the vendor' }));
    await waitFor(() => expect(posted('/mail/people/refile')).toEqual([{ address: ALI, providerId: 'p9' }]));
    expect(posted('/providers')).toEqual([{ name: 'Ali', email: ALI }]);
    await waitFor(() => expect(where).toBe('vendor:p9'));
  });

  it('a failed re-file says so in the panel, and the page stays the guest’s', async () => {
    api.post.mockImplementation(async (url: string) => {
      if (url === '/mail/people/refile') throw { response: { status: 503, data: { message: 'nothing moved' } } };
      return { data: {} };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'They are a vendor…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ege Balik' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Filing Ali under that vendor was not saved (nothing moved).');
    expect(where).toBe(GUEST);
  });

  it('under reduced motion the ask arrives with no motion', async () => {
    reduced(true);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'They are a vendor…' }));
    expect(screen.getByRole('dialog')).toHaveAttribute('data-motion', 'none');
  });

  it('staff see none', async () => {
    asRole('staff');
    mount();
    await screen.findByRole('heading', { name: /Ali/ });
    expect(screen.queryByTestId('mail-they-are-a-vendor')).toBeNull();
  });
});
