/**
 * r113 invoices g4: several photos become one paper (the web half of #2262).
 * All data SYNTHETIC.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const photo = (name: string, body: string | Uint8Array) => new File([body], name, { type: 'image/jpeg' });
const choose = (files: File[]) =>
  fireEvent.change(screen.getByLabelText('Choose papers to file'), { target: { files } });

beforeEach(() => {
  api.upload.mockReset();
  api.arrivals.mockReset();
  api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
});

describe('several photos as one paper', () => {
  it('three photos with the toggle on make ONE upload of 3 pages, in the order after one Up press', async () => {
    mount();
    choose([photo('p1.jpg', 'AAAA'), photo('p2.jpg', 'BBBB'), photo('p3.jpg', 'CCCC')]);
    const toggle = await screen.findByRole('button', { name: 'These are pages of one paper' });
    expect(toggle).toHaveClass('bk-btn');
    expect(api.upload).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    const up = screen.getByRole('button', { name: 'Move p2.jpg up' });
    expect(up.style.width).toBe('44px');
    expect(up.className).toMatch(/\bbk-(btn|link)\b/);
    fireEvent.click(up);
    fireEvent.click(screen.getByRole('button', { name: /File these 3 pages as one paper/ }));
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    const sent = api.upload.mock.calls[0][0];
    expect(sent.pages).toEqual([btoa('BBBB'), btoa('AAAA'), btoa('CCCC')]);
    expect(sent.contentBase64).toBeUndefined();
    expect(await screen.findByText(/filed\./)).toBeTruthy();
  });

  it('with the toggle off the photos are filed one by one, as before', async () => {
    mount();
    choose([photo('p1.jpg', 'AAAA'), photo('p2.jpg', 'BBBB')]);
    await screen.findByRole('button', { name: 'These are pages of one paper' });
    fireEvent.click(screen.getByRole('button', { name: /File these 2 photos, each on its own/ }));
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    expect(api.upload.mock.calls[0][0].pages).toBeUndefined();
  });

  it('eleven photos are refused in words and nothing is staged or sent', async () => {
    mount();
    choose(Array.from({ length: 11 }, (_, i) => photo(`p${i}.jpg`, 'AAAA')));
    expect(await screen.findByText(/11 photos are more than one paper can take \(at most 10 pages\)/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'These are pages of one paper' })).toBeNull();
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('an oversize set is refused before any request is made', async () => {
    mount();
    const big = () => new Uint8Array(6 * 1024 * 1024).fill(65);
    choose([photo('a.jpg', big()), photo('b.jpg', big())]);
    fireEvent.click(await screen.findByRole('button', { name: 'These are pages of one paper' }));
    fireEvent.click(screen.getByRole('button', { name: /File these 2 pages as one paper/ }));
    expect(await screen.findByText(/these 2 pages are \d+\.\d MB; send fewer pages or a PDF/)).toBeTruthy();
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('a thumbnail fades in over 160 ms on the house curve with no translate', async () => {
    const created = vi.fn(() => 'blob:syn');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    mount();
    choose([photo('p1.jpg', 'AAAA'), photo('p2.jpg', 'BBBB')]);
    fireEvent.click(await screen.findByRole('button', { name: 'These are pages of one paper' }));
    const img = document.querySelector('img') as HTMLImageElement;
    expect(img.style.animation).toContain('rc-page-in 160ms cubic-bezier(0.16, 1, 0.3, 1)');
    expect(document.body.innerHTML).not.toMatch(/translate/);
  });
});
