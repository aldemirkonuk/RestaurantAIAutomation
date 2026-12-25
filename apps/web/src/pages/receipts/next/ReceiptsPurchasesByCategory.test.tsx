/**
 * r111 invoices-7 (the g4 web row): purchases by category on /receipts. The
 * row is the gateway's money answer only; the period travels to the gateway
 * and its refusals arrive in its words; each money is its own block; the total
 * printed is the sum of the rows printed, or no total is claimed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { documentsApi, type CurrencyPurchases } from '../../../services/api/documents';
import { PurchasesByCategoryRow, cents, monthSoFar, rowsSum } from './ReceiptsPurchasesByCategory';

const classes = (o: Record<string, number> = {}) => ({
  Wine: 0, Beer: 0, Spirits: 0, 'Cider/Sake': 0, 'N/A drinks': 0, Food: 0, Other: 0, 'Not classed': 0, ...o,
});
const usd = (o: Partial<CurrencyPurchases> = {}): CurrencyPurchases => ({
  currency: 'USD',
  papers: 3,
  classes: classes({ Wine: 600033, Beer: 120000, 'Not classed': 4967 }),
  deposits: 1500,
  total: 726500,
  vat: [{ rate: '8', net: 700000 }, { rate: 'rate not printed', net: 25000 }],
  taxPrinted: 56000,
  ...o,
});
const spoken = (message: string) => Object.assign(new Error(message), { response: { data: { message } } });

afterEach(() => vi.restoreAllMocks());

describe('purchases by category on /receipts', () => {
  it('a reader the gateway does not hold money for gets no row at all', () => {
    const spy = vi.spyOn(documentsApi, 'purchasesByCategory');
    const { container } = render(<PurchasesByCategoryRow allowed={false} />);
    expect(container.textContent).toBe('');
    expect(spy).not.toHaveBeenCalled();
  });

  it("a staff reader who reaches it sees the 403 in the house's words", async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockRejectedValue(
      spoken("What the house bought is the house's money, so an owner or a manager reads it."),
    );
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    await waitFor(() =>
      expect(screen.getByTestId('purchases-error').textContent).toBe(
        "What the house bought is the house's money, so an owner or a manager reads it.",
      ),
    );
  });

  it('asks for the period shown, and a missing period is refused in words', async () => {
    const spy = vi
      .spyOn(documentsApi, 'purchasesByCategory')
      .mockResolvedValueOnce({ currencies: [usd()], papersWithoutCurrency: 0 })
      .mockRejectedValueOnce(spoken('Say the period as two dates, from and to, as YYYY-MM-DD with from on or before to.'));
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    const { from, to } = monthSoFar();
    await waitFor(() => expect(spy).toHaveBeenCalledWith(from, to));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith('', to));
    expect((await screen.findByTestId('purchases-error')).textContent).toMatch(/^Say the period as two dates/);
  });

  it('the total printed equals the sum of the rows printed, deposits apart from cost', async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({ currencies: [usd()], papersWithoutCurrency: 0 });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    const total = await screen.findByTestId('purchases-total-USD');
    expect(total.textContent).toBe('7265.00');
    const block = screen.getByTestId('purchases-USD');
    const printed = [...block.querySelectorAll('tbody tr')]
      .filter((tr) => tr.textContent && !tr.textContent.startsWith('Total'))
      .map((tr) => Math.round(Number(tr.querySelectorAll('td')[1].textContent) * 100));
    expect(printed.reduce((a, b) => a + b, 0)).toBe(726500);
    expect(block.textContent).toContain('Deposits (not cost)15.00');
    expect(block.textContent).toContain('Not classed49.67');
    expect(block.textContent).toContain('8% 7000.00 · rate not printed 250.00');
  });

  it('rows that do not come to the papers total claim no total', async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({ currencies: [usd({ total: 726501 })], papersWithoutCurrency: 0 });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    expect((await screen.findByTestId('purchases-total-USD')).textContent).toBe('—');
    expect(screen.getByRole('alert').textContent).toBe('The rows come to 7265.00 but the papers total 7265.01, so no total is claimed.');
  });

  it('two monies are two blocks and are never summed', async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({
      currencies: [usd(), usd({ currency: 'TRY', papers: 1, classes: classes({ Wine: 100000 }), deposits: 0, total: 100000, vat: [], taxPrinted: 0 })],
      papersWithoutCurrency: 2,
    });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    expect((await screen.findByTestId('purchases-total-TRY')).textContent).toBe('1000.00');
    expect(screen.getByTestId('purchases-total-USD').textContent).toBe('7265.00');
    const panel = screen.getByTestId('purchases-panel').textContent ?? '';
    expect(panel).not.toContain('8265.00');
    expect(panel).toContain('never added together');
    expect(panel).toContain('2 checked papers state no money');
  });

  it('papers with no date are said, so a clean Total is not read as every paper', async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({ currencies: [usd()], papersWithoutCurrency: 0, papersWithoutDate: 2 });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    expect((await screen.findByTestId('purchases-undated')).textContent).toBe('2 checked papers have no date, so they are in no period.');
    cleanup();
    // Even when the period is empty, the undated papers are not silent.
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({ currencies: [], papersWithoutCurrency: 0, papersWithoutDate: 1 });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    expect((await screen.findByTestId('purchases-undated')).textContent).toBe('1 checked paper has no date, so it is in no period.');
    expect(screen.getByText('No checked paper in this period.')).toBeTruthy();
  });

  it('none undated: no line; the lines CSV is named for every period, not the one shown', async () => {
    vi.spyOn(documentsApi, 'purchasesByCategory').mockResolvedValue({ currencies: [usd()], papersWithoutCurrency: 0, papersWithoutDate: 0 });
    render(<PurchasesByCategoryRow allowed />);
    fireEvent.click(screen.getByTestId('purchases-by-category'));
    await screen.findByTestId('purchases-USD');
    expect(screen.queryByTestId('purchases-undated')).toBeNull();
    expect(screen.getByRole('button', { name: /every period/i }).querySelector('.mdv-act__label')?.textContent).toBe('All verified lines (CSV)');
    expect(screen.queryByText('Lines CSV')).toBeNull();
  });

  it('cents print exactly, sign and all', () => {
    expect(cents(726500)).toBe('7265.00');
    expect(cents(-1005)).toBe('-10.05');
    expect(cents(7)).toBe('0.07');
    expect(rowsSum(usd())).toBe(726500);
  });
});
