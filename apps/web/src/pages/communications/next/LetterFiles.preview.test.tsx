/**
 * r113 mail-gap g6: a picture or a PDF a letter carried opens in a sheet inside Mail. The bytes are
 * fetched from the five-minute address and judged by their first bytes, never by the sender's
 * type: an SVG is never drawn, HTML called a PDF opens as a file, blob URLs are revoked on close
 * and on a swap, and previous / next swap at once between the letter's files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'staff', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'staff' }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailThread } from './MailThread';
import { mayPreview, PREVIEW_MAX_BYTES, sniffKind } from './FilePreview';
import type { MailMessage } from './mail-format';

const enc = (s: string) => new TextEncoder().encode(s);
const BYTES: Record<string, Uint8Array> = {
  pdf: enc('%PDF-1.7\n%âãÏÓ\n1 0 obj'),
  jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]),
  html: enc('<!doctype html><script>alert(1)</script>'),
  svg: enc('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
};
const file = (id: string, filename: string, mimeType: string | null, sizeBytes: number | null = 2048) => ({ id, filename, mimeType, sizeBytes, removedAt: null });
const INVOICE = file('f1', 'invoice.pdf', 'application/pdf');
const PHOTO = file('f2', 'delivery.jpg', 'image/jpeg');
const LOGO = file('f3', 'logo.svg', 'image/svg+xml');
const FAKE = file('f4', 'statement.pdf', 'application/pdf');
const HUGE = file('f5', 'scan.pdf', 'application/pdf', PREVIEW_MAX_BYTES + 1);
const BODY: Record<string, Uint8Array> = { f1: BYTES.pdf, f2: BYTES.jpeg, f3: BYTES.svg, f4: BYTES.html, f5: BYTES.pdf };

const letter = (attachments: unknown[]): MailMessage =>
  ({
    id: 'm1', direction: 'inbound', channel: 'email', text: 'Attached.', aiGenerated: false, status: 'RECEIVED', sentAt: null,
    receivedAt: '2026-11-06T09:00:00Z', createdAt: '2026-11-06T09:00:00Z', rawDeletedAt: null, door: 'house_mailbox', attachments,
  }) as MailMessage;

let attachments: unknown[];
let fetchFails: boolean;
const made: Blob[] = [];
const createURL = vi.fn((b: Blob) => {
  made.push(b);
  return `blob:mail/${made.length}`;
});
const revokeURL = vi.fn();
const openSpy = vi.fn(() => ({ opener: 'app', location: { href: '' }, close: vi.fn() }) as unknown as Window);
const fetchSpy = vi.fn(async (url: string) => {
  if (fetchFails) throw new TypeError('Failed to fetch');
  const id = url.split('/').pop() as string;
  return new Response(BODY[id], { status: 200 });
});

beforeEach(() => {
  attachments = [INVOICE, PHOTO, LOGO];
  fetchFails = false;
  made.length = 0;
  createURL.mockClear();
  revokeURL.mockClear();
  openSpy.mockClear();
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
  URL.createObjectURL = createURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeURL;
  window.open = openSpy as unknown as typeof window.open;
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread') {
      return {
        data: {
          key: 'gm:abc', subject: 'Invoice', person: { key: 'vendor:p1', kind: 'vendor', name: 'Bodega' }, order: null,
          messages: [letter(attachments)], before: null, waiting: false, attachmentsRead: true,
        },
      };
    }
    const m = /^\/mail\/attachments\/(f\d)\/link$/.exec(url);
    if (m) return { data: { id: m[1], filename: 'x', mimeType: null, url: `https://files.test/${m[1]}`, expiresInSeconds: 300 } };
    throw new Error(`unexpected GET ${url}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <MailThread threadKey="gm:abc" onBack={vi.fn()} backLabel="Back" onOpenPerson={vi.fn()} canReply={false} draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const openFile = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: `Open ${name}` }));

describe('a picture or a PDF opens inside Mail', () => {
  it('a PDF whose bytes say PDF is drawn in an iframe on a blob typed application/pdf, with no new tab', async () => {
    mount();
    await openFile('invoice.pdf');
    const frame = await screen.findByTestId('file-preview-pdf');
    expect(frame).toHaveAttribute('src', 'blob:mail/1');
    expect(made[0].type).toBe('application/pdf');
    expect(openSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith('https://files.test/f1', expect.objectContaining({ credentials: 'omit' }));
    // The sheet's name is the contract sentence the overlay rule asks for, not a title.
    expect(screen.getByRole('dialog', { name: 'invoice.pdf, shown here as the letter carried it. Closing it changes nothing.' })).toBeInTheDocument();
  });

  it('a JPEG is an <img>, typed by its bytes', async () => {
    mount();
    await openFile('delivery.jpg');
    const img = await screen.findByTestId('file-preview-image');
    expect(img).toHaveAttribute('src', 'blob:mail/1');
    expect(made[0].type).toBe('image/jpeg');
  });

  it('an SVG is never drawn inline: it opens in a new tab as before, its bytes never fetched here', async () => {
    mount();
    await openFile('logo.svg');
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('file-preview')).toBeNull();
    expect(mayPreview({ filename: 'logo.png', mimeType: 'image/svg+xml', sizeBytes: 10, removedAt: null })).toBe(false);
    expect(mayPreview({ filename: 'logo.svg', mimeType: null, sizeBytes: 10, removedAt: null })).toBe(false);
  });

  it('HTML bytes the sender called a PDF are not drawn; they are offered as a file in a new tab', async () => {
    attachments = [FAKE];
    mount();
    await openFile('statement.pdf');
    const not = await screen.findByTestId('file-preview-not-shown');
    expect(not).toHaveTextContent('This file is not a picture or a PDF, whatever it was called, so it is not shown here.');
    const a = within(not).getByRole('link', { name: 'Open statement.pdf in a new tab' });
    expect(a).toHaveAttribute('href', 'https://files.test/f4');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByTestId('file-preview-pdf')).toBeNull();
    expect(createURL).not.toHaveBeenCalled();
  });

  it('over 15 MB opens as a file, as before', async () => {
    attachments = [HUGE];
    mount();
    await openFile('scan.pdf');
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('storage that will not hand the bytes to the page still offers the file in a new tab', async () => {
    fetchFails = true;
    mount();
    await openFile('invoice.pdf');
    const not = await screen.findByTestId('file-preview-not-shown');
    expect(not).toHaveTextContent('This file could not be read into Mail just now.');
    expect(within(not).getByRole('link')).toHaveAttribute('href', 'https://files.test/f1');
  });

  it('revokes the blob URL when the sheet closes', async () => {
    mount();
    await openFile('invoice.pdf');
    await screen.findByTestId('file-preview-pdf');
    expect(revokeURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('file-preview')).toBeNull());
    expect(revokeURL).toHaveBeenCalledWith('blob:mail/1');
  });

  it('previous / next swap between the letter\'s showable files at once, revoking the one left', async () => {
    mount();
    await openFile('invoice.pdf');
    await screen.findByTestId('file-preview-pdf');
    // The SVG is not among them: 2 files, not 3.
    expect(screen.getByTestId('file-preview-place')).toHaveTextContent('1 of 2');
    expect(screen.getByRole('button', { name: 'Previous file' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(screen.getByTestId('file-preview-place')).toHaveTextContent('2 of 2');
    expect(revokeURL).toHaveBeenCalledWith('blob:mail/1');
    expect(await screen.findByTestId('file-preview-image')).toHaveAttribute('src', 'blob:mail/2');
    expect(screen.getByRole('button', { name: 'Next file' })).toBeDisabled();
  });

  it('a file the gateway refuses says its words in the sheet', async () => {
    api.get.mockImplementation(async (url: string) => {
      if (url === '/mail/thread') {
        return { data: { key: 'gm:abc', subject: 'Invoice', person: { key: 'vendor:p1', kind: 'vendor', name: 'Bodega' }, order: null, messages: [letter([INVOICE])], before: null, waiting: false, attachmentsRead: true } };
      }
      throw Object.assign(new Error('gone'), { response: { status: 410, data: { message: "This file was removed under the house's mail retention rule. Its name is kept with the letter." } } });
    });
    mount();
    await openFile('invoice.pdf');
    expect(await screen.findByTestId('file-preview-failed')).toHaveTextContent('This file was removed under the house');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('sniffKind reads the first bytes', () => {
  it('knows the five kinds and nothing else', () => {
    expect(sniffKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    expect(sniffKind(BYTES.jpeg)).toBe('jpeg');
    expect(sniffKind(enc('GIF89a....'))).toBe('gif');
    expect(sniffKind(enc('GIF87a....'))).toBe('gif');
    expect(sniffKind(enc('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('webp');
    expect(sniffKind(enc('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeNull();
    expect(sniffKind(BYTES.pdf)).toBe('pdf');
    expect(sniffKind(enc('%PDF'))).toBeNull();
    expect(sniffKind(enc(' %PDF-1.7'))).toBeNull();
    expect(sniffKind(BYTES.svg)).toBeNull();
    expect(sniffKind(BYTES.html)).toBeNull();
    expect(sniffKind(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });
});
