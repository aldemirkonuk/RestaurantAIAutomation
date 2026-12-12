// r115 invoices-3: the page-level mount pin #3144 and #3153 left undone. Both put a part on the same
// open-document card, so one page render proves each shows only for its own paper: the till-report
// card from the OPENED document's detail (the list row carries no `extracted`), and the split action
// for an unverified PDF only. The split action itself stays undriven (no storage in this build).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createContext, type ReactNode } from 'react';
import type { ProcurementDocument } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  queue: [] as unknown[],
  verified: [] as unknown[],
  detailDoc: {} as Record<string, unknown>,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: 'owner', user: null }),
  AuthContext: createContext<{ activeRestaurantId: string | null } | null>(null),
}));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: {
      ...mod.documentsApi,
      list: (opts: { status?: string }) =>
        Promise.resolve(opts.status === 'needs_review' ? api.queue : opts.status === 'verified' ? api.verified : []),
      detail: () => Promise.resolve({ document: api.detailDoc, lines: [], links: [] }),
      lineParts: () => Promise.resolve({ parts: [] }),
      priceMoves: () => Promise.resolve({ thresholdPct: 10, lines: [] }),
      vendorPrices: () => Promise.resolve({ paperCurrency: 'TRY', providerId: 'v', notCompared: null, lines: [] }),
      houseCurrency: () => Promise.resolve(null),
      saleCostCoverage: () => new Promise(() => {}),
    },
  };
});
vi.mock('../../../services/api/receiving', () => ({
  receivingApi: { listUnverified: () => Promise.resolve({ items: [] }) },
}));
vi.mock('../../../services/api/canonical', () => ({
  canonicalApi: { document: () => new Promise(() => {}) },
}));
vi.mock('../../documents/next/CanonicalDocumentPage', () => ({ CanonicalDocumentPage: () => <div /> }));
vi.mock('../../../services/api/orders', () => ({ getOrder: () => Promise.resolve(null) }));
vi.mock('./SplitSheet', () => ({
  SplitPaperAction: ({ original }: { original?: { imageUrl?: string | null; content_type?: string | null } }) =>
    original?.imageUrl && original.content_type === 'application/pdf' ? <button type="button">Split into papers</button> : null,
}));

import ReceiptsNext from './ReceiptsNext';

function row(over: Record<string, unknown>): ProcurementDocument {
  return {
    id: 'd1', doc_type: 'invoice', source_channel: 'email', doc_number: 'INV-88', doc_date: '2026-12-06',
    status: 'needs_review', currency: 'TRY', total: 10, freight: null, fuel_surcharge: null, split_case_fee: null,
    delivery_fee: null, tax: null, other_charges: null, ties_out: null, tie_out_delta: null,
    extraction_confidence: null, notes: null, created_at: '2026-12-06T22:00:00Z', order_id: null, ...over,
  } as unknown as ProcurementDocument;
}

const REPORT = { reportDate: '2026-12-06', lines: [{ name: 'Meze', qty: 3, net: 27 }], printedTotal: 27 };
const PDF = { imageUrl: 'https://files.test/a.pdf', content_type: 'application/pdf', filename: 'a.pdf' };

function wrapperAt(entry: string) {
  return function Wrapped({ children }: { children: ReactNode }) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
      <MemoryRouter initialEntries={[entry]}>
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  };
}
const wrapper = wrapperAt('/receipts');

async function open(label: RegExp) {
  fireEvent.click(await screen.findByText((_, el) => el?.tagName === 'SPAN' && label.test(el.textContent ?? '')));
}

beforeEach(() => {
  api.queue = [];
  api.verified = [];
});

describe('ReceiptsNext mounts the right part for the paper opened (r115 invoices-3)', () => {
  it('a list row without `extracted` still shows the till-report card, read from the opened document', async () => {
    const r = row({ id: 'z1', doc_type: 'sales_report', doc_number: 'Z-7' });
    api.queue = [r];
    api.detailDoc = { ...r, extracted: { salesReport: REPORT } };
    render(<ReceiptsNext />, { wrapper });
    await open(/Till report · Z-7/);
    expect((await screen.findByTestId('till-report')).textContent).toMatch(/Meze/);
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
  });

  it('an invoice shows no till-report card', async () => {
    const r = row({});
    api.queue = [r];
    api.detailDoc = { ...r, ...PDF, extracted: { salesReport: REPORT } };
    render(<ReceiptsNext />, { wrapper });
    await open(/Invoice · INV-88/);
    await screen.findByRole('button', { name: 'Split into papers' });
    expect(screen.queryByTestId('till-report')).toBeNull();
  });

  it('the split action mounts on an unverified PDF, not on a photo, and not on a verified paper', async () => {
    const r = row({});
    api.queue = [r];
    api.detailDoc = { ...r, ...PDF };
    const a = render(<ReceiptsNext />, { wrapper });
    await open(/Invoice · INV-88/);
    expect(await screen.findByRole('button', { name: 'Split into papers' })).toBeTruthy();
    a.unmount();

    api.detailDoc = { ...r, imageUrl: 'https://files.test/a.png', content_type: 'image/png', filename: 'a.png' };
    const b = render(<ReceiptsNext />, { wrapper });
    await open(/Invoice · INV-88/);
    await screen.findByLabelText('Quantity, line 1').catch(() => null);
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
    b.unmount();

    const v = row({ status: 'verified' });
    api.queue = [];
    api.verified = [v];
    api.detailDoc = { ...v, ...PDF };
    render(<ReceiptsNext />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: /Verified ·/ }));
    await open(/Invoice · INV-88/);
    // the opened paper is the verified one: its lines are not editable, and no split is offered
    await screen.findAllByText(/INV-88/);
    await new Promise((res) => setTimeout(res, 100));
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
  });
});
