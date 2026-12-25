/**
 * One offer in full: every named bottle, its baseline, its verdict, each skipped
 * comparison and why. A bundle opens bottle by bottle under its rolled-up total,
 * or the reason that total is withheld.
 */

import { useState } from 'react';
import { ActButton, Sheet } from '../../../components/mudavym';
import {
  bundleWorthReason,
  claimSentence,
  comparisonFooting,
  conditionsOf,
  discountOf,
  fmtEstimate,
  fmtPrice,
  fmtSignedPercent,
  offerStateWord,
  verdictTone,
  verdictWord,
  worthReasonFor,
  type OfferDto,
} from './promotions-format';
import { menuTagOf } from './promotions-scope';

export interface OfferSheetProps {
  offer: OfferDto | null;
  today: string;
  onClose: () => void;
  onDismiss: (id: string) => Promise<boolean>;
  onRestore: (id: string) => Promise<boolean>;
  acting: string | null;
  refused: string | null;
}

export function OfferSheet({ offer, today, onClose, onDismiss, onRestore, acting, refused }: OfferSheetProps) {
  const [copied, setCopied] = useState(false);
  if (!offer) return null;
  const discount = discountOf(offer.discount_value);
  const conditions = conditionsOf(offer.conditions);
  const state = offerStateWord(offer, today);
  const dismissed = offer.state === 'dismissed';
  const actState = acting === offer.id ? 'busy' : refused ? 'failed' : 'idle';
  const isBundle = offer.promo_type === 'bundle';
  const menuTag = menuTagOf(offer);
  const low = offer.scope?.runningLow ?? [];

  return (
    <Sheet
      open
      onClose={onClose}
      label={`${offer.provider_name ?? 'Vendor'} — ${offer.name}`}
      eyebrow={isBundle ? 'Bundle offer' : undefined}
      title={offer.provider_name ?? 'Unnamed vendor'}
    >
      <div className="pn-sheet">
        <p className="pn-sheet__sub">
          {offer.name} · {state.word}
          {conditions.validText ? ` · ${conditions.validText}` : ''}
        </p>

        <dl className="pn-kv">
          <dt>Their claim</dt>
          <dd>
            {claimSentence(discount)}
            {conditions.code && (
              <span className="pn-code">
                code <b>{conditions.code}</b>
                <button
                  type="button"
                  className="pn-code__copy"
                  onClick={async () => {
                    await navigator.clipboard.writeText(conditions.code as string);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? 'copied' : 'copy'}
                </button>
              </span>
            )}
          </dd>
          {(conditions.minQty != null || conditions.minAmount != null) && (
            <>
              <dt>Threshold</dt>
              <dd>
                {conditions.minQty != null ? `${conditions.minQty} units minimum` : ''}
                {conditions.minAmount != null ? `${conditions.minQty != null ? ' · ' : ''}minimum order ${conditions.minAmount}` : ''}
              </dd>
            </>
          )}
          {menuTag && (
            <>
              <dt>On your menu</dt>
              <dd>
                {isBundle && offer.scope ? `${offer.scope.winesOnMenu} of ${offer.scope.wines} on your menu: ` : 'names a wine on your menu: '}
                {isBundle && offer.scope ? offer.scope.menuMatches.map((m) => m.menuLine).join(' · ') : menuTag}
              </dd>
            </>
          )}
          {low.length > 0 && (
            <>
              <dt>Running low</dt>
              <dd>
                {low.map((l) => (
                  <div key={l.wine}>
                    {l.wine}: {l.stockLive} of {l.thresholdMin} par, counted {l.countedAt.slice(0, 10)}
                  </div>
                ))}
              </dd>
            </>
          )}
          <dt>Confidence</dt>
          <dd>{offer.confidence != null ? `${Math.round(offer.confidence * 100)}% — how clearly the mail’s text matched this offer’s shape, not a claim about the price` : '—'}</dd>
          <dt>Vendor history</dt>
          <dd>
            {offer.grade.vendor.paidLines > 0
              ? `${offer.grade.vendor.paidLines} accepted invoice${offer.grade.vendor.paidLines === 1 ? '' : 's'} from this vendor, last ${offer.grade.vendor.lastPurchaseDate ?? 'unknown'}`
              : 'no accepted invoice from this vendor in the ledger window'}
          </dd>
        </dl>

        {isBundle && (
          <div className="pn-lineblk" data-testid="pn-sheet-bundle">
            <div className="pn-lineblk__w">The bundle&rsquo;s worth</div>
            {offer.bundle ? (
              <>
                <div className={`pn-lineblk__d pn-lineblk__d--${offer.bundle.amount < 0 ? 'above' : 'beats'}`}>
                  {fmtEstimate(offer.bundle.amount, offer.bundle.currency)}
                </div>
                <p>
                  The sum of its {offer.bundle.linesCounted} bottles&rsquo; own worths, each against your lowest other
                  vendor. Estimate at your rate, not a saving already banked.
                </p>
              </>
            ) : (
              <>
                <div className="pn-lineblk__d pn-lineblk__d--none">worth withheld</div>
                <p>{bundleWorthReason(offer.grade.wines)}</p>
              </>
            )}
          </div>
        )}

        <h3 className="pn-sheet__h3">Every named bottle</h3>
        {offer.grade.wines.map((w, i) => {
          const tone = verdictTone(w.verdict);
          return (
            <div className="pn-lineblk" key={`${w.wine}-${i}`}>
              <div className="pn-lineblk__w">{w.matchedAs ?? w.wine}</div>
              <div className={`pn-lineblk__d${tone ? ` pn-lineblk__d--${tone}` : ' pn-lineblk__d--none'}`}>
                {w.deltaPct != null ? fmtSignedPercent(w.deltaPct) : verdictWord(w.verdict)}
              </div>
              {w.baseline && (
                <p>
                  Last charged by this vendor: {fmtPrice(w.baseline.price, w.baseline.currency)} per {w.baseline.unit}
                  {w.baseline.source !== 'receipt_verified' ? ' (agreed — never checked against an invoice)' : ' (landed — an accepted invoice)'}
                  {w.baseline.date ? `, ${w.baseline.date}` : ''}.
                </p>
              )}
              {w.offered && <p>Their claim applied to that price: {fmtPrice(w.offered.price, w.offered.currency)}. {w.offered.derivation}.</p>}
              {w.bestElsewhere && (
                <p>
                  Your lowest other vendor: {w.bestElsewhere.providerName ?? 'unnamed'} at{' '}
                  {fmtPrice(w.bestElsewhere.price, w.bestElsewhere.currency)} (
                  {comparisonFooting(w.bestElsewhere).explained})
                  {w.bestElsewhere.date ? `, ${w.bestElsewhere.date}` : ''}.
                </p>
              )}
              {w.reference && !w.baseline && (
                <p>
                  You buy this from {w.reference.providerName ?? 'another vendor'} at {fmtPrice(w.reference.price, w.reference.currency)}
                  {w.reference.date ? `, ${w.reference.date}` : ''} — never from this vendor.
                </p>
              )}
              {w.worth ? (
                <p>
                  Worth: {fmtEstimate(w.worth.amount, w.worth.currency)}, projected over {w.worth.quantity} bottle
                  {w.worth.quantity === 1 ? '' : 's'} bought in the last {w.worth.windowDays} days across {w.worth.invoiceLines} invoice
                  {w.worth.invoiceLines === 1 ? '' : 's'}, measured against a price dated {w.worth.comparisonDate} (
                  {w.worth.comparisonAgeDays} days old; a price older than {w.worth.maxAgeDays} days would withhold this figure). An
                  estimate at your own rate, not a saving already banked.
                </p>
              ) : (
                <p>Worth — {worthReasonFor(w)}.</p>
              )}
              {w.skipped.length > 0 && (
                <>
                  <h5>Excluded from the comparison</h5>
                  {w.skipped.map((s, si) => (
                    <p key={si}>{s.reason}</p>
                  ))}
                </>
              )}
            </div>
          );
        })}

        <div className="pn-foot">
          {!dismissed && (
            <a className="pn-btn" href={`/orders?new=1&promo=${encodeURIComponent(offer.id)}`}>
              Draft an order
            </a>
          )}
          {dismissed ? (
            <ActButton tone="none" className="pn-btn" state={actState} disabled={acting !== null && acting !== offer.id} onClick={() => void onRestore(offer.id)}>
              Bring back to the table
            </ActButton>
          ) : (
            <ActButton
              tone="none"
              state={actState}
              className="pn-btn pn-btn--quiet"
              disabled={acting !== null && acting !== offer.id}
              onClick={() => void onDismiss(offer.id)}
              title="Removes it from every manager’s table, not just this browser"
            >
              Put away for the house
            </ActButton>
          )}
          {refused && <p role="alert" className="pn-refused">{refused}</p>}
        </div>
        <p className="pn-quiet">Putting it away removes it from every manager’s table, once the server confirms.</p>
      </div>
    </Sheet>
  );
}

export default OfferSheet;
