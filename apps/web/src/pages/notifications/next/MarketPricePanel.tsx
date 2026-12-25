/**
 * The market-price box — "X is now selling lower than its 30-day average".
 *
 * It is a REGISTER, drawn like every other register on this page: a rule, the
 * rows it produced, and a statement of what it looked at. The one thing it
 * never does is offer to buy: the house records prices, a person places
 * orders, and the box's strongest control is a link to where the buying
 * happens.
 *
 * The empty state is the whole design problem here, and it has three
 * genuinely different answers that must not be allowed to look alike:
 *
 *   • the sweep could not be read            → say so, name the failure
 *   • the register holds no sightings at all → say so, name who would write one
 *   • sightings exist, none is below its mean → say so, with the counts
 *
 * On 2026-09-03 the second is the true one: `vendor_price_observations` is
 * empty on the project this gateway reads.
 */

import { Link } from 'react-router-dom';
import { Why } from '@/components/mudavym/Why';
import { Globe, RotateCw, Tag, TrendingDown, TriangleAlert } from 'lucide-react';
import { EM, SANS, stampOf } from './nt-format';
import { MarketPriceItem, useMarketPrice } from './useMarketPrice';

function money(value: number | null, currency: string): string {
  if (value === null) return EM;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function pct(fraction: number | null): string {
  if (fraction === null) return EM;
  return `${(fraction * 100).toFixed(1)}%`;
}

function Row({ item }: { item: MarketPriceItem }) {
  return (
    <li className="py-2" style={{ borderTop: '1px solid var(--paper-2)' }}>
      <div className="flex items-baseline justify-between gap-2">
        <span
          className="min-w-0 flex-1 break-words text-[14px] font-semibold"
          style={{ fontFamily: SANS, color: 'var(--ink-1)' }}
        >
          {item.productName ?? 'Unnamed product'}
        </span>
        <span
          className="shrink-0 text-[13px] font-semibold"
          style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--seal-deep)' }}
        >
          −{pct(item.fractionBelow)}
        </span>
      </div>
      <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(item.latestPrice, item.currency)}</span> now,
        against{' '}
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(item.averagePrice, item.currency)}</span> across
        the {item.averageOf ?? EM} earlier{' '}
        {item.averageOf === 1 ? 'sighting' : 'sightings'} in the window.
      </p>
      <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
        {item.latestVendor ?? 'Vendor not named on the sighting'} ·{' '}
        {item.latestSource?.replace(/_/g, ' ') ?? EM} · {stampOf(item.latestAt)}
      </p>
    </li>
  );
}

export function MarketPricePanel() {
  const m = useMarketPrice();

  return (
    <section
      aria-labelledby="nt-market"
      className="rounded-xl p-4"
      style={{ border: '1px solid var(--paper-2)', background: 'var(--paper-1)' }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2
          id="nt-market"
          className="nt-h2 flex items-center gap-2"
        >
          <Tag size={16} strokeWidth={1.75} aria-hidden />
          Cheaper than lately
        </h2>
        <button
          type="button"
          onClick={m.refresh}
          aria-label="Re-read the price register"
          className="nt-btn"
        >
          <RotateCw size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      {m.state === 'loading' && <div className="nt-skel" aria-hidden />}

      {m.state === 'unreadable' && (
        <p
          role="status"
          className="mt-2 inline-flex items-start gap-1.5 text-[13px]"
          style={{ fontFamily: SANS, color: 'var(--ink-2)' }}
        >
          <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
          {m.failure?.forbidden
            ? `The price register refused this account (${m.failure.status ?? 'refused'}). Vendor pricing is owner and manager only, so nothing is claimed here either way.`
            : `The price register could not be swept (${m.failure?.message ?? 'no reason given'}). This box is unknown, not empty.`}
        </p>
      )}

      {m.state === 'ready' && m.items.length > 0 && (
        <>
          <p
            className="mt-2 text-[13px]"
            style={{ fontFamily: SANS, color: 'var(--ink-2)' }}
          >
            {m.items.length === 1
              ? 'One product is being quoted below what it had lately been going for.'
              : `${m.items.length} products are being quoted below what they had lately been going for.`}
          </p>
          <ul className="mt-2">
            {m.items.map((i) => (
              <Row key={i.productKey} item={i} />
            ))}
          </ul>
          <Link
            to="/vendor-prices"
            className="nt-btn mt-2"
          >
            Open the price ladder →
          </Link>
        </>
      )}

      {m.state === 'ready' && m.publicSiteItems.length > 0 && (
        <div className="mt-3 pt-2" style={{ borderTop: '1px solid var(--paper-2)' }}>
          <h3
            className="nt-h3 flex items-start gap-2"
          >
            <Globe size={16} strokeWidth={1.75} aria-hidden />
            Public vendor sites, tier 4
          </h3>
          <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
            List prices read off vendors&rsquo; own web pages. They are compared only with each
            other, never against a price a vendor quoted this house, and they are never the basis
            of the list above.
          </p>
          <ul className="mt-2">
            {m.publicSiteItems.map((i) => (
              <Row key={`site:${i.productKey}`} item={i} />
            ))}
          </ul>
        </div>
      )}

      {m.state === 'ready' &&
        m.items.length === 0 &&
        m.publicSiteItems.length === 0 &&
        m.scannedObservations === 0 && (
        <>
          <p className="mt-2 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-2)' }}>
            The price register holds no sightings at all — not for this house and not for the
            market. Nothing is being claimed about what anything costs.
          </p>
          <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
            A sighting is written when a vendor page is read, or when someone records a price they
            were quoted. Until one of those has happened, this box has nothing to compare.
          </p>
        </>
      )}

      {m.state === 'ready' &&
        m.items.length === 0 &&
        m.publicSiteItems.length === 0 &&
        (m.scannedObservations ?? 0) > 0 && (
        <>
          <p className="mt-2 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-2)' }}>
            Nothing is below its recent average. {m.scannedObservations} sightings across{' '}
            {m.scannedProducts ?? EM} products were compared.
          </p>
          <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
            {m.skippedThin ?? EM} products had fewer than {m.minObservations ?? EM} earlier
            sightings to average, {m.skippedNotBelow ?? EM} were level or dearer, and{' '}
            {m.skippedMixedCurrency ?? EM} mixed currencies and were left alone rather than
            converted.
          </p>
        </>
      )}

      {m.state === 'ready' && (m.skippedUnrecognisedClass ?? 0) > 0 && (
        <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
          {m.skippedUnrecognisedClass} sightings arrived with a source this box has no class for.
          They were ranked nowhere rather than folded in silently.
        </p>
      )}

      <Why label="How this is worked out">
        The rule, in full: the newest sighting of a product against the mean of its{' '}
        {m.minObservations ?? EM} or more earlier sightings in the last {m.windowDays ?? EM} days,
        per 750ml equivalent, from prices this house was quoted. Public vendor-site list prices are
        ranked separately below, never in this list. The latest is
        not folded into its own average, and a sighting is only ever compared with another of its
        own class. This box reads prices; it never places an order.
      </Why>

      <p className="mt-1 text-[13px]" style={{ fontFamily: SANS, color: 'var(--ink-4)' }}>
        <TrendingDown size={16} strokeWidth={1.75} aria-hidden className="mr-1 inline align-[-1px]" />
        A price drop does not yet write a line in the book — nothing notifies you when this changes
        while you are elsewhere.
      </p>
    </section>
  );
}

export default MarketPricePanel;
