import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getUnderCost, type UnderCostResponse } from '../../../services/api/posHub';
import { prefersReducedMotion } from '../../../lib/mudavym/motion';
import { useActiveRestaurantId } from './useReceiptsNextData';
import { fmtMoney, serverMessage } from './rc2-format';

/**
 * RUNG UNDER COST (r115 invoices-r115-6, DD-r114-42), one row under the
 * coverage strip: "Last 7 days 2 till buttons rang under their cost: 18.40
 * under, on 5 lines." The buttons open behind a button as 44px rows, each with
 * the check where it lost the most, so nothing appears below unasked (CLS 0).
 *
 * THE CLIENT DOES NO ARITHMETIC. Every figure is the gateway's own
 * (`under-cost.ts`, which reads each check with the check margin's maths), in
 * the gateway's order: the only operation here is printing a cents integer as
 * the house's money (÷100, a unit, never a sum or a difference), so this row
 * cannot disagree with a check's margin. The counts set apart are each said on
 * their own, never added together.
 *
 * Owners and managers: the page mounts it behind the credit-ledger gate, so
 * staff send no request; a 403 that comes back anyway renders nothing. A 422
 * (the house has no time zone, so its days have no edges) says why, in the
 * gateway's words, because an owner or manager can fix it.
 *
 * Motion (MOTIONS.md `rc-under-cost-rows`, ADR 0112): entry only. The rows
 * enter translateY -4 to 0 and opacity 0 to 1 over 180 ms on the house curve,
 * 30 ms apart over the first 3; they close with no exit, and the figures snap.
 * Reduced motion animates nothing, no opacity either.
 */
export const UNDER_COST_ROW = 44;
export const UNDER_COST_ENTER = { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' } as const;
export const UNDER_COST_STAGGER = 30;

const ROW = { minHeight: UNDER_COST_ROW, display: 'flex', alignItems: 'center', fontSize: 12.5, color: 'var(--ink-1, #211C16)' } as const;
const MUTED = { fontSize: 11.5, color: 'var(--ink-4, #665D50)', margin: 0 } as const;
const TEXT_BUTTON = { ...ROW, background: 'none', border: 0, padding: 0, cursor: 'pointer', textDecoration: 'underline' } as const;

const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
/** A cents integer from the gateway, printed as the house's money. */
const money = (cents: number, currency: string | null) => fmtMoney(cents / 100, currency);

/** The row's one sentence, from the figures as the gateway sent them. */
export function underCostSentence(u: UnderCostResponse): string {
  if (u.buttons.length === 0) {
    if (u.checks === 0) return `Last ${u.days} days no drink line was rung on a check this page could read.`;
    return `Last ${u.days} days no till button rang under its cost.`;
  }
  const head =
    u.buttons.length === 1
      ? `Last ${u.days} days 1 till button rang under its cost`
      : `Last ${u.days} days ${u.buttons.length} till buttons rang under their cost`;
  return `${head}: ${money(u.underCents, u.currency)} under, on ${plural(u.linesUnder, 'line', 'lines')}.`;
}

/** What is not in the list, each count on its own, in words; null when nothing is apart. */
export function underCostApart(u: UnderCostResponse): string | null {
  const a = u.apart;
  const parts: string[] = [];
  if (a.discountNotStated)
    parts.push(`${plural(a.discountNotStated, 'line', 'lines')} rang at or above cost on a check whose discount is not stated, so may be under`);
  if (a.taxWithheld) parts.push(`${plural(a.taxWithheld, 'line', 'lines')} whose tax inside the price is not known`);
  if (a.costNotKept) parts.push(`${plural(a.costNotKept, 'line', 'lines')} that kept no cost`);
  if (a.priceNotKept) parts.push(`${plural(a.priceNotKept, 'line', 'lines')} that kept no price`);
  if (a.voided) parts.push(`${plural(a.voided, 'voided line', 'voided lines')}`);
  if (a.notOnACheck) parts.push(`${plural(a.notOnACheck, 'line', 'lines')} not on a check this page could read`);
  const given = u.given.lines
    ? `${plural(u.given.lines, 'comped line', 'comped lines')} gave away ${money(u.given.costCents, u.currency)} at cost, apart.`
    : '';
  if (!parts.length) return given || null;
  return `Not in the list: ${parts.join('; ')}.${given ? ` ${given}` : ''}`;
}

/** "House Red 175ml · 3 lines · 6.20 under · worst on check 1042, 2.90" */
export function underCostButtonLine(b: UnderCostResponse['buttons'][number], currency: string | null): string {
  return `${b.button} · ${plural(b.lines, 'line', 'lines')} · ${money(b.underCents, currency)} under · worst on check ${b.worst.checkId}, ${money(b.worst.underCents, currency)}`;
}

const statusOf = (e: unknown) => (e as { response?: { status?: number } } | null)?.response?.status;

export function ReceiptsUnderCost() {
  const rid = useActiveRestaurantId();
  const [days, setDays] = useState<7 | 30>(7);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const q = useQuery<UnderCostResponse>({
    queryKey: ['receipts-next', 'under-cost', rid, days],
    queryFn: () => getUnderCost(days, rid ?? undefined),
    enabled: rid !== null,
    staleTime: 60_000,
    retry: false,
  });
  const u = q.data;
  const shown = open && u && u.buttons.length > 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (!shown || !el || prefersReducedMotion()) return;
    Array.from(el.children).forEach((row, i) => {
      if (typeof (row as HTMLElement).animate !== 'function') return;
      (row as HTMLElement).animate(
        [
          { opacity: 0, transform: 'translateY(-4px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { ...UNDER_COST_ENTER, delay: Math.min(i, 2) * UNDER_COST_STAGGER },
      );
    });
  }, [shown]);
  // Not the house's money to this reader: nothing at all, not even the controls.
  if (rid === null || (q.isError && statusOf(q.error) === 403)) return null;
  const apart = u ? underCostApart(u) : null;
  return (
    <section aria-label="Till buttons that rang under their cost" data-testid="under-cost" aria-busy={q.isPending || undefined} style={{ marginBottom: 16 }}>
      <p style={{ ...ROW, margin: 0 }}>
        {q.isError ? serverMessage(q.error, 'What rang under its cost could not be read') : u ? underCostSentence(u) : ''}
      </p>
      {/* The controls row is always there, so the buttons toggle arriving moves nothing. */}
      <div style={{ ...ROW, gap: 16 }}>
        {u && u.buttons.length > 0 && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={TEXT_BUTTON}>
            {open ? 'Hide the buttons' : `See the ${plural(u.buttons.length, 'button', 'buttons')}`}
          </button>
        )}
        {!(q.isError && statusOf(q.error) === 422) && (
          <button type="button" onClick={() => setDays(days === 7 ? 30 : 7)} style={TEXT_BUTTON}>
            {days === 7 ? 'Last 30 days' : 'Last 7 days'}
          </button>
        )}
      </div>
      {shown && (
        <ul ref={list} style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Till buttons under their cost">
          {u.buttons.map((b) => (
            <li key={b.button} style={ROW}>
              {underCostButtonLine(b, u.currency)}
            </li>
          ))}
        </ul>
      )}
      {/* Always one line tall, so the words arriving move nothing below (CLS 0). */}
      <p style={{ ...MUTED, minHeight: 16 }}>{apart ?? ''}</p>
    </section>
  );
}
