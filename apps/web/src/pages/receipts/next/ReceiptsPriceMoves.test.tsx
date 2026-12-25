/**
 * A COST THAT JUMPED WITH NO PURCHASE ORDER TO CATCH IT (r104 g4).
 * The check card says it in words, and says nothing when there is no earlier
 * cost to compare. Information only: nothing here blocks or edits.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createContext, type ReactNode } from 'react';
import type { ProcurementDocument } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  moves: vi.fn(),
  impact: vi.fn(),
  restate: vi.fn(),
  seal: vi.fn(() => Promise.resolve('seal-currency' as string | null)),
  role: 'manager' as string | null,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: api.role, user: null }),
  AuthContext: createContext<{ activeRestaurantId: string | null } | null>(null),
}));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: {
      ...mod.documentsApi,
      list: (opts: { status?: string }) => Promise.resolve(opts.status === 'needs_review' ? [DOC_REF.current] : []),
      detail: () => Promise.resolve({ document: DOC_REF.current, lines: [LINE_REF.current], links: [] }),
      priceMoves: api.moves,
      recipeImpact: api.impact,
      restateCurrency: api.restate,
      mintCurrencySeal: api.seal,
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

const DOC: ProcurementDocument = {
  id: 'd1',
  doc_type: 'invoice',
  source_channel: 'email',
  doc_number: 'INV-88',
  doc_date: '2026-08-28',
  status: 'needs_review',
  /**
   * A NON-DOLLAR currency, deliberately, and the fixture STATES it.
   *
   * `scripts/check_money_states_its_currency.py` counts every fixture and
   * formatter that pins the dollar code, because `restaurants.currency` carried
   * it as a DEFAULT on fourteen production houses, two of them in Türkiye. A
   * fixture pinned that way is a premise that would pass whether or not the page
   * respects the document's own money, so this one is EUR and the case below
   * asserts the page prints EUR and never a dollar sign — the same shape the
   * sibling TRY case in `ReceiptsNext.test.tsx` uses. The restatement cases
   * restate EUR -> TRY, which is also what the picker offers: it filters out the
   * code already filed.
   *
   * (That guard has no comment stripping, so a comment QUOTING the pattern is
   * counted as a site. This wording avoids the literal rather than earning an
   * allow-list row for a sentence.)
   */
  currency: 'EUR',
  total: 412.5,
  freight: null,
  fuel_surcharge: null,
  split_case_fee: null,
  delivery_fee: null,
  tax: null,
  other_charges: null,
  ties_out: null,
  tie_out_delta: null,
  extraction_confidence: null,
  notes: null,
  created_at: '2026-08-28T10:00:00Z',
  order_id: 'o1',
};

const LINE = {
  id: 'l1',
  line_no: 1,
  vendor_sku: null,
  description: 'Albariño 2022',
  vintage: 2022,
  qty: 12,
  uom: 'cs',
  pack_size: 12,
  qty_bottles: 12,
  free_goods_qty: 0,
  unit_price: 18.4,
  line_total: 220.8,
  order_line_id: null,
  allowance: null,
};


const DOC_REF = vi.hoisted(() => ({ current: null as unknown as ProcurementDocument }));
const LINE_REF = vi.hoisted(() => ({ current: null as unknown as Record<string, unknown> }));
DOC_REF.current = DOC;
LINE_REF.current = LINE;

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
    await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')),
  );
  await screen.findByLabelText('Quantity, line 1');
}

const moved = {
  lineId: 'l1', lineNo: 1, description: 'Albariño 2022', compared: true as const, moved: true, pct: 18,
  sentence: 'was 10.00, now 11.80, up 18 percent',
};

beforeEach(() => {
  api.moves.mockReset();
  api.restate.mockReset();
  api.restate.mockResolvedValue({
    currency: 'TRY',
    previousCurrency: 'EUR',
    sentence: 'Currency restated from EUR to TRY.',
    moneyRefiled: true,
    linesRefiled: 1,
    lineFailures: [],
  });
  api.impact.mockReset();
  api.impact.mockResolvedValue({
    drinks: [{ cocktailId: 'c1', name: 'Spritz', goods: ['g1'], before: 1, after: 1.2, change: 0.2, sentence: 'Spritz: a serve goes from 1.00 to 1.20 (+0.20).' }],
    held: [],
    sentence: 'Sealing this paper moves the cost a serve of 1 of the 1 drink that use its goods.',
    scope: 'scope words',
  });
  DOC_REF.current = DOC;
  api.role = 'manager';
});

