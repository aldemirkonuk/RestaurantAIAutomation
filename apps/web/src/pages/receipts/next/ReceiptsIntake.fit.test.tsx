/**
 * r113 invoices g2: a paper photo is fitted before it is sent. All data SYNTHETIC.
 * The browser has no canvas under jsdom, so the codec is a stand-in that
 * "redraws" any photo to 1.4 MB of JPEG; what is proved is that the desk
 * calls the fit and sends ITS result, and leaves a PDF alone.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ upload: vi.fn(), arrivals: vi.fn() }));

vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return { ...mod, documentsApi: { ...mod.documentsApi, upload: api.upload, arrivals: api.arrivals } };
});

vi.mock('../../../lib/fitPhoto', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../lib/fitPhoto')>();
  const redrawn = `data:image/jpeg;base64,/9j/${'A'.repeat(1_866_000)}`; // ~1.4 MB of bytes
  const codec = {
    canDraw: () => true,
    decode: async () => ({ width: 4032, height: 3024, source: {} as CanvasImageSource }),
    encode: () => redrawn,
  };
  return { ...mod, fitPhotoForReading: (input: string) => mod.fitPhotoForReading(input, codec) };
});

import { ReceiptsIntake } from './ReceiptsIntake';

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ReceiptsIntake rid="house-1" onOpen={vi.fn()} />
    </QueryClientProvider>,
  );
}

const choose = (f: File) =>
  fireEvent.change(screen.getByLabelText('Choose papers to file'), { target: { files: [f] } });

beforeEach(() => {
  api.upload.mockReset();
  api.arrivals.mockReset();
  api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
});

describe('ReceiptsIntake sends a fitted photo', () => {
  it('an 8 MB JPEG goes up as at most 4,000,000 base64 characters, and the row says so', async () => {
    mount();
    // JPEG magic (FF D8 FF) then filler: 8 MB.
    const bytes = new Uint8Array(8 * 1024 * 1024);
    bytes.set([0xff, 0xd8, 0xff]);
    choose(new File([bytes], 'phone.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    const sent = api.upload.mock.calls[0][0];
    expect(sent.contentBase64.length).toBeLessThanOrEqual(4_000_000);
    expect(sent.mimeType).toBe('image/jpeg');
    expect(await screen.findByText(/sent as a smaller photo \(8\.0 MB → 1\.3 MB\)/)).toBeTruthy();
  });

  it('a PDF goes up byte-identical and with no fitted note', async () => {
    mount();
    const body = '%PDF-1.4 SYNTHETIC ' + 'x'.repeat(5000);
    choose(new File([body], 'invoice.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    const sent = api.upload.mock.calls[0][0];
    expect(sent.contentBase64).toBe(btoa(body));
    expect(sent.mimeType).toBe('application/pdf');
    await screen.findByText(/filed\./);
    expect(screen.queryByText(/smaller photo/)).toBeNull();
  });
});
