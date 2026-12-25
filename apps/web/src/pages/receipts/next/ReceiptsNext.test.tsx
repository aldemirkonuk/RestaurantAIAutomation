import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
/**
 * ReceiptsNext contracts — the four-requirement brief under test: edits PATCH
 * with the recomputed tie-out shown, a verified document locks its lines, the
 * ceremony asserts transcription only, deliveries without paperwork share the
 * surface, and E49 tri-state honesty holds.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { createContext, type ReactNode } from 'react';
import type { ProcurementDocument } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  queue: [] as ProcurementDocument[],
  verified: [] as ProcurementDocument[],
  /** Papers that read cleanly, `status = received` (W44). */
  clean: [] as ProcurementDocument[],
  unverified: { items: [] as unknown[] },
  detail: { document: {}, lines: [] as unknown[], links: [] },
  detailFails: null as unknown,
  unverifiedFails: null as unknown,
  /** Rejects both list reads (queue and verified book) when set. */
  listFails: null as unknown,
  /** Holds the clean-papers read (`status = received`) open forever when set (W48). */
  cleanPending: false,
  /** Holds the review-queue and verified-book reads open until `gate` opens (P8). */
  queuePending: false,
  verifiedPending: false,
  gate: Promise.resolve() as Promise<void>,
  /** Holds the door-count read open forever when set (W50b). */
  doorPending: false,
  /** Rejects only the clean-papers read when set (W49). */
  cleanFails: null as unknown,
  /** Rejects only the verified-book read when set (W49). */
  verifiedFails: null as unknown,
  editLine: vi.fn(),
  linkLine: vi.fn(() => Promise.resolve()),
  /** r111 g5: the paper's saved splits, and a failure of that read when set. */
  parts: [] as unknown[],
  partsFails: null as unknown,
  lineParts: vi.fn(),
  splitChoices: vi.fn(() => Promise.resolve({ orderLines: [] as unknown[] })),
  /** W37: rejects the order read when set; `orderOver` overrides its fields. */
  orderFails: null as unknown,
  orderOver: {} as Record<string, unknown>,
  verify: vi.fn(() => Promise.resolve()),
  restaurantId: 'rest-A' as string | null,
  /** The sheet's recomputed verdict; `null` leaves the canonical read pending. */
  sheetLayer3: null as null | { tiesOut: boolean | null; tieOutDeltaCents: number | null },
  /** Over the sheet's answer: its lines, their verdicts, its deliveries. */
  sheet: {} as { lines?: unknown[]; verdicts?: unknown[]; deliveries?: unknown[] | null; amountsWithheld?: boolean; totals?: unknown },
  sheetFails: false,
  /** The caller's role at this house, for rule 3's control. */
  role: 'manager' as 'owner' | 'manager' | 'staff' | null,
  restateCurrency: vi.fn(),
  sealedChanges: vi.fn(),
  /**
   * The three mints (founder, 2026-09-06, batch 64: "Decide as a module: seal
   * all three"). Each returns a token the write then has to carry back; the
   * gateway's own refusals are proven in `documents.seal.spec.ts`.
   */
  mintVerifySeal: vi.fn(() => Promise.resolve('seal-verify' as string | null)),
  mintLineEditSeal: vi.fn(() => Promise.resolve('seal-edit' as string | null)),
  mintCurrencySeal: vi.fn(() => Promise.resolve('seal-currency' as string | null)),
  /** r109 g2: the coverage strip's read; held open so it says nothing in these tests. */
  saleCostCoverage: vi.fn(() => new Promise(() => {})),
  /** r115-6: the under-cost row's read; held open the same way. */
  getUnderCost: vi.fn(() => new Promise(() => {})),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: api.restaurantId, activeRole: api.role, user: null }),
  // `useMudavymDesign` reads the CONTEXT OBJECT directly (not the hook), so a
  // mock that exports only `useAuth` makes any gated affordance on this page
  // throw at render. DocView gained one with ADR 0104 slice 2's
  // "Open this document on its own page" link (named "Open as the canonical
  // document" until walk-through W23).
  AuthContext: createContext<{ activeRestaurantId: string | null } | null>(null),
}));

vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: {
      ...mod.documentsApi,
      list: (opts: { status?: string }) =>
        api.listFails
          ? Promise.reject(api.listFails)
          : opts.status === 'received' && api.cleanFails
            ? Promise.reject(api.cleanFails)
          : opts.status === 'verified' && api.verifiedFails
            ? Promise.reject(api.verifiedFails)
          : opts.status === 'received' && api.cleanPending
            ? new Promise<never>(() => {})
          : opts.status === 'needs_review' && api.queuePending
            ? api.gate.then(() => api.queue)
          : opts.status === 'verified' && api.verifiedPending
            ? api.gate.then(() => api.verified)
            : Promise.resolve(
              opts.status === 'verified'
                ? api.verified
                : opts.status === 'received'
                  ? api.clean
                  : api.queue,
            ),
      detail: () => (api.detailFails ? Promise.reject(api.detailFails) : Promise.resolve(api.detail)),
      editLine: api.editLine,
      verify: api.verify,
      match: vi.fn(),
      linkLine: api.linkLine,
      lineParts: () => {
        api.lineParts();
        return api.partsFails ? Promise.reject(api.partsFails) : Promise.resolve({ parts: api.parts });
      },
      splitChoices: api.splitChoices,
      restateCurrency: api.restateCurrency,
      sealedChanges: api.sealedChanges,
      mintVerifySeal: api.mintVerifySeal,
      mintLineEditSeal: api.mintLineEditSeal,
      mintCurrencySeal: api.mintCurrencySeal,
      saleCostCoverage: api.saleCostCoverage,
    },
  };
});
vi.mock('../../../services/api/posHub', () => ({ getUnderCost: api.getUnderCost }));
vi.mock('../../../services/api/receiving', () => ({
  receivingApi: {
    listUnverified: () =>
      api.doorPending
        ? new Promise(() => {})
        : api.unverifiedFails
          ? Promise.reject(api.unverifiedFails)
          : Promise.resolve(api.unverified),
  },
}));
vi.mock('../../../services/api/canonical', () => ({
  canonicalApi: {
    document: () =>
      api.sheetFails
        ? Promise.reject(new Error('timeout'))
        : api.sheetLayer3
          ? Promise.resolve({
              canonical: {
                layer1: {
                  currency: { value: 'USD' },
                  lines: api.sheet.lines ?? [],
                  totals: api.sheet.totals ?? {
                    taxExclusiveAmount: { value: null },
                    taxAmount: { value: null },
                    taxInclusiveAmount: { value: null },
                  },
                },
                layer3: { ...api.sheetLayer3, lines: api.sheet.verdicts ?? [] },
              },
              deliveries: api.sheet.deliveries === undefined ? [] : api.sheet.deliveries,
              amountsWithheld: api.sheet.amountsWithheld,
            })
          : new Promise(() => {}),
  },
}));
vi.mock('../../documents/next/CanonicalDocumentPage', () => ({
  CanonicalDocumentPage: ({ documentId, embedded }: { documentId?: string; embedded?: boolean }) => (
    <div data-testid="formatted-document" data-id={documentId} data-embedded={embedded ? 'yes' : 'no'} />
  ),
}));

vi.mock('../../../services/api/orders', () => ({
  getOrder: () =>
    api.orderFails
      ? Promise.reject(api.orderFails)
      : Promise.resolve({
          id: 'o1',
          orderNumber: 'PO-14',
          providerName: 'Bodega Álvaro',
          wineName: 'Albariño',
          quantity: 12,
          ...api.orderOver,
        }),
}));

import ReceiptsNext, { PaperPane } from './ReceiptsNext';
import { isSignedUrlExpired } from './rc2-format';

function doc(over: Partial<ProcurementDocument>): ProcurementDocument {
  return {
    id: 'd1',
    doc_type: 'invoice',
    source_channel: 'email',
    doc_number: 'INV-88',
    doc_date: '2026-08-28',
    status: 'needs_review',
    // The document's OWN money, stated. `procurement_documents.currency` has
    // always been in the payload and this fixture simply never carried it,
    // which is why every figure this page printed wore a hardcoded dollar sign
    // (fixed 2026-09-06; `rc2-format.ts`'s `fmtMoney`). A fixture with no
    // currency now renders "(currency not recorded)", which is the honest
    // output and is asserted directly below.
    currency: 'USD',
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
    ...over,
  };
}

const line = {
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
  allowance: null,
  order_line_id: null,
};

let lastQc: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastQc = qc;
  return (
    <MemoryRouter>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
}

/**
 * The same wrapper, entered at a URL. `?doc=<id>` is the link the receiving
 * workspace hands a manager when it refuses a unit price, so the query string
 * is a real entry point and not decoration.
 */
function wrapperAt(entry: string) {
  return function Wrapped({ children }: { children: ReactNode }) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    lastQc = qc;
    return (
      <MemoryRouter initialEntries={[entry]}>
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  };
}

beforeEach(() => {
  window.localStorage.removeItem("receipts.doorWorklist.open");
  api.sealedChanges.mockReset();
  api.queue = [doc({})];
  api.verified = [];
  api.clean = [];
  api.unverified = { items: [] };
  api.detail = { document: doc({}), lines: [line], links: [] };
  api.detailFails = null;
  api.orderFails = null;
  api.orderOver = {};
  api.unverifiedFails = null;
  api.listFails = null;
  api.cleanPending = false;
  api.queuePending = false;
  api.verifiedPending = false;
  api.gate = Promise.resolve();
  api.doorPending = false;
  api.cleanFails = null;
  api.verifiedFails = null;
  api.restaurantId = 'rest-A';
  api.sheetLayer3 = null;
  api.sheet = {};
  api.sheetFails = false;
  api.linkLine.mockClear();
  api.parts = [];
  api.partsFails = null;
  api.lineParts.mockClear();
  api.editLine.mockReset();
  api.editLine.mockResolvedValue({
    line: { ...line, qty: 11 },
    tieOut: { computedLinesTotal: 202.4, tieOutDelta: -210.1, tiesOut: false },
  });
  api.verify.mockClear();
  api.role = 'manager';
  api.restateCurrency.mockReset();
  api.restateCurrency.mockResolvedValue({
    currency: 'TRY',
    previousCurrency: null,
    sentence:
      'Currency restated from NOT RECORDED (its money was withheld) to TRY. Its stated total of 412.50 is now TRY.',
    moneyRefiled: true,
    linesRefiled: 1,
    lineFailures: [],
  });
});

