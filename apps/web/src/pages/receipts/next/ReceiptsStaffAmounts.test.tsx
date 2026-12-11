/**
 * Staff see the papers on /receipts, not their amounts (B4 merge-train
 * verify, 2026-12-05).
 *
 * The lanes printed every paper's total to every role, and the gateway sent
 * it (`GET /procurement/documents` was `select *` for all). The gateway now
 * withholds the amount columns from staff (`amountsWithheld`); this pins the
 * page's half: a staff row shows the date and the reading's words, an owner
 * or manager row shows the total too. The founder's line is amounts, not
 * free text (ADR 0257, DASH-W22/G6), so the reading's words stay for staff.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createContext } from 'react';
import type { ProcurementDocument } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  role: 'manager' as string | null,
  docs: [] as ProcurementDocument[],
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    activeRestaurantId: 'rest-A',
    activeRole: api.role,
    user: null,
    isAuthenticated: true,
  }),
  AuthContext: createContext<{ activeRestaurantId: string | null } | null>(null),
}));
vi.mock('../../../services/api/credits', () => ({
  creditsApi: {
    list: () => Promise.resolve([]),
    stats: () => Promise.resolve(null),
    transition: () => Promise.resolve(null),
  },
}));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return {
    ...mod,
    documentsApi: {
      ...mod.documentsApi,
      list: (opts: { status?: string; docType?: string }) =>
        Promise.resolve(opts.status === 'needs_review' ? api.docs : []),
    },
  };
});
vi.mock('../../../services/api/receiving', () => ({
  receivingApi: { listUnverified: () => Promise.resolve({ items: [] }) },
}));
vi.mock('../../documents/next/CanonicalDocumentPage', () => ({
  CanonicalDocumentPage: () => null,
}));
vi.mock('@/hooks/queries/useProviderQueries', () => ({
  useProviders: () => ({ data: [] }),
}));

import ReceiptsNext from './ReceiptsNext';

function paper(over: Partial<ProcurementDocument> = {}): ProcurementDocument {
  return {
    id: 'doc-1',
    doc_type: 'invoice',
    source_channel: 'email',
    doc_number: 'INV-4321',
    doc_date: '2026-11-20',
    status: 'needs_review',
    currency: 'EUR',
    total: 4321.5,
    ties_out: false,
    provider_id: null,
    ...over,
  } as ProcurementDocument;
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/receipts']}>
        <ReceiptsNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.role = 'manager';
  api.docs = [paper()];
});

describe("a paper's row in the lanes", () => {
  it.each(['staff', null])(
    '[REVERT-FAILS] %s: the row names the paper and its reading, and prints no total',
    async (role) => {
      api.role = role;
      // Even if a total reached the page (an older gateway), it is not printed.
      renderPage();
      expect((await screen.findAllByText(/INV-4321/)).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/does not add up/).length).toBeGreaterThan(0);
      expect(document.body.textContent ?? '').not.toMatch(/4,?321\.50|—\s*·\s*does not add up|undefined/);
    },
  );

  it.each(['owner', 'manager'])('%s: the row prints the paper\'s total', async (role) => {
    api.role = role;
    renderPage();
    expect((await screen.findAllByText(/INV-4321/)).length).toBeGreaterThan(0);
    expect(document.body.textContent ?? '').toMatch(/4,321\.50/);
  });
});
