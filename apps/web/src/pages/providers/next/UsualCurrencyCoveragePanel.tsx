/**
 * "Usual currencies stated" — the providers page's prompt panel.
 *
 * THE FOUNDER, 2026-09-06, batch 66, verbatim: *"Add the prompt panel"* — "One
 * panel on the providers page (and the orders sheet's empty field) saying how
 * many vendors have stated a usual currency and linking to the ones that have
 * not. No provenance lie."
 *
 * WHAT IT IS FOR. Batch 65 stopped pre-filling an order's currency from
 * anything but the vendor's own stated one, which is right — a house-derived
 * value submitted untouched would be recorded as `currency_source = 'typed'`,
 * a lie in the one column built to tell a decision from a default. The cost,
 * named in that batch's own report, is that with no vendor profile filled in
 * every new order records no currency, so `procurement_orders.currency` stays
 * NULL, the order rung of `filingCurrency` never fires, and the chain falls
 * back to the house exactly as before. This panel is the thing that asks.
 *
 * IT PRE-FILLS NOTHING AND WRITES NOTHING. It counts, it names, it links. The
 * repair is a person stating a currency on a vendor's profile.
 *
 * NEVER AN EMPTY PANEL. Zero stated is a sentence ("None of your 14 vendors has
 * stated a usual currency"), because a panel that renders nothing when the
 * answer is "none of them" is indistinguishable from one that failed to load.
 * A FAILED READ prints the failure and says it is not a coverage of zero.
 */

import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../services/api/client';
import { useAuthStore } from '../../../stores';
import { Collapse } from '../../../components/mudavym/Collapse';
import './vendors.css';

export interface UsualCurrencyCoverage {
  stated: number;
  total: number;
  unstated: { id: string; name: string; recorded: string | null }[];
  sentence: string;
}

function serverMessage(e: unknown, fallback: string): string {
  const msg = (e as { response?: { data?: { message?: string } } })?.response?.data
    ?.message;
  return typeof msg === 'string' && msg.trim() ? msg : fallback;
}

export function UsualCurrencyCoveragePanel({
  knownIds,
  onOpenVendor,
}: {
  /** The vendors the grid actually holds — the ones a click here can open. */
  knownIds: Set<string>;
  onOpenVendor: (providerId: string) => void;
}) {
  // The house is in the key: the gateway reads it from the token, and one
  // house's coverage must never stand under another's name (PROCURE-04).
  const house = useAuthStore((s) => s.activeRestaurantId) ?? null;
  const coverage = useQuery({
    queryKey: ['vendor-usual-currency-coverage', house],
    queryFn: async () => {
      const { data } = await apiClient.get<UsualCurrencyCoverage>(
        '/providers/usual-currency/coverage',
      );
      return data;
    },
  });

  const [open, setOpen] = useState(false);
  const listId = useId();

  if (coverage.isError)
    return (
      <section data-testid="usual-currency-coverage" className="pv-fold">
        <h2 className="pv-group">Usual currencies stated</h2>
        <p role="alert" className="pv-note pv-note--bad">
          <span>
            {serverMessage(
              coverage.error,
              'How many vendors have stated a usual currency could not be read.',
            )}{' '}
            That is a failed read, not a house whose vendors have stated none.
          </span>
        </p>
      </section>
    );

  if (coverage.isLoading)
    return (
      <section data-testid="usual-currency-coverage" className="pv-fold">
        <h2 className="pv-group">Usual currencies stated</h2>
        <p className="pv-quiet">Counting how many vendors have stated a usual currency…</p>
      </section>
    );

  const data = coverage.data;
  const unstated = data?.unstated ?? [];

  return (
    <section data-testid="usual-currency-coverage" className="pv-fold">
      <h2 className="pv-group">Usual currencies stated</h2>
      <p data-testid="usual-currency-coverage-sentence" className="pv-quiet">
        {data?.sentence ?? ''}
      </p>

      {unstated.length > 0 && (
        <>
          <button
            type="button"
            className="pv-link"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? 'Hide them' : `See the ${unstated.length} without one`}
          </button>
          <div id={listId}>
            <Collapse open={open} unmountWhenClosed>
              <ul data-testid="usual-currency-unstated" className="pv-chips">
                {unstated.map((v) => {
                  const label = v.recorded
                    ? `${v.name} — recorded as ${v.recorded}, which is not a currency`
                    : v.name;
                  // A vendor this page does not hold cannot be opened from here:
                  // plain text that says why, never a button that does nothing.
                  if (!knownIds.has(v.id)) return <li key={v.id}>{label} (not in your list)</li>;
                  return (
                    <li key={v.id}>
                      <button type="button" className="pv-chip" onClick={() => onOpenVendor(v.id)}>
                        {label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Collapse>
          </div>
        </>
      )}
    </section>
  );
}

export default UsualCurrencyCoveragePanel;
