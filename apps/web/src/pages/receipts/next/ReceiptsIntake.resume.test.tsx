/**
 * r113 invoices g3: the desk's queue survives a weak signal. All data SYNTHETIC.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ upload: vi.fn(), arrivals: vi.fn() }));

vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return { ...mod, documentsApi: { ...mod.documentsApi, upload: api.upload, arrivals: api.arrivals } };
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
const pdf = () => new File(['%PDF-1.4 SYNTHETIC'], 'a.pdf', { type: 'application/pdf' });
const setOnLine = (v: boolean) =>
  Object.defineProperty(window.navigator, 'onLine', { value: v, configurable: true });

beforeEach(() => {
  api.upload.mockReset();
  api.arrivals.mockReset();
  setOnLine(true);
});
afterEach(() => setOnLine(true));

describe('the desk queue on a weak signal', () => {
  it('a lost answer keeps the file; Send again re-sends the same bytes and meets the dedupe', async () => {
    api.upload
      .mockRejectedValueOnce({ code: 'ECONNABORTED', request: {} })
      .mockResolvedValueOnce({
        documentId: 'doc-1',
        duplicate: true,
        document: null,
        duplicateOf: { documentId: 'doc-1', docNumber: 'SYN1', reason: 'SYNTHETIC already on file' },
      });
    mount();
    choose(pdf());
    const again = await screen.findByRole('button', { name: 'Send again' });
    expect(screen.getByText(/No answer came back\. It may already be filed; Send again is safe\./)).toBeTruthy();
    expect(again.style.minWidth).toBe('44px');
    expect(again.className).toMatch(/\bbk-(btn|link)\b/);
    fireEvent.click(again);
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    expect(api.upload.mock.calls[1][0].contentBase64).toBe(api.upload.mock.calls[0][0].contentBase64);
    expect(await screen.findByText(/SYNTHETIC already on file/)).toBeTruthy();
  });

  it('with no signal nothing is sent until the online event', async () => {
    api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
    setOnLine(false);
    mount();
    choose(pdf());
    expect(await screen.findByText(/waiting for a signal/)).toBeTruthy();
    expect(api.upload).not.toHaveBeenCalled();
    setOnLine(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/filed\./)).toBeTruthy();
  });

  it('papers chosen with no signal all stay listed when the signal returns', async () => {
    api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
    setOnLine(false);
    mount();
    choose(new File(['%PDF-1.4 SYNTHETIC'], 'first.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/first\.pdf/)).toBeTruthy();
    choose(new File(['%PDF-1.4 SYNTHETIC two'], 'second.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/second\.pdf/)).toBeTruthy();
    expect(screen.getByText(/first\.pdf/)).toBeTruthy();
    setOnLine(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    expect(await screen.findAllByText(/filed\./)).toHaveLength(2);
    expect(screen.getByText(/first\.pdf/)).toBeTruthy();
    expect(screen.getByText(/second\.pdf/)).toBeTruthy();
  });

  it('shows sending 62% on a bar with no transition, then reading the paper once sent', async () => {
    let report: (p: number) => void = () => {};
    api.upload.mockImplementation((_p: unknown, onProgress: (p: number) => void) => {
      report = onProgress;
      return new Promise(() => {});
    });
    mount();
    choose(pdf());
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    act(() => report(0.62));
    expect(await screen.findByText(/sending 62%/)).toBeTruthy();
    const bar = screen.getByRole('progressbar');
    expect(bar.style.transform).toBe('scaleX(0.62)');
    expect(bar.style.transition).toBe('');
    act(() => report(1));
    expect(await screen.findByText(/reading the paper…/)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});
