/**
 * r113 mail-gap g2: a person page has a "Files" view beside the threads — every file their letters
 * carried, newest first, 50 a page (GET /mail/person/files). Each row says the file's name, kind
 * and size, who sent it and the letter's day in the house's time zone, and leads to its thread.
 * Files open the letter's own way: a picture or PDF in the preview sheet, anything else through
 * the five-minute link, whose 410 words say a removed file was removed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() }));
const role = vi.hoisted(() => ({ value: 'owner' }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: role.value, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role.value }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const VENDOR = 'c0000000-0000-4000-8000-000000000001';
const SUMMARY = {
  waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: true, address: 'bodega@in.mudavym.com' },
};
const THREADS = {
  person: { key: `vendor:${VENDOR}`, kind: 'vendor', providerId: VENDOR, name: 'Anatolia Wines' },
  threads: [{ key: 'gm:abc', subject: 'Price list', orderNumber: null, lastAt: '2027-02-03T09:00:00Z', lastDirection: 'inbound', messageCount: 1, waiting: false }],
  next: null,
};
const file = (id: string, filename: string, mimeType: string | null, over: Record<string, unknown> = {}) => ({
  id, filename, mimeType, sizeBytes: 2048, removedAt: null, at: '2027-02-03T11:30:00Z',
  letter: { id: `L-${id}`, at: '2027-02-03T11:30:00Z', direction: 'inbound', threadKey: 'gm:abc' },
  ...over,
});
const INVOICE = file('f1', 'invoice.pdf', 'application/pdf');
const SHEET = file('f2', 'prices.csv', 'text/csv', {
  letter: { id: 'L-f2', at: '2027-01-10T09:00:00Z', direction: 'outbound', threadKey: 'gm:def' },
});
const OLD = file('f3', 'delivery.jpg', 'image/jpeg', { removedAt: '2027-03-01T00:00:00Z' });
const PHOTO = file('f4', 'shelf.jpg', 'image/jpeg');
// Pacific/Auckland is UTC+13 in February: 11:30Z on the 3rd is the 4th in the house.
const PAGE = (files: unknown[], next: string | null = null) => ({ key: `vendor:${VENDOR}`, zone: 'Pacific/Auckland', files, next });

let filesAnswer: (params: Record<string, string>) => Promise<unknown>;
let where = '';
function Loc() {
  const l = useLocation();
  where = l.search;
  return null;
}
function mount(at: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route
            path="/communications"
            element={
              <>
                <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
                <Loc />
              </>
            }
          />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const param = (k: string) => new URLSearchParams(where).get(k);
const filesCalls = () => api.get.mock.calls.filter((c) => c[0] === '/mail/person/files');

beforeEach(() => {
  role.value = 'owner';
  where = '';
  filesAnswer = async () => PAGE([INVOICE, SHEET, OLD]);
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/summary') return { data: SUMMARY };
    if (url === '/mail/threads') return { data: THREADS };
    if (url === '/mail/person') return new Promise(() => {});
    if (url === '/mail/person/files') return { data: await filesAnswer(cfg?.params ?? {}) };
    if (url === '/communications/letters/sender') return { data: { address: 'a@b.c', words: null, conversation: { where: 'mudavym', words: 'x' }, reader: { granted: true, enabled: true, lastReadAt: null, lastError: null } } };
    return new Promise(() => {});
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const vendorPage = `/communications?tab=mail&with=vendor%3A${VENDOR}`;
const openFiles = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Files' }));
  return screen.findByTestId('person-files');
};

describe('Files on a person page', () => {
  it('Threads is chosen first and the files are not read until Files is chosen; Files is kept in the address', async () => {
    mount(vendorPage);
    const group = await screen.findByRole('group', { name: 'Show' });
    expect(within(group).getByRole('button', { name: 'Threads' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByTestId('mail-thread-row')).toHaveLength(1);
    expect(filesCalls()).toHaveLength(0);
    await openFiles();
    expect(filesCalls()[0]).toEqual(['/mail/person/files', { params: { with: `vendor:${VENDOR}` } }]);
    expect(param('files')).toBe('1');
    expect(within(group).getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('mail-thread-row')).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: 'Threads' }));
    expect(await screen.findByTestId('mail-thread-row')).toBeInTheDocument();
    expect(param('files')).toBeNull();
  });

  it('an address with files=1 opens on the files', async () => {
    mount(`${vendorPage}&files=1`);
    expect(await screen.findByTestId('person-files')).toBeInTheDocument();
  });

  it('each row: name, kind and size, who sent it and the letter day in the house zone', async () => {
    mount(vendorPage);
    const list = await openFiles();
    const rows = within(list).getAllByTestId('letter-file');
    expect(rows.map((r) => within(r).getByText(/\.(pdf|csv|jpg)$/).textContent)).toEqual(['invoice.pdf', 'prices.csv', 'delivery.jpg']);
    expect(rows[0]).toHaveTextContent('PDF, 2 KB');
    expect(within(rows[0]).getByTestId('person-file-letter')).toHaveTextContent('Anatolia Wines sent it, 4 Feb 2027');
    expect(within(rows[0]).getByText('4 Feb 2027')).toHaveAttribute('title', "In the house's time zone (Pacific/Auckland)");
    expect(within(rows[1]).getByTestId('person-file-letter')).toHaveTextContent('The house sent it, 10 Jan 2027');
    expect(rows[1]).toHaveTextContent('spreadsheet, 2 KB');
  });

  it('a removed file says so and has nothing to open', async () => {
    mount(vendorPage);
    const list = await openFiles();
    const row = within(list).getAllByTestId('letter-file')[2];
    expect(within(row).getByTestId('letter-file-removed')).toHaveTextContent('removed under the retention rule');
    expect(within(row).queryByRole('button', { name: 'Open delivery.jpg' })).toBeNull();
  });

  it('"Open its thread" opens that letter\'s thread and keeps Files to come back to', async () => {
    mount(vendorPage);
    const list = await openFiles();
    fireEvent.click(within(list).getByRole('button', { name: 'Open the thread prices.csv came with' }));
    await waitFor(() => expect(param('thread')).toBe('gm:def'));
    expect(param('files')).toBe('1');
    expect(param('with')).toBe(`vendor:${VENDOR}`);
  });

  it('a file that is not a picture or PDF opens through the five-minute link, and a 410 says its words', async () => {
    const tab = { opener: 'app', location: { href: '' }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => tab));
    mount(vendorPage);
    const list = await openFiles();
    api.get.mockImplementationOnce(async () => {
      throw Object.assign(new Error('gone'), { response: { status: 410, data: { message: "This file was removed under the house's mail retention rule. Its name is kept with the letter." } } });
    });
    fireEvent.click(within(list).getByRole('button', { name: 'Open prices.csv' }));
    expect(await within(list).findByTestId('letter-file-failed')).toHaveTextContent("This file was removed under the house's mail retention rule.");
    expect(api.get).toHaveBeenLastCalledWith('/mail/attachments/f2/link');
    expect(tab.close).toHaveBeenCalled();
  });

  it('a PDF opens in the preview sheet, with previous / next across the pictures and PDFs listed', async () => {
    filesAnswer = async () => PAGE([INVOICE, SHEET, OLD, PHOTO]);
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    vi.stubGlobal('open', vi.fn());
    mount(vendorPage);
    const list = await openFiles();
    fireEvent.click(within(list).getByRole('button', { name: 'Open invoice.pdf' }));
    expect(await screen.findByTestId('file-preview')).toBeInTheDocument();
    // invoice.pdf and shelf.jpg: the csv is not shown inside Mail, and the removed photo has no bytes.
    expect(screen.getByTestId('file-preview-place')).toHaveTextContent('1 of 2');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('"Show older files" asks for the page after the last, and adds it below', async () => {
    filesAnswer = async (p) => (p.before === 'CUR1' ? PAGE([PHOTO]) : PAGE([INVOICE], 'CUR1'));
    mount(vendorPage);
    const list = await openFiles();
    fireEvent.click(screen.getByRole('button', { name: 'Show older files' }));
    await waitFor(() => expect(within(list).getAllByTestId('letter-file')).toHaveLength(2));
    expect(filesCalls()[1]).toEqual(['/mail/person/files', { params: { with: `vendor:${VENDOR}`, before: 'CUR1' } }]);
    expect(screen.queryByRole('button', { name: 'Show older files' })).toBeNull();
  });

  it('no files says so plainly', async () => {
    filesAnswer = async () => PAGE([]);
    mount(vendorPage);
    fireEvent.click(await screen.findByRole('button', { name: 'Files' }));
    expect(await screen.findByTestId('person-files-none')).toHaveTextContent('No letter with them has carried a file.');
  });

  it('a failed read says it does not mean there are none, and reads again', async () => {
    let n = 0;
    filesAnswer = async () => {
      n += 1;
      if (n === 1) throw Object.assign(new Error('down'), { response: { status: 503, data: { message: 'x' } } });
      return PAGE([INVOICE]);
    };
    mount(vendorPage);
    fireEvent.click(await screen.findByRole('button', { name: 'Files' }));
    const alert = await screen.findByTestId('person-files-unread');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('That does not mean there are none.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Read again' }));
    expect(await screen.findByTestId('person-files')).toBeInTheDocument();
  });

  it('staff see Files on a vendor page too (the gateway reads it withheld)', async () => {
    role.value = 'staff';
    mount(vendorPage);
    expect(await openFiles()).toBeInTheDocument();
  });

  it('back to everyone leaves Files behind', async () => {
    mount(`${vendorPage}&files=1`);
    await screen.findByTestId('person-files');
    fireEvent.click(screen.getByRole('button', { name: '← Everyone' }));
    await waitFor(() => expect(param('with')).toBeNull());
    expect(param('files')).toBeNull();
  });
});
