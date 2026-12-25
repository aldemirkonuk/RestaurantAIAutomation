import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
/**
 * The desk's door for paper: every file gets its own outcome, in the
 * gateway's words, and the emailed files are listed with theirs.
 * All names and ids are SYNTHETIC.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  upload: vi.fn(),
  arrivals: vi.fn(),
}));

vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: { ...mod.documentsApi, upload: api.upload, arrivals: api.arrivals },
  };
});

import { apiClient } from '../../../services/api/client';
import { DESK_ACCEPT, ReceiptsIntake, isDeskFile, outcomeOf } from './ReceiptsIntake';

function mount(onOpen = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ReceiptsIntake rid="house-1" onOpen={onOpen} />
    </QueryClientProvider>,
  );
  return { onOpen };
}

const file = (name: string, type: string, body = 'SYNTHETIC') => new File([body], name, { type });

beforeEach(() => {
  api.upload.mockReset();
  api.arrivals.mockReset();
});

describe('outcomeOf — the reply in the desk words', () => {
  it('a duplicate names the paper on file', () => {
    const o = outcomeOf('a.xml', {
      documentId: 'doc-0',
      duplicate: true,
      document: null,
      duplicateOf: { documentId: 'doc-0', docNumber: 'SYN1', reason: 'SYNTHETIC already on file as SYN1' },
    });
    expect(o).toEqual(expect.objectContaining({ kind: 'on_file', documentId: 'doc-0', reason: 'SYNTHETIC already on file as SYN1' }));
  });

  it('an e-invoice says it was read as written and its signature was not checked', () => {
    const o = outcomeOf('a.xml', {
      documentId: 'doc-1',
      duplicate: false,
      document: { einvoice: { kind: 'e-fatura', signed: true, signatureChecked: false } },
    });
    expect(o.kind).toBe('filed');
    expect(o.kind === 'filed' && o.note).toMatch(/e-fatura file as written; its signature is present but was not checked/);
  });

  it('an unread paper is unread, also when the same file is already on file', () => {
    const r = { documentId: 'doc-9', duplicate: true, document: null, unread: 'SYNTHETIC The reader is switched off right now.' };
    expect(outcomeOf('a.pdf', r)).toEqual(
      expect.objectContaining({ kind: 'unread', documentId: 'doc-9', reason: 'SYNTHETIC The reader is switched off right now.' }),
    );
  });

  it('no paper and no duplicate is never shown as filed', () => {
    expect(outcomeOf('a.pdf', { documentId: null, duplicate: false, document: null }).kind).toBe('refused');
  });
});

describe('isDeskFile', () => {
  it('takes photos, PDFs, the e-invoice file and a supplier sheet, and no other Office file', () => {
    expect(isDeskFile(file('a.pdf', 'application/pdf'))).toBe(true);
    expect(isDeskFile(file('SYN1.xml', ''))).toBe(true);
    expect(isDeskFile(file('efatura.zip', 'application/zip'))).toBe(true);
    for (const n of ['a.csv', 'a.tsv', 'a.xlsx', 'A.XLSM']) {
      expect(isDeskFile(file(n, ''))).toBe(true);
      expect(DESK_ACCEPT.split(',')).toContain(`.${n.split('.')[1].toLowerCase()}`);
    }
    expect(isDeskFile(file('a.csv', 'application/vnd.ms-excel'))).toBe(true);
    expect(isDeskFile(file('letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'))).toBe(false);
    expect(isDeskFile(file('old.xls', 'application/vnd.ms-excel'))).toBe(false);
  });
});

describe('ReceiptsIntake', () => {
  it('files each dropped file in turn and says what became of each', async () => {
    api.upload
      .mockResolvedValueOnce({ documentId: 'doc-1', duplicate: false, document: null })
      .mockResolvedValueOnce({
        documentId: 'doc-0',
        duplicate: true,
        document: null,
        duplicateOf: { documentId: 'doc-0', docNumber: 'SYN1', reason: 'SYNTHETIC already on file as SYN1.' },
        linkRefused: ['SYNTHETIC the order named is not this house’s, so the paper was filed without it.'],
      })
      .mockRejectedValueOnce({ response: { status: 422, data: { message: 'SYNTHETIC unreadable' } } });
    const { onOpen } = mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, {
      dataTransfer: {
        files: [file('a.pdf', 'application/pdf'), file('b.xml', 'application/xml'), file('c.jpg', 'image/jpeg')],
      },
    });
    await screen.findByText(/SYNTHETIC already on file as SYN1/);
    await screen.findByText(/not filed: SYNTHETIC unreadable/);
    expect(screen.getByText(/filed\./)).toBeTruthy();
    expect(screen.getByText(/filed without it/)).toBeTruthy();
    expect(api.upload).toHaveBeenCalledTimes(3);
    expect(api.upload.mock.calls[1][0]).toEqual(
      expect.objectContaining({ filename: 'b.xml', mimeType: 'application/xml' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open the paper on file' }));
    expect(onOpen).toHaveBeenCalledWith('doc-0');
  });

  it('gives the door controls a 44 px hit area', async () => {
    api.upload
      .mockResolvedValueOnce({ documentId: 'doc-1', duplicate: false, document: null })
      .mockResolvedValueOnce({
        documentId: 'doc-0',
        duplicate: true,
        document: null,
        duplicateOf: { documentId: 'doc-0', docNumber: 'SYN1', reason: 'SYNTHETIC already on file as SYN1.' },
      });
    mount();
    const add = screen.getByRole('button', { name: 'Add papers' });
    expect(add).toHaveClass('bk-btn');
    const email = screen.getByRole('button', { name: 'Arrived by email' });
    expect(email.className).toMatch(/\bbk-(btn|link)\b/);
    const css = readFileSync(resolve(process.cwd(), 'src/components/documents/books.css'), 'utf8');
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*\.mudavym :is\(\.bk-btn, \.bk-link, \.bk-field\) \{ min-height: 44px; \}/);
    fireEvent.drop(add.parentElement as HTMLElement, {
      dataTransfer: { files: [file('a.pdf', 'application/pdf'), file('b.pdf', 'application/pdf')] },
    });
    const openIt = await screen.findByRole('button', { name: 'Open it' });
    const openFile = await screen.findByRole('button', { name: 'Open the paper on file' });
    for (const b of [openIt, openFile]) {
      expect(b.className).toMatch(/\bbk-(btn|link)\b/);
    }
  });

  it('files dropped while a batch is filing wait their turn, and are filed, never dropped', async () => {
    let release!: () => void;
    api.upload
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ documentId: 'doc-1', duplicate: false, document: null });
          }),
      )
      .mockResolvedValue({ documentId: 'doc-2', duplicate: false, document: null });
    mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [file('first.pdf', 'application/pdf')] } });
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
    // While the first is still filing, two more arrive.
    fireEvent.drop(zone, {
      dataTransfer: { files: [file('second.pdf', 'application/pdf'), file('third.jpg', 'image/jpeg')] },
    });
    expect(await screen.findAllByText(/waiting to be filed/)).toHaveLength(2);
    expect(screen.getByText(/papers added now wait their turn/)).toBeTruthy();
    release();
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(3));
    expect(api.upload.mock.calls.map((c) => c[0].filename)).toEqual(['first.pdf', 'second.pdf', 'third.jpg']);
    await waitFor(() => expect(screen.getAllByText(/filed\./)).toHaveLength(3));
    expect(screen.queryByText(/waiting to be filed/)).toBeNull();
  });

  it('a new batch on an idle strip replaces the last list', async () => {
    api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
    mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [file('one.pdf', 'application/pdf')] } });
    await screen.findByText(/filed\./);
    await waitFor(() => expect(screen.queryByText(/wait their turn/)).toBeNull());
    fireEvent.drop(zone, { dataTransfer: { files: [file('two.pdf', 'application/pdf')] } });
    await screen.findByText('two.pdf');
    await waitFor(() => expect(screen.queryByText('one.pdf')).toBeNull());
    // The file is fitted before it is sent, so its upload is a tick behind the row:
    // wait for it, or it fires inside the NEXT test after the mock is reset.
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    await screen.findByText(/filed\./);
  });

  it('sends a sheet Windows typed as old Excel under its own type', async () => {
    api.upload.mockResolvedValue({ documentId: 'doc-1', duplicate: false, document: null });
    mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [file('a.csv', 'application/vnd.ms-excel')] } });
    await screen.findByText(/filed\./);
    expect(api.upload.mock.calls[0][0]).toEqual(expect.objectContaining({ filename: 'a.csv', mimeType: 'text/csv' }));
  });

  it('says a stored paper was not read, and reads it again from the same row', async () => {
    api.upload.mockResolvedValue({ documentId: 'doc-7', duplicate: false, document: null, unread: 'SYNTHETIC The reader is switched off right now.' });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { documentId: 'doc-7', duplicate: false } });
    mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [file('a.pdf', 'application/pdf')] } });
    await screen.findByText(/not read\. SYNTHETIC The reader is switched off/);
    expect(screen.queryByText(/filed\./)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read again: a.pdf' }));
    await screen.findByText(/It is read now/);
    expect(post).toHaveBeenCalledWith('/procurement/documents/doc-7/read-again', {}, expect.anything());
    post.mockRestore();
  });

  it('a file it cannot take is named, and nothing is sent for it', async () => {
    mount();
    const zone = screen.getByRole('button', { name: 'Add papers' }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [file('letter.docx', '')] } });
    await screen.findByText(/"letter.docx" is not a photo, a PDF, a spreadsheet or an e-invoice file/);
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('lists the emailed files with each outcome, and a failed read is said', async () => {
    api.arrivals.mockResolvedValueOnce({
      items: [
        {
          id: 'a1',
          filename: 'SYN-invoice.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          arrivedAt: '2027-07-05T10:00:00Z',
          state: 'failed',
          documentId: null,
          reason: 'SYNTHETIC could not be downloaded after 3 tries; not tried again.',
          attempts: 3,
        },
      ],
      more: false,
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Arrived by email' }));
    await screen.findByText('SYN-invoice.pdf');
    expect(screen.getByText(/not filed/)).toBeTruthy();
    expect(screen.getByText(/not tried again/)).toBeTruthy();
  });

  it('an emailed-files read that fails is not an empty list', async () => {
    api.arrivals.mockRejectedValueOnce({ response: { status: 503, data: { message: 'SYNTHETIC down' } } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Arrived by email' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/SYNTHETIC down.*not an empty list/));
  });
});
