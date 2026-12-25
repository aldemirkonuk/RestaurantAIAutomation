// r114 invoices-5: a paper read as the till's report brings its day in. Owners and managers only.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createContext, type ReactNode } from 'react';
import type { ProcurementDocument } from '../../../services/api/documents';
import { apiClient } from '../../../services/api/client';
import { tillReportTies, readTillReport, type TillReport } from './ReceiptsSalesReport';

const api = vi.hoisted(() => ({ role: { current: 'owner' } }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: api.role.current, user: null }),
  AuthContext: createContext<{ activeRestaurantId: string | null } | null>(null),
}));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: {
      ...mod.documentsApi,
      // The real list is view=summary: a row carries no `extracted`; only the detail read does.
      list: (opts: { status?: string }) =>
        Promise.resolve(opts.status === 'needs_review' ? [{ ...DOC_REF.current, extracted: undefined }] : []),
      detail: () => DETAIL.current(),
      priceMoves: () => Promise.resolve({ thresholdPct: 10, lines: [] }),
      vendorPrices: () => Promise.resolve({ paperCurrency: 'TRY', providerId: 'v', notCompared: null, lines: [] }),
      houseCurrency: () => Promise.resolve(null),
    },
  };
});
vi.mock('../../../services/api/receiving', () => ({
  receivingApi: { listUnverified: () => Promise.resolve({ items: [] }) },
}));
vi.mock('../../../services/api/canonical', () => ({
  canonicalApi: { document: () => new Promise(() => {}) },
}));
vi.mock('../../documents/next/CanonicalDocumentPage', () => ({
  CanonicalDocumentPage: () => <div />,
}));
vi.mock('../../../services/api/orders', () => ({ getOrder: () => Promise.resolve(null) }));

import ReceiptsNext from './ReceiptsNext';

const REPORT: TillReport = {
  reportDate: '2026-12-06',
  lines: [
    { name: 'Meze', qty: 3, net: 27 },
    { name: 'Efes', qty: null, net: 14 },
    { name: null, qty: 2, net: 30.5 },
  ],
  printedTotal: 71.5,
};
const DOC = {
  id: 'z1', doc_type: 'sales_report', source_channel: 'upload', doc_number: 'Z-7', doc_date: '2026-12-06',
  status: 'needs_review', currency: 'TRY', total: null, freight: null, fuel_surcharge: null, split_case_fee: null,
  delivery_fee: null, tax: null, other_charges: null, ties_out: null, tie_out_delta: null,
  extraction_confidence: null, notes: null, created_at: '2026-12-06T22:00:00Z', order_id: null,
  extracted: { salesReport: REPORT },
} as unknown as ProcurementDocument;
const DOC_REF = vi.hoisted(() => ({ current: null as unknown as ProcurementDocument }));
const DETAIL = vi.hoisted(() => ({ current: (() => Promise.resolve({})) as () => Promise<unknown> }));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <MemoryRouter>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
}

async function openFirstDoc() {
  fireEvent.click(
    await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /Till report · Z-7/.test(el?.textContent ?? '')),
  );
}

let post: MockInstance;
beforeEach(() => {
  DOC_REF.current = DOC;
  DETAIL.current = () => Promise.resolve({ document: DOC_REF.current, lines: [], links: [] });
  api.role.current = 'owner';
  post = vi.spyOn(apiClient, 'post');
});
afterEach(() => {
  post.mockRestore();
});

