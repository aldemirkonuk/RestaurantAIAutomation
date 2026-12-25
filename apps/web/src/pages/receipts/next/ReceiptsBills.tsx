/**
 * BILLS FOR THE BOOKS (r115 invoices-r115-5, DD-r114-41; gateway #3170/#3171).
 *
 * One 44px "Bills" row in the Verified header, beside By category. It opens,
 * in place, the house's account per bill row class (an editor) and a period
 * whose checked papers come back as one Xero bills file, with every paper the
 * gateway held named with its reason, word for word ("Wine has no account
 * code"). The web adds nothing up: the gateway ties each bill to its paper to
 * the cent or holds it, and the counts printed are its own.
 *
 * Shown only inside the CSV link's money answer (owner and manager), and the
 * row hides itself when the account-codes read answers 403, so staff never see
 * it. QuickBooks is not offered: its columns are not cited to Intuit's own
 * import spec yet (session's call, BUILD-invoices-fix-r115.md). Text swaps
 * only, no motion (ADR 0112).
 */
import { ActButton } from '../../../components/mudavym/ActButton';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { documentsApi, type BillAccountCodes, type BillsForBooks } from '../../../services/api/documents';
import { serverMessage } from './rc2-format';
import { monthSoFar } from './ReceiptsPurchasesByCategory';

/** The gateway's words for its own row classes (bills-export.ts CLASS_WORDS). */
const WORDS: Record<string, string> = { freight: 'Charges', deposit: 'Deposits', discount: 'Discount' };
export const classWord = (c: string) => WORDS[c] ?? c;

const statusOf = (e: unknown) => (e as { response?: { status?: number } } | null)?.response?.status;

type Draft = Record<string, { code: string; tax: string }>;
function draftOf(d: BillAccountCodes): Draft {
  const out: Draft = {};
  for (const c of d.classes) {
    const had = d.codes.find((x) => x.class === c);
    out[c] = { code: had?.account_code ?? '', tax: had?.tax_type ?? '' };
  }
  return out;
}

