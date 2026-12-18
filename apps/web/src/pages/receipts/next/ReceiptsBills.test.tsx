/**
 * r115 invoices-r115-5 (DD-r114-41): bills for the books on /receipts, the web
 * half of gateway #3170/#3171. A 403 from the account-codes read hides the row;
 * every refusal and every held paper is printed in the gateway's own words;
 * the web asks for Xero only and adds nothing up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { documentsApi, type BillAccountCodes, type BillsForBooks } from '../../../services/api/documents';
import { BillsForBooksRow } from './ReceiptsBills';
import { monthSoFar } from './ReceiptsPurchasesByCategory';

const CLASSES = ['Wine', 'Beer', 'Spirits', 'Cider/Sake', 'N/A drinks', 'Food', 'Other', 'Not classed', 'freight', 'deposit', 'discount'];
const codes = (o: Partial<BillAccountCodes> = {}): BillAccountCodes => ({
  classes: CLASSES,
  codes: [{ class: 'Beer', account_code: '310', tax_type: 'INPUT' }],
  ...o,
});
const spoken = (message: string, status: number) =>
  Object.assign(new Error(message), { response: { status, data: { message } } });
const bills = (o: Partial<BillsForBooks> = {}): BillsForBooks => ({
  format: 'xero',
  csv: '*ContactName,*InvoiceNumber\r\nAcme,INV-1\r\n',
  bills: 2,
  creditNotes: 1,
  held: [{ documentId: 'd9', docNumber: 'INV-9', vendor: 'Acme Wines', reason: 'Wine has no account code' }],
  from: '2026-12-01',
  to: '2026-12-11',
  filename: 'bills-xero-2026-12-01-to-2026-12-11.csv',
  ...o,
});

function harness() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BillsForBooksRow rid="rest-A" />
    </QueryClientProvider>,
  );
}

const made: Blob[] = [];
beforeEach(() => {
  made.length = 0;
  // jsdom has no object URLs
  Object.assign(URL, {
    createObjectURL: (b: Blob) => {
      made.push(b);
      return 'blob:bills';
    },
    revokeObjectURL: () => {},
  });
});
const textOf = (b: Blob) =>
  new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.readAsText(b);
  });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('bills for the books on /receipts', () => {
  it('a 403 on the account codes hides the row: staff see no Bills control', async () => {
    const read = vi
      .spyOn(documentsApi, 'billAccountCodes')
      .mockRejectedValue(spoken("Bills for the books carry the house's money, so they are for the people who keep the books here; ask a manager or an owner for them.", 403));
    const bill = vi.spyOn(documentsApi, 'billsForXero');
    const { container } = harness();
    await waitFor(() => expect(read).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(''));
    expect(screen.queryByTestId('bills-row')).toBeNull();
    expect(bill).not.toHaveBeenCalled();
  });

  it('shows the codes the house has, by the gateway words for its classes', async () => {
    vi.spyOn(documentsApi, 'billAccountCodes').mockResolvedValue(codes());
    harness();
    fireEvent.click(await screen.findByTestId('bills-row'));
    expect((screen.getByLabelText('Beer account code') as HTMLInputElement).value).toBe('310');
    expect((screen.getByLabelText('Beer tax type') as HTMLInputElement).value).toBe('INPUT');
    expect((screen.getByLabelText('Wine account code') as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText('Charges account code')).toBeInTheDocument();
  });

  it('saves every class as typed, and a refusal is printed verbatim', async () => {
    vi.spyOn(documentsApi, 'billAccountCodes').mockResolvedValue(codes());
    const put = vi
      .spyOn(documentsApi, 'setBillAccountCodes')
      .mockRejectedValue(spoken("Wine's code or tax type is longer than 64 characters, so nothing was saved.", 400));
    harness();
    fireEvent.click(await screen.findByTestId('bills-row'));
    fireEvent.change(screen.getByLabelText('Wine account code'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the codes' }));
    await waitFor(() =>
      expect(screen.getByTestId('bills-codes-error').textContent).toBe(
        "Wine's code or tax type is longer than 64 characters, so nothing was saved.",
      ),
    );
    const sent = put.mock.calls[0][0];
    expect(sent).toHaveLength(CLASSES.length);
    expect(sent.find((c) => c.class === 'Wine')).toEqual({ class: 'Wine', accountCode: '300', taxType: '' });
    expect(sent.find((c) => c.class === 'Beer')).toEqual({ class: 'Beer', accountCode: '310', taxType: 'INPUT' });
  });

  it('asks for Xero over the period shown, downloads the gateway file, and names each held paper in its words', async () => {
    vi.spyOn(documentsApi, 'billAccountCodes').mockResolvedValue(codes());
    const get = vi.spyOn(documentsApi, 'billsForXero').mockResolvedValue(bills());
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    harness();
    fireEvent.click(await screen.findByTestId('bills-row'));
    fireEvent.click(screen.getByRole('button', { name: 'Bills for Xero (CSV)' }));
    const { from, to } = monthSoFar();
    await waitFor(() => expect(get).toHaveBeenCalledWith(from, to));
    await screen.findByTestId('bills-made');
    expect(click).toHaveBeenCalledTimes(1);
    expect(made).toHaveLength(1);
    expect(await textOf(made[0])).toBe('*ContactName,*InvoiceNumber\r\nAcme,INV-1\r\n');
    expect(screen.getByText(/2 bills and 1 credit note for Xero/)).toBeInTheDocument();
    expect(screen.getByTestId('bills-held-reason').textContent).toBe('Wine has no account code');
    expect(screen.getByTestId('bills-held').textContent).toContain('INV-9 from Acme Wines: ');
    // QuickBooks is not offered from the web
    expect(screen.queryByText(/QuickBooks|QBO/i)).toBeNull();
  });

  it('a period with every paper held downloads nothing and says so; a bad period is refused verbatim', async () => {
    vi.spyOn(documentsApi, 'billAccountCodes').mockResolvedValue(codes());
    vi.spyOn(documentsApi, 'billsForXero')
      .mockResolvedValueOnce(bills({ bills: 0, creditNotes: 0 }))
      .mockRejectedValueOnce(spoken('The period starts on 2026-12-11, after it ends on 2026-12-01.', 400));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    harness();
    fireEvent.click(await screen.findByTestId('bills-row'));
    fireEvent.click(screen.getByRole('button', { name: 'Bills for Xero (CSV)' }));
    expect(await screen.findByText('No bill was made for 2026-12-01 to 2026-12-11.')).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Bills for Xero (CSV)' }));
    await waitFor(() =>
      expect(screen.getByTestId('bills-error').textContent).toBe('The period starts on 2026-12-11, after it ends on 2026-12-01.'),
    );
  });
});