async function openFirstDoc() {
  fireEvent.click(await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')));
  await screen.findByLabelText('Quantity, line 1');
}

/**
 * Complete a `HoldToApprove` gesture by its keyboard path: Enter arms it (and
 * begins the mint, which is the whole point of the timing), Enter again
 * approves. The pointer path is a timed rAF hold and is not what these contracts
 * are about.
 */
function holdToApprove(name: RegExp) {
  const control = screen.getByRole('button', { name });
  fireEvent.keyDown(control, { key: 'Enter' });
  fireEvent.keyDown(control, { key: 'Enter' });
}

const cssOf = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8');
const receiptsCss = cssOf('pages/receipts/next/receipts.css');
const booksCss = cssOf('components/documents/books.css');

describe('what the reader could not read', () => {
  const unreadPaper = () => doc({ doc_type: 'unknown', extraction_confidence: 0, vendorName: null, doc_number: null } as Partial<ProcurementDocument>);

  it('an unread paper says so in the list and on its page, with Read again on both', async () => {
    api.queue = [unreadPaper(), doc({ id: 'd2', doc_number: 'INV-99' })];
    api.detail = { document: unreadPaper(), lines: [], links: [] };
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('Not read')).toBeInTheDocument();
    const again = screen.getAllByRole('button', { name: /^Read again/ });
    expect(again).toHaveLength(1);
    expect(again[0].closest('.bk-row')).toBeNull();
    fireEvent.click(screen.getByText('Sender not read'));
    expect(await screen.findByRole('button', { name: 'Read again' })).toBeInTheDocument();
    expect(screen.queryByText(/with difficulty|add up/)).toBeNull();
  });

  it('an unread quantity is not read, never 0, and a correction starts from there', async () => {
    const unread = { ...line, qty: 0, qty_bottles: 0 };
    const extracted = {
      lines: [{ lineNo: 1, qty: 0, packSize: 12, unitPrice: 18.4, lineTotal: 220.8, unreadQty: true }],
      fieldChecks: [{ lineNo: 1, field: 'qty', why: 'SYNTHETIC the quantity could not be read' }],
    };
    api.detail = { document: { ...doc({}), extracted }, lines: [unread], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const qty = screen.getByLabelText('Quantity, line 1') as HTMLInputElement;
    expect(qty.value).toBe('');
    expect(qty.placeholder).toBe('not read');
    expect(qty).toHaveAttribute('data-unsure');
    expect(screen.getByLabelText('Unit price, line 1')).not.toHaveAttribute('data-unsure');
    fireEvent.click(screen.getByRole('button', { name: 'Reader unsure' }));
    expect(screen.getByText(/SYNTHETIC the quantity could not be read/)).toBeInTheDocument();
    fireEvent.change(qty, { target: { value: '11' } });
    fireEvent.blur(qty);
    expect(screen.getByLabelText('Correction waiting to be sealed')).toHaveTextContent('Quantity: not read → 11');
    expect(screen.queryByRole('button', { name: /Undo quantity/ })).toBeNull();
  });

  it('a typed 0 is kept as 0 once it is saved, not shown as unread', async () => {
    const unread = { ...line, qty: 0, qty_bottles: 0 };
    const extracted = {
      lines: [{ lineNo: 1, qty: 0, packSize: 12, unitPrice: 18.4, lineTotal: 220.8, unreadQty: true }],
      fieldChecks: [{ lineNo: 1, field: 'qty', why: 'SYNTHETIC the quantity could not be read' }],
    };
    api.detail = { document: { ...doc({}), extracted }, lines: [unread], links: [] };
    api.editLine.mockResolvedValueOnce({ line: unread, tieOut: { computedLinesTotal: 220.8, tieOutDelta: null, tiesOut: null } });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const qty = screen.getByLabelText('Quantity, line 1') as HTMLInputElement;
    fireEvent.change(qty, { target: { value: '0' } });
    fireEvent.blur(qty);
    await screen.findByText(/Nothing has been written yet/);
    holdToApprove(/Hold to seal this correction/);
    await waitFor(() => expect((screen.getByLabelText('Quantity, line 1') as HTMLInputElement).value).toBe('0'));
    expect(screen.getByLabelText('Quantity, line 1')).not.toHaveAttribute('data-unsure');
  });

  it('a paper nothing was read from offers no confirm, says so, and keeps Read again', async () => {
    api.queue = [unreadPaper()];
    api.detail = { document: unreadPaper(), lines: [], links: [] };
    render(<ReceiptsNext />, { wrapper });
    fireEvent.click(await screen.findByText('Sender not read'));
    expect(await screen.findByText('Nothing was read from this paper, so there is nothing to confirm yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeInTheDocument();
    expect(screen.queryByText(/Swipe up to confirm/)).toBeNull();
  });
});

describe('ReceiptsNext', () => {
  it('r109 g2: a manager reads how exact the till cost is; staff see no strip and send no request', async () => {
    api.saleCostCoverage.mockClear();
    const { unmount } = render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByTestId('sale-cost-coverage')).toBeTruthy();
    expect(api.saleCostCoverage).toHaveBeenCalledWith(7);
    // r115-6: the under-cost row sits under it, for the same readers.
    expect(screen.getByTestId('under-cost')).toBeTruthy();
    expect(api.getUnderCost).toHaveBeenCalledWith(7, api.restaurantId);
    unmount();
    api.saleCostCoverage.mockClear();
    api.getUnderCost.mockClear();
    api.role = 'staff';
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.queryByTestId('sale-cost-coverage')).toBeNull();
    expect(api.saleCostCoverage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('under-cost')).toBeNull();
    expect(api.getUnderCost).not.toHaveBeenCalled();
  });

  it('edits a line in place and shows the recomputed tie-out immediately', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const qty = screen.getByLabelText('Quantity, line 1');
    fireEvent.change(qty, { target: { value: '11' } });
    fireEvent.blur(qty);
    // A moved cell is a PENDING correction, not a write (founder, 2026-09-06).
    expect(await screen.findByText(/Nothing has been written yet/)).toBeTruthy();
    expect(api.editLine).not.toHaveBeenCalled();
    holdToApprove(/Hold to seal this correction/);
    await waitFor(() =>
      expect(api.mintLineEditSeal).toHaveBeenCalledWith('d1', 'l1', { qty: 11 }),
    );
    await waitFor(() =>
      expect(api.editLine).toHaveBeenCalledWith('d1', 'l1', { qty: 11 }, 'seal-edit'),
    );
    await waitFor(() => expect(container.textContent).toContain('off by $210.10'));
  });

  describe('a printed price basis is said under the unit price', () => {
    it('reads "per 12 bottles" on a line priced per twelve, and nothing on a plain line', async () => {
      const based = { ...line, id: 'l4', line_no: 1, uom: 'bottle', qty: 12, pack_size: 1, qty_bottles: 12, unit_price: 142, line_total: 142, price_base_qty: 12, price_base_uom: 'bottle' };
      const plain = { ...line, id: 'l5', line_no: 2, uom: 'bottle', qty: 3, pack_size: 1, qty_bottles: 3 };
      api.detail = { document: doc({}), lines: [based, plain], links: [] };
      render(<ReceiptsNext />, { wrapper });
      await openFirstDoc();
      const notes = screen.getAllByTestId('line-price-base');
      expect(notes).toHaveLength(1);
      expect(notes[0].textContent).toBe('per 12 bottles');
    });
  });

  describe('a case line takes its bottles per case', () => {
    const caseLine = { ...line, id: 'l2', line_no: 1, description: 'SYN Zeytinyağı koli', uom: 'case', qty: 2, pack_size: 1, qty_bottles: 2 };
    const bottleLine = { ...line, id: 'l3', line_no: 2, description: 'SYN Domates', uom: 'bottle', qty: 10, pack_size: 1, qty_bottles: 10 };

    it('shows the unit word after the quantity, and a pack cell only on a case line', async () => {
      api.detail = { document: doc({}), lines: [caseLine, bottleLine], links: [] };
      render(<ReceiptsNext />, { wrapper });
      await openFirstDoc();
      const units = screen.getAllByTestId('line-unit').map((n) => n.textContent);
      expect(units).toEqual(['cases', 'bottles']);
      expect(screen.getByLabelText('Bottles per case, line 1')).toBeTruthy();
      expect(screen.queryByLabelText('Bottles per case, line 2')).toBeNull();
      // The phone prints each figure under its head (W35): the pack carries "Per".
      expect((screen.getByLabelText('Bottles per case, line 1').closest('td') as HTMLElement).dataset.label).toBe('Per');
    });

    it('commits 6 as a sealed packSize edit', async () => {
      api.detail = { document: doc({}), lines: [caseLine, bottleLine], links: [] };
      render(<ReceiptsNext />, { wrapper });
      await openFirstDoc();
      const pack = screen.getByLabelText('Bottles per case, line 1');
      fireEvent.change(pack, { target: { value: '6' } });
      fireEvent.blur(pack);
      expect(await screen.findByText(/Nothing has been written yet/)).toBeTruthy();
      expect(api.editLine).not.toHaveBeenCalled();
      holdToApprove(/Hold to seal this correction/);
      await waitFor(() =>
        expect(api.mintLineEditSeal).toHaveBeenCalledWith('d1', 'l2', { packSize: 6 }),
      );
      await waitFor(() =>
        expect(api.editLine).toHaveBeenCalledWith('d1', 'l2', { packSize: 6 }, 'seal-edit'),
      );
    });

    it('refuses a pack that is not a whole number of at least one, and stages nothing', async () => {
      api.detail = { document: doc({}), lines: [caseLine], links: [] };
      render(<ReceiptsNext />, { wrapper });
      await openFirstDoc();
      const pack = screen.getByLabelText('Bottles per case, line 1');
      for (const bad of ['0', '2.5', '-3']) {
        fireEvent.change(pack, { target: { value: bad } });
        fireEvent.blur(pack);
        expect(pack.getAttribute('aria-invalid')).toBe('true');
      }
      expect(screen.queryByText(/Nothing has been written yet/)).toBeNull();
      expect(api.editLine).not.toHaveBeenCalled();
    });
  });

  it('locks the lines of a verified document, with the reason in words', async () => {
    api.queue = [doc({ status: 'verified' as ProcurementDocument['status'] })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    // readOnly, not disabled — the figures stay reachable to assistive tech
    expect(screen.getByLabelText('Quantity, line 1')).toHaveAttribute('readonly');
    expect(screen.getByText(/record a dispute leans on/)).toBeInTheDocument();
    // no ceremony on a verified document
    expect(screen.queryByText('Swipe up to confirm')).not.toBeInTheDocument();
  });

  it('shows a verified paper its seal changes to an owner or manager, and asks the gateway', async () => {
    api.sealedChanges.mockResolvedValue({
      status: 'verified', currency: 'EUR', orders: ['o1'], deliveries: 0, otherPapers: 0, stockValueDelta: '2', bottles: 1, salesCostDelta: '0', sales: 0, notKnown: 0,
    });
    api.queue = [doc({ status: 'verified' as ProcurementDocument['status'] })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(api.sealedChanges).toHaveBeenCalledWith('d1'));
    expect(screen.getByText('What verifying its delivery changed')).toBeInTheDocument();
  });

  it('never asks for, or shows, what sealing changed to staff: no part, no refused request', async () => {
    api.role = 'staff';
    api.queue = [doc({ status: 'verified' as ProcurementDocument['status'] })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(api.sealedChanges).not.toHaveBeenCalled();
    expect(screen.queryByText('What verifying its delivery changed')).toBeNull();
    expect(screen.queryByTestId('sealed-changes')).toBeNull();
  });

  it('the ceremony fires verify via the keyboard hold and says what it asserts', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.getByText(/does not accept charges or touch stock/)).toBeInTheDocument();
    const handle = screen.getByRole('button', { name: /Swipe up to confirm/ });
    fireEvent.keyDown(handle, { key: ' ' });
    // The seal is minted when the gesture BEGINS, and the write carries it back.
    await waitFor(() => expect(api.mintVerifySeal).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith('d1', 'seal-verify'), {
      timeout: 3000,
    });
  });

  it('deliveries without paperwork share the surface', async () => {
    api.unverified = {
      items: [{ orderId: 'o9', orderNumber: 'PO-9', providerId: 'p1', providerName: 'Acme Wines', countedQtyBottles: 24, countedAt: '', ageHours: 5, severity: 'fresh' }],
    };
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('1 with no paper · oldest today')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^At the door/ }));
    expect(screen.getByTestId('door-row')).toHaveTextContent('Acme WinesPO-9 · 24 counted · today');
  });

  it('the door strip says neither "btl" nor a slice of the order id (W38)', async () => {
    api.unverified = {
      items: [{ orderId: 'o9abcdef-1234', orderNumber: null, countedQtyBottles: 6, countedAt: '', ageHours: 2, severity: 'fresh' }],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: /^At the door/ }));
    expect(await screen.findByText(/an order with no number · 6 counted · today/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('btl');
    expect(container.textContent).not.toContain('o9abcdef');
  });

  it('a null tie-out is untestable, never a pass or a fail', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByLabelText('Papers to check');
    await waitFor(() => expect(container.textContent).toContain('No stated total'));
    await openFirstDoc();
    expect(container.textContent).toContain('No stated total to test the lines against.');
  });

  /* ─── R1 — the page must show the paper it asks a human to certify ─────── */

  it('renders the stored scan from the DETAIL response, not the list row', async () => {
    // The gateway signs `imageUrl` only inside the detail handler
    // (documents.controller.ts:189-203). The list row never carries one, which
    // is why the old `doc.imageUrl` gate never fired. Since the 2026-10-01
    // walk-through (W2) the pane is brought on demand from the formatted sheet
    // (`OriginalPane` reuses `PaperPane`), so the pane is asserted directly.
    render(
      <PaperPane
        doc={doc({ storage_path: 'r/1/inv.jpg', imageUrl: 'https://signed.example/inv.jpg?token=x' })}
        detailKnown
        fetchedAt={Date.now()}
        onRefresh={() => {}}
        refreshing={false}
      />,
      { wrapper },
    );
    const img = await screen.findByAltText('Stored document');
    expect(img).toHaveAttribute('src', 'https://signed.example/inv.jpg?token=x');
    expect(screen.getByText('Open the paper ↗')).toHaveAttribute(
      'href',
      'https://signed.example/inv.jpg?token=x',
    );
  });

  it('the review card does not restate the paper or the money the sheet above shows', async () => {
    // Founder, 2026-10-01 (W2): "Sheet first, card trimmed". The paper and the
    // stated total belong to the formatted sheet; a second copy in the card
    // squeezed the lines into half the width.
    api.detail = {
      document: doc({ storage_path: 'r/1/inv.jpg', imageUrl: 'https://signed.example/inv.jpg?token=x' }),
      lines: [line],
      links: [],
    };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.getByRole('heading', { name: 'Check and correct' })).toBeInTheDocument();
    expect(screen.queryByAltText('Stored document')).not.toBeInTheDocument();
    expect(screen.queryByText('Open the paper ↗')).not.toBeInTheDocument();
  });

  it('names each part of the card, and the pairing check sits with the order', async () => {
    // Founder, 2026-10-01 (W9/W10): "every component and detail can be read
    // easily … clear divisions".
    api.detail = { document: doc({}), lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const parts = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(parts).toEqual(['Lines', 'Order', 'Money', 'Confirm']);
    const order = screen.getByRole('heading', { name: 'Order' }).closest('.rc-part')!;
    expect(order).toHaveTextContent('Check line pairing');
    const lines = screen.getByRole('heading', { name: 'Lines' }).closest('.rc-part')!;
    expect(lines).not.toHaveTextContent('Check line pairing');
  });

  it('an aged-out signed link says it aged out instead of rendering a dead image', async () => {
    // The gateway signs for 3600s (documents.controller.ts:195). Past that the
    // link is spent, and a spent link must not render as a broken image — on
    // this screen that reads as "there is no paper".
    expect(isSignedUrlExpired(Date.now(), Date.now())).toBe(false);
    expect(isSignedUrlExpired(Date.now() - 3_600_000, Date.now())).toBe(true);
    // fetchedAt of 0 means "never fetched", which is not "expired".
    expect(isSignedUrlExpired(0, Date.now())).toBe(false);

    render(
      <PaperPane
        doc={doc({ storage_path: 'r/1/inv.jpg', imageUrl: 'https://signed.example/inv.jpg' })}
        detailKnown
        fetchedAt={Date.now() - 3_600_000}
        onRefresh={() => {}}
        refreshing={false}
      />,
      { wrapper },
    );
    expect(screen.queryByAltText('Stored document')).not.toBeInTheDocument();
    expect(screen.getByText(/aged out/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fetch a fresh link/ })).toBeInTheDocument();
  });

  it('distinguishes "no file was stored" from "the link could not be made"', async () => {
    const pane = (d: ReturnType<typeof doc>) => (
      <PaperPane doc={d} detailKnown fetchedAt={Date.now()} onRefresh={() => {}} refreshing={false} />
    );
    const view = render(pane(doc({ storage_path: null, source_channel: 'edi' })), { wrapper });
    expect(await screen.findByText(/No file was stored for this document/)).toBeInTheDocument();
    view.unmount();

    render(pane(doc({ storage_path: 'r/1/inv.jpg', imageUrl: null })), { wrapper });
    expect(await screen.findByText(/a viewing link could not be created/)).toBeInTheDocument();
  });

  /* ─── R2 — tenant keying ──────────────────────────────────────────────── */

  it('every list query key carries the active restaurant id', async () => {
    render(<ReceiptsNext />, { wrapper });
    await screen.findByLabelText('Papers to check');
    await waitFor(() => expect(lastQc.getQueryCache().getAll().length).toBeGreaterThan(2));
    const keys = lastQc.getQueryCache().getAll().map((q) => q.queryKey as unknown[]);
    for (const name of ['queue', 'verified', 'unverified-deliveries']) {
      const k = keys.find((key) => key[0] === 'receipts-next' && key[1] === name);
      expect(k, `no ${name} query key`).toBeTruthy();
      expect(k, `${name} key does not carry the tenant`).toContain('rest-A');
    }
  });

  it('no restaurant means the queue is unknown, not caught up', async () => {
    api.restaurantId = null;
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText(/No restaurant is selected/)).toBeInTheDocument();
    expect(screen.queryByText(/^(Nothing to check\. Every paper is confirmed\.|Add your first paper)$/)).not.toBeInTheDocument();
    // and no unkeyed bucket was created for the tenant-scoped lists
    const keys = lastQc.getQueryCache().getAll().map((q) => q.queryKey as unknown[]);
    expect(keys.some((k) => k[0] === 'receipts-next' && k.includes(''))).toBe(false);
  });

  /* ─── R3 — three honesty defects ──────────────────────────────────────── */

  it('a full queue window renders as a floor, not a total', async () => {
    api.queue = Array.from({ length: 100 }, (_, i) => doc({ id: `d${i}`, doc_number: `INV-${i}` }));
    const { container } = render(<ReceiptsNext />, { wrapper });
    await waitFor(() => expect(container.textContent).toContain('≥100 to check'));
  });

  it('a failed detail fetch says the failure, and never claims an empty invoice', async () => {
    api.detailFails = Object.assign(new Error('Request failed with status code 503'), {
      response: { status: 503, data: { message: 'documents backend is down' } },
    });
    const { container } = render(<ReceiptsNext />, { wrapper });
    fireEvent.click(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')),
    );
    await waitFor(() => expect(container.textContent).toContain('documents backend is down'));
    expect(container.textContent).toContain('unknown, not empty');
    expect(container.textContent).not.toContain('No lines were extracted');
  });

  it('no confirm over unread lines: a failed detail disables the swipe and says why (W18)', async () => {
    api.detailFails = Object.assign(new Error('Request failed with status code 503'), {
      response: { status: 503, data: { message: 'documents backend is down' } },
    });
    const { container } = render(<ReceiptsNext />, { wrapper });
    fireEvent.click(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')),
    );
    await waitFor(() => expect(container.textContent).toContain('documents backend is down'));
    expect(screen.getByRole('button', { name: /Swipe up to confirm/ })).toBeDisabled();
    expect(screen.getByTestId('confirm-waits')).toHaveTextContent('They could not be read');
    // r110: the sentence sits BELOW the handle, so it leaves without moving it.
    expect(
      screen.getByRole('button', { name: /Swipe up to confirm/ }).compareDocumentPosition(screen.getByTestId('confirm-waits')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('a failed uncounted-deliveries query is surfaced, not read as a caught-up door', async () => {
    api.unverifiedFails = new Error('receiving endpoint 500');
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByLabelText('Papers to check');
    await waitFor(() =>
      expect(container.textContent).toContain('the deliveries counted at the door'),
    );
    // only a failure says unknown (r110 g2)
    expect(await screen.findByText(/^Unknown, the list did not answer/)).toBeTruthy();
  });

  /* ─── R4 — the confidence the screen asks trust in ────────────────────── */

  it('says how sure the reader was, and says so when nothing was recorded (W23)', async () => {
    api.detail = { document: doc({ extraction_confidence: 0.82 }), lines: [line], links: [] };
    const view = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    // ADR 0104 D4: an ordinary reading says nothing, and never a percentage.
    expect(await screen.findByRole('heading', { name: 'Lines' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d\s*%\s*sure/);
    expect(document.body.textContent).not.toContain('The reader');
    view.unmount();

    api.detail = { document: doc({ extraction_confidence: 0.42 }), lines: [line], links: [] };
    const weak = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(
      await screen.findByText('The reader read this with difficulty. Check the figures against the paper.'),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/42\s*%/);
    weak.unmount();

    api.detail = { document: doc({ extraction_confidence: null }), lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText('The reader recorded no confidence for this document.')).toBeInTheDocument();
  });

  /* ─── R5 — an auto-applied pairing is inspectable and undoable ─────────── */

  it('a paired line names its target and can be unlinked', async () => {
    api.detail = {
      document: doc({}),
      lines: [{ ...line, order_line_id: 'ol-abcdef12-9', match_method: 'vendor_sku', match_confidence: 0.97 }],
      links: [],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(container.textContent).toContain('Albariño'));
    // W37 (2026-10-01): no database id, no wine word, certainty as a sentence.
    const cell = container.querySelector('td[data-cell="order"]')!;
    expect(cell.textContent).toContain("Albariño · 12 ordered · matched by the supplier's code");
    expect(cell.textContent).not.toContain('ol-abcde');
    expect(cell.textContent).not.toContain('confidence');
    // W6 (2026-10-01): the method in words, the column named for what it holds.
    expect(container.textContent).toContain("matched by the supplier's code");
    expect(container.textContent).not.toContain('vendor_sku');
    expect(screen.getByRole('columnheader', { name: 'Order line' })).toBeInTheDocument();
    // W37: each Unlink names its line, and sits on its own line under the sentence.
    const unlink = screen.getByRole('button', { name: 'Unlink line 1 from the order' });
    expect(unlink.querySelector('.mdv-act__label')?.textContent).toBe('Unlink');
    expect(unlink.parentElement?.tagName).toBe('DIV');
    expect(unlink.parentElement?.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(unlink);
    await waitFor(() => expect(api.linkLine).toHaveBeenCalledWith('d1', 'l1', null));
  });

  it('r111 g5: a manager is offered Split into goods on a whole-bottle line only', async () => {
    api.detail = {
      document: doc({}),
      lines: [
        line,
        { ...line, id: 'l2', line_no: 2, qty_bottles: 1 },
        { ...line, id: 'l4', line_no: 4, uom: 'keg', qty_bottles: 4 },
      ],
      links: [],
    };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByRole('button', { name: 'Split line 1 into goods' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Split line 2 into goods' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Split line 4 into goods' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Split line 1 into goods' }));
    expect(await screen.findByRole('group', { name: 'Split line 1 into goods' })).toBeInTheDocument();
    await waitFor(() => expect(api.splitChoices).toHaveBeenCalledWith('d1'));
  });

  it('r111 g5: staff are never offered a split and never read the parts', async () => {
    api.role = 'staff';
    api.detail = { document: doc({}), lines: [line], links: [] };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(container.textContent).toContain('Albariño'));
    expect(screen.queryByRole('button', { name: /into goods/ })).toBeNull();
    expect(api.lineParts).not.toHaveBeenCalled();
  });

  it('r111 g5: a split line hides its own pairing and lists its parts; a failed parts read is said and offers no split', async () => {
    api.detail = { document: doc({}), lines: [{ ...line, order_line_id: 'ol-1' }], links: [] };
    api.parts = [
      { lineNo: 1, partNo: 1, inventoryId: null, orderLineId: 'ol-a', qtyBottles: 6, amount: '110.40', amountSource: 'shared', allowance: null, deposit: null },
      { lineNo: 1, partNo: 2, inventoryId: null, orderLineId: 'ol-b', qtyBottles: 6, amount: '110.40', amountSource: 'shared', allowance: null, deposit: null },
    ];
    const { container, unmount } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const cell = container.querySelector('td[data-cell="order"]')!;
    await waitFor(() => expect(cell.textContent).toContain('split into 2 goods, each on its own order line below'));
    expect(cell.textContent).not.toContain('ordered');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    unmount();

    api.parts = [];
    api.partsFails = { response: { status: 500, data: { message: "This paper's splits could not be read (down)" } } };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/This paper's splits could not be read \(down\)\. A mixed line may show as/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /into goods/ })).toBeNull();
  });

  it('a paired line whose order cannot be read says so, naming no wine and no id (W37)', async () => {
    api.orderFails = new Error('500');
    api.detail = {
      document: doc({}),
      lines: [{ ...line, order_line_id: 'ol-abcdef12-9', match_method: 'description', match_confidence: 0.94 }],
      links: [],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const cell = () => container.querySelector('td[data-cell="order"]')!;
    await waitFor(() =>
      expect(cell().textContent).toContain(
        'paired with the order, which could not be read to name the item · matched by the description',
      ),
    );
    expect(cell().textContent).not.toMatch(/wine|ol-abcde/);
  });

  it('a weakly paired line says to check it, with no percentage (ADR 0104 D4)', async () => {
    api.detail = {
      document: doc({}),
      lines: [{ ...line, order_line_id: 'ol-abcdef12-9', match_method: 'description', match_confidence: 0.41 }],
      links: [],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const cell = () => container.querySelector('td[data-cell="order"]')!;
    await waitFor(() => expect(cell().textContent).toContain('matched by the description · a weak match, check it'));
    expect(cell().textContent).not.toMatch(/\d\s*%/);
  });

  it('a paired line with no recorded method, certainty or item name says each in words (W37)', async () => {
    api.orderOver = { wineName: undefined, quantity: undefined };
    api.detail = {
      document: doc({}),
      lines: [{ ...line, order_line_id: 'ol-abcdef12-9', match_method: null, match_confidence: null }],
      links: [],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const cell = () => container.querySelector('td[data-cell="order"]')!;
    await waitFor(() =>
      expect(cell().textContent).toContain(
        'the order does not name the item · — ordered · how it was matched is not recorded · certainty not recorded',
      ),
    );
  });

  it('an unpaired line says it has no order line yet, not a bare dash', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(container.textContent).toContain('no order line yet');
  });

  /* ─── R6 — the server's own words, and the pre-edit figure ────────────── */

  it("a rejected edit shows the server's sentence, not a hardcoded one", async () => {
    api.editLine.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 409'), {
        response: { status: 409, data: { message: 'Only a document awaiting review can be edited — this one is verified.' } },
      }),
    );
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const qty = screen.getByLabelText('Quantity, line 1');
    fireEvent.change(qty, { target: { value: '11' } });
    fireEvent.blur(qty);
    await screen.findByText(/Nothing has been written yet/);
    holdToApprove(/Hold to seal this correction/);
    expect(await screen.findByText(/Only a document awaiting review can be edited/)).toBeInTheDocument();
  });

  it('keeps the extracted figure beside a corrected cell, with an undo', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const qty = screen.getByLabelText('Quantity, line 1');
    fireEvent.change(qty, { target: { value: '11' } });
    fireEvent.blur(qty);
    await screen.findByText(/Nothing has been written yet/);
    holdToApprove(/Hold to seal this correction/);
    await waitFor(() => expect(api.editLine).toHaveBeenCalled());
    expect(await screen.findByText(/extracted 12/)).toBeInTheDocument();
    const undo = screen.getByRole('button', { name: /Undo quantity on line 1/ });
    api.editLine.mockClear();
    fireEvent.click(undo);
    // The undo is a correction like any other: it stages, and the hold sends it.
    await screen.findByText(/Nothing has been written yet/);
    holdToApprove(/Hold to seal this correction/);
    await waitFor(() =>
      expect(api.editLine).toHaveBeenCalledWith('d1', 'l1', { qty: 12 }, 'seal-edit'),
    );
  });
});

/**
 * RULE 3, AND THE MONEY THAT NAMES ITS CURRENCY — founder, 2026-09-06.
 *
 * The page printed a hardcoded `$` on every figure until this pass, including
 * on the two TRY invoices production already holds. These pin the three things
 * that had to become true: money states its currency, a HELD document says so
 * in the server's own words, and the deliberate change is a manager's act that
 * staff can see and cannot take.
 */
describe('ReceiptsNext — what money this invoice is in', () => {
  it('prints the DOCUMENT\'s own currency, not a dollar sign', async () => {
    api.queue = [doc({ currency: 'TRY', total: 412.5 })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(container.textContent).toContain('filed in Turkish lira (TRY)');
    expect(container.textContent).not.toContain('$412.50');
  });

  it('says "currency not recorded" rather than assuming one', async () => {
    api.queue = [doc({ currency: null, total: 412.5 })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(container.textContent).toContain('412.50 (currency not recorded)');
    expect(container.textContent).toContain('nothing on this document is priced');
  });

  it('renders the HOLD in the server\'s own words, verbatim', async () => {
    const held =
      'MONEY HELD, NOT FILED. This document would be filed under USD, and the model read "\u20BA" at beside the grand total, which is TRY and not USD.';
    api.queue = [doc({ currency: null, total: null, notes: held })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    // Both currencies AND the location, because the client cannot reconstruct
    // any of the three.
    expect(container.textContent).toContain('MONEY HELD, NOT FILED');
    expect(container.textContent).toContain('beside the grand total');
  });

  it('restates the currency and shows what the server said moved', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    fireEvent.change(screen.getByLabelText("Currency this invoice is denominated in"), {
      target: { value: 'TRY' },
    });
    holdToApprove(/Hold to file this invoice in TRY/);
    await waitFor(() => expect(api.mintCurrencySeal).toHaveBeenCalledWith('d1', 'TRY'));
    await waitFor(() =>
      expect(api.restateCurrency).toHaveBeenCalledWith('d1', 'TRY', undefined, 'seal-currency'),
    );
    expect(await screen.findByText(/Currency restated from NOT RECORDED/)).toBeTruthy();
  });

  it('disables the control for staff WITH the sentence, and never hides it', async () => {
    api.role = 'staff';
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    // The fold never hides the act: staff see the opener too (W9).
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    // Visible, and refused in words that name who can do it.
    const picker = screen.getByLabelText("Currency this invoice is denominated in");
    expect((picker as HTMLSelectElement).disabled).toBe(true);
    expect(container.textContent).toContain('You are signed in as staff at this house');
    expect(container.textContent).toContain('Ask a manager or an owner');
    expect(api.restateCurrency).not.toHaveBeenCalled();
  });

  it('says a failed restatement failed, in the gateway\'s words', async () => {
    api.restateCurrency.mockRejectedValue({
      response: { status: 500, data: { message: 'the change could not be recorded' } },
    });
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    fireEvent.change(screen.getByLabelText("Currency this invoice is denominated in"), {
      target: { value: 'EUR' },
    });
    holdToApprove(/Hold to file this invoice in EUR/);
    expect(await screen.findByText(/the change could not be recorded/)).toBeTruthy();
  });

  it('folds a filed, unheld currency to one line, and "Keep" folds it back (W9)', async () => {
    api.queue = [doc({ currency: 'TRY', total: 412.5 })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.getByLabelText('What money this invoice is in')).toHaveTextContent(
      "This invoice’s money is filed in Turkish lira (TRY).",
    );
    expect(screen.queryByLabelText('Currency this invoice is denominated in')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    expect(screen.getByLabelText('Currency this invoice is denominated in')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep TRY' }));
    expect(screen.queryByLabelText('Currency this invoice is denominated in')).toBeNull();
  });

  it('moves focus with the fold: into the picker on open, back to "Change" on keep (W12)', async () => {
    api.queue = [doc({ currency: 'TRY', total: 412.5 })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    expect(screen.getByLabelText('Currency this invoice is denominated in')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Keep TRY' }));
    expect(screen.getByRole('button', { name: 'Change the currency' })).toHaveFocus();
  });

  it('never folds a held document: the hold and the changer show at once (W9)', async () => {
    const held = 'MONEY HELD, NOT FILED. This document would be filed under USD.';
    api.queue = [doc({ currency: 'USD', total: 412.5, notes: held })];
    api.detail = { document: api.queue[0], lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(screen.getByLabelText('Currency this invoice is denominated in')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the currency' })).toBeNull();
  });
});


/**
 * THE DEEP LINK — `?doc=<id>`.
 *
 * [[receiving]] refuses a keyed-in unit price for an invoice whose money is
 * held and links here so the manager can restate or confirm the currency
 * (founder, 2026-09-06 batch 64; batch 66's *"Two screens, for now"* is what
 * keeps the act on this page rather than inside the receiving workspace). The
 * audit of `6c0933d3` found the behaviour correct by inspection and untested:
 * a link that lands on the queue without opening the document names an act the
 * reader then has to go and find.
 */
describe('ReceiptsNext — formatted sheet on the right', () => {
  it('places the canonical document beside the selected receipt', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const sheet = await screen.findByTestId('formatted-document');
    expect(sheet).toHaveAttribute('data-id', 'd1');
    expect(sheet).toHaveAttribute('data-embedded', 'yes');
    expect(screen.getByLabelText('Formatted document')).toBeInTheDocument();
  });
});

describe('ReceiptsNext — the formatted document holds its room (perf-p13-2, CLS)', () => {
  it('draws the frame with its held height, and the document lands inside it', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    fireEvent.click(await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')));
    // Synchronously after the click: the frame is drawn at once with its held
    // height, whether or not the lazy chunk has resolved (a cached chunk makes
    // the fallback line unobservable here, so the class and the rule are what
    // is pinned).
    const frame = container.querySelector('[aria-label="Formatted document"]')!;
    expect(frame.className).toContain('rc-fmt-hold');
    const css = [...container.querySelectorAll('style')].map((x) => x.textContent).join('');
    expect(css).toMatch(/\.rc-fmt-hold \{ min-height: 566px \}/);
    expect(css).toMatch(/min-width: 640px\) \{ \.rc-fmt-hold \{ min-height: 674px \}/);
    // The document is then drawn inside the same frame.
    const sheet = await screen.findByTestId('formatted-document');
    expect(frame.contains(sheet)).toBe(true);
  });
});

describe('ReceiptsNext — the detail column has its settled width from first paint (perf-p14-2, CLS)', () => {
  const grid = (c: HTMLElement) => c.querySelector('[aria-label="Document detail"]')!.parentElement!;

  it('a ?doc= link draws the one-column layout before the queue has answered, and keeps it', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=d1') });
    expect(grid(container).dataset.open).toBe('true');
    await screen.findByLabelText('Quantity, line 1');
    expect(grid(container).dataset.open).toBe('true');
  });

  it('a link that names nothing here gives the queue its column back once every list has answered', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=not-a-document') });
    await screen.findByTestId('doc-not-here');
    expect(grid(container).dataset.open).toBeUndefined();
  });

  it('with no link the two-column layout is unchanged', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? ''));
    expect(grid(container).dataset.open).toBeUndefined();
  });
});

describe('ReceiptsNext — ?doc=<id> opens that document', () => {
  it('opens the document named in the query string, without a click', async () => {
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=d1') });
    // The line editor is only rendered for an OPEN document, so finding it is
    // the assertion that the deep link selected one.
    expect(await screen.findByLabelText('Quantity, line 1')).toBeTruthy();
  });

  it('lands on the queue, opening nothing, when the id names no document here', async () => {
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=not-a-document') });
    // The queue still renders; nothing is opened, and nothing throws.
    await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? ''));
    expect(screen.queryByLabelText('Quantity, line 1')).toBeNull();
  });

  it('does not fight a person who then opens a different row', async () => {
    // Seeded ONCE from the URL: re-selecting from the query string on every
    // render would take the choice back off the reader.
    api.queue = [doc({}), doc({ id: 'd2', doc_number: 'INV-99' })];
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=d1') });
    await screen.findByLabelText('Quantity, line 1');
    fireEvent.click(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-99/.test(el?.textContent ?? '')),
    );
    await waitFor(() => expect(screen.getAllByText(/INV-99/).length).toBeGreaterThan(0));
  });
});

/* ─── walk-through RECEIPTS-W44 — papers that read cleanly ─────────────── */

describe('ReceiptsNext — papers that read cleanly reach a swipe (W44)', () => {
  const row = (re: RegExp) => (_: string, el: Element | null) =>
    /^bk-(name|sub)$/.test(el?.className ?? '') && re.test(el?.textContent ?? '');

  it('lists them after the papers that need a look, under their own heading, and counts them apart', async () => {
    api.clean = [doc({ id: 'c1', doc_number: 'INV-CLEAN', status: 'received' })];
    const { container } = render(<ReceiptsNext />, { wrapper });
    const heading = await screen.findByRole('heading', { name: /Read cleanly, confirm when ready 1/ });
    const needsLook = await screen.findByText(row(/INV-88/));
    const clean = screen.getByText(row(/INV-CLEAN/));
    // Order on the page: the paper that needs a look, then the heading, then the clean one.
    expect(needsLook.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(clean) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).toMatch(/1 to check · 1 read cleanly · /);
  });

  it('while papers need a look, a long clean list is one row with its count that opens; j stays on what shows', async () => {
    api.clean = Array.from({ length: 5 }, (_, i) => doc({ id: `c${i}`, doc_number: `INV-CLEAN-${i}`, status: 'received' }));
    render(<ReceiptsNext />, { wrapper });
    const toggle = await screen.findByRole('button', { name: /Read cleanly, confirm when ready 5/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(row(/INV-CLEAN-0/))).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getAllByText(row(/INV-CLEAN-/)).length).toBeGreaterThanOrEqual(5);
    fireEvent.click(toggle);
    // It folds shut before it leaves; nothing in it can be reached meanwhile.
    expect(screen.queryByRole('button', { name: /INV-CLEAN-0/ })).toBeNull();
    await waitFor(() => expect(screen.queryByText(row(/INV-CLEAN-0/))).toBeNull());
  });

  it('says once that a paper was not read, and still says a read paper has no date', async () => {
    api.queue = [
      doc({ id: 'u1', doc_type: 'unknown', status: 'needs_review', extraction_confidence: 0, doc_number: null, doc_date: null, total: null }),
      doc({ id: 'u2', doc_number: 'INV-NODATE', doc_date: null }),
    ];
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(row(/INV-NODATE/));
    const subs = [...container.querySelectorAll('.bk-sub')].map((el) => el.textContent);
    expect(subs.filter((t) => /No date read/.test(t ?? ''))).toHaveLength(1);
    expect(screen.getByText('Not read')).toBeInTheDocument();
  });

  it('with nothing else to check, a long clean list shows whole', async () => {
    api.queue = [];
    api.clean = Array.from({ length: 5 }, (_, i) => doc({ id: `c${i}`, doc_number: `INV-CLEAN-${i}`, status: 'received' }));
    render(<ReceiptsNext />, { wrapper });
    expect((await screen.findAllByText(row(/INV-CLEAN-/))).length).toBeGreaterThanOrEqual(5);
    expect(screen.queryByRole('button', { name: /Read cleanly/ })).toBeNull();
  });

  it("leaves out the house's own papers: a door count is not a vendor's paper", async () => {
    api.clean = [
      { ...doc({ id: 'c1', doc_number: 'INV-CLEAN', status: 'received' }), direction: 'issued_by_vendor' } as ProcurementDocument,
      { ...doc({ id: 'c2', doc_number: 'DOOR-COUNT', status: 'received' }), direction: 'issued_by_us' } as ProcurementDocument,
    ];
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByRole('heading', { name: /Read cleanly, confirm when ready 1$/ });
    expect(container.textContent).not.toContain('DOOR-COUNT');
  });

  it('does not say "caught up" while clean papers still wait for a swipe', async () => {
    api.queue = [];
    api.clean = [doc({ id: 'c1', doc_number: 'INV-CLEAN', status: 'received' })];
    const { container } = render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('Nothing needs a look.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/Every paper is confirmed/);
  });

  it('says "Reading…", not "caught up", while the clean papers are still being read (W48)', async () => {
    api.queue = [];
    api.cleanPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('Reading…', { selector: 'p' })).toBeTruthy();
    expect(container.textContent).toMatch(/0 to check/);
    expect(container.textContent).not.toMatch(/Every paper is confirmed/);
    expect(screen.queryByText('Nothing needs a look.')).toBeNull();
  });

  it('says "Reading…", not "caught up", while the door count is still being read (W50b)', async () => {
    api.queue = [];
    api.clean = [];
    api.doorPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('Reading…', { selector: 'p' })).toBeTruthy();
    // r106: a pending read is not a failure and moves nothing (CLS). A read still
    // in flight says reading (r112 F9), and the queue's sentence must not claim
    // the paper trail is caught up.
    expect(screen.queryByText(/Deliveries counted at the door: unknown/)).toBeNull();
    expect(screen.queryByText(/^Unknown, the list/)).toBeNull();
    expect(screen.getByTestId('door-strip').querySelector('.bk-sub')?.textContent === 'Reading…').toBeTruthy();
    expect(container.textContent).not.toMatch(/Every paper is confirmed/);
  });

  it('a FAILED door read still says unknown (ADR 0020); a pending one draws no line above the grid (r106 CLS)', async () => {
    api.queue = [];
    api.clean = [];
    api.unverifiedFails = new Error('receiving endpoint 500');
    render(<ReceiptsNext />, { wrapper });
    // The door strip says it in DoorWorklist's words now (r112 invoices-r112-5).
    expect(await screen.findByText(/^Unknown, the list did not answer/)).toBeTruthy();
  });

  it('pending then an empty answer: the same nodes sit above the grid, so its top never moves (r106 CLS)', async () => {
    api.queue = [];
    api.clean = [];
    const above = (container: HTMLElement) => {
      const g = container.querySelector('.rc-grid');
      let n = 0;
      for (let e = g?.previousElementSibling; e; e = e.previousElementSibling) n++;
      return n;
    };
    api.doorPending = true;
    const pending = render(<ReceiptsNext />, { wrapper });
    await screen.findByText('Reading…', { selector: 'p' });
    const whilePending = above(pending.container);
    pending.unmount();
    api.doorPending = false;
    api.unverified = { items: [] };
    const answered = render(<ReceiptsNext />, { wrapper });
    // Wait for the door read to LAND, not for "Reading…" to be absent: that is
    // true on the first frame, before any read, and the count below would then
    // compare the pending render with itself (r106 mutant: it passed with the
    // unknown line drawn in both). "Caught up" is said only once the door is known.
    expect(await screen.findByText(/^(Nothing to check\. Every paper is confirmed\.|Add your first paper)$/)).toBeTruthy();
    expect(screen.queryByText('Reading…', { selector: 'p' })).toBeNull();
    expect(above(answered.container)).toBe(whilePending);
  });

  it('says "caught up" once the clean read lands empty (W48)', async () => {
    api.queue = [];
    api.clean = [];
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText(/^(Nothing to check\. Every paper is confirmed\.|Add your first paper)$/)).toBeTruthy();
  });

  it('opens a clean paper like any other, by click and by link', async () => {
    api.queue = [];
    api.clean = [doc({ id: 'c1', doc_number: 'INV-CLEAN', status: 'received' })];
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=c1') });
    // The line editor renders only for an OPEN document (status received is editable).
    expect(await screen.findByLabelText('Quantity, line 1')).toBeTruthy();
    expect(screen.queryByText(/not in this house/)).toBeNull();
  });

  it('draws no heading when nothing read cleanly', async () => {
    render(<ReceiptsNext />, { wrapper });
    await screen.findByText(row(/INV-88/));
    expect(screen.queryByRole('heading', { name: /Read cleanly/ })).toBeNull();
  });
});

/* ─── 2026-10-01 walk-through — the order and the sheet ─────────────────── */

describe('ReceiptsNext — the linked order comes from the links, not the row', () => {
  // `procurement_documents` has no `order_id` column, so the gateway never
  // sends one. Every fixture above sets `order_id: 'o1'`, which is the premise
  // that hid a pairing check disabled for every real document.
  const unpaired = () => doc({ order_id: undefined });

  it('names the order a link pairs it with, and enables the pairing check', async () => {
    api.queue = [unpaired()];
    api.detail = {
      document: unpaired(),
      lines: [line],
      links: [{ id: 'k1', document_id: 'd1', order_id: 'o1' }] as never[],
    };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/Against order PO-14/)).toBeInTheDocument();
    expect(screen.queryByText(/No order is linked/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Check line pairing' })).toBeEnabled();
  });

  it('an order with no number says so, never a slice of its id (W37)', async () => {
    api.orderOver = { orderNumber: null };
    api.queue = [unpaired()];
    api.detail = {
      document: unpaired(),
      lines: [line],
      links: [{ id: 'k1', document_id: 'd1', order_id: 'o1abcdef-77' }] as never[],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(await screen.findByText(/Against an order with no number/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('o1abcdef');
  });

  it('says no order is linked only once the links are read and empty', async () => {
    api.queue = [unpaired()];
    api.detail = { document: unpaired(), lines: [line], links: [] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(
      await screen.findByText('No order is linked to this document, so its lines have nothing to be checked against.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check line pairing' })).toBeDisabled();
    expect(screen.getByText('needs a linked order first')).toBeInTheDocument();
  });

  it('says why the pairing check is off while the link could not be read (W18)', async () => {
    api.queue = [unpaired()];
    api.detailFails = Object.assign(new Error('Request failed with status code 503'), {
      response: { status: 503, data: { message: 'documents backend is down' } },
    });
    render(<ReceiptsNext />, { wrapper });
    fireEvent.click(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /INV-88/.test(el?.textContent ?? '')),
    );
    expect(await screen.findByText('needs the order link, which could not be read')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check line pairing' })).toBeDisabled();
  });
});

describe('ReceiptsNext — a correction refreshes the sheet above it', () => {
  it('invalidates the formatted sheet once the sealed correction lands', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const spy = vi.spyOn(lastQc, 'invalidateQueries');
    const qty = screen.getByLabelText('Quantity, line 1');
    fireEvent.change(qty, { target: { value: '11' } });
    fireEvent.blur(qty);
    await screen.findByText(/Nothing has been written yet/);
    holdToApprove(/Hold to seal this correction/);
    await waitFor(() => expect(api.editLine).toHaveBeenCalled());
    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith({ queryKey: ['canonical-document', 'rest-A', 'd1'] }),
    );
    // The sheet's keys name the house (W47), so the refresh must name it too:
    // a house-less prefix would no longer reach the sheet's buckets.
    // The goods list is keyed by the house alone (r41 gap 1), so its refresh is too.
    expect(spy).toHaveBeenCalledWith({ queryKey: ['canonical-document-items', 'rest-A'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['canonical-document-mappings', 'rest-A', 'd1'] });
  });
});

describe('ReceiptsNext — the open document lives in the URL (ADR 0160)', () => {
  function Where() {
    return <output data-testid="where">{useLocation().search}</output>;
  }

  it('writes ?doc= on a click and clears it from the back link', async () => {
    render(
      <>
        <ReceiptsNext />
        <Where />
      </>,
      { wrapper },
    );
    await openFirstDoc();
    expect(screen.getByTestId('where').textContent).toBe('?doc=d1');
    fireEvent.click(screen.getByRole('button', { name: /All receipts · 1 to check/ }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(''));
    expect(screen.queryByLabelText('Quantity, line 1')).toBeNull();
  });

  it('a link to a document this house does not hold says so, and clears (W19)', async () => {
    render(
      <>
        <ReceiptsNext />
        <Where />
      </>,
      { wrapper: wrapperAt('/receipts?doc=elsewhere') },
    );
    expect(await screen.findByTestId('doc-not-here')).toHaveTextContent(
      "not in this house's review queue or its verified book",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show the queue' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(''));
    expect(screen.queryByTestId('doc-not-here')).toBeNull();
  });
});

describe("ReceiptsNext — the card shows the sheet's verdict, not the saved one", () => {
  it('prints the recomputed tie-out when the saved verdict is stale', async () => {
    // Saved at intake: off by 43.47 (the VAT the old rule ignored). The sheet
    // recomputes from the rows and says it adds up; the card must not argue.
    api.queue = [doc({ ties_out: false, tie_out_delta: 43.47 })];
    api.detail = { document: doc({ ties_out: false, tie_out_delta: 43.47 }), lines: [line], links: [] };
    api.sheetLayer3 = { tiesOut: true, tieOutDeltaCents: 0 };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(container.textContent).toContain('The lines add up to the stated total.'));
    expect(container.textContent).not.toContain('off by $43.47');
  });
});

describe('ReceiptsNext — a list row names who sent it (walk-through W8)', () => {
  it('leads with the vendor the list names, and keeps the number as the title without one', async () => {
    api.queue = [
      doc({ id: 'd1', doc_number: 'INV-1', vendorName: 'SYNTHETIC VENDOR CO.' } as Partial<ProcurementDocument>),
      doc({ id: 'd2', doc_number: 'INV-2' }),
    ];
    render(<ReceiptsNext />, { wrapper });
    const named = await screen.findByRole('button', { name: /SYNTHETIC VENDOR CO\.\s*INV-1/ });
    expect(named.querySelector('span')).toHaveTextContent('SYNTHETIC VENDOR CO.');
    const unnamed = screen.getByRole('button', { name: /^INV-2/ });
    expect(unnamed.querySelector('span')).toHaveTextContent('INV-2');
  });
});

/* A year said once (walk-through W22, 2026-10-01): "Albariño 2022 · 2022". */
describe('ReceiptsNext — THE LINES say a year once (W22)', () => {
  it('adds the vintage only when the name does not print it', async () => {
    api.detail = { document: doc({}), lines: [line, { ...line, id: 'l2', line_no: 2, description: 'Godello' }], links: [] };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(container.textContent).toContain('Albariño 2022');
    expect(container.textContent).not.toContain('Albariño 2022 · 2022');
    expect(container.textContent).toContain('Godello · 2022');
  });
});

/* The queue in words (walk-through W26, 2026-10-01). */
describe('ReceiptsNext — a failed read in words (W26)', () => {
  it('names what was not read and why, never "(Network Error)" or "gateway"', async () => {
    api.listFails = Object.assign(new Error('Network Error'), { request: {}, code: 'ERR_NETWORK' });
    render(<ReceiptsNext />, { wrapper });
    const alert = await screen.findByText(/^Could not read the review queue/);
    expect(alert.textContent).toBe(
      // W44: the clean papers are a third read, and their failure is named too.
      'Could not read the review queue (no answer came back); the verified book (no answer came back); the papers that read cleanly (no answer came back). The paper trail is unknown — nothing below is claimed.',
    );
    expect(document.body.textContent).not.toMatch(/Network Error|gateway/);
  });

  /* RECEIPTS-W49: a read that never answered has no "last answer". */
  const noAnswer = () => Object.assign(new Error('Network Error'), { request: {}, code: 'ERR_NETWORK' });

  it('says a read that never answered was not read, not that below is its last answer (W49)', async () => {
    api.queue = [];
    api.cleanFails = noAnswer();
    render(<ReceiptsNext />, { wrapper });
    const alert = await screen.findByRole('alert');
    await waitFor(() =>
      expect(alert.textContent).toContain(
        'Could not read the papers that read cleanly (no answer came back) — nothing is claimed about them.',
      ),
    );
    expect(alert.textContent).not.toMatch(/last answer|Could not refresh/);
  });

  it('says "it" for one singular read that never answered (W49)', async () => {
    api.verifiedFails = noAnswer();
    render(<ReceiptsNext />, { wrapper });
    const alert = await screen.findByRole('alert');
    await waitFor(() =>
      expect(alert.textContent).toContain('Could not read the verified book (no answer came back) — nothing is claimed about it.'),
    );
  });

  it('says a linked document cannot be opened when a list it searches never answered (W50c)', async () => {
    api.verifiedFails = noAnswer();
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=elsewhere') });
    expect(await screen.findByText('Could not open the linked document: see the note above.')).toBeTruthy();
    expect(screen.queryByText('Opening the linked document…')).toBeNull();
    expect(screen.queryByTestId('doc-not-here')).toBeNull();
  });

  it('says a linked document cannot be opened when no house is selected, so no list was asked (W51)', async () => {
    api.restaurantId = null;
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=elsewhere') });
    expect(await screen.findByText(/No restaurant is selected/)).toBeTruthy();
    expect(screen.getByText('Could not open the linked document: see the note above.')).toBeTruthy();
    expect(screen.queryByText('Opening the linked document…')).toBeNull();
  });

  // A list that answered before and then failed still holds its last answer,
  // so it is not "never answered": while another list is still being read,
  // the link is still opening (round-4 audit of #586, W50c's data clause).
  it('keeps "Opening…" when a list that answered before fails while another is still being read (W50c)', async () => {
    api.unverifiedFails = new Error('receiving endpoint 500');
    api.cleanPending = true;
    render(<ReceiptsNext />, { wrapper: wrapperAt('/receipts?doc=elsewhere') });
    const first = await screen.findByRole('alert');
    await waitFor(() => expect(first.textContent).toContain('the deliveries counted at the door'));
    expect(screen.getByText('Opening the linked document…')).toBeTruthy();
    api.verifiedFails = noAnswer();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Could not refresh the verified book'),
    );
    expect(screen.getByText('Opening the linked document…')).toBeTruthy();
    expect(screen.queryByText('Could not open the linked document: see the note above.')).toBeNull();
  });

  it('keeps "the last answer" for a read that answered before and then failed (W49)', async () => {
    api.unverifiedFails = new Error('receiving endpoint 500');
    render(<ReceiptsNext />, { wrapper });
    // The door fails first; the clean papers answer (empty) on this first load.
    const first = await screen.findByRole('alert');
    await waitFor(() => expect(first.textContent).toContain('the deliveries counted at the door'));
    api.unverifiedFails = null;
    api.cleanFails = noAnswer();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      // The alert's sentence, without its "Try again" button.
      expect(screen.getByRole('alert').querySelector('span')?.textContent).toBe(
        'Could not refresh the papers that read cleanly (no answer came back). What is below is the last answer, not the present.',
      ),
    );
  });

  it('stops saying "Reading the queue…" once the read has failed', async () => {
    api.listFails = Object.assign(new Error('Network Error'), { request: {}, code: 'ERR_NETWORK' });
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText('Queue not read · verified not read')).toBeTruthy();
    expect(screen.queryByText(/Reading the queue/)).toBeNull();
  });

  it('says "not read" in the header when no house is selected, so no read was asked (W52)', async () => {
    api.restaurantId = null;
    render(<ReceiptsNext />, { wrapper });
    expect(await screen.findByText(/No restaurant is selected/)).toBeTruthy();
    expect(screen.getByText('Queue not read · verified not read')).toBeTruthy();
    expect(screen.queryByText(/Reading the queue/)).toBeNull();
  });

  it('says a row adds up, does not add up, or states no total', async () => {
    api.queue = [
      doc({ id: 'a', doc_number: 'INV-A', ties_out: true }),
      doc({ id: 'b', doc_number: 'INV-B', ties_out: false }),
    ];
    const { container } = render(<ReceiptsNext />, { wrapper });
    await waitFor(() => expect(container.textContent).toContain('Does not add up'));
    expect(container.textContent).toMatch(/Adds up/);
    expect(container.textContent).not.toMatch(/tie out|tie-out/);
  });
});

/*
 * PHONE WIDTH (walk-through P7, 2026-10-01). jsdom applies no media query and
 * lays nothing out, so these pin the parts that made the phone measurements
 * pass: the grid's one column is a track that cannot grow past the screen
 * (W34), and the card's line table names each figure, keeps its roles, and
 * carries the phone rules that stack it (W35).
 */
describe('ReceiptsNext — at phone width', () => {
  it('the page grid names its one column in both states, so the open document cannot widen it (W34)', () => {
    expect(receiptsCss).toMatch(/\.rc-grid \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
    expect(receiptsCss).toMatch(/\.rc-doc \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  });

  it("the card's lines name each figure, keep the table's roles, and stack below 640px (W35)", async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const table = container.querySelector('table.rc-lines') as HTMLTableElement;
    expect(table.getAttribute('role')).toBe('table');
    const row = table.querySelector('tbody tr') as HTMLTableRowElement;
    expect(row.getAttribute('role')).toBe('row');
    const cells = [...row.querySelectorAll('td')];
    expect(cells.every((td) => td.getAttribute('role') === 'cell')).toBe(true);
    expect(cells.map((td) => td.dataset.cell)).toEqual(['line', 'qty', 'pack_size', 'unit_price', 'line_total', 'order']);
    expect(cells.filter((td) => td.dataset.label).map((td) => td.dataset.label)).toEqual([
      'Qty',
      'Unit',
      'Total',
      'Order line',
    ]);
    const phone = receiptsCss.slice(receiptsCss.indexOf('.rc-lines thead'));
    expect(phone).toMatch(/\.rc-lines thead \{ display: none; \}/);
    expect(phone).toMatch(/\.rc-lines tr \{ display: grid; grid-template-columns: minmax\(0, 4fr\) minmax\(0, 4fr\) minmax\(0, 6fr\) minmax\(0, 6fr\)/);
    expect(phone).toMatch(/\.rc-lines td\[data-label\]::before \{ content: attr\(data-label\)/);
  });
});

describe('ReceiptsNext — edges you can see and a way past the sheet (P8)', () => {
  it('every box and picker on the card has an edge at 3:1, not paper-2 (W39)', async () => {
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    expect(booksCss).toMatch(/\.bk-field \{[^}]*border: 1px solid var\(--line-control, #8f8674\)/);
    expect(screen.getByLabelText('Quantity, line 1')).toHaveClass('bk-field');
    fireEvent.click(screen.getByRole('button', { name: 'Change the currency' }));
    expect(screen.getByLabelText('Currency this invoice is denominated in')).toHaveClass('bk-field');
    expect(screen.getByLabelText("Why this invoice's currency is being changed")).toHaveClass('bk-field');
  });

  it('the card comes before the sheet, so a keyboard needs no way past it (W40)', async () => {
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const card = screen.getByRole('heading', { name: 'Check and correct' });
    const sheet = container.querySelector('[aria-label="Formatted document"]')!;
    expect(card.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ReceiptsNext — the delivery is said before the confirm', () => {
  const tied = { tiesOut: true, tieOutDeltaCents: 0 };
  const sheetLine = { description: { value: 'Albarino' }, unit: { value: 'cs' } };
  const verdict = (over: object) => ({ lineIndex: 0, ordered: 60, shipped: 60, billed: 60, received: 60, verdict: 'ok', moneyAtRisk: null, reason: null, ...over });
  const tile = () => screen.findByTestId('delivery-verdict');

  it('names the differing lines, the money and the dispute above the lines and the swipe', async () => {
    api.sheetLayer3 = tied;
    api.sheet = {
      lines: [sheetLine],
      verdicts: [verdict({ received: 48, verdict: 'short_ship', moneyAtRisk: 4680 })],
      deliveries: [{ state: 'disputed' }],
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    const warning = await screen.findByRole('button', { name: /1 line differs from the delivery/ });
    expect(warning).toHaveTextContent('$4,680.00 at risk · disputed');
    for (const later of [screen.getByRole('heading', { name: 'Lines' }), screen.getByText('Swipe up to confirm')])
      expect(warning.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(warning);
    expect(document.activeElement).toBe(container.querySelector('[aria-label="Formatted document"]'));
  });

  it('lines that match do not hide a disputed delivery', async () => {
    api.sheetLayer3 = tied;
    api.sheet = { lines: [sheetLine], verdicts: [verdict({})], deliveries: [{ state: 'disputed' }] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(async () => expect(await tile()).toHaveTextContent('The delivery is disputed.No line differs from it.'));
    expect(await tile()).toHaveAttribute('data-tone', 'differs');
  });

  it('a paper with neither vendor nor number still says what kind of paper it is', async () => {
    api.queue = [doc({ provider_id: null, doc_number: null, doc_type: 'credit_memo' as never, doc_date: null })];
    render(<ReceiptsNext />, { wrapper });
    const row = (await screen.findByText('Sender not read')).closest('button')!;
    expect(row).toHaveTextContent(/Credit memo · No date read/i);
  });

  it('a failed read, an unread delivery and nothing to compare are each said, never as a match', async () => {
    api.sheetFails = true;
    const first = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(async () => expect(await tile()).toHaveTextContent('Could not compare with the delivery.Unknown, not clean.'));
    first.unmount();

    api.sheetFails = false;
    api.sheetLayer3 = tied;
    api.sheet = { lines: [sheetLine], verdicts: [verdict({})], deliveries: null };
    const second = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(async () => expect(await tile()).toHaveTextContent('Could not read this paper’s delivery.'));
    second.unmount();

    api.sheet = { lines: [sheetLine], verdicts: [verdict({ ordered: null, shipped: null, received: 'not_counted' })] };
    render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(async () => expect(await tile()).toHaveTextContent('Not compared with a delivery.'));
  });

  it('says the paper’s own total is off when its lines add up but its tax does not', async () => {
    api.sheetLayer3 = tied;
    api.sheet = {
      lines: [sheetLine],
      verdicts: [verdict({})],
      totals: { taxExclusiveAmount: { value: 100 }, taxAmount: { value: 20 }, taxInclusiveAmount: { value: 118 } },
    };
    const { container } = render(<ReceiptsNext />, { wrapper });
    await openFirstDoc();
    await waitFor(() => expect(container.textContent).toContain('off by $2.00'));
    expect(container.textContent).not.toContain('The lines add up to the stated total.');
  });
});

describe('ReceiptsNext — every paper type in words (W44)', () => {
  it('names an irsaliye "Delivery note", never its stored code', async () => {
    api.clean = [
      { ...doc({ id: 'c1', doc_number: 'SYN-IRS-0001', status: 'received' }), doc_type: 'delivery_note' } as unknown as ProcurementDocument,
    ];
    const { container } = render(<ReceiptsNext />, { wrapper });
    expect(
      await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /^Delivery note · SYN-IRS-0001$/.test(el?.textContent ?? '')),
    ).toBeTruthy();
    expect(container.textContent).not.toContain('delivery_note');
  });

  it('says "Document" for a type it has no word for', async () => {
    api.clean = [
      { ...doc({ id: 'c1', doc_number: 'SYN-X-1', status: 'received' }), doc_type: 'a_new_kind' } as unknown as ProcurementDocument,
    ];
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText((_, el) => /^bk-(name|sub)$/.test(el?.className ?? '') && /^Document · SYN-X-1$/.test(el?.textContent ?? ''));
    expect(container.textContent).not.toContain('a_new_kind');
  });
});

describe('ReceiptsNext — a lane holds its place while it is read (r41 invoices gap P8)', () => {
  const outlines = (c: HTMLElement) => c.querySelectorAll('[data-lane-outline]').length;

  it('every lane holds a place while its read is on the way, and none once they land', async () => {
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    api.queuePending = true;
    api.verifiedPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/Reading the queue/);
    // all three reads are in flight on a cold load: the queue's, the clean papers' and the verified book's
    expect(outlines(container)).toBe(3);
    await act(async () => {
      open();
    });
    await waitFor(() => expect(outlines(container)).toBe(0));
    expect(await screen.findByText(/INV-88/)).toBeTruthy();
  });

  it('a lane that answers empty keeps its slot until the last read lands, then lets go once (r104 g5)', async () => {
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    api.verifiedPending = true; // the verified book is the slow read
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/INV-88/); // the queue and the clean papers have landed (clean: empty)
    expect(screen.getByTestId('lane-slot-clean')).toBeTruthy();
    expect(screen.getByTestId('lane-slot-verified')).toBeTruthy();
    await act(async () => {
      open();
    });
    await waitFor(() => expect(outlines(container)).toBe(0));
  });

  it('an empty queue says it is still reading, and holds its height, until every read has landed', async () => {
    api.queue = [];
    let open!: () => void;
    api.gate = new Promise<void>((r) => (open = r));
    api.verifiedPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText('Reading…', { selector: 'p' }); // the queue answered empty; the verified book has not
    expect(screen.getByTestId('lane-slot-queue').getAttribute('style')).toContain('min-height: 192px');
    expect(screen.queryByText(/^(Nothing to check\. Every paper is confirmed\.|Add your first paper)$/)).toBeNull();
    await act(async () => {
      open();
    });
    expect(await screen.findByText(/^(Nothing to check\. Every paper is confirmed\.|Add your first paper)$/)).toBeTruthy();
    expect(screen.queryByTestId('lane-slot-queue')).toBeNull();
    expect(outlines(container)).toBe(0);
  });

  it('a warm reload draws each lane at the rows it held last time, so the lists that land do not push (r105)', async () => {
    window.localStorage.setItem('receipts.laneRows.rest-A', JSON.stringify({ queue: 7, clean: 4, verified: 6 }));
    api.gate = new Promise<void>(() => {});
    api.queuePending = true;
    api.verifiedPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/Reading the queue/);
    const rows = (slot: string) =>
      screen.getByTestId(`lane-slot-${slot}`).querySelectorAll('[style*="height: 56px"]').length;
    // The verified lane lands as ONE collapsed header line, so even a house that
    // once stored 6 (or 12) verified rows draws the header only, never a tall
    // outline that collapses and pushes everything below it.
    expect([rows('queue'), rows('clean'), rows('verified')]).toEqual([7, 4, 0]);
    expect(screen.getByTestId('detail-placeholder').getAttribute('style')).toContain('min-height: 41px');
    expect(container.querySelectorAll('[data-lane-outline]').length).toBe(3);
  });

  it('with nothing remembered, or storage that throws, the outlines keep their old guess', async () => {
    window.localStorage.removeItem('receipts.laneRows.rest-A');
    api.gate = new Promise<void>(() => {});
    api.queuePending = true;
    api.verifiedPending = true;
    render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/Reading the queue/);
    const rows = (slot: string) =>
      screen.getByTestId(`lane-slot-${slot}`).querySelectorAll('[style*="height: 56px"]').length;
    expect([rows('queue'), rows('clean'), rows('verified')]).toEqual([3, 1, 0]);
  });

  it('remembers what the lanes held once all three have landed', async () => {
    window.localStorage.removeItem('receipts.laneRows.rest-A');
    render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/INV-88/);
    await waitFor(() => expect(window.localStorage.getItem('receipts.laneRows.rest-A')).not.toBeNull());
    expect(JSON.parse(window.localStorage.getItem('receipts.laneRows.rest-A') as string).queue).toBeGreaterThan(0);
  });

  it('remembers the verified lane as the header line it opens as, however many papers it holds', async () => {
    window.localStorage.removeItem('receipts.laneRows.rest-A');
    api.verified = Array.from({ length: 12 }, (_, i) =>
      doc({ id: `v-${i}`, status: 'verified' as ProcurementDocument['status'] }),
    );
    render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/INV-88/);
    await screen.findByRole('button', { name: /^Verified/ });
    await waitFor(() => expect(window.localStorage.getItem('receipts.laneRows.rest-A')).not.toBeNull());
    expect(JSON.parse(window.localStorage.getItem('receipts.laneRows.rest-A') as string).verified).toBe(0);
  });

  it('a held slot has no animation or transition, so reduced motion collapses it with none (ADR 0112)', async () => {
    api.gate = new Promise<void>(() => {});
    api.verifiedPending = true;
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByTestId('lane-slot-verified');
    const html = container.querySelector('[data-lane-outline]')!.outerHTML;
    expect(html).not.toMatch(/animation|transition/i);
  });

  it('a lane whose read failed draws no outline, it says the failure', async () => {
    api.cleanFails = new Error('boom');
    api.verifiedFails = new Error('boom');
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/papers that read cleanly/);
    expect(outlines(container)).toBe(0);
  });

  it('with no house selected nothing is asked, so nothing holds a place', async () => {
    api.restaurantId = null;
    const { container } = render(<ReceiptsNext />, { wrapper });
    await screen.findByText(/No restaurant is selected/);
    expect(outlines(container)).toBe(0);
  });
});
