/**
 * r113 invoices-r113-g5 (web): deposits held by vendors on the Verified
 * header. One figure per vendor and money, never added across monies; CRV
 * apart; staff get no line and no read; a failed read is said in words.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { documentsApi, type VendorDeposits } from '../../../services/api/documents';
import { DepositsHeldRow, crvSentence, heldSentence } from './ReceiptsDepositsHeld';

const v = (o: Partial<VendorDeposits>): VendorDeposits => ({
  vendorId: 'v1', vendor: 'Efes', currency: 'TRY', held: 34000, crv: 0, papers: 3, ...o,
});
const spoken = (message: string) => Object.assign(new Error(message), { response: { data: { message } } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('deposits held by vendors', () => {
  it('names each vendor with its own money and never adds two monies', () => {
    expect(
      heldSentence([v({}), v({ vendorId: 'v2', vendor: 'Tuborg', held: 7000 }), v({ currency: 'EUR', held: 500 }), v({ vendor: null, vendorId: null, held: 100 })]),
    ).toBe('Efes 340.00 TRY · Tuborg 70.00 TRY · Efes 5.00 EUR · a vendor not named 1.00 TRY');
  });

  it('CRV is summed per money, apart from what vendors hold', () => {
    expect(crvSentence([v({ crv: 120, currency: 'USD' }), v({ vendorId: 'v2', crv: 60, currency: 'USD' }), v({ crv: 0 })])).toBe('1.80 USD');
  });

  it('shows the line on the gateway answer, with CRV on its own line', async () => {
    vi.spyOn(documentsApi, 'depositsHeld').mockResolvedValue({
      vendors: [v({}), v({ vendorId: 'v3', vendor: 'Sierra', currency: 'USD', held: 0, crv: 120 })],
      papersWithoutCurrency: 0,
    });
    render(<DepositsHeldRow allowed />);
    await waitFor(() =>
      expect(screen.getByTestId('deposits-held').textContent).toBe('Deposits held by vendors: Efes 340.00 TRY'),
    );
    expect(screen.getByTestId('deposits-crv').textContent).toBe('CRV paid (returned only if you redeem): 1.20 USD');
    expect(screen.getByTestId('deposits-held').style.minHeight).toBe('44px');
  });

  it('a reader the gateway does not hold money for gets no line and no read', () => {
    const spy = vi.spyOn(documentsApi, 'depositsHeld');
    const { container } = render(<DepositsHeldRow allowed={false} />);
    expect(container.textContent).toBe('');
    expect(spy).not.toHaveBeenCalled();
  });

  it('a house with no deposit gets no line', async () => {
    const spy = vi.spyOn(documentsApi, 'depositsHeld').mockResolvedValue({ vendors: [], papersWithoutCurrency: 0 });
    const { container } = render(<DepositsHeldRow allowed />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it("a refused or failed read is said in the gateway's words", async () => {
    vi.spyOn(documentsApi, 'depositsHeld').mockRejectedValue(
      spoken("What the vendors hold is the house's money, so an owner or a manager reads it."),
    );
    render(<DepositsHeldRow allowed />);
    await waitFor(() =>
      expect(screen.getByTestId('deposits-held-error').textContent).toBe(
        "What the vendors hold is the house's money, so an owner or a manager reads it.",
      ),
    );
  });
});
