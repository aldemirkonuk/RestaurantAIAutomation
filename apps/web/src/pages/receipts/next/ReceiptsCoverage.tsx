import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { documentsApi, type SaleCostCoverage } from '../../../services/api/documents';
import { fmtDate, fmtMoney, serverMessage } from './rc2-format';
import { BookRow } from '../../../components/documents/BookRow';

/**
 * How much of the till's drinks cost is exact (r109 g2): one line with the total,
 * and under it where each part of that total comes from. Owners and managers
 * only: the page mounts it behind the credit ledger's gate, so staff send no
 * request. Figures snap, never tween (ADR 0112).
 */
const n = (s: string) => Number(s);
const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** The strip's one sentence, from the figures as the gateway sent them. */
export function coverageSentence(c: SaleCostCoverage): string {
  const m = (s: string) => fmtMoney(n(s), c.currency);
  if (c.sales === 0 && c.notKept === 0) return `Last ${c.days} days the till sold no drinks with a cost.`;
  // Nothing kept a cost: there is no total to state, and a 0.00 would stand for unknown (ADR 0020).
  if (c.sales === 0)
    return c.notKept === 1
      ? `Last ${c.days} days the till sold 1 drink, and it kept no cost.`
      : `Last ${c.days} days the till sold ${c.notKept} drinks, and none kept a cost.`;
  const parts = [`${m(c.checked)} from checked papers`];
  if (n(c.partial) !== 0) parts.push(`${m(c.partial)} on papers partly checked`);
  if (n(c.estimate) !== 0)
    parts.push(`${m(c.estimate)} on an estimate from ${plural(c.estimateDeliveries.length, 'delivery', 'deliveries')}`);
  if (n(c.other) !== 0) parts.push(`${m(c.other)} on a basis this page does not name`);
  const tail = parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, ${parts[parts.length - 1]}` : parts[0];
  const lost = c.notKept > 0 ? ` ${plural(c.notKept, 'drink kept no cost and is', 'drinks kept no cost and are')} not in it.` : '';
  return `Last ${c.days} days the till's drinks cost ${m(c.total)}: ${tail}.${lost}`;
}

export function ReceiptsCoverage({ onOpen }: { onOpen: (docId: string) => void }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const q = useQuery<SaleCostCoverage>({
    queryKey: ['receipts-next', 'sale-cost-coverage', days],
    queryFn: () => documentsApi.saleCostCoverage(days),
    staleTime: 60_000,
    retry: false,
  });
  const c = q.data;
  const m = (v: string) => fmtMoney(n(v), c?.currency ?? null);
  const parts: Array<[string, string]> = c
    ? ([
        ['From checked papers', c.checked],
        ['On papers partly checked', c.partial],
        ['On an estimate', c.estimate],
        ['On a basis this page does not name', c.other],
      ] as Array<[string, string]>).filter(([, v], i) => i === 0 || n(v) !== 0)
    : [];
  return (
    <section aria-label="How exact the till's cost is" data-testid="sale-cost-coverage" aria-busy={q.isPending || undefined}>
      <BookRow
        name="Drinks cost"
        sub={`Last ${days} days`}
        figure={q.isError ? 'Could not be read' : c ? (c.sales === 0 ? (c.notKept === 0 ? 'None sold' : 'Not kept') : m(c.total)) : '\u2026'}
        tone={q.isError ? 'wrong' : undefined}
        open={shown}
        onToggle={() => setShown((v) => !v)}
      >
        {q.isError ? (
          <p role="status">{serverMessage(q.error, "How exact the till's cost is could not be read")}</p>
        ) : c && c.sales === 0 ? (
          <p>{coverageSentence(c)}</p>
        ) : c ? (
          <ul className="rc-figures" aria-label={coverageSentence(c)}>
            {parts.map(([k, v]) => (
              <li key={k}><span>{k}</span><span>{m(v)}</span></li>
            ))}
            {c.notKept > 0 && <li><span>Not in it: drinks that kept no cost</span><span>{c.notKept}</span></li>}
          </ul>
        ) : null}
        {c && c.estimateDeliveries.length > 0 && (
          <button className="bk-link" type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide the deliveries on an estimate' : `See the ${plural(c.estimateDeliveries.length, 'delivery', 'deliveries')} on an estimate`}
          </button>
        )}
        {c && open && (
          <ul className="rc-figures" aria-label="Deliveries on an estimate">
            {c.estimateDeliveries.map((d) => {
              const id = d.paper.documentId;
              return (
                <li key={d.orderId ?? 'none'}>
                  <span>
                    {d.vendor ?? (d.orderId ? 'A vendor not named' : 'No delivery named')}
                    {d.deliveredAt ? ` · ${fmtDate(d.deliveredAt)}` : ''}
                    <br />
                    {id ? (
                      <button className="bk-link" type="button" onClick={() => onOpen(id)}>
                        {d.paper.state === 'checked' ? 'Paper checked, open it' : 'Paper in review, open it'}
                      </button>
                    ) : (
                      'No paper yet'
                    )}
                  </span>
                  <span>{m(d.cost)}</span>
                </li>
              );
            })}
          </ul>
        )}
        <button className="bk-link" type="button" onClick={() => setDays(days === 7 ? 30 : 7)}>
          {days === 7 ? 'Last 30 days' : 'Last 7 days'}
        </button>
        <p className="bk-sub">Food costs are not drawn yet.</p>
      </BookRow>
    </section>
  );
}