describe('the till report card', () => {
  it('an owner sees the day, the lines as read with an unread cell empty, and the printed total', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const card = await screen.findByTestId('till-report');
    expect(card.textContent).toMatch(/Day .*6/);
    const rows = within(screen.getByLabelText('Lines on the till report')).getAllByRole('row').slice(1);
    expect(rows.map((r) => Array.from(r.querySelectorAll('td')).map((td) => td.textContent))).toEqual([
      ['Meze', '3', '27.00'],
      ['Efes', '', '14.00'],
      ['', '2', '30.50'],
    ]);
    expect(card.textContent).toMatch(/Printed total71\.50/);
    expect(screen.getByRole('button', { name: 'Bring this day in' })).toHaveProperty('disabled', false);
  });

  it('"Bring this day in" POSTs the day-report route with no body and says the answer verbatim', async () => {
    post.mockResolvedValue({ data: { ok: true, said: '3 lines, 2 drawn, 1 not matched to a shelf item', zeroRows: 1 } });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    fireEvent.click(await screen.findByRole('button', { name: 'Bring this day in' }));
    await waitFor(() =>
      expect(screen.getByTestId('till-report-status').textContent).toBe(
        '3 lines, 2 drawn, 1 not matched to a shelf item · 1 row with a count of 0 left out',
      ),
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]).toEqual(['/pos-hub/import/rest-A/day-report/z1']);
    expect(screen.getByTestId('till-report-status').getAttribute('aria-live')).toBe('polite');
  });

  it('a refusal is said in the server\'s own words', async () => {
    const held = 'The house has no time zone, so its day cannot be cut. Set the house\'s time zone in Settings first.';
    post.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 422, data: { message: held } } }));
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    fireEvent.click(await screen.findByRole('button', { name: 'Bring this day in' }));
    await waitFor(() => expect(screen.getByTestId('till-report-status').textContent).toBe(held));
  });

  it('a report that does not tie offers no button to press, and nothing is sent', async () => {
    DOC_REF.current = { ...DOC, extracted: { salesReport: { ...REPORT, printedTotal: 99 } } } as unknown as ProcurementDocument;
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const button = await screen.findByRole('button', { name: 'Bring this day in' });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(button);
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByTestId('till-report').textContent).toMatch(/do not tie/);
  });

  it('while the reading is pending the card states nothing about the report, and holds its height', async () => {
    const { extracted: _e, ...summary } = DOC as unknown as Record<string, unknown>;
    DOC_REF.current = summary as unknown as ProcurementDocument;
    DETAIL.current = () => new Promise(() => {});
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const pending = await screen.findByTestId('till-report-pending');
    expect(pending.style.minHeight).toBe('220px');
    expect(document.body.textContent).not.toMatch(/holds no till report/);
    expect(screen.queryByRole('button', { name: 'Bring this day in' })).toBeNull();
  });

  it('a failed read is said as a failed read, not as a paper with no report', async () => {
    const { extracted: _e, ...summary } = DOC as unknown as Record<string, unknown>;
    DOC_REF.current = summary as unknown as ProcurementDocument;
    DETAIL.current = () => Promise.reject(new Error('boom'));
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/till report could not be read/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/holds no till report/);
  });

  it('staff see no till report card', async () => {
    api.role.current = 'staff';
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await screen.findAllByText(/Z-7/);
    expect(screen.queryByTestId('till-report')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bring this day in' })).toBeNull();
  });

  it('a till report is named "Till report" and offers no verify handle (N-4)', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await screen.findByTestId('till-report');
    expect(screen.queryByText(/SALES_REPORT|sales_report/)).toBeNull();
    expect(screen.queryByText('Swipe up to confirm')).toBeNull();
  });

  it('nothing on the card animates, under any motion setting', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const card = await screen.findByTestId('till-report');
    for (const el of [card, ...Array.from(card.querySelectorAll<HTMLElement>('*'))]) {
      expect(el.style.transition).toBe('');
      expect(el.style.animation).toBe('');
    }
  });
});

describe('the tie-out the button follows (the server\'s first check)', () => {
  const r = (o: Partial<TillReport> = {}) => readTillReport({ salesReport: { ...REPORT, ...o } })!;
  it('ties within a cent a line plus one, and not a cent past it', () => {
    expect(tillReportTies(r())).toBe(true);
    expect(tillReportTies(r({ printedTotal: 71.54 }))).toBe(true);
    expect(tillReportTies(r({ printedTotal: 71.46 }))).toBe(true);
    expect(tillReportTies(r({ printedTotal: 71.55 }))).toBe(false);
    expect(tillReportTies(r({ printedTotal: 71.45 }))).toBe(false);
  });
  it('holds with no day, no lines, no printed total, or an amount not read', () => {
    expect(tillReportTies(r({ reportDate: null }))).toBe(false);
    expect(tillReportTies(r({ lines: [], printedTotal: 0 }))).toBe(false);
    expect(tillReportTies(r({ printedTotal: null }))).toBe(false);
    expect(tillReportTies(r({ lines: [...REPORT.lines, { name: 'Raki', qty: 1, net: null }] }))).toBe(false);
  });
  it('reads nothing of the wrong shape', () => {
    expect(readTillReport(null)).toBeNull();
    expect(readTillReport({ salesReport: { ...REPORT, printedTotal: '71.50' } })).toBeNull();
    expect(readTillReport({ salesReport: { ...REPORT, lines: [{ name: 'Meze', qty: '3', net: 27 }] } })).toBeNull();
  });
});
