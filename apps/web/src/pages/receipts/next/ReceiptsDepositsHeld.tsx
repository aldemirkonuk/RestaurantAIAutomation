/**
 * DEPOSITS HELD BY VENDORS (r113 invoices-r113-g5; gateway `deposits-held.ts`).
 *
 * One 44px line in the Verified header: "Deposits held by vendors: Efes
 * 340.00 TRY · …". Each money is its own figure and is never added to another.
 * CRV is said apart, because it comes back only if the house redeems the
 * containers, not from the vendor. Shown only on the gateway's money-role
 * answer (the CSV link's `allowed`), so staff get no line. A house with no
 * deposit on any checked paper gets no line; a failed read says so in words.
 * Text swaps only, no motion (ADR 0112).
 */
import { useEffect, useState } from 'react';
import { documentsApi, type DepositsHeld, type VendorDeposits } from '../../../services/api/documents';
import { serverMessage } from './rc2-format';
import { cents } from './ReceiptsPurchasesByCategory';

const LINE = {
  flexBasis: '100%',
  minHeight: 44,
  display: 'flex',
  alignItems: 'center',
  fontSize: 12,
  color: 'var(--ink-2, #4F473C)',
} as const;

const name = (v: VendorDeposits) => v.vendor ?? 'a vendor not named';

/** "Efes 340.00 TRY · Tuborg 70.00 TRY": one figure per vendor and money. */
export function heldSentence(vendors: VendorDeposits[]): string {
  return vendors
    .filter((v) => v.held !== 0)
    .map((v) => `${name(v)} ${cents(v.held)} ${v.currency}`)
    .join(' · ');
}

/** "1.20 USD": CRV per money, never added across monies. */
export function crvSentence(vendors: VendorDeposits[]): string {
  const by = new Map<string, number>();
  for (const v of vendors) if (v.crv !== 0) by.set(v.currency, (by.get(v.currency) ?? 0) + v.crv);
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, c]) => `${cents(c)} ${cur}`)
    .join(' · ');
}

export function DepositsHeldRow({ allowed }: { allowed: boolean }) {
  const [data, setData] = useState<DepositsHeld | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    documentsApi
      .depositsHeld()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(serverMessage(e, 'What the vendors hold could not be read, so nothing is shown.')));
    return () => {
      live = false;
    };
  }, [allowed]);
  if (!allowed) return null;
  if (error)
    return (
      <span role="alert" data-testid="deposits-held-error" style={LINE}>
        {error}
      </span>
    );
  if (!data) return null;
  const held = heldSentence(data.vendors);
  const crv = crvSentence(data.vendors);
  return (
    <>
      {held && (
        <span data-testid="deposits-held" style={LINE}>
          Deposits held by vendors: {held}
        </span>
      )}
      {crv && (
        <span data-testid="deposits-crv" style={LINE}>
          CRV paid (returned only if you redeem): {crv}
        </span>
      )}
    </>
  );
}