describe('the check card on a cost that moved', () => {
  it('a paper in another money is said once, in the verdict, not again on the money card (r108)', async () => {
    api.moves.mockResolvedValue({
      thresholdPct: 10,
      paperCurrency: 'TRY',
      houseCurrency: 'USD',
      lines: [{ lineId: 'l1', lineNo: 1, description: 'x', compared: false as const, reason: 'currency_differs' }],
    });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(api.moves).toHaveBeenCalled());
    // The verdict is stubbed here (CanonicalDocumentPage), so the card alone must be silent.
    expect(screen.queryAllByText(/Prices are in TRY and the house costs in USD/)).toHaveLength(0);
  });

  it('an unrelated not-compared reason stays silent (r106)', async () => {
    api.moves.mockResolvedValue({
      thresholdPct: 10,
      paperCurrency: 'TRY',
      houseCurrency: 'USD',
      lines: [{ lineId: 'l1', lineNo: 1, description: 'x', compared: false as const, reason: 'no_previous' }],
    });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.queryByText(/none were compared against earlier costs/)).toBeNull();
  });

  it('says what moved, in words, against the last paper', async () => {
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [moved] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/was 10\.00, now 11\.80, up 18 percent, against its last paper/)).toBeTruthy();
  });

  it('says nothing when there is no earlier cost to compare', async () => {
    api.moves.mockResolvedValue({
      thresholdPct: 10,
      lines: [{ lineId: 'l1', lineNo: 1, description: null, compared: false, reason: 'no_previous' }],
    });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await vi.waitFor(() => expect(api.moves).toHaveBeenCalled());
    expect(screen.queryByText(/against its last paper/)).toBeNull();
    expect(screen.queryByLabelText('Costs that moved')).toBeNull();
  });

  it.each(['staff', null])('as %s the card never asks and shows no price move (r109; PR 2981: the gateway refuses them)', async (role) => {
    api.role = role;
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [moved] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(api.moves).not.toHaveBeenCalled();
    expect(screen.queryByText(/against its last paper/)).toBeNull();
    expect(screen.queryByText(/earlier papers could not be read/)).toBeNull();
  });

  it('an owner asks and reads it', async () => {
    api.role = 'owner';
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [moved] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/up 18 percent, against its last paper/)).toBeTruthy();
  });

  it('says the comparison could not be made when the read fails', async () => {
    api.moves.mockImplementation(() =>
      Promise.reject(Object.assign(new Error('down'), { response: { status: 503, data: { message: 'gateway is down' } } })),
    );
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/earlier papers could not be read, so no price was compared/)).toBeTruthy();
  });

  it('reads the prices again after the money is restated, so the note is not left on the old money (r105)', async () => {
    api.moves.mockResolvedValueOnce({
      thresholdPct: 10,
      paperCurrency: 'TRY',
      houseCurrency: 'USD',
      lines: [{ lineId: 'l1', lineNo: 1, description: 'x', compared: false as const, reason: 'currency_differs' }],
    });
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [moved] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    // r108 (merged after this r105 test): a paper in another money says so once,
    // in the verdict, so the money card draws nothing on the old money.
    await waitFor(() => expect(api.moves).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('list', { name: 'Costs that moved' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    fireEvent.change(screen.getByLabelText('Currency this invoice is denominated in'), { target: { value: 'TRY' } });
    const control = screen.getByRole('button', { name: /Hold to file this invoice in TRY/ });
    fireEvent.keyDown(control, { key: 'Enter' });
    fireEvent.keyDown(control, { key: 'Enter' });
    await waitFor(() => expect(api.restate).toHaveBeenCalled());
    // #2236 compares printed papers: "against its last paper".
    expect(await screen.findByText(/was 10\.00, now 11\.80, up 18 percent, against its last paper/)).toBeTruthy();
  });
});

describe('who is shown a landed cost', () => {
  it('a staff session is not asked for, and is not shown, what a cost moved from (r107)', async () => {
    api.role = 'staff';
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [moved] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await new Promise((r) => setTimeout(r, 50));
    expect(api.moves).not.toHaveBeenCalled();
    expect(screen.queryByText(/was 10\.00/)).toBeNull();
    expect(screen.queryByText(/could not be read, so no price was compared/)).toBeNull();
  });
});

describe('which drinks sealing it moves (r114 invoices-r114-4)', () => {
  it('a manager on a paper not yet verified is shown it, under the money card', async () => {
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText('Spritz: a serve goes from 1.00 to 1.20 (+0.20).')).toBeTruthy();
    expect(api.impact).toHaveBeenCalledWith('d1');
  });

  it('a staff session is never asked for it', async () => {
    api.role = 'staff';
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await new Promise((r) => setTimeout(r, 50));
    expect(api.impact).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-impact')).toBeNull();
  });

  it('a verified paper does not ask: the seal has already moved what it moves', async () => {
    DOC_REF.current = { ...DOC, status: 'verified' };
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [] });
    render(<ReceiptsNext />, { wrapper });
    fireEvent.click(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')),
    );
    await waitFor(() => expect(api.moves).toHaveBeenCalled());
    expect(api.impact).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-impact')).toBeNull();
  });

  it('is read again after the money is restated, as the price-moves note is', async () => {
    api.moves.mockResolvedValue({ thresholdPct: 10, lines: [] });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(api.impact).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    fireEvent.change(screen.getByLabelText('Currency this invoice is denominated in'), { target: { value: 'TRY' } });
    const control = screen.getByRole('button', { name: /Hold to file this invoice in TRY/ });
    fireEvent.keyDown(control, { key: 'Enter' });
    fireEvent.keyDown(control, { key: 'Enter' });
    await waitFor(() => expect(api.restate).toHaveBeenCalled());
    await waitFor(() => expect(api.impact).toHaveBeenCalledTimes(2));
  });
});