function download(b: BillsForBooks) {
  const url = URL.createObjectURL(new Blob([b.csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = b.filename;
  // WebKit cancels a blob download whose anchor is detached or revoked in the same task.
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BillsForBooksRow({ rid }: { rid: string | null }) {
  const qc = useQueryClient();
  const key = ['receipts-next', 'bill-account-codes', rid];
  const codesQ = useQuery<BillAccountCodes>({
    queryKey: key,
    queryFn: () => documentsApi.billAccountCodes(),
    enabled: rid !== null,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [codesError, setCodesError] = useState<string | null>(null);
  const [period, setPeriod] = useState(monthSoFar);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<BillsForBooks | null>(null);
  const [billsError, setBillsError] = useState<string | null>(null);

  // Unanswered: no row yet. Refused (403): no row at all, the gateway's answer.
  if (codesQ.isPending || (codesQ.isError && statusOf(codesQ.error) === 403)) return null;
  const codes = codesQ.data ?? null;
  const shown = draft ?? (codes ? draftOf(codes) : null);

  const save = async () => {
    if (!codes || !shown) return;
    setSaving(true);
    setSaved(null);
    setCodesError(null);
    try {
      const next = await documentsApi.setBillAccountCodes(
        codes.classes.map((c) => ({ class: c, accountCode: shown[c]?.code ?? '', taxType: shown[c]?.tax ?? '' })),
      );
      qc.setQueryData(key, next);
      setDraft(draftOf(next));
      setSaved('Saved. Bills post to these accounts from now on.');
    } catch (e) {
      setCodesError(serverMessage(e, 'The codes could not be saved, so nothing changed.'));
    } finally {
      setSaving(false);
    }
  };

  const make = async () => {
    setMaking(true);
    setMade(null);
    setBillsError(null);
    try {
      const b = await documentsApi.billsForXero(period.from, period.to);
      setMade(b);
      if (b.bills > 0 || b.creditNotes > 0) download(b);
    } catch (e) {
      setBillsError(serverMessage(e, 'The bills could not be made, so nothing was downloaded.'));
    } finally {
      setMaking(false);
    }
  };

  return (
    <>
      <button className="bk-link"
        type="button"
        aria-expanded={open}
        aria-label="Bills for the books (Xero)"
        data-testid="bills-row"
        onClick={() => setOpen((o) => !o)}
      >
        Bills
      </button>
      {open && (
        <div style={{ flexBasis: '100%', fontSize: 14 }} data-testid="bills-panel">
          {codesQ.isError && (
            <p role="alert" data-testid="bills-codes-read-error" style={{ fontSize: 12, margin: '4px 0' }}>
              {serverMessage(codesQ.error, 'The account codes could not be read, so none are shown.')}
            </p>
          )}
          {shown && codes && (
            <form
              aria-label="Account per class"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Class</th>
                    <th style={{ textAlign: 'left' }}>Account code</th>
                    <th style={{ textAlign: 'left' }}>Tax type</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.classes.map((c) => (
                    <tr key={c}>
                      <td>{classWord(c)}</td>
                      <td>
                        <input className="bk-field"
                          aria-label={`${classWord(c)} account code`}
                          value={shown[c]?.code ?? ''}
                          maxLength={64}
                          onChange={(e) => setDraft({ ...shown, [c]: { ...shown[c], code: e.target.value } })}
                          style={{ width: '100%' }}
                        />
                      </td>
                      <td>
                        <input className="bk-field"
                          aria-label={`${classWord(c)} tax type`}
                          value={shown[c]?.tax ?? ''}
                          maxLength={64}
                          onChange={(e) => setDraft({ ...shown, [c]: { ...shown[c], tax: e.target.value } })}
                          style={{ width: '100%' }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '4px 0' }}>
                A class left empty has no account, so a paper that needs it is held, never posted to a guess.
              </p>
              <ActButton
                tone="none"
                className="bk-link"
                type="submit"
                state={saving ? 'busy' : codesError ? 'failed' : 'idle'}
                busyLabel="Saving"
                doneLabel=""
                failedLabel=""
              >
                Save the codes
              </ActButton>
              {saved && <span role="status" style={{ fontSize: 12 }}>{saved}</span>}
              {codesError && (
                <p role="alert" data-testid="bills-codes-error" style={{ fontSize: 12, margin: '4px 0' }}>
                  {codesError}
                </p>
              )}
            </form>
          )}
          <form
            aria-label="Bills for a period"
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}
          >
            <label>
              From{' '}
              <input className="bk-field" type="date" aria-label="Bills from" value={period.from} onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}  />
            </label>
            <label>
              To{' '}
              <input className="bk-field" type="date" aria-label="Bills to" value={period.to} onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}  />
            </label>
            <ActButton
              tone="none"
              className="bk-link"
              type="submit"
              state={making ? 'busy' : billsError ? 'failed' : 'idle'}
              busyLabel="Making the bills"
              doneLabel=""
              failedLabel=""
            >
              Bills for Xero (CSV)
            </ActButton>
          </form>
          {billsError && (
            <p role="alert" data-testid="bills-error" style={{ fontSize: 12, margin: '4px 0' }}>
              {billsError}
            </p>
          )}
          {made && (
            <div data-testid="bills-made">
              <p role="status" style={{ margin: '4px 0' }}>
                {made.bills > 0 || made.creditNotes > 0
                  ? `${made.bills} ${made.bills === 1 ? 'bill' : 'bills'} and ${made.creditNotes} credit ${made.creditNotes === 1 ? 'note' : 'notes'} for Xero, ${made.from} to ${made.to}, in ${made.filename}.`
                  : `No bill was made for ${made.from} to ${made.to}.`}
              </p>
              {made.held.length > 0 && (
                <>
                  <p style={{ margin: '4px 0' }}>Held, so not in the file:</p>
                  <ul data-testid="bills-held" style={{ margin: 0, paddingLeft: 18 }}>
                    {made.held.map((h) => (
                      <li key={h.documentId}>
                        <span>{h.docNumber ?? 'A paper with no number'}{h.vendor ? ` from ${h.vendor}` : ''}: </span>
                        <span data-testid="bills-held-reason">{h.reason}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
